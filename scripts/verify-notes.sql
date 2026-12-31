reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('test.fin_admin'),true);
do $$
declare
 fam uuid:=current_setting('test.fin_family')::uuid; admin_id uuid:=auth.uid();
 personal uuid; shared uuid; ev uuid; work uuid; cmd jsonb; edit jsonb;
begin
 cmd:=jsonb_build_object('family',fam,'scope','private','action','create','title','SecretManual',
   'requestId',gen_random_uuid(),'folder','Kitchen','tags','["SecretTag"]'::jsonb,'text','Список ингредиентов: морковь');
 personal:=public.note_command(cmd);
 if personal<>public.note_command(cmd) or not exists(select from public.find_notes(fam,true,false,'морковь') where id=personal)
   then raise exception 'FAIL own search'; end if;
 if not exists(select from public.find_notes(fam,true,false,'морковь','secrettag') where id=personal)
    or exists(select from public.find_notes(fam,true,false,'морковь','different') where id=personal)
    then raise exception 'FAIL exact tag'; end if;
 shared:=public.note_command(cmd||jsonb_build_object('scope','family','requestId',gen_random_uuid(),'title','PublicManual','text','General','tags','[]'::jsonb));
 edit:=jsonb_build_object('family',fam,'scope','private','id',personal,'version',1);
 ev:=public.save_calendar(jsonb_build_object('action','save','family',fam,'scope','family','kind','plan','title','Test',
   'start','2030-01-01','timezone','Asia/Tashkent'));
 perform public.note_command(jsonb_build_object('family',fam,'scope','family','id',shared,'version',1,'action','linkEvent','linked',ev));
 if not exists(select from public.calendar_events where id=ev and note_id=shared and version=2)
 then raise exception 'FAIL same scope'; end if;
 begin
   perform public.save_calendar(jsonb_build_object('family',fam,'scope','family','id',ev,'version',1,'action','delete'));
   raise exception 'FAIL stale calendar'; exception when sqlstate 'PT409' then null; end;
 work:=public.task_command(jsonb_build_object('action','create','family',fam,'scope','family','requestId',gen_random_uuid(),'title','General'));
 begin
   perform public.note_command(edit||jsonb_build_object('action','linkEvent','linked',ev));
   raise exception 'FAIL mixed event'; exception when insufficient_privilege then null; end;
 begin
   perform public.note_command(edit||jsonb_build_object('action','linkTask','linked',work));
   raise exception 'FAIL mixed task'; exception when insufficient_privilege then null; end;
 begin
   perform public.note_command(edit||'{"action":"share"}');
   raise exception 'FAIL no confirmation'; exception when insufficient_privilege then null; end;
 perform public.note_command(edit||'{"action":"shopping","selection":"морковь"}');
 if not exists(select from public.shopping_items where owner_user_id=admin_id and title='морковь') then raise exception 'FAIL selection'; end if;
 begin
   perform public.note_command(edit||'{"action":"edit","title":"Outdated"}');
   raise exception 'FAIL conflict'; exception when sqlstate 'PT409' then null; end;
 perform public.note_command(edit||'{"action":"task","title":"Test","version":2}');
 begin
   perform public.note_command(edit||'{"action":"share","confirmed":true,"version":3}');
   raise exception 'FAIL link leak'; exception when invalid_parameter_value then null; end;
 perform set_config('request.jwt.claim.sub',current_setting('test.fin_member'),true);
 if exists(select from public.notes where id=personal)
   or exists(select from public.find_notes(fam,true,false,'морковь') where id=personal)
   or exists(select from public.find_notes(fam,false,false,'SecretTag') where id=personal)
   or exists(select from public.note_tags where note_id=personal)
   or exists(select from public.note_tasks where note_id=personal)
   or exists(select from public.note_activity where note_id=personal)
   or not exists(select from public.find_notes(fam,false,false,'PublicManual') where id=shared)
 then raise exception 'FAIL visibility'; end if;
 begin
   perform public.note_command(edit||'{"action":"pin","version":3}');
   raise exception 'FAIL guessed id'; exception when insufficient_privilege then null; end;
 -- The family admin must also lose access when the author takes a note private again.
 personal:=public.note_command(cmd||jsonb_build_object('requestId',gen_random_uuid(),'title','MemberOnly'));
 edit:=jsonb_build_object('family',fam,'scope','private','id',personal,'version',1,'confirmed',true);
 perform public.note_command(edit||'{"action":"share"}');
 perform set_config('request.jwt.claim.sub',admin_id::text,true);
 if not exists(select from public.notes where id=personal and family_id=fam) then raise exception 'FAIL confirmed share'; end if;
 begin
   perform public.note_command(edit||'{"action":"personal","scope":"family","version":2}');
   raise exception 'FAIL non-author move'; exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',current_setting('test.fin_member'),true);
 perform public.note_command(edit||'{"action":"personal","scope":"family","version":2}');
 perform set_config('request.jwt.claim.sub',admin_id::text,true);
 if exists(select from public.notes where id=personal) or exists(select from public.note_activity where note_id=personal)
    or exists(select from public.find_notes(fam,false,false,'MemberOnly'))
 then raise exception 'FAIL private against admin'; end if;
 perform set_config('request.jwt.claim.sub',current_setting('test.fin_other'),true);
 if exists(select from public.find_notes(fam,false,false,'PublicManual')) or exists(select from public.note_activity where note_id=shared)
 then raise exception 'FAIL foreign family'; end if;
end $$;
reset role;
select 'PASS: notes search, visibility, activity, version conflicts, selection, links and publishing';
