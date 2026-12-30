-- Freeze shopping classification at posting time. Only trusted writers attach origins.
insert into public.finance_category_presets(code,name,type)
select id,name,'expense' from public.shopping_category_presets where id<>'other'
on conflict(code) do nothing;

create table public.finance_origins (
  transaction_id uuid primary key references public.finance_transactions(id),
  source text not null check(source in ('manual','shopping','recurring','debt','goal')),
  source_id uuid not null,
  category_code text references public.finance_category_presets(code),
  original_id uuid references public.finance_transactions(id),
  adjustment text check(adjustment in ('reverse','refund','replace')),
  check ((original_id is null)=(adjustment is null)),
  check (original_id is null or (source='manual' and original_id<>transaction_id))
);
create index finance_origin_source on public.finance_origins(source,source_id);
create index finance_origin_original on public.finance_origins(original_id);
create unique index finance_origin_once on public.finance_origins(original_id,adjustment)
  where adjustment in ('reverse','replace');
alter table public.finance_origins enable row level security;
revoke all on public.finance_origins from public,anon,authenticated,service_role;
grant select on public.finance_origins to authenticated;
create policy origin_read on public.finance_origins for select to authenticated using (
  exists(select 1 from public.finance_transactions t where t.id=transaction_id and t.status='posted'));
create trigger origin_immutable before update or delete on public.finance_origins
  for each row execute function private.prevent_financial_audit_change();

-- The earliest available classification for old purchases is the current item.
insert into public.finance_origins(transaction_id,source,source_id,category_code)
select e.financial_tx_id,'shopping',e.shopping_item_id,
  case when e.kind<>'settlement' then coalesce(c.code,'other_expense') end
from public.purchase_events e join public.shopping_items i on i.id=e.shopping_item_id
left join public.finance_category_presets c on c.code=i.preset_id and c.type='expense';

create function private.snapshot_purchase_origin() returns trigger language plpgsql set search_path='' as $$
declare code_at_purchase text;
begin
  if new.kind<>'settlement' then
    select o.category_code into code_at_purchase from public.purchase_events e
      join public.finance_origins o on o.transaction_id=e.financial_tx_id where e.id=new.related_event_id;
    if code_at_purchase is null then
      select coalesce(c.code,'other_expense') into strict code_at_purchase
        from public.shopping_items i left join public.finance_category_presets c
          on c.code=i.preset_id and c.type='expense' where i.id=new.shopping_item_id;
    end if;
  end if;
  insert into public.finance_origins(transaction_id,source,source_id,category_code)
    values(new.financial_tx_id,'shopping',new.shopping_item_id,code_at_purchase);
  return new;
end; $$;
revoke all on function private.snapshot_purchase_origin() from public,anon,authenticated,service_role;
create trigger purchase_origin after insert on public.purchase_events
  for each row execute function private.snapshot_purchase_origin();

-- ReverseTransaction: the counter-entry belongs to the original period. A real
-- refund belongs to its receipt date. A replacement commits with its reversal.
create function private.adjust_finance(v text,fam uuid,target uuid,mode text,reason_text text,
  request_key uuid,happened_at timestamptz,amount_uzs text,account_ref text,destination uuid,
  category_ref text,label text,comment_body text)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid(); owner_id uuid:=case when v='private' then auth.uid() end;
  original public.finance_transactions; prior private.purchase_commands; args jsonb;
  root_id uuid; inverse uuid; result_id uuid; amount bigint; returned numeric; asset uuid; equity uuid;
begin
  if target is null or request_key is null or mode is null or mode not in ('reverse','replace','refund')
    or reason_text is null or char_length(btrim(reason_text)) not between 1 and 300 or reason_text !~ '[^[:space:]]'
    then raise exception 'Invalid adjustment' using errcode='22023'; end if;
  if mode<>'reverse' then
    if happened_at is null or not isfinite(happened_at) or happened_at>now()+interval '5 minutes'
      or amount_uzs is null or amount_uzs !~ '^[1-9][0-9]{0,18}$'
      then raise exception 'Invalid adjustment' using errcode='22023'; end if;
    amount:=amount_uzs::bigint;
  end if;
  perform private.prepare_finance_scope(v,fam);
  args:=jsonb_build_array('adjust',target,mode,reason_text,extract(epoch from happened_at),amount,
    account_ref,destination,category_ref,label,comment_body);
  select * into prior from private.purchase_commands c where c.visibility=v
    and c.scope_id=coalesce(fam,owner_id) and c.request_id=request_key;
  if found then
    if prior.actor_id<>actor or prior.payload<>args then raise exception 'Request changed' using errcode='22023'; end if;
    if mode='replace' then
      select transaction_id into strict result_id from public.finance_origins where original_id=target and adjustment='replace';
      return result_id;
    end if;
    return prior.transaction_id;
  end if;
  select t.* into original from public.finance_transactions t where t.id=target and t.status='posted'
    and t.type in ('expense','income','opening','transfer')
    and private.same_scope(v,fam,owner_id,t.visibility,t.family_id,t.owner_user_id)
    and not exists(select 1 from public.finance_origins o where o.transaction_id=t.id and o.source<>'manual')
    for update;
  if not found then raise exception 'Access denied' using errcode='42501'; end if;
  root_id:=coalesce((select source_id from public.finance_origins where transaction_id=target),target);
  if exists(select 1 from public.finance_origins where original_id=target and adjustment='reverse')
    then raise exception 'Already adjusted' using errcode='22023'; end if;
  select coalesce(sum(p.amount_signed),0) into returned from public.finance_origins o
    join public.ledger_postings p on p.transaction_id=o.transaction_id
    where o.original_id=target and o.adjustment='refund' and p.amount_signed>0;
  if mode='refund' then
    if original.type<>'expense' or happened_at<original.occurred_at
      or returned+amount>(select sum(amount_signed) from public.ledger_postings
        where transaction_id=target and amount_signed>0)
      then raise exception 'Invalid refund' using errcode='22023'; end if;
  elsif returned>0 then raise exception 'Already adjusted' using errcode='22023';
  end if;
  insert into public.finance_transactions(visibility,family_id,owner_user_id,actor_user_id,type,request_id,occurred_at,description)
    values(v,fam,owner_id,actor,'reversal',request_key,
      case when mode='refund' then happened_at else original.occurred_at end,original.description)
    returning id into inverse;
  insert into public.ledger_postings(transaction_id,account_id,amount_signed)
    select inverse,account_id,case when mode='refund' then case when amount_signed>0 then -amount else amount end
      else -amount_signed end from public.ledger_postings where transaction_id=target;
  insert into public.financial_audit(transaction_id,actor_user_id,action,reason)
    values(inverse,actor,mode,btrim(reason_text));
  update public.finance_transactions set status='posted' where id=inverse;
  insert into public.finance_origins(transaction_id,source,source_id,original_id,adjustment)
    values(inverse,'manual',root_id,target,case when mode='refund' then 'refund' else 'reverse' end);
  result_id:=inverse;
  if mode='replace' then
    if original.type='opening' then
      select p.account_id into strict asset from public.ledger_postings p where p.transaction_id=target and p.amount_signed>0;
      select p.account_id into strict equity from public.ledger_postings p where p.transaction_id=target and p.amount_signed<0;
      if account_ref is distinct from asset::text then raise exception 'Invalid adjustment' using errcode='22023'; end if;
      result_id:=private.post_pair(v,fam,owner_id,'opening',gen_random_uuid(),happened_at,
        original.description,asset,equity,amount,'opening');
    else
      result_id:=private.post_manual_operation(v,fam,original.type,gen_random_uuid(),happened_at,
        amount_uzs,account_ref,destination,category_ref,label,comment_body);
    end if;
    insert into public.finance_origins(transaction_id,source,source_id,original_id,adjustment)
      values(result_id,'manual',root_id,target,'replace');
  end if;
  -- Validate the final balance, allowing a replacement income to cover existing spending.
  if exists(select 1 from public.finance_balances b where b.kind='asset' and b.balance::numeric<0
    and b.id in (select account_id from public.ledger_postings where transaction_id=target))
    then raise exception 'Insufficient funds' using errcode='22023'; end if;
  insert into private.purchase_commands values(v,coalesce(fam,owner_id),request_key,actor,args,inverse);
  return result_id;
end; $$;
create function public.adjust_finance(v text,fam uuid,target uuid,mode text,reason_text text,
  request_key uuid,happened_at timestamptz,amount_uzs text,account_ref text,destination uuid,
  category_ref text,label text,comment_body text)
returns uuid language sql security invoker set search_path='' as $$
  select private.adjust_finance(v,fam,target,mode,reason_text,request_key,happened_at,
    amount_uzs,account_ref,destination,category_ref,label,comment_body);
$$;
revoke all on function private.adjust_finance(text,uuid,uuid,text,text,uuid,timestamptz,text,text,uuid,text,text,text),
  public.adjust_finance(text,uuid,uuid,text,text,uuid,timestamptz,text,text,uuid,text,text,text)
  from public,anon,authenticated,service_role;
grant execute on function private.adjust_finance(text,uuid,uuid,text,text,uuid,timestamptz,text,text,uuid,text,text,text),
  public.adjust_finance(text,uuid,uuid,text,text,uuid,timestamptz,text,text,uuid,text,text,text) to authenticated;

-- One row per transaction, including the two sides of a transfer.
create or replace view public.finance_journal with(security_invoker=true) as
select f.id,f.visibility,f.family_id,f.owner_user_id,f.type,f.occurred_at,f.created_at,
  f.description,f.event_id,f.kind,f.quantity,f.unit,f.related_event_id,f.amount,
  f.account,f.account_id,f.deferred,(f.reversed or adjustments.voided) as reversed,f.settled,
  t.actor_user_id,coalesce(o.source,'manual') as source,e.shopping_item_id,
  coalesce(o.category_code,c.preset_code,c.id::text) as category_ref,coalesce(preset.name,c.name) as category_name,
  dst.id as destination_id,dst.name as destination_name,
  coalesce(notes.comments,'[]'::jsonb) as comments,
  concat_ws(' ',f.description,f.account,dst.name,c.name,preset.name,notes.words,audit.reason) as search_text,
  coalesce(o.source_id,f.id) as source_id,o.original_id,o.adjustment,audit.reason,
  orig.type as original_type,adjustments.refunded
from public.finance_activity f join public.finance_transactions t on t.id=f.id
left join public.purchase_events e on e.financial_tx_id=f.id
left join public.finance_origins o on o.transaction_id=f.id
left join public.finance_transactions orig on orig.id=o.original_id
left join public.finance_category_presets preset on preset.code=o.category_code
left join public.finance_categories c on c.id=case when t.type='reversal' then orig.category_id else t.category_id end
left join lateral (
  select a.reason from public.financial_audit a where a.transaction_id=f.id and a.reason is not null
  order by a.created_at,a.id limit 1
) audit on true
left join lateral (
  select coalesce(bool_or(r.adjustment='reverse'),false) as voided,
    coalesce(sum(p.amount_signed) filter(where r.adjustment='refund'),0)::text as refunded
  from public.finance_origins r join public.ledger_postings p on p.transaction_id=r.transaction_id
  where r.original_id=f.id and p.amount_signed>0
) adjustments on true
left join lateral (
  select a.id,a.name from public.ledger_postings p join public.finance_accounts a on a.id=p.account_id
  where p.transaction_id=f.id and p.amount_signed>0 and a.kind='asset'
    and (t.type='transfer' or (t.type='reversal' and orig.type='transfer')) limit 1
) dst on true
left join lateral (
  select jsonb_agg(jsonb_build_object('body',n.body,'author',n.author_id,'at',n.created_at) order by n.created_at,n.id) as comments,
    string_agg(n.body,' ') as words from public.finance_comments n where n.transaction_id=f.id
) notes on true;

-- Filter once under the caller's RLS policies, before aggregation and pagination.
-- Amounts cross the JSON boundary as decimal strings, even above JS safe integers.
create function public.finance_report(scope_name text,scope_id uuid,filters jsonb,
  page_start integer,page_size integer)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  zone text; lower_bound timestamptz; upper_bound timestamptz; report jsonb;
  selected_account uuid:=(filters->>'account')::uuid;
begin
  if scope_name='family' then
    select timezone into zone from public.families where id=scope_id;
  elsif scope_name='private' then
    select timezone into zone from public.profiles where user_id=scope_id and user_id=auth.uid();
  end if;
  zone:=coalesce(zone,'Asia/Tashkent');
  lower_bound:=(filters->>'from')::date::timestamp at time zone zone;
  upper_bound:=((filters->>'to')::date+1)::timestamp at time zone zone;
  with matched as materialized (
    select j.*,legs.income,legs.expense,legs.cash_flow
    from public.finance_journal j
    cross join lateral (
      select coalesce(-sum(p.amount_signed) filter(where a.kind='income'),0)::text as income,
        coalesce(sum(p.amount_signed) filter(where a.kind='expense'),0)::text as expense,
        coalesce(sum(p.amount_signed) filter(where a.kind='asset' and
          (selected_account is null or a.id=selected_account)),0)::text as cash_flow
      from public.ledger_postings p join public.finance_accounts a on a.id=p.account_id
      where p.transaction_id=j.id
    ) legs
    where j.visibility=scope_name and coalesce(j.family_id,j.owner_user_id)=scope_id
      and (lower_bound is null or j.occurred_at>=lower_bound)
      and (upper_bound is null or j.occurred_at<upper_bound)
      and (selected_account is null or j.account_id=selected_account or j.destination_id=selected_account)
      and (filters->>'type' is null or j.type=filters->>'type')
      and (filters->>'author' is null or j.actor_user_id=(filters->>'author')::uuid)
      and (filters->>'category' is null or j.category_ref=filters->>'category')
      and (filters->>'source' is null or j.source=filters->>'source')
      and (filters->>'origin' is null or j.source_id=(filters->>'origin')::uuid)
      and (filters->>'q' is null or strpos(lower(j.search_text),lower(filters->>'q'))>0)
  ), page_rows as (
    select * from matched order by occurred_at desc,created_at desc,id desc
      offset greatest(0,page_start) limit least(10000,greatest(0,page_size))
  )
  select jsonb_build_object(
    'timezone',zone,'count',count(*),
    'income',coalesce(sum(income::numeric),0)::text,
    'expense',coalesce(sum(expense::numeric),0)::text,
    'cash_flow',coalesce(sum(cash_flow::numeric),0)::text,
    'entries',coalesce((select jsonb_agg(to_jsonb(r)-array['family_id','owner_user_id','search_text','visibility']
        order by r.occurred_at desc,r.created_at desc,r.id desc) from page_rows r),'[]'::jsonb)
  ) into report from matched;
  return report;
end; $$;
revoke all on function public.finance_report(text,uuid,jsonb,integer,integer) from public,anon,authenticated,service_role;
grant execute on function public.finance_report(text,uuid,jsonb,integer,integer) to authenticated;
