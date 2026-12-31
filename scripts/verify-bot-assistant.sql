-- Disposable fixture in verify-local-db, run after the finance setup.
reset role;
do $$
declare
 uid uuid:=current_setting('test.fin_admin')::uuid;
 fam uuid:=current_setting('test.fin_family')::uuid;
 chat text:='87'||lpad(floor(random()*10000000000)::bigint::text,10,'0');
 session jsonb; draft jsonb; r jsonb; v uuid; before_n int; job jsonb;
begin
 insert into public.telegram_notification_links(user_id,chat_id,verified_at,enabled) values(uid,chat,now(),true);
 set local role authenticated;
 begin
   perform public.bot_step(chat,'begin','{"update":1}');
   raise exception 'FAIL public bot';
 exception when insufficient_privilege then null; end;
 set local role service_role;
 session:=public.bot_step(chat,'begin','{"update":1}');
 if session->>'status'<>'ok' or public.bot_step(chat,'begin','{"update":1}')->>'status'<>'duplicate' then raise exception 'FAIL retry'; end if;
 draft:=jsonb_build_object('mode','ready','actions',jsonb_build_array(
   '{"kind":"shopping","title":"Bread","scope":"family","unit":"pcs","quantity":"2"}'::jsonb,
   '{"kind":"note","title":"Private list","scope":"private","body":"note"}'::jsonb,
   jsonb_build_object('kind','task','scope','private','title','Call','date',current_date+2),
   jsonb_build_object('kind','event','scope','family','title','Walk','date',current_date+2,'time','14:30','reminder',(current_date+2)+time '14:00'),
   jsonb_build_object('kind','receivable','scope','private','title','Bot receivable','amount','15000','date',current_date+1),
   jsonb_build_object('kind','payable','scope','family','title','Bot payable','amount','23000','date',current_date+1)));
 r:=public.bot_step(chat,'draft',jsonb_build_object('revision',session->>'revision','draft',draft));
 v:=(r->>'revision')::uuid;
 if public.bot_step(chat,'confirm',jsonb_build_object('revision',session->>'revision'))->>'status'<>'stale' then raise exception 'FAIL stale'; end if;
 reset role;
 if exists(select from public.shopping_items where family_id=fam and title='Bread') then raise exception 'FAIL no confirm'; end if;
 select count(*) into before_n from public.finance_transactions;
 update public.telegram_notification_links set enabled=false where user_id=uid;
 set local role service_role;
 if public.bot_step(chat,'confirm',jsonb_build_object('revision',v))->>'status'<>'disabled' then raise exception 'FAIL disabled'; end if;
 reset role;
 update public.telegram_notification_links set enabled=true where user_id=uid;
 set local role service_role;
 if public.bot_step(chat,'confirm',jsonb_build_object('revision',v))->>'status'<>'saved' then raise exception 'FAIL save'; end if;
 if public.bot_step(chat,'confirm',jsonb_build_object('revision',v))->>'status'<>'stale' then raise exception 'FAIL replay'; end if;
 session:=public.bot_step(chat,'begin','{"update":2}');
 r:=public.bot_step(chat,'list',jsonb_build_object('revision',session->>'revision','kind','receivable','scope','private'));
 if not exists(select 1 from jsonb_array_elements_text(r->'lines') x where x like 'Bot receivable%') then raise exception 'FAIL list'; end if;
 reset role;
 if (select count(*) from public.finance_transactions)<>before_n+2 or
    (select count(*) from public.shopping_items where family_id=fam and title='Bread')<>1 or
    not exists(select from public.tasks where owner_user_id=uid and title='Call') or
    not exists(select from public.notes where owner_user_id=uid and title='Private list') or
    not exists(select from public.calendar_events where family_id=fam and title='Walk') or
    not exists(select from public.debts where family_id=fam and counterparty='Bot payable' and direction='payable' and principal_amount=23000)
 then raise exception 'FAIL sources'; end if;
 update private.bot_alerts set due=now(),retry_at=now() where actor=uid;
 set local role service_role;
 perform public.reminder_worker('{"action":"tick"}');
 job:=public.reminder_worker('{"action":"claim","telegram":true}')->0;
 if job is null or public.reminder_worker(job||'{"action":"begin"}')->>'kind' is distinct from 'bot'
   or public.reminder_worker('{"action":"claim","telegram":true}')<>'[]'::jsonb then raise exception 'FAIL claim'; end if;
 perform public.reminder_worker(job||'{"action":"finish","result":"sent"}');
 reset role;
 delete from public.telegram_notification_links where user_id=uid;
 if exists(select from private.bot_sessions where actor=uid) then raise exception 'FAIL unlink'; end if;
end $$;
reset role;
select 'PASS: linked bot identity, privacy, confirmation, retry, sources and reminder lease';
