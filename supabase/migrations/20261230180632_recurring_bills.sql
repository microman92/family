-- A schedule is not a ledger entry. Every date has its own scope-checked facts.
create table public.recurring_bills (
  id uuid primary key default gen_random_uuid(),
  visibility text not null, family_id uuid references public.families,
  owner_user_id uuid references auth.users,
  title text not null check(char_length(btrim(title)) between 1 and 80),
  expected_amount bigint check(expected_amount>0),
  category_ref text not null,
  account_id uuid not null references public.finance_accounts,
  responsible_id uuid not null references auth.users,
  starts_on date not null, ends_on date check(ends_on>=starts_on),
  rrule text not null check(char_length(rrule) between 10 and 250),
  timezone text not null, remind_days integer check(remind_days between 0 and 30),
  version integer not null default 1, creation_key uuid not null,
  check(private.scope_is_valid(visibility,family_id,owner_user_id)),
  unique nulls not distinct (visibility,family_id,owner_user_id,creation_key)
);
create index bills_family on public.recurring_bills(family_id);
create index bills_owner on public.recurring_bills(owner_user_id);
create index bills_account on public.recurring_bills(account_id);
create index bills_responsible on public.recurring_bills(responsible_id);

create table public.bill_occurrences (
  id uuid primary key default gen_random_uuid(),
  bill_id uuid not null references public.recurring_bills,
  due_at timestamptz not null,
  due_on date not null,
  title text not null, expected_amount bigint check(expected_amount>0),
  category_ref text not null, account_id uuid not null references public.finance_accounts,
  responsible_id uuid not null references auth.users,
  remind_days integer,
  paid_amount bigint not null default 0 check(paid_amount>=0),
  status text not null default 'pending' check(status in ('pending','partial','paid','skipped')),
  version integer not null default 1,
  unique(bill_id,due_at)
);
create index bill_due on public.bill_occurrences(due_on) where status in ('pending','partial');
create index bill_account on public.bill_occurrences(account_id);
create index bill_recipient on public.bill_occurrences(responsible_id);

create table public.bill_events (
  occurrence_id uuid not null references public.bill_occurrences,
  version integer not null, actor_id uuid not null references auth.users,
  request_key uuid not null, details jsonb not null,
  financial_tx_id uuid unique references public.finance_transactions,
  created_at timestamptz not null default clock_timestamp(),
  primary key(occurrence_id,version),unique(actor_id,request_key)
);
create trigger bill_history_immutable before update or delete on public.bill_events
  for each row execute function private.prevent_financial_audit_change();

-- The unique calendar occurrence is also the in-app reminder identity.
create table public.bill_reminders (
  occurrence_id uuid primary key references public.bill_occurrences on delete cascade,
  recipient_id uuid not null references auth.users, visible_from timestamptz not null
);
create index bill_inbox on public.bill_reminders(recipient_id,visible_from);

create table private.bill_jobs (
  bill_id uuid primary key references public.recurring_bills on delete cascade,
  from_day date not null, run_at timestamptz not null default now(),
  lease uuid
);
create index bill_jobs_due on private.bill_jobs(run_at);
alter table private.bill_jobs enable row level security;
revoke all on private.bill_jobs from public,anon,authenticated,service_role;
alter table public.recurring_bills enable row level security;
alter table public.bill_occurrences enable row level security;
alter table public.bill_events enable row level security;
alter table public.bill_reminders enable row level security;
revoke all on public.recurring_bills,public.bill_occurrences,public.bill_events,public.bill_reminders
  from public,anon,authenticated,service_role;
grant select on public.recurring_bills,public.bill_occurrences,public.bill_events,public.bill_reminders to authenticated;
create policy bill_read on public.recurring_bills for select to authenticated using(
  private.can_read_finance(visibility,family_id,owner_user_id)
  and exists(select 1 from public.family_members where user_id=(select auth.uid()) and status='active' and role in ('admin','member')));
create policy occurrence_read on public.bill_occurrences for select to authenticated
  using(exists(select 1 from public.recurring_bills b where b.id=bill_id));
create policy bill_events_read on public.bill_events for select to authenticated
  using(exists(select 1 from public.bill_occurrences o where o.id=occurrence_id));
create policy bill_reminders_read on public.bill_reminders for select to authenticated
  using(recipient_id=(select auth.uid()) and visible_from<=now()
    and exists(select 1 from public.bill_occurrences o where o.id=occurrence_id and o.status in ('pending','partial')));

create function private.sync_bill_reminder() returns trigger language plpgsql set search_path='' as $$
begin
  if new.remind_days is null or new.status in ('paid','skipped') then
    delete from public.bill_reminders where occurrence_id=new.id;
  else
    insert into public.bill_reminders(occurrence_id,recipient_id,visible_from)
      select new.id,new.responsible_id,(new.due_on-new.remind_days)::timestamp at time zone b.timezone
      from public.recurring_bills b where b.id=new.bill_id
      on conflict(occurrence_id) do update set recipient_id=excluded.recipient_id,visible_from=excluded.visible_from;
  end if;
  return new;
end; $$;
revoke all on function private.sync_bill_reminder() from public,anon,authenticated,service_role;
create trigger bill_reminder after insert or update on public.bill_occurrences
  for each row execute function private.sync_bill_reminder();

-- The worker receives only dates, rules and a short-lived claim, never amounts or account names.
create function private.claim_bill_jobs(only_bill uuid) returns jsonb language sql security definer set search_path='' as $$
  with ready as (
    select j.bill_id from private.bill_jobs j
    where j.run_at<=now() and (only_bill is null or j.bill_id=only_bill)
    order by j.run_at,j.bill_id limit 50 for update skip locked
  ), claimed as (
    update private.bill_jobs j set lease=gen_random_uuid(),run_at=now()+interval '5 minutes'
    from ready r where r.bill_id=j.bill_id returning j.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',b.id,'lease',j.lease,'start',b.starts_on,'rule',b.rrule,
    'first',greatest(j.from_day,b.starts_on),'last',least(b.ends_on,(now() at time zone b.timezone)::date+60,j.from_day+425))),
    '[]'::jsonb) from claimed j join public.recurring_bills b on b.id=j.bill_id;
$$;
create function public.claim_bill_jobs(only_bill uuid)
returns jsonb language sql security invoker set search_path='' as $$ select private.claim_bill_jobs(only_bill); $$;

create function private.finish_bill_job(template uuid,token uuid,through_day date,days date[])
returns integer language plpgsql security definer set search_path='' as $$
declare
  job private.bill_jobs; bill public.recurring_bills; horizon date; inserted integer;
begin
  select * into bill from public.recurring_bills where id=template for share;
  select * into job from private.bill_jobs where bill_id=template and lease=token for update;
  if not found then return 0; end if;
  horizon:=(now() at time zone bill.timezone)::date+60;
  if through_day is null or through_day>least(bill.ends_on,horizon,job.from_day+425)
    or days is null or cardinality(days)>426 or exists(select 1 from unnest(days) d
      where d is null or d<greatest(job.from_day,bill.starts_on) or d>through_day)
    then raise exception 'Invalid window' using errcode='22023'; end if;
  insert into public.bill_occurrences(bill_id,due_at,due_on,title,expected_amount,category_ref,account_id,responsible_id,remind_days)
    select template,d::timestamp at time zone bill.timezone,d,bill.title,bill.expected_amount,
      bill.category_ref,bill.account_id,bill.responsible_id,bill.remind_days from unnest(days) d
    on conflict(bill_id,due_at) do nothing;
  get diagnostics inserted=row_count;
  if through_day>=bill.ends_on then
    delete from private.bill_jobs where bill_id=template;
  else
    update private.bill_jobs set lease=null,from_day=greatest(from_day,through_day+1),
      run_at=case when through_day<horizon then now() else
        ((now() at time zone bill.timezone)::date+1)::timestamp at time zone bill.timezone end
      where bill_id=template;
  end if;
  return inserted;
end; $$;
create function public.finish_bill_job(template uuid,token uuid,through_day date,days date[])
returns integer language sql security invoker set search_path='' as $$
  select private.finish_bill_job(template,token,through_day,days);
$$;
revoke all on function public.claim_bill_jobs(uuid),private.claim_bill_jobs(uuid),
  public.finish_bill_job(uuid,uuid,date,date[]),private.finish_bill_job(uuid,uuid,date,date[])
  from public,anon,authenticated,service_role;
grant usage on schema private to service_role;
grant execute on function public.claim_bill_jobs(uuid),private.claim_bill_jobs(uuid),
  public.finish_bill_job(uuid,uuid,date,date[]),private.finish_bill_job(uuid,uuid,date,date[]) to service_role;
-- The template and the dated occurrence have independent optimistic versions.
create function private.record_bill(v text,scope_id uuid,req uuid,body jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid(); fam uuid:=case when v='family' then scope_id end;
  owner_id uuid:=case when v='private' then actor end;
  op text:=body->>'action'; account uuid; cash uuid; responsible uuid;
  category text; start_day date; end_day date; zone text; today date; reminder integer;
  bill public.recurring_bills; occ public.bill_occurrences; prior public.bill_events;
  target uuid:=(body->>'bill')::uuid; amount bigint; tx uuid; next_date date;
begin
  if scope_id is null or actor is null or (v='private' and scope_id<>actor)
    then raise exception 'Access denied' using errcode='42501'; end if;
  perform 1 from public.family_members m where m.user_id=actor and m.status='active'
    and m.role in ('admin','member') and (fam is null or m.family_id=fam) for share;
  if not found then raise exception 'Access denied' using errcode='42501'; end if;
  if req is null or op is null or op not in ('create','edit','pay','partial','skip','change')
    or octet_length(body::text)>2400 then raise exception 'Invalid bill' using errcode='22023'; end if;
  cash:=private.prepare_finance_scope(v,fam);
  if op='create' then
    select b.* into bill from public.recurring_bills b where b.creation_key=req
      and private.same_scope(v,fam,owner_id,b.visibility,b.family_id,b.owner_user_id);
    if found then return bill.id; end if;
    zone:=private.budget_zone(v,scope_id);
  else
    select b.* into bill from public.recurring_bills b where b.id=target
      and private.same_scope(v,fam,owner_id,b.visibility,b.family_id,b.owner_user_id) for update;
    if not found then raise exception 'Access denied' using errcode='42501'; end if;
    zone:=bill.timezone;
  end if;
  today:=(now() at time zone zone)::date;
  if body->>'amount' is not null then
    if body->>'amount' !~ '^[1-9][0-9]{0,18}$' then raise exception 'Invalid amount' using errcode='22023'; end if;
    amount:=(body->>'amount')::bigint;
  end if;
  if op in ('create','edit') then
    if op='edit' and bill.version is distinct from (body->>'version')::integer
      then raise exception 'Bill changed' using errcode='40001'; end if;
    responsible:=(body->>'responsible')::uuid;
    if fam is null then
      if responsible is distinct from actor then raise exception 'Access denied' using errcode='42501'; end if;
    else
      perform 1 from public.family_members where user_id=responsible and family_id=fam and status='active'
        and role in ('admin','member') for share;
      if not found then raise exception 'Access denied' using errcode='42501'; end if;
    end if;
    select a.id into account from public.finance_accounts a where a.id::text=
      case when body->>'account'='cash' then cash::text else body->>'account' end
      and a.kind='asset' and a.archived_at is null
      and private.same_scope(v,fam,owner_id,a.visibility,a.family_id,a.owner_user_id);
    if not found then raise exception 'Access denied' using errcode='42501'; end if;
    category:=body->>'category';
    if not exists(select 1 from public.finance_category_presets where type='expense' and code=category)
      and not exists(select 1 from public.finance_categories c where c.id::text=category and c.type='expense'
        and c.preset_code is null and c.archived_at is null and private.same_scope(v,fam,owner_id,c.visibility,c.family_id,c.owner_user_id))
      then raise exception 'Invalid category' using errcode='22023'; end if;
    start_day:=(body->>'start')::date;
    end_day:=(body->>'end')::date;
    reminder:=(body->>'reminder')::integer;
    if start_day is null or start_day not between date '2000-01-01' and date '2199-12-31'
      or end_day<start_day or end_day>date '2199-12-31'
      or body->>'rule' is null or body->>'rule' !~ '^FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)(;[A-Z]+=[A-Z0-9,+-]+)*$'
      then raise exception 'Invalid bill' using errcode='22023'; end if;
    if op='create' then
      insert into public.recurring_bills(visibility,family_id,owner_user_id,title,expected_amount,
        account_id,category_ref,responsible_id,starts_on,ends_on,rrule,timezone,remind_days,creation_key)
        values(v,fam,owner_id,btrim(body->>'title'),amount,account,category,responsible,start_day,
          end_day,body->>'rule',zone,reminder,req) returning id into target;
    else
      update public.recurring_bills set title=btrim(body->>'title'),expected_amount=amount,
        account_id=account,category_ref=category,responsible_id=responsible,starts_on=start_day,ends_on=end_day,
        rrule=body->>'rule',remind_days=reminder,version=version+1 where id=target;
      -- Retain everything through today, all overrides, partial, skipped and paid rows.
      delete from public.bill_occurrences where bill_id=target and status='pending' and version=1 and due_on>today;
    end if;
    insert into private.bill_jobs(bill_id,from_day) values(target,case when op='create' then start_day else greatest(start_day,today+1) end)
      on conflict(bill_id) do update set lease=null,from_day=excluded.from_day,run_at=now();
    return target;
  end if;
  select * into occ from public.bill_occurrences where id=(body->>'occurrence')::uuid and bill_id=target for update;
  if not found then raise exception 'Access denied' using errcode='42501'; end if;
  select * into prior from public.bill_events where actor_id=actor and request_key=req;
  if found then
    if prior.occurrence_id<>occ.id or prior.details<>body then raise exception 'Request changed' using errcode='22023'; end if;
    return coalesce(prior.financial_tx_id,occ.id);
  end if;
  if occ.version is distinct from (body->>'version')::integer or occ.status not in ('pending','partial')
    then raise exception 'Bill changed' using errcode='40001'; end if;
  if op='skip' then
    update public.bill_occurrences set status='skipped',version=version+1 where id=occ.id;
  elsif op='change' then
    next_date:=(body->>'due')::date;
    if next_date is null or next_date<occ.due_on or next_date>date '2199-12-31' or amount<=occ.paid_amount
      then raise exception 'Invalid override' using errcode='22023'; end if;
    update public.bill_occurrences set due_on=next_date,expected_amount=amount,version=version+1 where id=occ.id;
  else
    if amount is null or (op='partial' and occ.expected_amount is not null and occ.paid_amount+amount>=occ.expected_amount)
      then raise exception 'Invalid partial' using errcode='22023'; end if;
    tx:=private.post_manual_operation(v,fam,'expense',gen_random_uuid(),now(),amount::text,
      coalesce(body->>'account',occ.account_id::text),null,occ.category_ref,occ.title,null);
    insert into public.finance_origins(transaction_id,source,source_id) values(tx,'recurring',occ.id);
    update public.bill_occurrences set paid_amount=paid_amount+amount,
      status=case when op='partial' then 'partial' else 'paid' end,version=version+1 where id=occ.id;
  end if;
  insert into public.bill_events(occurrence_id,version,actor_id,request_key,details,financial_tx_id)
    values(occ.id,occ.version+1,actor,req,body,tx);
  return coalesce(tx,occ.id);
end; $$;
create function public.record_bill(v text,scope_id uuid,req uuid,body jsonb)
returns uuid language sql security invoker set search_path='' as $$ select private.record_bill(v,scope_id,req,body); $$;
revoke all on function public.record_bill(text,uuid,uuid,jsonb),private.record_bill(text,uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.record_bill(text,uuid,uuid,jsonb),private.record_bill(text,uuid,uuid,jsonb) to authenticated;

create view public.bill_templates with(security_invoker=true) as
  select id,visibility,family_id,owner_user_id,title,expected_amount::text as amount,
    category_ref as category,account_id as account,responsible_id as responsible,
    starts_on as start,ends_on as "end",rrule as rule,timezone,remind_days as reminder,version
  from public.recurring_bills;
create view public.bill_agenda with(security_invoker=true) as
  select b.visibility,b.family_id,b.owner_user_id,o.id,o.bill_id,o.title,o.due_on as due,
    o.expected_amount::text as amount,o.paid_amount::text as paid,o.category_ref as category,
    o.account_id as account,o.responsible_id as responsible,o.status,o.version,
    (now() at time zone b.timezone)::date as today,r.occurrence_id is not null as notified,
    coalesce((select jsonb_agg(jsonb_build_object('at',e.created_at,'action',e.details->>'action',
      'amount',e.details->>'amount','due',e.details->>'due','actor',e.actor_id) order by e.version)
      from public.bill_events e where e.occurrence_id=o.id),'[]'::jsonb) as history
  from public.bill_occurrences o join public.recurring_bills b on b.id=o.bill_id
    left join public.bill_reminders r on r.occurrence_id=o.id;
revoke all on public.bill_templates,public.bill_agenda from public,anon,authenticated,service_role;
grant select on public.bill_templates,public.bill_agenda to authenticated;
