-- One short-lived conversation per confirmed link. Only the webhook may call these RPCs.
create table private.bot_sessions (
 actor uuid primary key references public.telegram_notification_links(user_id) on delete cascade,
 verified timestamptz not null, family uuid not null references public.families on delete cascade,
 ai boolean not null default false, revision uuid not null default gen_random_uuid(),
 draft jsonb, expires timestamptz, rate_start timestamptz not null default now(), hits int not null default 0
);
create table private.bot_receipts(
 actor uuid references private.bot_sessions(actor) on delete cascade, update_id bigint,
 received timestamptz not null default now(), primary key(actor,update_id)
);
create index bot_receipts_age on private.bot_receipts(received);
create table private.bot_alerts(
 id uuid primary key default gen_random_uuid(), actor uuid not null references private.bot_sessions(actor) on delete cascade,
 family uuid not null references public.families on delete cascade, verified timestamptz not null,
 scope text not null check(scope in ('private','family')), kind text not null, source uuid not null,
 due timestamptz not null, retry_at timestamptz not null, attempts int not null default 0,
 lease uuid, sent_at timestamptz, unique(actor,kind,source,due)
);
create index bot_alerts_due on private.bot_alerts(retry_at) where sent_at is null;
alter table private.bot_sessions enable row level security;
alter table private.bot_receipts enable row level security;
alter table private.bot_alerts enable row level security;
revoke all on private.bot_sessions,private.bot_receipts,private.bot_alerts from public,anon,authenticated,service_role;

create function private.bot_write(actor_id uuid, fam uuid, verified_at timestamptz, actions jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare
 a jsonb; v text; k text; label text; zone text; f uuid; owner_id uuid; target uuid; tx uuid;
 day date; today date; alert_at timestamptz;
begin
 if jsonb_typeof(actions) is distinct from 'array' or jsonb_array_length(actions) not between 1 and 12
   then raise exception 'Invalid draft'; end if;
 -- Only use the identity recovered from the verified private chat, never the model output.
 perform set_config('request.jwt.claim.sub',actor_id::text,true);
 for a in select value from jsonb_array_elements(actions) loop
   v:=a->>'scope'; k:=a->>'kind'; label:=btrim(a->>'title'); day:=nullif(a->>'date','')::date;
   if v is null or v not in ('family','private') or label is null or length(label) not between 1 and 100
      then raise exception 'Invalid item'; end if;
   f:=case when v='family' then fam end; owner_id:=case when v='private' then actor_id end;
   zone:=private.budget_zone(v,coalesce(f,owner_id));
   today:=(now() at time zone zone)::date;
   if k='shopping' then
     insert into public.shopping_items(visibility,family_id,owner_user_id,title,planned_qty,unit,due_date)
       values(v,f,owner_id,label,(a->>'quantity')::numeric,a->>'unit',day) returning id into target;
   elsif k='note' then
     insert into public.notes(family_id,owner_user_id,created_by,title,body_markdown)
       values(f,owner_id,actor_id,label,coalesce(a->>'body','')) returning id into target;
   elsif k='task' then
     insert into public.tasks(family_id,owner_user_id,created_by,title,due_on,assigned_to)
       values(f,owner_id,actor_id,label,day,actor_id) returning id into target;
   elsif k='event' then
     target:=private.save_calendar(jsonb_build_object('action','save','family',fam,'scope',v,
       'kind','meeting','title',label,'description',a->>'body','location',a->>'location','start',day,
       'time',nullif(a->>'time',''),'timezone',zone,'people',case when f is null then '[]'::jsonb else jsonb_build_array(actor_id) end));
   elsif k in ('payable','receivable') then
     -- Opening debt records an obligation, never moves cash or marks it settled.
     tx:=private.record_debt(v,coalesce(f,owner_id),gen_random_uuid(),jsonb_build_object(
       'kind','balance','party',label,'date',today,'due',day,'count',1,'principal',a->>'amount',
       'interest','0','fee','0','direction',k));
     select id into strict target from public.debts where opening_tx=tx;
   else raise exception 'Unsupported action';
   end if;
   if nullif(a->>'reminder','') is not null then
     alert_at:=(a->>'reminder')::timestamp at time zone zone;
     if alert_at<=now() or not isfinite(alert_at) then raise exception 'Expired reminder'; end if;
     insert into private.bot_alerts(actor,family,verified,scope,kind,source,due,retry_at)
       values(actor_id,fam,verified_at,v,k,target,alert_at,alert_at);
   end if;
 end loop;
end $$;
revoke all on function private.bot_write(uuid,uuid,timestamptz,jsonb) from public,anon,authenticated,service_role;

create function private.bot_step(chat text, op text, args jsonb) returns jsonb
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
     union all select title||' · '||to_char(due_on,'DD.MM.YYYY') from public.tasks where
       family_id is not distinct from f and owner_user_id is not distinct from u and status='open' and args->>'kind'='task'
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
create function public.bot_step(chat text,op text,args jsonb) returns jsonb language sql security invoker set search_path='' as $$
 select private.bot_step(chat,op,args);
$$;
revoke all on function private.bot_step(text,text,jsonb),public.bot_step(text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.bot_step(text,text,jsonb),public.bot_step(text,text,jsonb) to service_role;

-- No titles or amounts are stored in the queue. Resolve the current record on delivery.
create function private.bot_delivery(finished uuid,token uuid,delivered boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 if finished is not null then
   update private.bot_alerts set sent_at=case when delivered then now() end,lease=null
    where id=finished and lease=token and sent_at is null;
   return '[]'::jsonb;
 end if;
 update private.bot_sessions set draft=null,revision=gen_random_uuid() where draft is not null and expires<now();
 delete from private.bot_receipts where received<now()-interval '48 hours';
 delete from private.bot_alerts where due<now()-interval '48 hours';
 with ready as (
   select a.id,l.chat_id,a.kind,a.scope,
   case
    when a.kind='event' then (select e.title from public.calendar_events e where e.id=a.source and e.version=1
      and e.visibility=a.scope and coalesce(e.family_id,e.owner_user_id)=case when a.scope='family' then a.family else a.actor end)
    when a.kind='task' then (select t.title from public.tasks t where t.id=a.source and t.status='open' and t.version=1)
    when a.kind='shopping' then (select s.title from public.shopping_items s where s.id=a.source and s.deleted_at is null and s.remaining_qty>0)
    when a.kind='note' then (select n.title from public.notes n where n.id=a.source and n.version=1)
    when a.kind in ('payable','receivable') then (select d.counterparty from public.debts d where d.id=a.source and exists (
      select 1 from public.debt_installments i where i.debt_id=d.id and i.principal_left+i.interest_left+i.fee_left>0))
   end as label
   from private.bot_alerts a join public.telegram_notification_links l on l.user_id=a.actor and l.verified_at=a.verified and l.enabled
     join public.family_members m on m.user_id=a.actor and m.family_id=a.family and m.status='active' and m.role in ('member','admin')
   where a.sent_at is null and a.retry_at<=now() and a.attempts<4 and a.due>=now()-interval '6 hours'
   order by a.due limit 20 for update of a skip locked
 ), claimed as (
   update private.bot_alerts a set attempts=attempts+1,lease=gen_random_uuid(),retry_at=now()+interval '3 minutes'
   from ready r where a.id=r.id returning a.id,a.lease,r.chat_id,r.kind,r.label,r.scope
 ) select coalesce(jsonb_agg(to_jsonb(c)) filter(where c.label is not null),'[]'::jsonb) into result from claimed c;
 return result;
end $$;
create function public.bot_delivery(finished uuid,token uuid,delivered boolean) returns jsonb language sql security invoker set search_path='' as $$
 select private.bot_delivery(finished,token,delivered);
$$;
revoke all on function private.bot_delivery(uuid,uuid,boolean),public.bot_delivery(uuid,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function private.bot_delivery(uuid,uuid,boolean),public.bot_delivery(uuid,uuid,boolean) to service_role;
