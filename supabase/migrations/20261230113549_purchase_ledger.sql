-- Posting a purchase, its audit and the shopping projection is one database transaction.
create table public.purchase_events (
  id uuid primary key default gen_random_uuid(),
  shopping_item_id uuid not null references public.shopping_items(id) on delete restrict,
  financial_tx_id uuid not null unique references public.finance_transactions(id) on delete restrict,
  payment_account_id uuid not null references public.finance_accounts(id) on delete restrict,
  kind text not null check (kind in ('purchase','reversal','settlement')),
  related_event_id uuid references public.purchase_events(id) on delete restrict,
  qty numeric(12,3) not null check (qty > 0),
  unit text not null,
  actual_total bigint not null check (actual_total > 0),
  check (kind='purchase' or related_event_id is not null)
);
create index purchase_item_idx on public.purchase_events(shopping_item_id);
create index purchase_payment_idx on public.purchase_events(payment_account_id);
create unique index purchase_followup_idx on public.purchase_events(related_event_id,kind)
  where related_event_id is not null;
alter table public.purchase_events enable row level security;
revoke all on public.purchase_events from public,anon,authenticated,service_role;
grant select on public.purchase_events to authenticated;
create policy purchase_read on public.purchase_events for select to authenticated
  using (exists(select 1 from public.finance_transactions t where t.id=financial_tx_id and t.status='posted'));
create trigger purchase_event_immutable before update or delete on public.purchase_events
  for each row execute function private.prevent_financial_audit_change();

create table private.purchase_commands (
  visibility text not null,
  scope_id uuid not null,
  request_id uuid not null,
  actor_id uuid not null,
  payload jsonb not null,
  transaction_id uuid not null unique references public.finance_transactions(id),
  primary key(visibility,scope_id,request_id)
);
alter table private.purchase_commands enable row level security;
revoke all on private.purchase_commands from public,anon,authenticated,service_role;

create function private.check_purchase_event() returns trigger
language plpgsql set search_path='' as $$
begin
  if not exists (
    select 1 from public.shopping_items i
    join public.finance_transactions t on t.id=new.financial_tx_id
    join public.ledger_postings p on p.transaction_id=t.id and p.account_id=new.payment_account_id
    where i.id=new.shopping_item_id and t.status='posted' and new.unit=i.unit
      and private.same_scope(i.visibility,i.family_id,i.owner_user_id,t.visibility,t.family_id,t.owner_user_id)
      and p.amount_signed=case when new.kind='reversal' then new.actual_total else -new.actual_total end
      and t.type=case new.kind when 'purchase' then 'expense' when 'settlement' then 'transfer' else 'reversal' end
  ) or (new.related_event_id is not null and not exists (
    select 1 from public.purchase_events e where e.id=new.related_event_id
      and e.shopping_item_id=new.shopping_item_id and e.kind='purchase'
      and (new.kind='purchase' or (new.qty=e.qty and new.actual_total=e.actual_total))
  )) then raise exception 'Invalid purchase link' using errcode='23514'; end if;
  return new;
end; $$;
revoke all on function private.check_purchase_event() from public,anon,authenticated;
create trigger purchase_event_scope before insert on public.purchase_events
  for each row execute function private.check_purchase_event();

alter table public.shopping_items
  add column purchased_qty numeric(12,3) not null default 0 check(purchased_qty between 0 and planned_qty),
  add column remaining_qty numeric(12,3) generated always as (planned_qty-purchased_qty) stored;
-- Users can still edit plans directly. Only an existing, posted fact can change progress.
create function private.guard_purchase_progress() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_op='INSERT' then
    if new.purchased_qty<>0 then raise exception 'Invalid progress' using errcode='23514'; end if;
  else
    if new.id<>old.id or (old.purchased_qty>0 and new.unit<>old.unit)
       or (new.purchased_qty<>old.purchased_qty and new.purchased_qty<>(
         select coalesce(sum(case kind when 'purchase' then qty when 'reversal' then -qty else 0 end),0)
         from public.purchase_events where shopping_item_id=old.id
       )) then raise exception 'Invalid progress' using errcode='23514'; end if;
  end if;
  return new;
end; $$;
revoke all on function private.guard_purchase_progress() from public,anon,authenticated;
create trigger shopping_progress before insert or update on public.shopping_items
  for each row execute function private.guard_purchase_progress();

-- Internal helper. The caller owns the scope lock and has verified the actor and accounts.
create function private.post_pair(
  v text, fam uuid, owner_id uuid, tx_type text, req uuid, happened timestamptz,
  label text, debit uuid, credit uuid, amount bigint, audit_action text
) returns uuid language plpgsql set search_path='' as $$
declare tx uuid;
begin
  insert into public.finance_transactions(visibility,family_id,owner_user_id,actor_user_id,type,request_id,occurred_at,description)
    values(v,fam,owner_id,auth.uid(),tx_type,req,happened,label) returning id into tx;
  insert into public.ledger_postings(transaction_id,account_id,amount_signed)
    values(tx,debit,amount),(tx,credit,-amount);
  insert into public.financial_audit(transaction_id,actor_user_id,action) values(tx,auth.uid(),audit_action);
  update public.finance_transactions set status='posted' where id=tx;
  return tx;
end; $$;
revoke all on function private.post_pair(text,uuid,uuid,text,uuid,timestamptz,text,uuid,uuid,bigint,text)
  from public,anon,authenticated,service_role;

create function private.post_purchase_operation(
  target_visibility text, target_family uuid, request_key uuid, operation text, happened_at timestamptz,
  item_id uuid, expected_version integer, source_event uuid, quantity text, amount_uzs text, payment text
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid(); owner_id uuid; cash_id uuid; expense_id uuid; payable_id uuid;
  pay_id uuid; refund_id uuid; counterpart uuid; tx uuid; amount bigint; qty numeric;
  item public.shopping_items; original public.purchase_events; old_command private.purchase_commands;
  args jsonb; old_label text; delta numeric:=0; settled_id uuid;
begin
  if actor is null or target_visibility is null or target_visibility not in ('family','private')
     or (target_visibility='family')<>(target_family is not null)
    then raise exception 'Access denied' using errcode='42501'; end if;
  if target_visibility='private' then owner_id:=actor;
  else
    perform 1 from public.family_members where family_id=target_family and user_id=actor
      and status='active' and role in ('admin','member') for share;
    if not found or not private.has_family_capability(target_family,'finance.write')
      then raise exception 'Access denied' using errcode='42501'; end if;
  end if;
  if operation is null or operation not in ('opening','income','purchase','correct','return','settle')
    or request_key is null or happened_at is null or not isfinite(happened_at)
    or happened_at>now()+interval '5 minutes' or char_length(payment)>40
    or char_length(quantity)>14 or char_length(amount_uzs)>19
    then raise exception 'Invalid operation' using errcode='22023'; end if;

  -- Same transaction-scoped lock as the existing manual expense RPC.
  cash_id:=private.ensure_finance_accounts(target_visibility,target_family);
  args:=jsonb_build_array(operation,extract(epoch from happened_at),item_id,expected_version,source_event,quantity,amount_uzs,payment);
  select * into old_command from private.purchase_commands c where c.visibility=target_visibility
    and c.scope_id=coalesce(target_family,owner_id) and c.request_id=request_key;
  if found then
    if actor<>old_command.actor_id or args<>old_command.payload
      then raise exception 'Request changed' using errcode='22023'; end if;
    return old_command.transaction_id;
  end if;
  select id into expense_id from public.finance_accounts a where a.is_system and a.subtype='expense_nominal'
    and a.archived_at is null and private.same_scope(target_visibility,target_family,owner_id,a.visibility,a.family_id,a.owner_user_id);
  select id into payable_id from public.finance_accounts a where a.is_system and a.subtype='payable'
    and a.archived_at is null and private.same_scope(target_visibility,target_family,owner_id,a.visibility,a.family_id,a.owner_user_id);

  if operation not in ('settle','return') then
    if amount_uzs is null or amount_uzs !~ '^[1-9][0-9]{0,18}$'
      then raise exception 'Invalid amount' using errcode='22023'; end if;
    amount:=amount_uzs::bigint;
  end if;
  if operation in ('purchase','correct') then
    if quantity is null or quantity !~ '^[0-9]{1,9}([.][0-9]{1,3})?$' or quantity::numeric<=0
      then raise exception 'Invalid quantity' using errcode='22023'; end if;
    qty:=quantity::numeric;
  end if;
  if operation<>'return' then
    if payment='payable' and operation in ('purchase','correct') then pay_id:=payable_id;
    else
      select a.id into pay_id from public.finance_accounts a where a.kind='asset' and a.archived_at is null
        and a.id::text=case when payment='cash' then cash_id::text else payment end
        and private.same_scope(target_visibility,target_family,owner_id,a.visibility,a.family_id,a.owner_user_id)
        for update;
    end if;
    if pay_id is null then raise exception 'Account unavailable' using errcode='42501'; end if;
  end if;

  if operation in ('opening','income') then
    if operation='opening' and exists (
      select 1 from public.ledger_postings p join public.finance_transactions t on t.id=p.transaction_id
      where p.account_id=pay_id and t.status='posted'
    ) then raise exception 'Account already in use' using errcode='22023'; end if;
    select a.id into counterpart from public.finance_accounts a where a.is_system and a.archived_at is null
      and a.subtype=case operation when 'opening' then 'opening' else 'income_nominal' end
      and private.same_scope(target_visibility,target_family,owner_id,a.visibility,a.family_id,a.owner_user_id);
    tx:=private.post_pair(target_visibility,target_family,owner_id,operation,request_key,happened_at,
      case operation when 'opening' then 'Начальный остаток' else 'Пополнение' end,pay_id,counterpart,amount,operation);
  else
    if operation<>'purchase' then
      select e.* into original from public.purchase_events e join public.finance_transactions t on t.id=e.financial_tx_id
        where e.id=source_event and e.kind='purchase'
        and private.same_scope(target_visibility,target_family,owner_id,t.visibility,t.family_id,t.owner_user_id);
      if not found then raise exception 'Access denied' using errcode='42501'; end if;
      if exists(select 1 from public.purchase_events where related_event_id=original.id and kind='reversal')
        then raise exception 'Already reversed' using errcode='22023'; end if;
      select e.payment_account_id into settled_id from public.purchase_events e
        where e.related_event_id=original.id and e.kind='settlement';
      select description into old_label from public.finance_transactions where id=original.financial_tx_id;
    end if;
    select i.* into item from public.shopping_items i
      where i.id=case when operation='purchase' then item_id else original.shopping_item_id end
      and private.same_scope(target_visibility,target_family,owner_id,i.visibility,i.family_id,i.owner_user_id)
      for update;
    if not found then raise exception 'Access denied' using errcode='42501'; end if;
    if operation='purchase' and (item.deleted_at is not null or item.version is distinct from expected_version)
      then raise exception 'Item changed' using errcode='22023'; end if;
    if operation in ('correct','return') then
      refund_id:=coalesce(settled_id,original.payment_account_id);
      tx:=private.post_pair(target_visibility,target_family,owner_id,'reversal',
        case when operation='correct' then gen_random_uuid() else request_key end,
        happened_at,old_label,refund_id,expense_id,original.actual_total,operation);
      insert into public.purchase_events(shopping_item_id,financial_tx_id,payment_account_id,kind,related_event_id,qty,unit,actual_total)
        values(item.id,tx,refund_id,'reversal',original.id,original.qty,original.unit,original.actual_total);
      delta:=-original.qty;
    end if;
    if operation='settle' then
      if original.payment_account_id is distinct from payable_id or settled_id is not null
        then raise exception 'No outstanding debt' using errcode='22023'; end if;
      amount:=original.actual_total;
    end if;
    if operation<>'return' and pay_id is distinct from payable_id and amount>(
      select coalesce(sum(p.amount_signed),0) from public.ledger_postings p
        join public.finance_transactions t on t.id=p.transaction_id where t.status='posted' and p.account_id=pay_id
    ) then raise exception 'Insufficient funds' using errcode='22023'; end if;
    if operation='settle' then
      tx:=private.post_pair(target_visibility,target_family,owner_id,'transfer',request_key,happened_at,
        old_label,payable_id,pay_id,amount,'settle');
      insert into public.purchase_events(shopping_item_id,financial_tx_id,payment_account_id,kind,related_event_id,qty,unit,actual_total)
        values(item.id,tx,pay_id,'settlement',original.id,original.qty,original.unit,amount);
    else
      if operation in ('purchase','correct') then
        delta:=delta+qty;
        if item.purchased_qty+delta>item.planned_qty then raise exception 'Quantity exceeds plan' using errcode='22023'; end if;
        tx:=private.post_pair(target_visibility,target_family,owner_id,'expense',request_key,happened_at,
          coalesce(old_label,item.title),expense_id,pay_id,amount,operation);
        insert into public.purchase_events(shopping_item_id,financial_tx_id,payment_account_id,kind,related_event_id,qty,unit,actual_total)
          values(item.id,tx,pay_id,'purchase',original.id,qty,item.unit,amount);
      end if;
      update public.shopping_items i set purchased_qty=i.purchased_qty+delta, version=i.version+1,
        assigned_to=case when exists(select 1 from public.family_members m where m.id=i.assigned_to and m.status='active')
          then i.assigned_to end
        where i.id=item.id;
    end if;
  end if;
  insert into private.purchase_commands values(target_visibility,coalesce(target_family,owner_id),request_key,actor,args,tx);
  return tx;
end; $$;

create function public.post_purchase_operation(
  target_visibility text, target_family uuid, request_key uuid, operation text, happened_at timestamptz,
  item_id uuid default null, expected_version integer default null, source_event uuid default null,
  quantity text default null, amount_uzs text default null, payment text default 'cash'
) returns uuid language sql security invoker set search_path='' as $$
  select private.post_purchase_operation(target_visibility,target_family,request_key,operation,happened_at,
    item_id,expected_version,source_event,quantity,amount_uzs,payment);
$$;
revoke all on function private.post_purchase_operation(text,uuid,uuid,text,timestamptz,uuid,integer,uuid,text,text,text),
  public.post_purchase_operation(text,uuid,uuid,text,timestamptz,uuid,integer,uuid,text,text,text) from public,anon,authenticated;
grant execute on function private.post_purchase_operation(text,uuid,uuid,text,timestamptz,uuid,integer,uuid,text,text,text),
  public.post_purchase_operation(text,uuid,uuid,text,timestamptz,uuid,integer,uuid,text,text,text) to authenticated;

-- Compute balances from the complete journal, not a paginated list of events. Send sums as strings.
create view public.finance_balances with (security_invoker=true) as
select a.id,a.visibility,a.family_id,a.owner_user_id,a.name,a.kind,a.subtype,a.archived_at,
  (coalesce(sum(p.amount_signed) filter(where t.status='posted'),0)
     * case when a.kind in ('income','liability') then -1 else 1 end)::text as balance,
  count(t.id) filter(where t.status='posted')>0 as used
from public.finance_accounts a
left join public.ledger_postings p on p.account_id=a.id
left join public.finance_transactions t on t.id=p.transaction_id
group by a.id;

create view public.finance_activity with (security_invoker=true) as
select t.id,t.visibility,t.family_id,t.owner_user_id,t.type,t.occurred_at,t.created_at,t.description,
  e.id as event_id,e.kind,e.qty::text as quantity,e.unit,e.related_event_id,
  coalesce(e.actual_total::text,(
    select sum(p.amount_signed)::text from public.ledger_postings p where p.transaction_id=t.id and p.amount_signed>0
  )) as amount,
  a.name as account,a.id as account_id,a.subtype='payable' as deferred,
  exists(select 1 from public.purchase_events r where r.related_event_id=e.id and r.kind='reversal') as reversed,
  exists(select 1 from public.purchase_events s where s.related_event_id=e.id and s.kind='settlement') as settled
from public.finance_transactions t
left join public.purchase_events e on e.financial_tx_id=t.id
left join public.finance_accounts a on a.id=coalesce(e.payment_account_id,(
  select p.account_id from public.ledger_postings p join public.finance_accounts b on b.id=p.account_id
    where p.transaction_id=t.id and b.kind='asset' order by p.amount_signed limit 1
))
where t.status='posted';
revoke all on public.finance_balances,public.finance_activity from public,anon,authenticated;
grant select on public.finance_balances,public.finance_activity to authenticated;
