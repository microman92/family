-- Preserve IDs and status='open' used by the calendar and the Telegram adapter.
create table private.task_series (
  id uuid primary key default gen_random_uuid(),
  family_id uuid references public.families on delete cascade,
  owner_user_id uuid references auth.users on delete cascade,
  creator uuid not null references auth.users,
  starts date not null, next_day date not null, timezone text not null,
  pattern text not null check(pattern in ('daily','weekly','monthly','weekdays')),
  days int[] not null, template jsonb not null, stopped boolean not null default false,
  check(num_nonnulls(family_id,owner_user_id)=1)
);
alter table private.task_series enable row level security;
revoke all on private.task_series from public,anon,authenticated,service_role;
create index task_series_next on private.task_series(next_day) where not stopped;

alter table public.tasks
  alter column due_on drop not null,
  add column description text not null default '' check(length(description)<=2000),
  add column category text not null default '' check(length(category)<=40),
  add column priority text not null default 'normal' check(priority in ('low','normal','high')),
  add column started boolean not null default false,
  add column archived boolean not null default false,
  add column state text generated always as
    (case when archived then 'archived' when status='done' then 'done' when started then 'in_progress' else 'todo' end) stored,
  add column member_ids uuid[] not null default '{}',
  add column profile_ids uuid[] not null default '{}',
  add column shopping_id uuid references public.shopping_items on delete set null,
  add column series_id uuid references private.task_series on delete cascade,
  add column recurrence text,
  add column series_stopped boolean not null default false,
  add column creation_key uuid,
  add column created_at timestamptz not null default now(),
  add constraint task_occurrence unique(series_id,due_on),
  add constraint task_create_once unique(created_by,creation_key);
create index task_shopping on public.tasks(shopping_id);
create table public.task_checklist_items (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks on delete cascade,
  title text not null check(length(btrim(title)) between 1 and 150),
  done boolean not null default false, sort_order integer not null,
  unique(task_id,sort_order)
);
create table public.task_history (
  task_id uuid not null references public.tasks on delete cascade,
  version int not null, action text not null, actor uuid not null references auth.users deferrable initially deferred,
  recorded_at timestamptz not null default now(), primary key(task_id,version)
);
create function private.task_access(f uuid,u uuid,assigned uuid,people uuid[]) returns boolean
stable language sql security definer set search_path='' as $$
 select exists(select 1 from public.family_members m where m.user_id=auth.uid() and m.status='active'
    and (u=m.user_id or (m.family_id=f and
      (m.role in ('admin','member') or assigned=m.user_id or m.user_id=any(people)))));
$$;
revoke all on function private.task_access(uuid,uuid,uuid,uuid[]) from public,anon;
grant execute on function private.task_access(uuid,uuid,uuid,uuid[]) to authenticated;
drop policy tasks_read on public.tasks;
create policy tasks_read on public.tasks for select to authenticated
  using(private.task_access(family_id,owner_user_id,assigned_to,member_ids));
alter table public.task_checklist_items enable row level security;
revoke all on public.task_checklist_items from public,anon,authenticated,service_role;
grant select on public.task_checklist_items to authenticated;
create policy task_checklist_items_read on public.task_checklist_items for select to authenticated
 using(exists(select from public.tasks where id=task_id));
alter table public.task_history enable row level security;
revoke all on public.task_history from public,anon,authenticated,service_role;
grant select on public.task_history to authenticated;
create policy task_history_read on public.task_history for select to authenticated
 using(exists(select from public.tasks where id=task_id));

create function private.task_next(anchor_day date,current_day date,pattern text,days int[])
returns date language sql immutable set search_path='' as $$
  select case pattern
    when 'daily' then current_day+1
    when 'weekly' then current_day+7
    when 'monthly' then (anchor_day+make_interval(months=>
      (extract(year from current_day)::int-extract(year from anchor_day)::int)*12+
      extract(month from current_day)::int-extract(month from anchor_day)::int+1))::date
    when 'weekdays' then (select min(current_day+n) from generate_series(1,7) n
        where extract(isodow from current_day+n)::int=any(days))
  end;
$$;
create function private.task_details(target uuid,body jsonb, fresh boolean)
returns void language plpgsql set search_path='' as $$
declare person uuid; f uuid; linked uuid:=(body->>'shopping')::uuid;
  people uuid[]; profiles uuid[];
begin
 select family_id into f from public.tasks where id=target;
 select array(select distinct value::uuid from jsonb_array_elements_text(body->'members')) into people;
 select array(select distinct value::uuid from jsonb_array_elements_text(body->'profiles')) into profiles;
 if f is null and cardinality(people)+cardinality(profiles)>0 then raise exception 'Denied' using errcode='42501'; end if;
 foreach person in array people loop
   if not exists(select 1 from public.family_members where family_id=f and user_id=person and status='active' for share) then
     if not fresh then raise exception 'Denied' using errcode='42501'; end if;
     people:=array_remove(people,person);
   end if;
 end loop;
 foreach person in array profiles loop
   if not exists(select 1 from public.member_profiles where family_id=f and id=person and linked_member_id is null for share) then
     if not fresh then raise exception 'Denied' using errcode='42501'; end if;
     profiles:=array_remove(profiles,person);
   end if;
 end loop;
 if linked is not null and not exists(select 1 from public.shopping_items s join public.tasks t on t.id=target
   where s.id=linked and s.deleted_at is null and s.family_id is not distinct from t.family_id
   and s.owner_user_id is not distinct from t.owner_user_id for share of s) then
   if not fresh then raise exception 'Denied' using errcode='42501'; end if;
   linked:=null;
 end if;
 update public.tasks set title=btrim(body->>'title'),description=coalesce(body->>'description',''),
  category=coalesce(body->>'category',''),priority=coalesce(body->>'priority','normal'),
  member_ids=people,profile_ids=profiles,assigned_to=case when f is null then owner_user_id else people[1] end,
  shopping_id=linked where id=target;
 if jsonb_array_length(body->'checklist')>40 then raise exception 'Checklist limit'; end if;
 delete from public.task_checklist_items where task_id=target;
 insert into public.task_checklist_items(task_id,title,done,sort_order)
   select target,btrim(value->>'title'),not fresh and coalesce((value->>'done')::boolean,false),ordinality
   from jsonb_array_elements(body->'checklist') with ordinality;
end $$;

create function private.expand_tasks(only_series uuid) returns integer
language plpgsql security definer set search_path='' as $$
declare r private.task_series; horizon date; next_id uuid; inserted int:=0;
begin
 for r in select * from private.task_series where not stopped and (only_series is null or id=only_series)
   and (only_series is not null or next_day <= (now() at time zone timezone)::date+60)
   order by next_day,id limit 250 for update skip locked loop
   horizon:=greatest((now() at time zone r.timezone)::date+60,r.starts+35);
   while r.next_day<=horizon loop
     insert into public.tasks(family_id,owner_user_id,created_by,title,due_on,series_id,recurrence)
       values(r.family_id,r.owner_user_id,r.creator,r.template->>'title',r.next_day,r.id,r.pattern)
       on conflict(series_id,due_on) do nothing returning id into next_id;
     if found then
       perform private.task_details(next_id,r.template,true);
       inserted:=inserted+1;
     end if;
     r.next_day:=private.task_next(r.starts,r.next_day,r.pattern,r.days);
   end loop;
   update private.task_series set next_day=r.next_day where id=r.id;
 end loop;
 return inserted;
end $$;
create function public.extend_task_series() returns integer language sql security invoker set search_path='' as $$
 select private.expand_tasks(null);
$$;
revoke all on function private.task_next(date,date,text,int[]),private.task_details(uuid,jsonb,boolean),
 private.expand_tasks(uuid),public.extend_task_series() from public,anon,authenticated,service_role;
grant execute on function private.expand_tasks(uuid),public.extend_task_series() to service_role;

create function private.task_command(body jsonb) returns uuid language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid(); fam uuid; owner_id uuid; role_name text; op text:=body->>'action';
 target uuid:=(body->>'id')::uuid; ver int:=(body->>'version')::int;
 req uuid:=(body->>'requestId')::uuid; t public.tasks; pattern text:=body->>'repeat';
 due date:=(body->>'due')::date; today date; zone text; days int[]; series uuid;
begin
 select m.family_id,m.role into fam,role_name from public.family_members m
   where m.user_id=actor and m.status='active' for share;
 if not found or fam is distinct from (body->>'family')::uuid or body->>'scope' is null
   or body->>'scope' not in ('family','private') then raise exception 'Denied' using errcode='42501'; end if;
 if body->>'scope'='private' then owner_id:=actor; fam:=null; end if;
 if op is null or op not in ('create','edit','check','start','pause','complete','undo','archive','restore','stop')
    or octet_length(body::text)>32000 then raise exception 'Invalid command'; end if;
 if role_name='child' and ((fam is not null and op not in ('start','pause','check','complete','undo'))
    or body->>'shopping' is not null) then raise exception 'Denied' using errcode='42501'; end if;
 zone:=private.budget_zone(body->>'scope',coalesce(fam,owner_id));
 today:=(now() at time zone zone)::date;
 if op='create' then
   if req is null then raise exception 'Missing request'; end if;
   insert into public.tasks(family_id,owner_user_id,title,created_by,creation_key,due_on)
     values(fam,owner_id,btrim(body->>'title'),actor,req,due)
     on conflict(created_by,creation_key) do nothing returning id into target;
   if not found then
     select id into strict target from public.tasks where created_by=actor and creation_key=req
       and family_id is not distinct from fam and owner_user_id is not distinct from owner_id;
     return target;
   end if;
 else
   select * into t from public.tasks where id=target and family_id is not distinct from fam
     and owner_user_id is not distinct from owner_id and private.task_access(family_id,owner_user_id,assigned_to,member_ids) for update;
   if not found then raise exception 'Denied' using errcode='42501'; end if;
   if t.version is distinct from ver then raise exception 'Task changed' using errcode='40001'; end if;
   if t.archived<>(op='restore') or (t.status='done' and op not in ('undo','archive','restore','stop'))
     or (t.status='open' and op='undo') then raise exception 'Invalid state'; end if;
 end if;
 if op in ('edit','create') then
   if due is not null and due not between date '1900-01-01' and date '2199-12-31'
     then raise exception 'Invalid date'; end if;
   if t.series_id is not null and (due is distinct from t.due_on or pattern is not null) then raise exception 'Fixed occurrence'; end if;
   perform private.task_details(target,body,false);
   update public.tasks set due_on=due where id=target;
   if pattern is not null then
     select array(select distinct value::int from jsonb_array_elements_text(body->'days')) into days;
     if due is null or due<today-31 or pattern not in ('daily','weekly','monthly','weekdays') or
       (pattern='weekdays' and (not days<@array[1,2,3,4,5,6,7] or not (extract(isodow from due)::int=any(days))))
       then raise exception 'Invalid recurrence'; end if;
     insert into private.task_series(family_id,owner_user_id,creator,starts,next_day,timezone,pattern,days,template)
     values(fam,owner_id,actor,due,private.task_next(due,due,pattern,days),zone,pattern,days,body)
       returning id into series;
     update public.tasks set series_id=series,recurrence=pattern where id=target;
     perform private.expand_tasks(series);
   end if;
 elsif op='check' then
   update public.task_checklist_items set done=not done where id=(body->>'item')::uuid and task_id=target;
   if not found then raise exception 'Invalid checklist item'; end if;
 elsif op='stop' then
   update private.task_series set stopped=true where id=t.series_id and not stopped;
   if not found then raise exception 'Series stopped'; end if;
   update public.tasks set series_stopped=true,
     archived=archived or (due_on>today and id<>target and status='open' and not started and version=1),
     version=version+case when id=target then 0 else 1 end where series_id=t.series_id;
 elsif op in ('start','pause') then
   update public.tasks set started=(op='start') where id=target;
 elsif op in ('complete','undo') then
   update public.tasks set status=case when op='complete' then 'done' else 'open' end where id=target;
 elsif op in ('archive','restore') then
   update public.tasks set archived=(op='archive') where id=target;
 end if;
 update public.tasks set version=version+case when op='create' then 0 else 1 end where id=target returning version into ver;
 insert into public.task_history(task_id,version,action,actor) values(target,ver,op,actor);
 return target;
end $$;
create function public.task_command(body jsonb) returns uuid language sql security invoker set search_path='' as $$
 select private.task_command(body);
$$;
revoke all on function private.task_command(jsonb),public.task_command(jsonb) from public,anon,authenticated,service_role;
grant execute on function private.task_command(jsonb),public.task_command(jsonb) to authenticated;

-- Existing Telegram task lists must include undated records and hide the archive.
create or replace function private.bot_step(chat text, op text, args jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 actor_id uuid; fam uuid; stamp timestamptz; enabled_now boolean; session_row private.bot_sessions;
 mine text; shared text; content jsonb; result jsonb; v text; f uuid; u uuid;
begin
 select l.user_id,l.verified_at,l.enabled,m.family_id,coalesce(p.timezone,'Asia/Tashkent'),g.timezone
 into actor_id,stamp,enabled_now,fam,mine,shared
 from public.telegram_notification_links l join public.family_members m on m.user_id=l.user_id
 join public.families g on g.id=m.family_id left join public.profiles p on p.user_id=l.user_id
 where l.chat_id=chat and l.verified_at is not null and m.status='active' and m.role in ('admin','member')
 for share of l,m;
 if not found then return jsonb_build_object('status','unlinked'); end if;
 insert into private.bot_sessions(actor,verified,family) values(actor_id,stamp,fam) on conflict do nothing;
 select * into strict session_row from private.bot_sessions where actor=actor_id for update;
 if session_row.verified<>stamp or session_row.family<>fam then
   delete from private.bot_alerts where actor=actor_id;
   update private.bot_sessions set verified=stamp,family=fam,ai=false,draft=null,revision=gen_random_uuid()
    where actor=actor_id returning * into session_row;
 end if;
 if session_row.expires<=now() and session_row.draft is not null then
   update private.bot_sessions set draft=null,revision=gen_random_uuid() where actor=actor_id returning * into session_row;
 end if;
 if op='begin' then
   delete from private.bot_receipts where received<now()-interval '48 hours';
   insert into private.bot_receipts values(actor_id,(args->>'update')::bigint,now()) on conflict do nothing;
   if not found then return jsonb_build_object('status','duplicate'); end if;
   if session_row.rate_start<now()-interval '1 minute' then
     update private.bot_sessions set hits=0,rate_start=now() where actor=actor_id;
   elsif session_row.hits>=24 then return jsonb_build_object('status','rate'); end if;
   update private.bot_sessions set hits=hits+1 where actor=actor_id;
 elsif session_row.revision is distinct from (args->>'revision')::uuid then
   return jsonb_build_object('status','stale');
 elsif op='confirm' then
   if session_row.draft->>'mode' is distinct from 'ready' then return jsonb_build_object('status','stale'); end if;
   if not enabled_now and exists(select 1 from jsonb_array_elements(session_row.draft->'actions') a where nullif(a->>'reminder','') is not null)
     then return jsonb_build_object('status','disabled'); end if;
   perform private.bot_write(actor_id,fam,stamp,session_row.draft->'actions');
   update private.bot_sessions set draft=null,revision=gen_random_uuid() where actor=actor_id;
   return jsonb_build_object('status','saved');
 elsif op='draft' or op='clear' or op='consent' then
   if octet_length(args::text)>32000 then raise exception 'Too large'; end if;
   update private.bot_sessions set draft=case when op='draft' then args->'draft' end,
     ai=case when op='consent' then (args->>'ai')::boolean else ai end,
     expires=now()+interval '20 minutes',revision=gen_random_uuid() where actor=actor_id returning * into session_row;
 elsif op='list' then
   v:=args->>'scope';
   if v='private' then u:=actor_id; elsif v='family' then f:=fam; else raise exception 'Invalid scope'; end if;
   select coalesce(jsonb_agg(x.label),'[]'::jsonb) into content from (
     select title||' · '||remaining_qty||' '||unit as label from public.shopping_items where
       family_id is not distinct from f and owner_user_id is not distinct from u and deleted_at is null and remaining_qty>0
       and args->>'kind'='shopping'
     union all select title||coalesce(' · '||to_char(due_on,'DD.MM.YYYY'),'') from public.tasks where
       family_id is not distinct from f and owner_user_id is not distinct from u and status='open' and not archived and args->>'kind'='task'
     union all select title from public.notes where family_id is not distinct from f and owner_user_id is not distinct from u and args->>'kind'='note'
     union all select title||' · '||to_char(start_day,'DD.MM.YYYY')||coalesce(' '||to_char(local_time,'HH24:MI'),'') from public.calendar_events where
       family_id is not distinct from f and owner_user_id is not distinct from u and args->>'kind'='event'
       and start_day>=(now() at time zone timezone)::date
     union all select d.counterparty||' · '||sum(s.principal_left+s.interest_left+s.fee_left)||' сум' from public.debts d
       join public.debt_installments s on s.debt_id=d.id where d.family_id is not distinct from f and d.owner_user_id is not distinct from u
       and d.direction=args->>'kind' group by d.id having sum(s.principal_left+s.interest_left+s.fee_left)>0
     limit 12) x;
   return jsonb_build_object('status','list','lines',content);
 else raise exception 'Unknown operation';
 end if;
 result:=jsonb_build_object('status','ok','revision',session_row.revision,'ai',session_row.ai,
 'enabled',enabled_now,'mine',mine,'shared',shared,'draft',session_row.draft);
 return result;
end $$;
