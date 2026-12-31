-- One in-app record per recipient and occurrence. Sensitive text stays in the source.
create table private.reminder_rules(
 user_id uuid references auth.users on delete cascade,
 kind text check(kind in ('event','task','bill','debt')),
 offsets text[] not null check(offsets <@ array['day','hour','due']::text[] and 'due'=any(offsets)),
 changed_at timestamptz not null default now(),
 primary key(user_id,kind)
);
-- telegram_notification_links is already RLS-closed and contains the verified deep-link connection.
create table private.reminder_channels(
 user_id uuid primary key references auth.users on delete cascade,
 telegram_verified timestamptz not null, enabled_at timestamptz not null default now()
);
create table private.push_subscriptions(
 id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users on delete cascade,
 endpoint_hash text unique not null, encrypted_subscription text not null, enabled_at timestamptz not null default now()
);
create index push_owner on private.push_subscriptions(user_id);
create table private.notifications(
 id uuid primary key default gen_random_uuid(), recipient uuid not null references auth.users on delete cascade,
 family uuid not null references public.families on delete cascade, personal boolean not null,
 kind text not null, source uuid not null, occurs date not null, rule text not null, scheduled_at timestamptz not null,
 read_at timestamptz, created_at timestamptz not null default now(),
 unique(recipient,family,personal,kind,source,occurs,rule)
);
create index inbox_recent on private.notifications(recipient,scheduled_at desc);
create table private.notification_attempts(
 id uuid primary key default gen_random_uuid(), notification uuid not null references private.notifications on delete cascade,
 channel text not null check(channel in ('push','telegram')), device uuid not null, binding timestamptz not null,
 state text not null default 'pending' check(state in ('pending','leased','sending','sent','failed','cancelled','unknown')),
 tries int not null default 0, token uuid, retry_at timestamptz not null default now(), finished_at timestamptz,
 unique(notification,channel,device)
);
create index delivery_device on private.notification_attempts(device,retry_at,id) where state in ('pending','leased','sending');
create index delivery_due on private.notification_attempts(retry_at) where state in ('pending','leased','sending');
create table private.reminder_dates(
 event_id uuid references public.calendar_events on delete cascade, version int not null, occurs date not null,
 primary key(event_id,occurs)
);
create table private.shopping_alerts(
 source uuid primary key references public.shopping_items on delete cascade, actor uuid not null,
 added timestamptz not null default now()
);
do $$
declare t text;
begin
 foreach t in array array['reminder_rules','reminder_channels','push_subscriptions','notifications','notification_attempts','reminder_dates','shopping_alerts'] loop
   execute format('alter table private.%I enable row level security',t);
   execute format('revoke all on private.%I from public,anon,authenticated,service_role',t);
 end loop;
end $$;

create function private.capture_shopping() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.family_id is not null and auth.uid() is not null then
   insert into private.shopping_alerts(source,actor) values(new.id,auth.uid());
 end if;
 return new;
end $$;
revoke all on function private.capture_shopping() from public,anon,authenticated,service_role;
create trigger new_shopping_alert after insert on public.shopping_items for each row execute function private.capture_shopping();

alter table public.bill_occurrences add column reminder_since timestamptz not null default now();
alter table public.debt_schedule add column reminder_since timestamptz not null default now();
-- Recurrences with arbitrary RRULE are projected by the worker using the calendar's parser.
create view private.reminder_base with(security_invoker=true) as
select 'task'::text kind,t.id source,t.family_id,t.owner_user_id,t.title,t.due_on occurs,
 (t.due_on+time '09:00') at time zone coalesce(f.timezone,p.timezone,'Asia/Tashkent') due,
 t.created_at since,coalesce(nullif(t.member_ids,'{}'),array_remove(array[t.assigned_to],null)) people, null::integer lead_days,t.id target
from public.tasks t left join public.families f on f.id=t.family_id left join public.profiles p on p.user_id=t.owner_user_id
where not t.archived and t.status='open' and t.due_on is not null
union all
select 'bill',o.id,b.family_id,b.owner_user_id,o.title,o.due_on,o.due_on::timestamp at time zone b.timezone,
 o.reminder_since,array[o.responsible_id],o.remind_days,o.id
from public.bill_occurrences o join public.recurring_bills b on b.id=o.bill_id where o.status in ('pending','partial')
union all
select 'debt',s.source_id,d.family_id,d.owner_user_id,d.counterparty,s.due_on,
 (s.due_on+time '09:00') at time zone coalesce(f.timezone,p.timezone,'Asia/Tashkent'),
 r.reminder_since,'{}'::uuid[],null,d.id
from public.debt_installments s join public.debts d on d.id=s.debt_id join public.debt_schedule r on r.id=s.source_id
 left join public.families f on f.id=d.family_id left join public.profiles p on p.user_id=d.owner_user_id
where s.principal_left+s.interest_left+s.fee_left>0
union all
select 'event',e.id,e.family_id,e.owner_user_id,e.title,x.day,
 (x.day+coalesce(e.local_time,time '09:00')) at time zone e.timezone,e.updated_at,'{}'::uuid[],null,e.id
from public.calendar_events e cross join lateral (
 select e.start_day as day where e.rrule is null
 union all select d.occurs from private.reminder_dates d where d.event_id=e.id and d.version=e.version and e.rrule is not null
) x where e.event_kind<>'birthday' and not exists(select from public.event_exceptions ex where ex.event_id=e.id and ex.skipped_day=x.day);

create view private.live_reminders with(security_invoker=true) as
with members as not materialized (
 select user_id,family_id,role,created_at from public.family_members where status='active'
)
select m.user_id recipient,m.family_id family,b.owner_user_id is not null personal,b.kind,b.source,b.occurs,v.rule,
 case when v.rule='due' and b.kind<>'event' then greatest(v.at,b.since) else v.at end scheduled_at,
 b.title,b.target,b.kind destination
from private.reminder_base b join members m on (b.family_id=m.family_id or b.owner_user_id=m.user_id)
left join private.reminder_rules pref on pref.user_id=m.user_id and pref.kind=b.kind
cross join lateral (values
 ('day',b.due-interval '24 hours'),('hour',b.due-interval '1 hour'),('due',b.due),
 ('late',b.due+interval '24 hours'),('advance',b.due-make_interval(days=>b.lead_days))
) v(rule,at)
where (m.role in ('admin','member') or (b.kind='task' and (m.user_id=any(b.people) or b.owner_user_id=m.user_id)))
 and (b.owner_user_id is not null or cardinality(b.people)=0 or m.user_id=any(b.people))
 and (v.rule='due' or (v.rule='late' and b.kind<>'event' and b.due+interval '24 hours'>b.since)
   or (v.rule='advance' and b.kind='bill' and b.lead_days>1)
   or (v.rule in ('day','hour') and ((v.rule='day' and b.kind='bill' and b.lead_days=1) or
     (v.rule=any(pref.offsets) and v.at>=pref.changed_at))))
 and ((v.at>=b.since and v.at>=m.created_at) or (v.rule='due' and b.kind<>'event'))
union all
select m.user_id,m.family_id,s.owner_user_id is not null,'birthday',s.event_id,s.occurs,s.rule,s.scheduled_at,s.title,s.event_id,'event'
from public.birthday_schedule s join members m on (m.family_id=s.family_id or m.user_id=s.owner_user_id)
where m.role in ('admin','member') and s.scheduled_at>=m.created_at
union all
select m.user_id,m.family_id,t.owner_user_id is not null,'task',t.id,(h.recorded_at at time zone 'UTC')::date,
 'done-'||h.version,h.recorded_at,t.title,t.id,'task'
from public.tasks t join public.task_history h on h.task_id=t.id and h.action='complete'
join members m on m.user_id=t.created_by and (t.family_id=m.family_id or t.owner_user_id=m.user_id)
where not t.archived and t.status='done' and m.role in ('admin','member') and h.actor<>m.user_id
 and (cardinality(t.member_ids)>0 or t.assigned_to is not null or cardinality(t.profile_ids)>0)
 and not exists(select from public.task_history h2 where h2.task_id=t.id and h2.action='undo' and h2.version>h.version)
union all
select m.user_id,m.family_id,false,'shopping',s.id,(a.added at time zone 'UTC')::date,'new',a.added,s.title,s.id,'shopping'
from private.shopping_alerts a join public.shopping_items s on s.id=a.source
join members m on m.family_id=s.family_id and m.user_id<>a.actor and m.role in ('admin','member') and m.created_at<=a.added
where s.deleted_at is null and s.remaining_qty>0 and exists(select from members author where author.family_id=s.family_id and author.user_id=a.actor and author.role in ('admin','member'))
union all
select a.actor,a.family,a.scope='private','bot',a.id,(a.due at time zone 'UTC')::date,'custom',a.due,
 'Напоминание из бота',a.source,a.kind
from private.bot_alerts a join members m on m.user_id=a.actor and m.family_id=a.family and m.role in ('admin','member')
where a.sent_at is null and case
 when a.kind='event' then exists(select from public.calendar_events e where e.id=a.source and e.version=1 and e.visibility=a.scope and (e.family_id=a.family or e.owner_user_id=a.actor))
 when a.kind='task' then exists(select from public.tasks t where t.id=a.source and t.status='open' and not t.archived and t.visibility=a.scope and (t.family_id=a.family or t.owner_user_id=a.actor))
 when a.kind='shopping' then exists(select from public.shopping_items s where s.id=a.source and s.deleted_at is null and s.remaining_qty>0 and s.visibility=a.scope and (s.family_id=a.family or s.owner_user_id=a.actor))
 when a.kind='note' then exists(select from public.notes n where n.id=a.source and not n.archived and n.visibility=a.scope and (n.family_id=a.family or n.owner_user_id=a.actor))
 when a.kind in ('payable','receivable') then exists(select from public.debts d join public.debt_installments i on i.debt_id=d.id where d.id=a.source and d.visibility=a.scope and (d.family_id=a.family or d.owner_user_id=a.actor) and i.principal_left+i.interest_left+i.fee_left>0)
 else false end;
revoke all on private.reminder_base,private.live_reminders from public,anon,authenticated,service_role;
-- Only currently permitted, still actionable rows can be opened or delivered.
create view private.visible_notifications with(security_invoker=true) as
select n.*,s.title,s.target,s.destination
from private.notifications n join private.live_reminders s
using(recipient,family,personal,kind,source,occurs,rule,scheduled_at)
where n.scheduled_at<=now();
revoke all on private.visible_notifications from public,anon,authenticated,service_role;

create function private.schedule_reminders(actor uuid,shopping_family uuid default null) returns void language plpgsql security definer set search_path='' as $$
begin
 -- Sorting also makes concurrent inbox refreshes acquire unique keys in the same order.
 with inserted as (
   insert into private.notifications(recipient,family,personal,kind,source,occurs,rule,scheduled_at)
   select s.recipient,s.family,s.personal,s.kind,s.source,s.occurs,s.rule,s.scheduled_at
    from private.live_reminders s
    where (actor is null or s.recipient=actor) and (shopping_family is null or (s.family=shopping_family and s.kind='shopping')) and s.scheduled_at<=now()
      and (s.scheduled_at>=now()-interval '30 days' or s.rule='late')
    order by s.recipient,s.kind,s.source,s.occurs,s.rule
    on conflict(recipient,family,personal,kind,source,occurs,rule) do nothing returning *
 ), fresh as (
   select * from inserted where scheduled_at>now()-interval '6 hours'
 )
 insert into private.notification_attempts(notification,channel,device,binding)
 select n.id,'telegram',n.recipient,l.verified_at
 from fresh n join public.telegram_notification_links l on l.user_id=n.recipient and l.verified_at<=n.scheduled_at
 left join private.reminder_channels pref on pref.user_id=n.recipient and pref.telegram_verified=l.verified_at
 where case when n.kind='bot' then l.enabled and exists(select from private.bot_alerts a where a.id=n.source and a.verified=l.verified_at)
   when n.kind='shopping' then l.enabled else pref.enabled_at<=n.scheduled_at end
 union all
 select n.id,'push',p.id,p.enabled_at from fresh n join private.push_subscriptions p on p.user_id=n.recipient and p.enabled_at<=n.scheduled_at;
end $$;

create function private.inbox(body jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid(); fam uuid; op text:=body->>'action'; selected text:=body->>'scope';
 k text; prefs jsonb; result jsonb; binding timestamptz; chosen text[];
begin
 select family_id into fam from public.family_members where user_id=actor and status='active' for share;
 if not found or selected is null or selected not in ('family','private') or fam is distinct from (body->>'family')::uuid
 then raise exception 'Denied' using errcode='42501'; end if;
 select verified_at into binding from public.telegram_notification_links where user_id=actor;
 if op='rules' then
   foreach k in array array['task','event','bill','debt'] loop
     chosen:=array(select distinct value from jsonb_array_elements_text(body->'rules'->k));
     insert into private.reminder_rules as old(user_id,kind,offsets) values(actor,k,chosen)
     on conflict(user_id,kind) do update set offsets=excluded.offsets,changed_at=now()
      where not (old.offsets @> excluded.offsets and excluded.offsets @> old.offsets);
   end loop;
 elsif op='telegram' then
   if body->>'enabled'='true' and binding is not null then
     insert into private.reminder_channels values(actor,binding,now()) on conflict(user_id) do update
     set telegram_verified=binding,enabled_at=now();
   elsif body->>'enabled'='false' then
     delete from private.reminder_channels where user_id=actor;
     update private.notification_attempts a set state='cancelled' from private.notifications n
      where n.id=a.notification and n.recipient=actor and n.kind not in ('shopping','bot') and a.channel='telegram' and a.state in ('pending','leased');
   else raise exception 'Not linked'; end if;
 elsif op='read' or op='all' then
   update private.notifications n set read_at=now() where n.recipient=actor and n.family=fam and n.personal=(selected='private')
    and n.read_at is null and (op='all' or n.id=(body->>'id')::uuid)
    and exists(select from private.visible_notifications v where v.id=n.id);
 elsif op is distinct from 'list' then raise exception 'Unknown operation';
 end if;
 if op<>'list' then return '{}'::jsonb; end if;
 perform private.schedule_reminders(actor);
 select coalesce(jsonb_object_agg(kind,r.offsets),'{}') into prefs from private.reminder_rules r where user_id=actor;
 with visible as materialized (
   select id,kind,rule,occurs,scheduled_at,title,target,destination,read_at from private.visible_notifications
   where recipient=actor and family=fam and personal=(selected='private')
 ), filtered as (
   select * from visible where (body->>'filter' is null or kind=body->>'filter')
    and (body->>'unread' is distinct from 'true' or read_at is null)
 ), page as (
   select * from filtered order by scheduled_at desc,id limit 30 offset least(300000,greatest(0,coalesce((body->>'offset')::int,0)))
 )
 select jsonb_build_object('rules',prefs,'linked',binding is not null,
   'telegram',exists(select from private.reminder_channels where user_id=actor and telegram_verified=binding),
   'unread',(select count(*) from visible where read_at is null),'total',(select count(*) from filtered),
   'items',coalesce((select jsonb_agg(to_jsonb(p) order by p.scheduled_at desc,p.id) from page p),'[]')) into result;
 return result;
end $$;
create function public.notification_center(body jsonb) returns jsonb language sql security invoker set search_path='' as $$
 select private.inbox(body);
$$;
revoke all on function private.inbox(jsonb),public.notification_center(jsonb) from public,anon,authenticated,service_role;
grant execute on function private.inbox(jsonb),public.notification_center(jsonb) to authenticated;

-- A changed link never inherits consent. Revoke pending work even before the next tick.
create function private.cancel_reminders() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_table_name='family_members' then
   delete from private.notifications where recipient=old.user_id and family=old.family_id;
   delete from private.push_subscriptions where user_id=old.user_id;
   delete from private.reminder_channels where user_id=old.user_id;
 elsif tg_table_name='calendar_events' then
   if tg_op='DELETE' then
     delete from private.notifications where kind in ('event','birthday') and source=old.id;
   else
     update private.notification_attempts a set state='cancelled' from private.notifications n
      where n.id=a.notification and n.kind in ('event','birthday') and n.source=old.id
        and a.state in ('pending','leased');
     -- The updated event may still occur later on the same local date.
     delete from private.notifications n where n.kind in ('event','birthday') and n.source=old.id
       and not exists(select from private.notification_attempts a where a.notification=n.id and a.state in ('sending','sent','unknown'));
   end if;
   delete from private.reminder_dates where event_id=old.id;
 elsif tg_table_name='telegram_notification_links' then
   if tg_op='DELETE' or new.verified_at is distinct from old.verified_at then
    delete from private.reminder_channels where user_id=old.user_id;
   end if;
   update private.notification_attempts a set state='cancelled'
    where a.channel='telegram' and a.device=old.user_id and a.state in ('pending','leased')
      and (tg_op='DELETE' or new.verified_at is distinct from old.verified_at or
       exists(select from private.notifications n where n.id=a.notification and n.kind in ('bot','shopping')));
 end if;
 return null;
end $$;
revoke all on function private.cancel_reminders() from public,anon,authenticated,service_role;
create trigger member_delivery_removed after delete on public.family_members for each row execute function private.cancel_reminders();
create trigger member_delivery_changed after update of status,role on public.family_members for each row
 when(old.status is distinct from new.status or old.role is distinct from new.role) execute function private.cancel_reminders();
create trigger calendar_delivery_changed after delete or update of start_day,local_time,timezone,rrule,reminders,family_id,owner_user_id,event_kind
 on public.calendar_events for each row execute function private.cancel_reminders();
create trigger telegram_delivery_removed after delete on public.telegram_notification_links for each row execute function private.cancel_reminders();
create trigger telegram_delivery_changed after update of verified_at,enabled on public.telegram_notification_links for each row
 when(old.verified_at is distinct from new.verified_at or (old.enabled and not new.enabled)) execute function private.cancel_reminders();
-- Only service_role may manage encrypted endpoints, project repeats, lease or finish jobs.
create function private.reminder_worker(body jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 op text:=body->>'action'; actor uuid:=(body->>'user')::uuid; job uuid:=(body->>'id')::uuid;
 lease_id uuid:=(body->>'token')::uuid; outcome text:=body->>'result'; result jsonb;
 a private.notification_attempts; notice_row record; address text;
begin
 if op in ('subscribe','unsubscribe','device') then
   if not exists(select from public.family_members where user_id=actor and status='active' and family_id=(body->>'family')::uuid)
     then raise exception 'Inactive'; end if;
   if op='subscribe' then
     delete from private.push_subscriptions where endpoint_hash=body->>'hash';
     if (select count(*) from private.push_subscriptions where user_id=actor)>=12 then raise exception 'Device limit'; end if;
     insert into private.push_subscriptions(user_id,endpoint_hash,encrypted_subscription) values(actor,body->>'hash',body->>'data');
   elsif op='unsubscribe' then
     delete from private.push_subscriptions where user_id=actor and endpoint_hash=body->>'hash';
   end if;
   return to_jsonb(exists(select from private.push_subscriptions where user_id=actor and endpoint_hash=body->>'hash'));
 elsif op='shopping' then
   perform private.schedule_reminders(null,(body->>'family')::uuid);
   return 'true';
 elsif op='series' then
   select coalesce(jsonb_agg(to_jsonb(e)),'[]') into result from (
    select id,start_day,rrule,version from public.calendar_events where event_kind<>'birthday' and rrule is not null
     and start_day<=current_date+3 order by id
   ) e;
   return result;
 elsif op='tick' then
   insert into private.reminder_dates(event_id,version,occurs)
   select r.id,r.version,r.day from jsonb_to_recordset(coalesce(body->'dates','[]')) as r(id uuid,version int,day date)
    join public.calendar_events e on e.id=r.id and e.version=r.version
   on conflict(event_id,occurs) do update set version=excluded.version;
   delete from private.reminder_dates where occurs<current_date-31;
   delete from private.shopping_alerts where added<now()-interval '30 days';
   update private.notification_attempts x set state='cancelled' from private.notifications i
     where i.id=x.notification and x.state in ('leased','pending') and i.scheduled_at<=now()-interval '6 hours';
   delete from private.notifications where scheduled_at<now()-interval '31 days' and rule<>'late';
   delete from private.notifications n where n.rule='late' and not exists(
     select from private.reminder_base b where b.source=n.source and b.kind=n.kind and b.occurs=n.occurs);
   perform private.schedule_reminders(null);
   return 'true';
 elsif op='claim' then
   -- Only a lease that never began an external request is safe to repeat.
   update private.notification_attempts set state='unknown',finished_at=now() where state='sending' and retry_at<now();
   with candidates as (
     select x.id from private.notification_attempts x join private.notifications i on i.id=x.notification
     where x.state in ('pending','leased') and x.retry_at<=now()
      and not exists(select from private.notification_attempts other where other.device=x.device and other.id<>x.id
       and other.state in ('pending','leased','sending') and (other.state='sending'
        or (other.state='leased' and other.retry_at>now()) or (other.retry_at,other.id)<(x.retry_at,x.id)))
      and (body->>'family' is null or (i.family=(body->>'family')::uuid and i.kind='shopping'))
      and (x.channel='push' and body->>'push'='true' or x.channel='telegram' and body->>'telegram'='true')
     order by x.retry_at,x.id limit 20 for update of x skip locked
   ), claimed as (
     update private.notification_attempts x set state='leased',token=gen_random_uuid(),retry_at=now()+interval '90 seconds'
     from candidates c where c.id=x.id returning x.id,x.token,x.device
   ) select coalesce(jsonb_agg(to_jsonb(c)),'[]') into result from claimed c;
   return result;
 end if;
 select * into a from private.notification_attempts where id=job and token=lease_id for update;
 if not found then return 'null'; end if;
 if op='begin' and a.state='leased' and a.retry_at>now() then
   select * into notice_row from private.visible_notifications where id=a.notification and scheduled_at>now()-interval '6 hours';
   if found then
     if a.channel='telegram' then
       select l.chat_id into address from public.telegram_notification_links l
       where l.user_id=notice_row.recipient and l.verified_at=a.binding and case
        when notice_row.kind in ('bot','shopping') then l.enabled
        else exists(select from private.reminder_channels c where c.user_id=l.user_id and c.telegram_verified=l.verified_at and c.enabled_at<=notice_row.scheduled_at) end;
     else
       select encrypted_subscription into address from private.push_subscriptions
        where user_id=notice_row.recipient and id=a.device and enabled_at=a.binding;
     end if;
   end if;
   if address is null then
     update private.notification_attempts set state='cancelled',finished_at=now() where id=job;
     return 'null';
   end if;
   update private.notification_attempts set state='sending',tries=tries+1,retry_at=now()+interval '2 minutes' where id=job;
   return jsonb_build_object('channel',a.channel,'address',address,'personal',notice_row.personal,'notification',notice_row.id,'kind',notice_row.kind,'recipient',notice_row.recipient);
 elsif op='finish' and a.state='sending' then
   if outcome='blocked' then
     if a.channel='telegram' then
       delete from private.reminder_channels where user_id=a.device and telegram_verified=a.binding;
       update public.telegram_notification_links set enabled=false where user_id=a.device and verified_at=a.binding;
     else
       delete from private.push_subscriptions where id=a.device and enabled_at=a.binding;
     end if;
   end if;
   update private.notification_attempts set
    state=case when outcome='retry' and tries<4 then 'pending' when outcome='sent' then 'sent' when outcome='unknown' then 'unknown' else 'failed' end,
    retry_at=now()+make_interval(secs=>greatest(30*power(2,tries-1),least(86400,(body->>'delay')::int))),
    finished_at=case when outcome='retry' and tries<4 then null else now() end,token=null where id=job;
   if outcome='retry' and a.channel='telegram' then
     update private.notification_attempts set retry_at=greatest(retry_at,now()+make_interval(secs=>least(86400,coalesce((body->>'delay')::int,30))))
     where channel='telegram' and device=a.device and state='pending';
   end if;
   return 'true';
 end if;
 return 'null';
end $$;
create function public.reminder_worker(body jsonb) returns jsonb language sql security invoker set search_path='' as $$
 select private.reminder_worker(body);
$$;
revoke all on function private.schedule_reminders(uuid,uuid),private.reminder_worker(jsonb),public.reminder_worker(jsonb) from public,anon,authenticated,service_role;
grant execute on function private.reminder_worker(jsonb),public.reminder_worker(jsonb) to service_role;
-- No second consumer for Telegram assistant alerts.
revoke execute on function public.bot_delivery(uuid,uuid,boolean),private.bot_delivery(uuid,uuid,boolean) from service_role;
