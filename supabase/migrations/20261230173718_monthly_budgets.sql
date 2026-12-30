-- One current limit per scope, month and category. NULL category means all expenses.
create table public.budgets (
  id uuid primary key default gen_random_uuid(),
  visibility text not null,
  family_id uuid references public.families(id),
  owner_user_id uuid references auth.users(id),
  month_key date not null check (extract(day from month_key)=1),
  category_id uuid references public.finance_categories(id),
  limit_amount bigint check(limit_amount>0),
  version integer not null check(version>0),
  check(private.scope_is_valid(visibility,family_id,owner_user_id)),
  unique nulls not distinct (visibility,family_id,owner_user_id,month_key,category_id)
);
create index budgets_family on public.budgets(family_id,month_key);
create index budgets_owner on public.budgets(owner_user_id,month_key);
create index budgets_category on public.budgets(category_id);

-- Removing a limit appends a null amount, keeping the key and its version for later edits.
create table public.budget_changes (
  budget_id uuid not null references public.budgets(id),
  version integer not null,
  actor_id uuid not null references auth.users(id),
  changed_at timestamptz not null default clock_timestamp(),
  limit_amount bigint check(limit_amount>0),
  primary key(budget_id,version)
);
create index budget_changes_actor on public.budget_changes(actor_id);
create trigger budget_changes_immutable before update or delete on public.budget_changes
  for each row execute function private.prevent_financial_audit_change();
alter table public.budgets enable row level security;
alter table public.budget_changes enable row level security;
revoke all on public.budgets,public.budget_changes from public,anon,authenticated,service_role;
grant select on public.budgets,public.budget_changes to authenticated;
create policy budgets_read on public.budgets for select to authenticated
  using(private.can_read_finance(visibility,family_id,owner_user_id));
create policy budget_changes_read on public.budget_changes for select to authenticated
  using(exists(select 1 from public.budgets b where b.id=budget_id));

create function private.budget_zone(v text,scope_id uuid)
returns text language sql stable security invoker set search_path='' as $$
  select coalesce(case v
    when 'family' then (select timezone from public.families where id=scope_id)
    when 'private' then (select timezone from public.profiles where user_id=scope_id and user_id=auth.uid())
    end,'Asia/Tashkent');
$$;
revoke all on function private.budget_zone(text,uuid) from public,anon,authenticated,service_role;
grant execute on function private.budget_zone(text,uuid) to authenticated;

create function private.set_budget(v text,scope_id uuid,period text,category_ref text,
  amount_uzs text,expected_version integer)
returns integer language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid(); fam uuid:=case when v='family' then scope_id end;
  owner_id uuid:=case when v='private' then actor end;
  category uuid; preset public.finance_category_presets; nominal uuid;
  prev public.budgets; month_start date; budget_id uuid; amount bigint;
begin
  if actor is null or scope_id is null or (v='private' and scope_id<>actor)
    then raise exception 'Access denied' using errcode='42501'; end if;
  if period is null or period !~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$'
    or expected_version is null or expected_version<0
    or (amount_uzs is not null and amount_uzs !~ '^[1-9][0-9]{0,18}$')
    then raise exception 'Invalid budget' using errcode='22023'; end if;
  amount:=amount_uzs::bigint;
  month_start:=(period||'-01')::date;
  -- Shares the lock with expense posting and scoped category creation.
  perform private.prepare_finance_scope(v,fam);
  if month_start<date_trunc('month',now() at time zone private.budget_zone(v,scope_id))::date
    then raise exception 'Closed month' using errcode='22023'; end if;
  if category_ref is not null then
    select * into preset from public.finance_category_presets where code=category_ref and type='expense';
    if found then
      select a.id into strict nominal from public.finance_accounts a
        where a.is_system and a.subtype='expense_nominal'
        and private.same_scope(v,fam,owner_id,a.visibility,a.family_id,a.owner_user_id);
      insert into public.finance_categories(visibility,family_id,owner_user_id,name,type,nominal_account_id,preset_code)
        values(v,fam,owner_id,preset.name,'expense',nominal,preset.code) on conflict do nothing;
    end if;
    select c.id into category from public.finance_categories c
      where coalesce(c.preset_code,c.id::text)=category_ref and c.type='expense'
        and (c.archived_at is null or amount is null)
        and private.same_scope(v,fam,owner_id,c.visibility,c.family_id,c.owner_user_id);
    if category is null then raise exception 'Invalid category' using errcode='22023'; end if;
  end if;
  select * into prev from public.budgets b where b.month_key=month_start
    and b.category_id is not distinct from category
    and private.same_scope(v,fam,owner_id,b.visibility,b.family_id,b.owner_user_id) for update;
  if coalesce(prev.version,0)<>expected_version then
    if prev.version=expected_version+1 and prev.limit_amount is not distinct from amount
      and exists(select 1 from public.budget_changes where budget_changes.budget_id=prev.id
        and version=prev.version and actor_id=actor) then return prev.version; end if;
    raise exception 'Budget changed' using errcode='40001';
  end if;
  if prev.id is null then
    if amount is null then raise exception 'Invalid budget' using errcode='22023'; end if;
    insert into public.budgets(visibility,family_id,owner_user_id,category_id,month_key,limit_amount,version)
      values(v,fam,owner_id,category,month_start,amount,1) returning id into budget_id;
  else
    if prev.limit_amount is not distinct from amount then return prev.version; end if;
    update public.budgets set limit_amount=amount,version=prev.version+1 where id=prev.id;
    budget_id:=prev.id;
  end if;
  insert into public.budget_changes(budget_id,actor_id,version,limit_amount)
    values(budget_id,actor,expected_version+1,amount);
  return expected_version+1;
end; $$;

create function public.set_budget(v text,scope_id uuid,period text,category_ref text,
  amount_uzs text,expected_version integer)
returns integer language sql security invoker set search_path='' as $$
  select private.set_budget(v,scope_id,period,category_ref,amount_uzs,expected_version);
$$;
revoke all on function private.set_budget(text,uuid,text,text,text,integer),
  public.set_budget(text,uuid,text,text,text,integer) from public,anon,authenticated,service_role;
grant execute on function private.set_budget(text,uuid,text,text,text,integer),
  public.set_budget(text,uuid,text,text,text,integer) to authenticated;

-- Only expense postings contribute. The journal resolves category snapshots and
-- original categories for reversals. Each fact contributes once to the total.
create function public.monthly_budgets(v text,scope_id uuid,period text default null,with_history boolean default false)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  zone text; current_key text; month_start date; result jsonb;
begin
  if not private.can_read_finance(v,case when v='family' then scope_id end,
    case when v='private' then scope_id end) then raise exception 'Access denied' using errcode='42501'; end if;
  zone:=private.budget_zone(v,scope_id);
  current_key:=to_char(now() at time zone zone,'YYYY-MM');
  if period is not null and period !~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$'
    then raise exception 'Invalid month' using errcode='22023'; end if;
  month_start:=(coalesce(period,current_key)||'-01')::date;
  with spending as materialized (
    select j.category_ref,sum(p.amount_signed) as actual
    from public.finance_journal j
    join public.ledger_postings p on p.transaction_id=j.id
    join public.finance_accounts a on a.id=p.account_id and a.kind='expense'
    where j.visibility=v and coalesce(j.family_id,j.owner_user_id)=scope_id
      and j.occurred_at>=month_start::timestamp at time zone zone
      and j.occurred_at<(month_start+interval '1 month') at time zone zone
    group by j.category_ref
  ), limits as materialized (
    select b.id,b.limit_amount,b.version,c.name,coalesce(c.preset_code,c.id::text) as ref
    from public.budgets b left join public.finance_categories c on b.category_id=c.id
    where b.visibility=v and coalesce(b.family_id,b.owner_user_id)=scope_id and b.month_key=month_start
  )
  select jsonb_build_object(
    'period',coalesce(period,current_key),'current',current_key,'zone',zone,
    'actual',coalesce((select sum(actual) from spending),0)::text,
    'limits',coalesce((select jsonb_agg(jsonb_build_object(
      'category',l.ref,'name',l.name,'amount',l.limit_amount::text,'version',l.version,
      'spent',coalesce(s.actual,0)::text) order by l.name,l.id)
      from limits l left join spending s on s.category_ref=l.ref),'[]'::jsonb),
    'history',case when with_history then coalesce((select jsonb_agg(jsonb_build_object(
      'category',l.name,'actor',h.actor_id,'at',h.changed_at,'amount',h.limit_amount::text,'version',h.version)
      order by h.changed_at desc,h.version desc,l.id)
      from limits l join public.budget_changes h on h.budget_id=l.id),'[]'::jsonb) else '[]'::jsonb end
  ) into result;
  return result;
end; $$;
revoke all on function public.monthly_budgets(text,uuid,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.monthly_budgets(text,uuid,text,boolean) to authenticated;
