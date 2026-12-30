-- Read access is always derived from the current membership. Only the RPC writes.
create function private.calendar_access(fam uuid, owner_id uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.family_members m where m.user_id=auth.uid()
    and m.status='active' and m.role in ('admin','member')
    and ((fam=m.family_id and owner_id is null) or (fam is null and owner_id=m.user_id)));
$$;
revoke all on function private.calendar_access(uuid,uuid) from public,anon;
grant execute on function private.calendar_access(uuid,uuid) to authenticated;

-- The initial records used as link targets. Phases 13/14 extend these tables.
create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  family_id uuid references public.families(id) on delete cascade,
  owner_user_id uuid references auth.users(id) on delete cascade,
  visibility text generated always as (case when family_id is null then 'private' else 'family' end) stored,
  created_by uuid not null references auth.users(id),
  title text not null check (length(btrim(title)) between 1 and 100),
  version integer not null default 1,
  check(num_nonnulls(family_id,owner_user_id)=1),
  due_on date not null,
  status text not null default 'open' check(status in ('open','done')),
  assigned_to uuid references auth.users(id)
);
create index tasks_family on public.tasks(family_id,due_on);
create index tasks_owner on public.tasks(owner_user_id,due_on);
alter table public.tasks enable row level security;
revoke all on public.tasks from anon,authenticated,public;
grant select on public.tasks to authenticated;
create policy tasks_read on public.tasks for select to authenticated using(private.calendar_access(family_id,owner_user_id));

create table public.notes (
  id uuid primary key default gen_random_uuid(),
  family_id uuid references public.families(id) on delete cascade,
  owner_user_id uuid references auth.users(id) on delete cascade,
  visibility text generated always as (case when family_id is null then 'private' else 'family' end) stored,
  created_by uuid not null references auth.users(id),
  title text not null check (length(btrim(title)) between 1 and 100),
  version integer not null default 1,
  check(num_nonnulls(family_id,owner_user_id)=1),
  body_markdown text not null default '' check(length(body_markdown)<=4000)
);
create index notes_family on public.notes(family_id);
create index notes_owner on public.notes(owner_user_id);
alter table public.notes enable row level security;
revoke all on public.notes from anon,authenticated,public;
grant select on public.notes to authenticated;
create policy notes_read on public.notes for select to authenticated using(private.calendar_access(family_id,owner_user_id));

create table public.calendar_events (
  id uuid primary key default gen_random_uuid(),
  family_id uuid references public.families(id) on delete cascade,
  owner_user_id uuid references auth.users(id) on delete cascade,
  visibility text generated always as (case when family_id is null then 'private' else 'family' end) stored,
  created_by uuid not null references auth.users(id),
  title text not null check (length(btrim(title)) between 1 and 100),
  version integer not null default 1,
  check(num_nonnulls(family_id,owner_user_id)=1),
  event_kind text not null check(event_kind in ('meeting','birthday','plan')),
  description text not null default '' check(length(description)<=2000),
  location text not null default '' check(length(location)<=180),
  start_day date not null check(start_day between '0001-01-01' and '2199-12-31'),
  local_time time, end_time time,
  is_all_day boolean generated always as (local_time is null) stored,
  timezone text not null, rrule text,
  year_known boolean not null default true,
  subject_member_id uuid references public.family_members(id) on delete set null,
  subject_member_profile_id uuid references public.member_profiles(id) on delete set null,
  reminders text[] not null default '{}',
  updated_at timestamptz not null default now(),
  task_id uuid references public.tasks(id) on delete set null,
  note_id uuid references public.notes(id) on delete set null,
  check(end_time is null or (local_time is not null and end_time>local_time)),
  check(num_nonnulls(subject_member_id,subject_member_profile_id)=0 or
    (family_id is not null and event_kind='birthday' and num_nonnulls(subject_member_id,subject_member_profile_id)=1)),
  check((event_kind='birthday' and local_time is null and rrule is not distinct from 'FREQ=YEARLY')
    or (event_kind<>'birthday' and year_known and reminders='{}')),
  check(year_known or extract(year from start_day)=2000),
  check(reminders <@ array['early','soon','today']::text[]),
  check(rrule is null or (length(rrule)<=250 and rrule ~ '^FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)(;[A-Z]+=[A-Z0-9,+-]+)*$'))
);
create index calendar_events_family on public.calendar_events(family_id,start_day);
create index calendar_events_owner on public.calendar_events(owner_user_id,start_day);
alter table public.calendar_events enable row level security;
revoke all on public.calendar_events from anon,authenticated,public;
grant select on public.calendar_events to authenticated;
create policy calendar_events_read on public.calendar_events for select to authenticated using(private.calendar_access(family_id,owner_user_id));

create unique index birthday_member on public.calendar_events(subject_member_id) where subject_member_id is not null;
create unique index birthday_profile on public.calendar_events(subject_member_profile_id) where subject_member_profile_id is not null;
create index calendar_task on public.calendar_events(task_id);
create index calendar_note on public.calendar_events(note_id);

create table public.event_attendees (
  event_id uuid references public.calendar_events(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  primary key(event_id,user_id)
);
create index event_attendees_user on public.event_attendees(user_id);
create table public.event_exceptions (
  event_id uuid references public.calendar_events(id) on delete cascade,
  skipped_day date not null,
  primary key(event_id,skipped_day)
);
alter table public.event_attendees enable row level security;
revoke all on public.event_attendees from anon,authenticated,public;
grant select on public.event_attendees to authenticated;
create policy event_attendees_read on public.event_attendees for select to authenticated
  using(exists(select 1 from public.calendar_events e where e.id=event_id));
alter table public.event_exceptions enable row level security;
revoke all on public.event_exceptions from anon,authenticated,public;
grant select on public.event_exceptions to authenticated;
create policy event_exceptions_read on public.event_exceptions for select to authenticated
  using(exists(select 1 from public.calendar_events e where e.id=event_id));

-- Project absolute reminder instants without duplicating events or stale queued messages.
create view public.birthday_schedule with(security_invoker=true) as
select e.id as event_id,e.title,e.family_id,e.owner_user_id,e.visibility,e.timezone,
  d.occurs,r.rule,s.scheduled_at,e.version
from public.calendar_events e
cross join lateral (select extract(year from now() at time zone e.timezone)::int as y) a
cross join lateral generate_series(a.y,a.y+2) y(n)
cross join lateral (select (e.start_day+make_interval(years=>y.n-extract(year from e.start_day)::int))::date as occurs) d
cross join (values ('early'),('soon'),('today')) r(rule)
cross join lateral (select case when r.rule='today' then (d.occurs+time '10:00') at time zone e.timezone
  else (d.occurs::timestamp at time zone e.timezone) - case r.rule when 'early' then interval '12 hours' else interval '2 hours' end
  end as scheduled_at) s
where e.event_kind='birthday' and r.rule=any(e.reminders) and s.scheduled_at>=e.updated_at
  and (not e.year_known or d.occurs>=e.start_day)
  and not exists(select 1 from public.event_exceptions ex where ex.event_id=e.id and ex.skipped_day=d.occurs);
revoke all on public.birthday_schedule from public,anon,authenticated;
grant select on public.birthday_schedule to authenticated;
create function private.save_calendar(body jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid(); fam uuid; owner_id uuid; target uuid:=(body->>'id')::uuid;
  action text:=body->>'action'; previous public.calendar_events;
  subject uuid:=(body->>'subject')::uuid; child_id uuid; member_id uuid;
  task uuid:=(body->>'task')::uuid; note uuid:=(body->>'note')::uuid;
  people uuid[]; person uuid; alerts text[]; start_date date;
begin
  if actor is null or body->>'scope' is null or body->>'scope' not in ('private','family')
    or action is null or action not in ('save','delete','skip') or octet_length(body::text)>40000
    then raise exception 'Invalid request'; end if;
  select family_id into fam from public.family_members where user_id=actor and status='active'
    and role in ('member','admin') for share;
  if fam is null or fam is distinct from (body->>'family')::uuid then raise exception 'Denied' using errcode='42501'; end if;
  if body->>'scope'='private' then owner_id:=actor; fam:=null; end if;
  if target is not null then
    select * into previous from public.calendar_events where id=target and private.calendar_access(family_id,owner_user_id) for update;
    if not found or (previous.family_id is distinct from fam and previous.created_by<>actor)
      then raise exception 'Denied' using errcode='42501'; end if;
    if previous.version is distinct from (body->>'version')::integer then raise exception 'Changed' using errcode='40001'; end if;
  elsif action<>'save' then raise exception 'Missing event';
  end if;
  if action='delete' then
    delete from public.calendar_events where id=target;
    return target;
  elsif action='skip' then
    if previous.rrule is null then raise exception 'No repeat'; end if;
    insert into public.event_exceptions values(target,(body->>'day')::date);
    update public.calendar_events set version=version+1 where id=target;
    return target;
  end if;
  if not exists(select 1 from pg_catalog.pg_timezone_names where name=body->>'timezone')
    then raise exception 'Invalid timezone'; end if;
  if subject is not null then
    select id into member_id from public.family_members where id=subject and family_id=fam and status='active' for share;
    if member_id is null then
      select id into child_id from public.member_profiles where id=subject and family_id=fam and linked_member_id is null for share;
      if child_id is null then raise exception 'Denied' using errcode='42501'; end if;
    end if;
  end if;
  select array(select distinct value::uuid from jsonb_array_elements_text(body->'people')) into people;
  foreach person in array people loop
    if fam is null or not exists(select 1 from public.family_members where family_id=fam and user_id=person and status='active')
      then raise exception 'Denied' using errcode='42501'; end if;
  end loop;
  select array(select distinct value from jsonb_array_elements_text(body->'reminders')) into alerts;
  if body->>'newTask' is not null then
    insert into public.tasks(family_id,owner_user_id,created_by,title,due_on,assigned_to)
      values(fam,owner_id,actor,body->>'newTask',(body->>'due')::date,actor) returning id into task;
  end if;
  if body->>'newNote' is not null then
    insert into public.notes(family_id,owner_user_id,created_by,title,body_markdown)
      values(fam,owner_id,actor,body->>'newNote',coalesce(body->>'noteText','')) returning id into note;
  end if;
  if task is not null and not exists(select 1 from public.tasks where id=task
    and family_id is not distinct from fam and owner_user_id is not distinct from owner_id)
    or note is not null and not exists(select 1 from public.notes where id=note
    and family_id is not distinct from fam and owner_user_id is not distinct from owner_id)
    then raise exception 'Invalid link' using errcode='42501'; end if;
  start_date:=(body->>'start')::date;
  if target is null then
    insert into public.calendar_events(family_id,owner_user_id,created_by,title,event_kind,description,location,
      start_day,local_time,end_time,timezone,rrule,year_known,subject_member_id,subject_member_profile_id,
      reminders,task_id,note_id)
    values(fam,owner_id,actor,btrim(body->>'title'),body->>'kind',coalesce(body->>'description',''),coalesce(body->>'location',''),
      start_date,(body->>'time')::time,(body->>'end')::time,body->>'timezone',body->>'rule',coalesce((body->>'known')::boolean,true),
      member_id,child_id,alerts,task,note) returning id into target;
  else
    update public.calendar_events set family_id=fam,owner_user_id=owner_id,title=btrim(body->>'title'),event_kind=body->>'kind',
      description=coalesce(body->>'description',''),location=coalesce(body->>'location',''),start_day=start_date,
      local_time=(body->>'time')::time,end_time=(body->>'end')::time,timezone=body->>'timezone',rrule=body->>'rule',
      year_known=coalesce((body->>'known')::boolean,true),subject_member_id=member_id,subject_member_profile_id=child_id,
      reminders=alerts,task_id=task,note_id=note,updated_at=now(),version=version+1 where id=target;
    delete from public.event_attendees where event_id=target;
    if previous.start_day<>start_date or previous.rrule is distinct from body->>'rule'
       or previous.family_id is distinct from fam then
      delete from public.event_exceptions where event_id=target;
    end if;
  end if;
  insert into public.event_attendees(event_id,user_id) select target,unnest(people);
  return target;
end $$;
create function public.save_calendar(body jsonb) returns uuid language sql security invoker set search_path='' as $$
  select private.save_calendar(body);
$$;
revoke all on function public.save_calendar(jsonb),private.save_calendar(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.save_calendar(jsonb),private.save_calendar(jsonb) to authenticated;
