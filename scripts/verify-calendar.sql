set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('test.fin_admin'),true);
do $$
declare
 fam uuid:=current_setting('test.fin_family')::uuid;
 friend uuid:=current_setting('test.fin_member')::uuid;
 subject uuid; shared uuid; personal uuid; task uuid; note uuid; cmd jsonb;
begin
 select id into strict subject from public.family_members where user_id=friend and family_id=fam;
 cmd:=jsonb_build_object('action','save','family',fam,'scope','family','kind','birthday','title','Anna',
   'start','2000-02-29','timezone','Asia/Tashkent','rule','FREQ=YEARLY','subject',subject,
   'people',jsonb_build_array(friend),'reminders','["early","soon","today"]'::jsonb);
 shared:=public.save_calendar(cmd);
 if (select count(*) from public.birthday_schedule where event_id=shared and
      occurs=make_date(extract(year from now() at time zone 'Asia/Tashkent')::int+1,3,1)-1)<>3
    then raise exception 'FAIL: reminder dates'; end if;
 begin
   perform public.save_calendar(cmd);
   raise exception 'FAIL: duplicate birthday';
 exception when unique_violation then null; end;
 personal:=public.save_calendar((cmd-'subject'-'people')||'{"scope":"private","newTask":"Secret","due":"2030-02-02","newNote":"Secret note"}');
 select task_id,note_id into strict task,note from public.calendar_events where id=personal;
 begin
   perform public.save_calendar(cmd||jsonb_build_object('id',shared,'version',1,'task',task));
   raise exception 'FAIL: mixed scopes';
 exception when insufficient_privilege then null; end;
 perform public.save_calendar(cmd||jsonb_build_object('id',shared,'version',1,'action','skip','day','2030-02-28'));
 perform set_config('request.jwt.claim.sub',friend::text,true);
 if (select count(*) from public.calendar_events)<>1 or (select count(*) from public.event_attendees)<>1
  or (select count(*) from public.event_exceptions)<>1 or exists(select 1 from public.notes)
  or exists(select 1 from public.tasks) or exists(select 1 from public.birthday_schedule where event_id=personal)
  then raise exception 'FAIL: privacy'; end if;
 begin
   perform public.save_calendar(cmd||jsonb_build_object('id',shared,'version',2,'note',note));
   raise exception 'FAIL: foreign note';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',current_setting('test.fin_other'),true);
 if exists(select 1 from public.calendar_events) or exists(select 1 from public.event_attendees)
   or exists(select 1 from public.event_exceptions) or exists(select 1 from public.birthday_schedule)
   then raise exception 'FAIL: foreign calendar'; end if;
 perform set_config('request.jwt.claim.sub',current_setting('test.fin_admin'),true);
 perform public.save_calendar(cmd||jsonb_build_object('id',shared,'version',2,'action','delete'));
 if exists(select 1 from public.event_attendees) or exists(select 1 from public.birthday_schedule where event_id=shared)
   then raise exception 'FAIL: stale alerts'; end if;
end $$;
reset role;
select 'PASS: calendar access, linked sources, exceptions, unique birthdays and alerts';
