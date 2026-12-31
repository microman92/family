reset role;
do $$
declare
 u uuid:=current_setting('test.fin_admin')::uuid;
 f uuid:=current_setting('test.fin_family')::uuid;
 stranger uuid:=current_setting('test.fin_member')::uuid;
 z text; d date; cnt int; ev uuid; t uuid; req jsonb; notice uuid; j jsonb; listing jsonb;
begin
 perform set_config('request.jwt.claim.sub',u::text,true);
 insert into public.telegram_notification_links(user_id,chat_id,verified_at,enabled)
 values(u,'85'||lpad(floor(random()*10000000000)::bigint::text,10,'0'),now()-interval '5 days',true);
 req:=jsonb_build_object('family',f,'scope','private');
 perform public.notification_center(req||'{"action":"telegram","enabled":true}');
 perform public.notification_center(req||'{"action":"rules","rules":{"task":["due","hour"],"bill":["due"],"event":["due"],"debt":["due"]}}');
 update private.reminder_rules set changed_at=now()-interval '2 days' where user_id=u;
 update private.reminder_channels set enabled_at=now()-interval '2 days' where user_id=u;
 update public.family_members set created_at=now()-interval '5 days' where user_id=u;
 insert into private.push_subscriptions(user_id,endpoint_hash,encrypted_subscription,enabled_at)
 values(u,gen_random_uuid()::text,'fixture',now()-interval '5 days');
 insert into public.calendar_events(owner_user_id,created_by,title,event_kind,start_day,local_time,timezone,updated_at)
 values(u,u,'Hidden','meeting',(now() at time zone 'UTC')::date,(now() at time zone 'UTC')::time,'UTC',now()-interval '1 hour') returning id into ev;
 perform public.reminder_worker('{"action":"tick"}');
 listing:=public.notification_center(req||'{"action":"list"}');
 if (select count(*) from private.notifications where source=ev)<>1 or not listing::text like '%Hidden%' then raise exception 'FAIL dedupe'; end if;
 select id into strict notice from private.notifications where source=ev;
 perform public.reminder_worker('{"action":"tick"}');
 perform public.reminder_worker('{"action":"claim","push":true}');
 select jsonb_build_object('id',id,'token',token) into strict j from private.notification_attempts
  where notification=notice and channel='push';
 if public.reminder_worker(j||'{"action":"begin"}')->>'kind' is distinct from 'event'
 or public.reminder_worker(j||'{"action":"begin"}') is distinct from 'null'::jsonb then raise exception 'FAIL duplicate push'; end if;
 perform public.reminder_worker(j||'{"action":"finish","result":"sent"}');
 perform public.reminder_worker('{"action":"tick"}');
 perform public.reminder_worker('{"action":"claim","push":true}');
 if (select count(*) from private.notification_attempts where notification=notice and channel='push' and state='sent')<>1
 then raise exception 'FAIL push replay'; end if;
 perform set_config('request.jwt.claim.sub',stranger::text,true);
 if public.notification_center(req||'{"action":"list"}')::text like '%Hidden%' or
 public.notification_center(req||'{"action":"list","scope":"family"}')::text like '%Hidden%' then raise exception 'FAIL private'; end if;
 perform public.notification_center(req||jsonb_build_object('action','read','id',notice));
 if exists(select from private.notifications where id=notice and read_at is not null) then raise exception 'FAIL read foreign'; end if;
 perform set_config('request.jwt.claim.sub',u::text,true);
 perform public.notification_center(req||jsonb_build_object('action','read','id',notice));
 if not exists(select from private.notifications where id=notice and read_at is not null) then raise exception 'FAIL mark'; end if;
 perform public.reminder_worker('{"action":"claim","telegram":true}');
 select jsonb_build_object('id',id,'token',token) into strict j from private.notification_attempts where notification=notice and channel='telegram';
 if public.reminder_worker(j||'{"action":"begin"}')->>'kind' is distinct from 'event'
 or public.reminder_worker(j||'{"action":"begin"}')<>'null' then raise exception 'FAIL exclusive'; end if;
 perform public.reminder_worker(j||'{"action":"finish","result":"retry","delay":120}');
 if not exists(select from private.notification_attempts where notification=notice and channel='telegram' and state='pending' and retry_at>=now()+interval '120 seconds')
 then raise exception 'FAIL retry after'; end if;
 update private.notification_attempts set retry_at=now() where notification=notice and channel='telegram';
 perform public.reminder_worker('{"action":"claim","telegram":true}');
 select jsonb_build_object('id',id,'token',token) into strict j from private.notification_attempts where notification=notice and channel='telegram';
 update public.telegram_notification_links set verified_at=now() where user_id=u;
 if public.reminder_worker(j||'{"action":"begin"}')<>'null' then raise exception 'FAIL relink'; end if;
 delete from public.calendar_events where id=ev;
 if exists(select from private.notifications where id=notice) then raise exception 'FAIL deletion'; end if;
 -- Choose a local time zone in which all three birthday slots have already fallen today.
 select name into strict z from pg_timezone_names where extract(hour from now() at time zone name) between 11 and 21 limit 1;
 d:=(now() at time zone z)::date;
 insert into public.calendar_events(owner_user_id,created_by,title,event_kind,start_day,rrule,timezone,updated_at,reminders)
 values(u,u,'Birthday','birthday',d,'FREQ=YEARLY',z,now()-interval '3 days',array['early','soon','today']) returning id into ev;
 perform public.reminder_worker('{"action":"tick"}');
 perform public.reminder_worker('{"action":"tick"}');
 if (select count(distinct rule) from private.notifications where source=ev)<>3 then raise exception 'FAIL birthday identities'; end if;
 update public.calendar_events set start_day=d+1,updated_at=now(),version=version+1 where id=ev;
 if exists(select from private.visible_notifications where source=ev) then raise exception 'FAIL obsolete birthday'; end if;
 select count(*) into cnt from private.live_reminders where source=ev and occurs=d+1 and scheduled_at<now();
 if cnt<>0 then raise exception 'FAIL retroactive birthday'; end if;
 delete from public.calendar_events where id=ev;
 insert into public.tasks(owner_user_id,created_by,title,due_on) values(u,u,'Test deadline',current_date-1) returning id into t;
 perform public.reminder_worker('{"action":"tick"}');
 if not exists(select from private.notifications where source=t and recipient=u) then raise exception 'FAIL task'; end if;
 update public.family_members set status='removed' where user_id=u;
 if exists(select from private.notifications where recipient=u) then raise exception 'FAIL removal'; end if;
 set local role authenticated;
 begin
  perform public.reminder_worker('{"action":"claim","telegram":true}');
  raise exception 'FAIL service only';
 exception when insufficient_privilege then null; end;
 reset role;
end $$;
select 'PASS: scoped inbox, access, dispatch, retry, relink, cancellation';
