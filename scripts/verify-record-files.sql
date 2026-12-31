reset role;
do $$
declare
 u uuid:=current_setting('test.fin_admin')::uuid; fam uuid:=current_setting('test.fin_family')::uuid;
 t uuid; file_id uuid:=gen_random_uuid(); cmd jsonb;
begin
 perform set_config('request.jwt.claim.sub',u::text,true);
 insert into public.shopping_items(visibility,owner_user_id,title) values('private',u,'Fixture') returning id into t;
 insert into public.record_files(id,shopping_id,filename,mime,bytes) values(file_id,t,'picture.webp','image/webp',123);
 cmd:=jsonb_build_object('family',fam,'id',t,'kind','shopping','version',1,'file',file_id,'action','detach','scope','private');
 set local role authenticated;
 if not exists(select from public.record_files where id=file_id) then raise exception 'FAIL own'; end if;
 begin
  perform public.record_file(cmd||jsonb_build_object('id',gen_random_uuid()));
  raise exception 'FAIL orphan file association'; exception when insufficient_privilege then null; end;
 begin
  perform public.record_file(cmd||'{"scope":"family"}');
  raise exception 'FAIL scope'; exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',current_setting('test.fin_member')::uuid::text,true);
 if exists(select from public.record_files where id=file_id) then raise exception 'FAIL private metadata'; end if;
 begin
  perform public.record_file(cmd);
  raise exception 'FAIL detach foreign'; exception when insufficient_privilege then null; end;
 begin
  perform public.cleanup_records('shopping-photos','{}');
  raise exception 'FAIL cleanup access'; exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',u::text,true);
 begin
  perform public.record_file(cmd||'{"version":9}');
  raise exception 'FAIL version'; exception when sqlstate 'PT409' then null; end;
 perform public.record_file(cmd);
 reset role;
 if not (t::text||'/'||file_id::text=any(public.cleanup_records('shopping-photos','{}'))) then raise exception 'FAIL deletion queue'; end if;
 insert into public.tasks(owner_user_id,created_by,title) values(u,u,'My file fixture') returning id into t;
 file_id:=gen_random_uuid();
 insert into public.record_files(id,task_id,filename,mime,bytes) values(file_id,t,'task.txt','text/plain',4);
 cmd:=cmd||jsonb_build_object('id',t,'file',file_id,'kind','task');
 set local role authenticated;
 if not exists(select from public.record_files where id=file_id) then raise exception 'FAIL task file'; end if;
 perform public.record_file(cmd);
 reset role;
 select id into strict t from public.finance_transactions where family_id=fam limit 1;
 file_id:=gen_random_uuid();
 insert into public.record_files(id,transaction_id,filename,mime,bytes) values(file_id,t,'receipt.txt','text/plain',4);
 cmd:=cmd||jsonb_build_object('id',t,'file',file_id,'kind','transaction','scope','family');
 set local role authenticated;
 if not exists(select from public.record_files where id=file_id) then raise exception 'FAIL receipt'; end if;
 perform public.record_file(cmd);
 reset role;
 if exists(select from storage.buckets where id in ('shopping-photos','record-documents','note-files') and public) then raise exception 'FAIL public bucket'; end if;
end $$;
select 'PASS: owner, private file isolation, access, stale version, cleanup';