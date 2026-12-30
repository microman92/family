-- Only the live balance of a savings account counts towards an active goal.
create table public.saving_goals (
  id uuid primary key default gen_random_uuid(),
  visibility text not null,
  family_id uuid references public.families(id),
  owner_user_id uuid references auth.users(id),
  name text not null check(char_length(btrim(name)) between 1 and 64),
  icon text not null check(icon in ('target','home','trip','car','study','gift')),
  responsible_id uuid not null references auth.users(id),
  target_amount bigint not null check(target_amount>0),
  target_date date,
  savings_account_id uuid not null references public.finance_accounts(id),
  status text not null default 'active' check(status in ('active','completed','archived')),
  version integer not null default 1 check(version>0),
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  closing_balance numeric(40,0) check(closing_balance>=0),
  creation_key uuid not null,
  check(private.scope_is_valid(visibility,family_id,owner_user_id)),
  check((status='active')=(closed_at is null) and (status='active')=(closing_balance is null)),
  unique nulls not distinct (visibility,family_id,owner_user_id,creation_key)
);
create unique index saving_goals_active on public.saving_goals(savings_account_id) where status='active';
create index saving_goals_family on public.saving_goals(family_id);
create index saving_goals_owner on public.saving_goals(owner_user_id);
create index saving_goals_account on public.saving_goals(savings_account_id);
create index saving_goals_responsible on public.saving_goals(responsible_id);
alter table public.saving_goals enable row level security;
revoke all on public.saving_goals from public,anon,authenticated,service_role;
grant select on public.saving_goals to authenticated;
create policy goals_read on public.saving_goals for select to authenticated using(
  private.can_read_finance(visibility,family_id,owner_user_id)
  and exists(select 1 from public.family_members m where m.user_id=(select auth.uid())
    and m.status='active' and m.role in ('admin','member')));
create trigger goal_scope before update on public.saving_goals
  for each row execute function private.prevent_scope_change();

create function private.protect_savings_account() returns trigger language plpgsql set search_path='' as $$
begin
  if (new.archived_at is not null or new.subtype<>'savings') and exists(
    select 1 from public.saving_goals where savings_account_id=old.id and status='active'
  ) then raise exception 'Active saving goal' using errcode='22023'; end if;
  return new;
end; $$;
revoke all on function private.protect_savings_account() from public,anon,authenticated,service_role;
create trigger protect_savings_account before update of archived_at,subtype on public.finance_accounts
  for each row when (old.subtype='savings') execute function private.protect_savings_account();

create function private.save_goal(v text,scope_id uuid,req uuid,body jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid(); fam uuid:=case when v='family' then scope_id end;
  owner_id uuid:=case when v='private' then actor end;
  op text:=body->>'action'; label text:=btrim(body->>'name'); symbol text:=body->>'icon';
  responsible uuid:=(body->>'responsible')::uuid; due date:=(body->>'due')::date;
  target bigint; goal public.saving_goals; savings uuid; cash uuid; other uuid; src uuid; dst uuid;
  available numeric; amount bigint; tx uuid; prior private.purchase_commands;
  args jsonb:=jsonb_build_array('goal',body);
begin
  if scope_id is null or actor is null or (v='private' and scope_id<>actor)
    then raise exception 'Access denied' using errcode='42501'; end if;
  perform 1 from public.family_members m where m.user_id=actor and m.status='active'
    and m.role in ('admin','member') and (fam is null or m.family_id=fam) for share;
  if not found then raise exception 'Access denied' using errcode='42501'; end if;
  if req is null or op is null or op not in ('create','edit','complete','archive','contribute','withdraw')
    or octet_length(body::text)>2500 then raise exception 'Invalid goal' using errcode='22023'; end if;
  cash:=private.prepare_finance_scope(v,fam);
  if op in ('contribute','withdraw') then
    select * into prior from private.purchase_commands c where c.visibility=v
      and c.scope_id=coalesce(fam,owner_id) and c.request_id=req;
    if found then
      if prior.actor_id<>actor or prior.payload<>args then raise exception 'Request changed' using errcode='22023'; end if;
      return prior.transaction_id;
    end if;
  end if;
  if op='create' then
    select * into goal from public.saving_goals g where g.creation_key=req
      and private.same_scope(v,fam,owner_id,g.visibility,g.family_id,g.owner_user_id);
    if found then return goal.id; end if;
  else
    select * into goal from public.saving_goals g where g.id=(body->>'goal')::uuid
      and private.same_scope(v,fam,owner_id,g.visibility,g.family_id,g.owner_user_id) for update;
    if not found then raise exception 'Access denied' using errcode='42501'; end if;
    if goal.version is distinct from (body->>'version')::integer or goal.status<>'active'
      then raise exception 'Goal changed' using errcode='40001'; end if;
    savings:=goal.savings_account_id;
  end if;
  if op in ('create','edit') then
    if label is null or char_length(label) not between 1 and 64 or label ~ '[[:cntrl:]]'
      or symbol is null or symbol not in ('target','home','trip','car','study','gift')
      or (due is not null and (not isfinite(due) or due not between date '1000-01-01' and date '9999-12-31'))
      or body->>'target' is null or body->>'target' !~ '^[1-9][0-9]{0,18}$'
      then raise exception 'Invalid goal' using errcode='22023'; end if;
    target:=(body->>'target')::bigint;
    if fam is null then
      if responsible is distinct from actor then raise exception 'Access denied' using errcode='42501'; end if;
    else
      perform 1 from public.family_members where family_id=fam and user_id=responsible
        and status='active' and role in ('admin','member') for share;
      if not found then raise exception 'Access denied' using errcode='42501'; end if;
    end if;
    if op='create' then
      if body->>'account'='new' then
        savings:=private.manage_finance(v,fam,'account',null,label,'savings',gen_random_uuid());
      else
        select a.id into savings from public.finance_accounts a where a.id=(body->>'account')::uuid
          and a.kind='asset' and a.subtype='savings' and a.archived_at is null
          and private.same_scope(v,fam,owner_id,a.visibility,a.family_id,a.owner_user_id) for update;
        if not found then raise exception 'Access denied' using errcode='42501'; end if;
      end if;
      if exists(select 1 from public.saving_goals where savings_account_id=savings and status='active')
        then raise exception 'Account linked' using errcode='22023'; end if;
      insert into public.saving_goals(visibility,family_id,owner_user_id,name,icon,responsible_id,target_amount,target_date,savings_account_id,creation_key)
        values(v,fam,owner_id,label,symbol,responsible,target,due,savings,req) returning id into goal.id;
    else
      update public.saving_goals set name=label,icon=symbol,target_amount=target,target_date=due,
        responsible_id=responsible,version=version+1 where id=goal.id;
    end if;
    return goal.id;
  end if;
  if op in ('complete','archive') then
    select greatest(0,balance::numeric) into strict available from public.finance_balances where id=savings;
    if op='complete' and available<goal.target_amount then raise exception 'Goal not reached' using errcode='22023'; end if;
    update public.saving_goals set status=case when op='complete' then 'completed' else 'archived' end,
      closing_balance=available,closed_at=now(),version=version+1 where id=goal.id;
    return goal.id;
  end if;
  if body->>'amount' is null or body->>'amount' !~ '^[1-9][0-9]{0,18}$'
    then raise exception 'Invalid amount' using errcode='22023'; end if;
  amount:=(body->>'amount')::bigint;
  select a.id into other from public.finance_accounts a where a.kind='asset' and a.archived_at is null
    and a.id<>savings and a.id::text=case when body->>'account'='cash' then cash::text else body->>'account' end
    and private.same_scope(v,fam,owner_id,a.visibility,a.family_id,a.owner_user_id) for update;
  if not found then raise exception 'Access denied' using errcode='42501'; end if;
  src:=case when op='contribute' then other else savings end;
  dst:=case when op='contribute' then savings else other end;
  select balance::numeric into strict available from public.finance_balances where id=src;
  if available<amount then raise exception 'Insufficient funds' using errcode='22023'; end if;
  tx:=private.post_pair(v,fam,owner_id,'transfer',req,now(),
    case when op='contribute' then 'Пополнение цели · ' else 'Снятие с цели · ' end||goal.name,
    dst,src,amount,'goal_'||op);
  insert into public.finance_origins(transaction_id,source,source_id) values(tx,'goal',goal.id);
  insert into private.purchase_commands values(v,scope_id,req,actor,args,tx);
  update public.saving_goals set version=version+1 where id=goal.id;
  return tx;
end; $$;

create function public.save_goal(v text,scope_id uuid,req uuid,body jsonb)
returns uuid language sql security invoker set search_path='' as $$
  select private.save_goal(v,scope_id,req,body);
$$;
revoke all on function public.save_goal(text,uuid,uuid,jsonb),private.save_goal(text,uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.save_goal(text,uuid,uuid,jsonb),private.save_goal(text,uuid,uuid,jsonb) to authenticated;

create view public.goal_overview with(security_invoker=true) as
select g.id,g.visibility,g.family_id,g.owner_user_id,g.name,g.icon,g.responsible_id,
  g.target_amount::text as target,g.target_date as due,g.status,g.version,g.created_at,g.closed_at,
  g.savings_account_id as account_id,b.name as account_name,
  coalesce(g.closing_balance,greatest(0,b.balance::numeric))::text as saved,
  (now() at time zone private.budget_zone(g.visibility,coalesce(g.family_id,g.owner_user_id)))::date as today
from public.saving_goals g join public.finance_balances b on b.id=g.savings_account_id;
revoke all on public.goal_overview from public,anon,authenticated,service_role;
grant select on public.goal_overview to authenticated;
