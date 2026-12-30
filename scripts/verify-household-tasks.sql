-- Disposable finance fixtures supply two families and three roles.
reset role;
select set_config('test.task_profile',gen_random_uuid()::text,true);
insert into public.member_profiles(id,family_id,display_name)
 values(current_setting('test.task_profile')::uuid,current_setting('test.fin_family')::uuid,'Child without login');
set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('test.fin_admin'),true);
do $$
declare
 fam uuid:=current_setting('test.fin_family')::uuid; child uuid:=current_setting('test.fin_child')::uuid;
 admin_id uuid:=auth.uid(); t uuid; personal uuid; standalone uuid; future uuid; linked uuid; cmd jsonb; series uuid;
 weekday date:=date '2096-01-31'; item uuid; r jsonb;
begin
 insert into public.shopping_items(visibility,family_id,title) values('family',fam,'Test supplies') returning id into linked;
 cmd:=jsonb_build_object('family',fam,'scope','family','title','Quick','action','create','requestId',gen_random_uuid());
 standalone:=public.task_command(cmd);
 if exists(select 1 from public.tasks where id=standalone and due_on is not null) then raise exception 'FAIL: date required'; end if;
 personal:=public.task_command(cmd||jsonb_build_object('scope','private','requestId',gen_random_uuid()));
 begin
  perform public.task_command(cmd||jsonb_build_object('scope','private','requestId',gen_random_uuid(),'shopping',linked));
  raise exception 'FAIL: cross-scope purchase';
 exception when insufficient_privilege then null; end;
 cmd:=cmd||jsonb_build_object('requestId',gen_random_uuid(),'title','Monthly','members',jsonb_build_array(child),
    'profiles',jsonb_build_array(current_setting('test.task_profile')),'shopping',linked,'due',weekday,'repeat','monthly',
    'checklist','[{"title":"First","done":false},{"title":"Second","done":true}]'::jsonb);
 t:=public.task_command(cmd);
 if t<>public.task_command(cmd) then raise exception 'FAIL replay'; end if;
 select series_id into strict series from public.tasks where id=t;
 select id into strict future from public.tasks where series_id=series and due_on=date '2096-02-29';
 if exists(select from public.task_checklist_items where task_id=future and done) then raise exception 'FAIL checklist copy'; end if;
 set local role service_role;
 perform public.extend_task_series();perform public.extend_task_series();
 set local role authenticated;
 perform set_config('request.jwt.claim.sub',child::text,true);
 if exists(select from public.tasks where id in (standalone,personal)) or not exists(select from public.tasks where id=t)
   then raise exception 'FAIL child scope'; end if;
 r:=jsonb_build_object('family',fam,'id',t,'version',1,'scope','family','action','edit');
 begin
   perform public.task_command(r||'{"title":"Bad"}');
   raise exception 'FAIL child edit';
 exception when insufficient_privilege then null; end;
 select id into strict item from public.task_checklist_items where task_id=t and sort_order=1;
 perform public.task_command(r||jsonb_build_object('action','check','item',item));
 perform public.task_command(r||'{"version":2,"action":"complete"}');
 if not exists(select from public.tasks where id=future and state='todo') then raise exception 'FAIL future closed'; end if;
 begin
   perform public.task_command(r||'{"version":2,"action":"complete"}');
   raise exception 'FAIL stale';
 exception when serialization_failure then null; end;
 perform public.task_command(r||'{"version":3,"action":"undo"}');
 perform set_config('request.jwt.claim.sub',current_setting('test.fin_other'),true);
 if exists(select from public.task_history where task_id=t) or exists(select from public.tasks where id=t)
    then raise exception 'FAIL foreign family'; end if;
 perform set_config('request.jwt.claim.sub',admin_id::text,true);
 perform public.task_command(r||'{"version":4,"action":"stop"}');
 if not exists(select from public.tasks where id=future and state='archived') or
    (select count(*) from public.task_history where task_id=t)<>5 then raise exception 'FAIL archive/history'; end if;
end $$;
reset role;
do $$ begin
 if private.task_next('2027-01-31','2027-02-28','monthly','{}')<>date '2027-03-31'
    or private.task_next('2027-01-01','2027-01-01','weekdays','{1,5}')<>date '2027-01-04'
 then raise exception 'FAIL schedule'; end if;
end $$;
select 'PASS: task recurrence, checklist, child rights, links, undo and history';
