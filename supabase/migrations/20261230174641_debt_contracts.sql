-- Receivables are claims, never selectable as cash. Debt movements have their own journal type.
alter table public.finance_accounts drop constraint finance_accounts_kind_check,
  add constraint finance_accounts_kind_check check(kind in ('asset','liability','equity','income','expense','receivable'));
alter table public.finance_transactions drop constraint finance_transactions_type_check,
  add constraint finance_transactions_type_check check(type in ('opening','income','expense','transfer','reversal','debt'));
insert into public.finance_category_presets values
  ('debt_cost','Проценты и комиссии','expense'),('debt_interest','Проценты по выданным займам','income');

create table public.debts (
  id uuid primary key default gen_random_uuid(),
  visibility text not null,
  family_id uuid references public.families,
  owner_user_id uuid references auth.users,
  counterparty text not null check(char_length(trim(counterparty)) between 1 and 80),
  direction text not null check(direction in ('payable','receivable')),
  kind text not null check(kind in ('balance','loan','installment','purchase')),
  principal_amount bigint not null check(principal_amount>0),
  ledger_account_id uuid not null unique references public.finance_accounts,
  opening_tx uuid not null unique references public.finance_transactions,
  purchase_event_id uuid unique references public.purchase_events,
  started_on date not null,
  check(private.scope_is_valid(visibility,family_id,owner_user_id)),
  check((kind='purchase')=(purchase_event_id is not null)),
  check(kind not in ('purchase','installment') or direction='payable')
);
create index debts_family on public.debts(family_id);
create index debts_owner on public.debts(owner_user_id);

create table public.debt_schedule (
  id uuid primary key default gen_random_uuid(),
  debt_id uuid not null references public.debts,
  due_on date not null,
  principal_due bigint not null check(principal_due>0),
  interest_due bigint not null check(interest_due>=0),
  fee_due bigint not null check(fee_due>=0),
  unique(debt_id,due_on)
);
create table public.debt_payment_allocations (
  schedule_id uuid not null references public.debt_schedule,
  financial_tx_id uuid not null references public.finance_transactions,
  principal_paid bigint not null check(principal_paid>=0),
  interest_paid bigint not null check(interest_paid>=0),
  fee_paid bigint not null check(fee_paid>=0),
  primary key(schedule_id,financial_tx_id),
  check(principal_paid+interest_paid+fee_paid>0)
);
create index debt_payments_tx on public.debt_payment_allocations(financial_tx_id);

alter table public.debts enable row level security;
alter table public.debt_schedule enable row level security;
alter table public.debt_payment_allocations enable row level security;
revoke all on public.debts,public.debt_schedule,public.debt_payment_allocations from public,anon,authenticated,service_role;
grant select on public.debts,public.debt_schedule,public.debt_payment_allocations to authenticated;
create policy debts_read on public.debts for select to authenticated using(
  private.can_read_finance(visibility,family_id,owner_user_id) and
  exists(select 1 from public.family_members m where m.user_id=(select auth.uid())
    and m.status='active' and m.role in ('admin','member')));
create policy debt_schedule_read on public.debt_schedule for select to authenticated
  using(exists(select 1 from public.debts d where d.id=debt_id));
create policy debt_allocations_read on public.debt_payment_allocations for select to authenticated
  using(exists(select 1 from public.debt_schedule s where s.id=schedule_id));

-- Once converted, only the contract can settle the payable. The scope lock is
-- shared with post_purchase_operation, including retries racing a conversion.
create function private.guard_converted_purchase() returns trigger language plpgsql set search_path='' as $$
begin
  if new.related_event_id is not null and exists(select 1 from public.debts d where d.purchase_event_id=new.related_event_id)
    then raise exception 'Purchase financed' using errcode='22023'; end if;
  return new;
end; $$;
revoke all on function private.guard_converted_purchase() from public,anon,authenticated,service_role;
create trigger debt_purchase_guard before insert on public.purchase_events
  for each row execute function private.guard_converted_purchase();

-- Stable source_id for the calendar. Each installment is projected once,
-- including after several partial payments. Amounts remain exact in SQL.
create view public.debt_installments with(security_invoker=true) as
select s.id as source_id,s.debt_id,s.due_on,s.principal_due,s.interest_due,s.fee_due,
  s.principal_due-coalesce(sum(a.principal_paid),0) as principal_left,
  s.interest_due-coalesce(sum(a.interest_paid),0) as interest_left,
  s.fee_due-coalesce(sum(a.fee_paid),0) as fee_left
from public.debt_schedule s left join public.debt_payment_allocations a on a.schedule_id=s.id
group by s.id;
revoke all on public.debt_installments from public,anon,authenticated,service_role;
grant select on public.debt_installments to authenticated;

create function private.debt_amount(val text) returns bigint language plpgsql immutable set search_path='' as $$
begin
  if val is null or val !~ '^(0|[1-9][0-9]{0,18})$' then raise exception 'Invalid amount' using errcode='22023'; end if;
  return val::bigint;
end; $$;
revoke all on function private.debt_amount(text) from public,anon,authenticated,service_role;

-- Split integer totals across calendar months without losing the remainder.
create function private.open_debt(v text,fam uuid,owner_id uuid,req uuid,body jsonb,
  paid_on date,posted_at timestamptz,cash uuid) returns uuid language plpgsql set search_path='' as $$
declare
  party text:=btrim(body->>'party'); purpose text:=body->>'kind'; side text:=body->>'direction';
  principal bigint:=private.debt_amount(body->>'principal'); interest bigint:=private.debt_amount(body->>'interest');
  fee bigint:=private.debt_amount(body->>'fee'); first_due date:=(body->>'due')::date;
  n integer:=(body->>'count')::integer; purchase uuid:=(body->>'purchase')::uuid;
  counter uuid:=cash; ledger uuid; contract uuid; tx uuid; actual bigint; label text;
begin
  if side is null or side not in ('payable','receivable') or purpose is null or purpose not in ('loan','installment','balance','purchase')
    or (purpose in ('purchase','installment') and side<>'payable') or (purpose='purchase')<>(purchase is not null)
    or party is null or char_length(party) not between 1 and 80 or party ~ '[[:cntrl:]]'
    or principal=0 or n is null or n not between 1 and 360 or n>principal or first_due is null
    or not isfinite(first_due) or first_due<paid_on or first_due>date '9900-01-01'
    or principal::numeric+interest+fee>9223372036854775807
    then raise exception 'Invalid contract' using errcode='22023'; end if;
  if purpose='purchase' then
    select e.payment_account_id,e.actual_total into counter,actual from public.purchase_events e
      join public.finance_transactions t on t.id=e.financial_tx_id
      join public.finance_accounts a on a.id=e.payment_account_id
      where e.id=purchase and e.kind='purchase' and a.subtype='payable' and t.status='posted'
        and t.occurred_at<=posted_at and private.same_scope(v,fam,owner_id,t.visibility,t.family_id,t.owner_user_id)
        and not exists(select 1 from public.purchase_events r where r.related_event_id=e.id)
        and not exists(select 1 from public.debts d where d.purchase_event_id=e.id);
    if not found or principal<>actual then raise exception 'Purchase unavailable' using errcode='22023'; end if;
    label:='Покупка в рассрочку';
  elsif purpose in ('balance','installment') then
    select id into strict counter from public.finance_accounts a where a.is_system and a.subtype='opening'
      and private.same_scope(v,fam,owner_id,a.visibility,a.family_id,a.owner_user_id);
    label:=case when purpose='balance' then 'Начальный долг' else 'Рассрочка' end;
  else
    if side='receivable' and principal>(select balance::numeric from public.finance_balances where id=cash)
      then raise exception 'Insufficient funds' using errcode='22023'; end if;
    label:=case when side='payable' then 'Получен заём' else 'Выдан заём' end;
  end if;
  insert into public.finance_accounts(visibility,family_id,owner_user_id,name,kind,subtype)
    values(v,fam,owner_id,'Долг · '||party,case when side='payable' then 'liability' else 'receivable' end,'contract')
    returning id into ledger;
  tx:=private.post_pair(v,fam,owner_id,'debt',req,posted_at,label||' · '||party,
    case when side='payable' then counter else ledger end,
    case when side='payable' then ledger else counter end,principal,'debt_open');
  insert into public.debts(visibility,family_id,owner_user_id,counterparty,direction,kind,principal_amount,ledger_account_id,opening_tx,purchase_event_id,started_on)
    values(v,fam,owner_id,party,side,purpose,principal,ledger,tx,purchase,paid_on) returning id into contract;
  insert into public.finance_origins(transaction_id,source,source_id) values(tx,'debt',contract);
  insert into public.debt_schedule(debt_id,due_on,principal_due,interest_due,fee_due)
    select contract,(first_due+make_interval(months=>i-1))::date,
      div(principal::numeric*i,n)-div(principal::numeric*(i-1),n),
      div(interest::numeric*i,n)-div(interest::numeric*(i-1),n),
      div(fee::numeric*i,n)-div(fee::numeric*(i-1),n)
    from generate_series(1,n) i;
  return tx;
end; $$;
revoke all on function private.open_debt(text,uuid,uuid,uuid,jsonb,date,timestamptz,uuid) from public,anon,authenticated,service_role;
create function private.pay_debt(v text,fam uuid,owner_id uuid,req uuid,body jsonb,
  paid_on date,posted_at timestamptz,cash uuid) returns uuid language plpgsql set search_path='' as $$
declare
  d public.debts; tx uuid; nominal uuid; outgoing boolean; line record;
  principal bigint:=private.debt_amount(body->>'principal'); interest bigint:=private.debt_amount(body->>'interest');
  fee bigint:=private.debt_amount(body->>'fee'); total bigint:=principal+interest+fee;
  p bigint; i bigint; f bigint; expected integer:=(body->>'version')::integer;
begin
  select * into d from public.debts where id=(body->>'debt')::uuid
    and private.same_scope(v,fam,owner_id,visibility,family_id,owner_user_id) for update;
  if not found then raise exception 'Access denied' using errcode='42501'; end if;
  if expected is distinct from (select count(*) from public.finance_origins where source='debt' and source_id=d.id)
    then raise exception 'Debt changed' using errcode='40001'; end if;
  if total<=0 or paid_on<d.started_on then raise exception 'Invalid payment' using errcode='22023'; end if;
  outgoing:=d.direction='payable';
  if outgoing and total>(select balance::numeric from public.finance_balances where id=cash)
    then raise exception 'Insufficient funds' using errcode='22023'; end if;
  select id into strict nominal from public.finance_accounts a where a.is_system
    and a.subtype=case when outgoing then 'expense_nominal' else 'income_nominal' end
    and private.same_scope(v,fam,owner_id,a.visibility,a.family_id,a.owner_user_id);
  insert into public.finance_transactions(visibility,family_id,owner_user_id,actor_user_id,type,request_id,occurred_at,description)
    values(v,fam,owner_id,auth.uid(),'debt',req,posted_at,
      case when outgoing then 'Взнос · ' else 'Получен платёж · ' end||d.counterparty) returning id into tx;
  insert into public.ledger_postings(transaction_id,account_id,amount_signed)
    select tx,acct,case when outgoing then value else -value end
    from (values(cash,-total),(d.ledger_account_id,principal),(nominal,interest),(nominal,fee)) legs(acct,value)
    where value<>0;
  insert into public.finance_origins(transaction_id,source,source_id,category_code)
    values(tx,'debt',d.id,case when interest+fee>0 then case when outgoing then 'debt_cost' else 'debt_interest' end end);
  -- Each component goes to its earliest unpaid date. Excess rolls back every leg.
  for line in select * from public.debt_installments where debt_id=d.id order by due_on loop
    p:=least(principal,line.principal_left); i:=least(interest,line.interest_left); f:=least(fee,line.fee_left);
    if p+i+f>0 then
      insert into public.debt_payment_allocations values(line.source_id,tx,p,i,f);
      principal:=principal-p; interest:=interest-i; fee:=fee-f;
    end if;
    exit when principal+interest+fee=0;
  end loop;
  if principal+interest+fee<>0 then raise exception 'Excess payment' using errcode='22023'; end if;
  insert into public.financial_audit(transaction_id,actor_user_id,action) values(tx,auth.uid(),'debt_payment');
  update public.finance_transactions set status='posted' where id=tx;
  return tx;
end; $$;
revoke all on function private.pay_debt(text,uuid,uuid,uuid,jsonb,date,timestamptz,uuid) from public,anon,authenticated,service_role;

create function private.record_debt(v text,scope_id uuid,req uuid,body jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid(); fam uuid:=case when v='family' then scope_id end;
  owner_id uuid:=case when v='private' then actor end;
  paid_on date:=(body->>'date')::date; zone text; posted_at timestamptz; args jsonb:=jsonb_build_array('debt',body);
  prior private.purchase_commands; cash uuid; tx uuid;
begin
  if actor is null or scope_id is null or (v='private' and scope_id<>actor)
    then raise exception 'Access denied' using errcode='42501'; end if;
  perform 1 from public.family_members m where m.user_id=actor and m.status='active'
    and m.role in ('admin','member') and (fam is null or m.family_id=fam) for share;
  if not found then raise exception 'Access denied' using errcode='42501'; end if;
  cash:=private.prepare_finance_scope(v,fam);
  select * into prior from private.purchase_commands c where c.visibility=v
    and c.scope_id=coalesce(fam,owner_id) and c.request_id=req;
  if found then
    if prior.actor_id<>actor or prior.payload<>args then raise exception 'Request changed' using errcode='22023'; end if;
    return prior.transaction_id;
  end if;
  zone:=private.budget_zone(v,scope_id);
  if req is null or paid_on is null or paid_on<date '1000-01-01' or paid_on>(now() at time zone zone)::date
    or jsonb_typeof(body)<>'object' or octet_length(body::text)>3000
    then raise exception 'Invalid date' using errcode='22023'; end if;
  posted_at:=case when paid_on=(now() at time zone zone)::date then now()
    else ((paid_on+1)::timestamp at time zone zone)-interval '1 microsecond' end;
  if body->>'debt' is not null or body->>'kind'='loan' then
    select a.id into cash from public.finance_accounts a where a.kind='asset' and a.archived_at is null
      and a.id::text=case when body->>'account'='cash' then cash::text else body->>'account' end
      and private.same_scope(v,fam,owner_id,a.visibility,a.family_id,a.owner_user_id) for update;
    if not found then raise exception 'Access denied' using errcode='42501'; end if;
  end if;
  if body->>'debt' is null then
    tx:=private.open_debt(v,fam,owner_id,req,body,paid_on,posted_at,cash);
  else
    tx:=private.pay_debt(v,fam,owner_id,req,body,paid_on,posted_at,cash);
  end if;
  insert into private.purchase_commands values(v,scope_id,req,actor,args,tx);
  return tx;
end; $$;
create function public.record_debt(v text,scope_id uuid,req uuid,body jsonb)
returns uuid language sql security invoker set search_path='' as $$
  select private.record_debt(v,scope_id,req,body);
$$;
revoke all on function private.record_debt(text,uuid,uuid,jsonb),public.record_debt(text,uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function private.record_debt(text,uuid,uuid,jsonb),public.record_debt(text,uuid,uuid,jsonb) to authenticated;

create function public.debt_book(v text,scope_id uuid,full_details boolean default false)
returns jsonb language sql stable security invoker set search_path='' as $$
  with contracts as materialized (
    select d.*,b.balance from public.debts d join public.finance_balances b on b.id=d.ledger_account_id
    where d.visibility=v and coalesce(d.family_id,d.owner_user_id)=scope_id
  ), payments as (
    select s.debt_id,t.id,t.occurred_at,t.created_at,sum(a.principal_paid)::text principal,
      sum(a.interest_paid)::text interest,sum(a.fee_paid)::text fee
    from public.debt_payment_allocations a join public.debt_schedule s on s.id=a.schedule_id
    join contracts d on d.id=s.debt_id join public.finance_transactions t on t.id=a.financial_tx_id
    where t.status='posted' group by s.debt_id,t.id
  )
  select jsonb_build_object(
    'today',to_char(now() at time zone private.budget_zone(v,scope_id),'YYYY-MM-DD'),
    'contracts',coalesce((select jsonb_agg(jsonb_build_object(
      'id',d.id,'party',d.counterparty,'kind',d.kind,'direction',d.direction,'purchase',d.purchase_event_id,
      'principal',d.principal_amount::text,'balance',d.balance,'started',d.started_on,
      'schedule',(select jsonb_agg(jsonb_build_object('id',s.source_id,'due',s.due_on,
        'principal',s.principal_left::text,'interest',s.interest_left::text,'fee',s.fee_left::text,
        'planned',(s.principal_due+s.interest_due+s.fee_due)::text,
        'scheduled',jsonb_build_object('principal',s.principal_due::text,'interest',s.interest_due::text,'fee',s.fee_due::text)) order by s.due_on)
        from public.debt_installments s where s.debt_id=d.id),
      'payments',case when full_details then coalesce((select jsonb_agg(jsonb_build_object(
        'id',p.id,'date',to_char(p.occurred_at at time zone private.budget_zone(v,scope_id),'YYYY-MM-DD'),
        'principal',p.principal,'interest',p.interest,'fee',p.fee) order by p.occurred_at desc,p.created_at desc)
        from payments p where p.debt_id=d.id),'[]'::jsonb) else '[]'::jsonb end
    ) order by d.started_on desc,d.id) from contracts d),'[]'::jsonb),
    'purchases',case when full_details then coalesce((select jsonb_agg(jsonb_build_object(
      'id',a.event_id,'title',a.description,'amount',a.amount) order by a.occurred_at desc)
      from public.finance_activity a where a.visibility=v and coalesce(a.family_id,a.owner_user_id)=scope_id
        and a.kind='purchase' and a.deferred and not a.settled and not a.reversed
        and not exists(select 1 from contracts d where d.purchase_event_id=a.event_id)),'[]'::jsonb)
      else '[]'::jsonb end
  );
$$;
revoke all on function public.debt_book(text,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.debt_book(text,uuid,boolean) to authenticated;
