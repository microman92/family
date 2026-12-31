-- Existing note-files remains private. All object keys are <record UUID>/<file UUID>.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('shopping-photos','shopping-photos',false,3145728,array['image/webp']),
 ('record-documents','record-documents',false,3145728,array['image/webp','text/plain']);

create table public.record_files(
 id uuid primary key, shopping_id uuid references public.shopping_items on delete cascade,
 task_id uuid references public.tasks on delete cascade,
 transaction_id uuid references public.finance_transactions on delete cascade,
 filename text not null check(length(filename) between 1 and 150),
 mime text not null check(mime in ('image/webp','text/plain')),
 bytes int not null check(bytes between 1 and 3145728),
 created_at timestamptz not null default now(),
 check(num_nonnulls(shopping_id,task_id,transaction_id)=1)
);
create index files_shopping on public.record_files(shopping_id);
create index files_tasks on public.record_files(task_id);
create index files_transactions on public.record_files(transaction_id);
alter table public.record_files enable row level security;
revoke all on public.record_files from public,anon,authenticated,service_role;
grant select on public.record_files to authenticated;
create policy read_record_files on public.record_files for select to authenticated using (
 exists(select from public.family_members where user_id=(select auth.uid()) and status='active' and role in ('admin','member'))
 and (exists(select from public.shopping_items where id=shopping_id and deleted_at is null)
 or exists(select from public.tasks t where t.id=record_files.task_id)
 or exists(select from public.finance_transactions t where t.id=record_files.transaction_id))
);
create table private.record_file_events(
 file_id uuid not null, action text not null check(action in ('attach','detach')),
 happened_at timestamptz not null default now(), actor uuid, bucket text not null, path text not null,
 removed_at timestamptz, primary key(file_id,action)
);
alter table private.record_file_events enable row level security;
revoke all on private.record_file_events from public,anon,authenticated,service_role;
create index file_cleanup_pending on private.record_file_events(happened_at) where action='detach' and removed_at is null;

create function private.track_record_file() returns trigger language plpgsql security definer set search_path='' as $$
declare r public.record_files;
begin
 if tg_table_name='shopping_items' then
   delete from public.record_files where shopping_id=old.id;
   return null;
 end if;
 if tg_op='DELETE' then r:=old; else r:=new; end if;
 insert into private.record_file_events(file_id,action,actor,bucket,path)
 values(r.id,case when tg_op='INSERT' then 'attach' else 'detach' end,auth.uid(),
  case when r.shopping_id is null then 'record-documents' else 'shopping-photos' end,
  coalesce(r.shopping_id,r.task_id,r.transaction_id)::text||'/'||r.id::text);
 return null;
end $$;
revoke all on function private.track_record_file() from public,anon,authenticated,service_role;
create trigger file_change after insert or delete on public.record_files for each row execute function private.track_record_file();
create trigger shopping_file_cleanup after update of deleted_at on public.shopping_items for each row
 when (new.deleted_at is not null and old.deleted_at is null) execute function private.track_record_file();

-- The user session must still have the same scope and version after binary upload.
create function private.record_file(body jsonb) returns uuid language plpgsql security definer set search_path='' as $$
declare
 fam uuid; f uuid; u uuid; k text:=body->>'kind'; target uuid:=(body->>'id')::uuid; key uuid:=(body->>'file')::uuid;
 rev int; b text;
begin
 select family_id into fam from public.family_members where user_id=auth.uid() and status='active' and role in ('member','admin') for share;
 if not found or fam is distinct from (body->>'family')::uuid then raise exception 'Denied' using errcode='42501'; end if;
 if body->>'scope'='private' then u:=auth.uid(); elsif body->>'scope'='family' then f:=fam; else raise exception 'Scope'; end if;
 if k='shopping' then
   select version into rev from public.shopping_items where id=target and deleted_at is null and family_id is not distinct from f and owner_user_id is not distinct from u for update;
 elsif k='task' then
   select version into rev from public.tasks where id=target and family_id is not distinct from f and owner_user_id is not distinct from u for update;
 elsif k='transaction' then
   select 1 into rev from public.finance_transactions where id=target and family_id is not distinct from f and owner_user_id is not distinct from u for update;
 end if;
 if rev is null then raise exception 'Denied' using errcode='42501'; end if;
 if rev is distinct from (body->>'version')::int then raise exception 'Changed' using errcode='PT409'; end if;
 if body->>'action'='detach' then
   delete from public.record_files where id=key and case k when 'shopping' then shopping_id when 'task' then task_id else transaction_id end=target;
 elsif body->>'action'='attach' then
   if (select count(*) from public.record_files where shopping_id=target or task_id=target or transaction_id=target)>=8 then raise exception 'Limit'; end if;
   b:=case when k='shopping' then 'shopping-photos' else 'record-documents' end;
   insert into public.record_files(id,shopping_id,task_id,transaction_id,filename,mime,bytes)
   select key,case when k='shopping' then target end,case when k='task' then target end,case when k='transaction' then target end,
      body->>'name',metadata->>'mimetype',(metadata->>'size')::int from storage.objects
    where bucket_id=b and name=target::text||'/'||key::text and created_at>now()-interval '15 minutes'
      and not exists(select from private.record_file_events where file_id=key);
 else raise exception 'Action'; end if;
 if not found then raise exception 'Missing file'; end if;
 return key;
end $$;
create function public.record_file(body jsonb) returns uuid language sql security invoker set search_path='' as $$
 select private.record_file(body);
$$;
revoke all on function private.record_file(jsonb),public.record_file(jsonb) from public,anon,authenticated,service_role;
grant execute on function private.record_file(jsonb),public.record_file(jsonb) to authenticated;

create function private.cleanup_records(b text, removed text[]) returns text[] language plpgsql security definer set search_path='' as $$
begin
 if b not in ('shopping-photos','record-documents') then raise exception 'Bucket'; end if;
 update private.record_file_events set removed_at=now() where action='detach' and bucket=b and path=any(removed) and removed_at is null;
 return array(
  select path from (
   select path from private.record_file_events where bucket=b and action='detach' and removed_at is null
   union
   select o.name from storage.objects o where bucket_id=b and created_at<now()-interval '1 hour'
   and not exists(select from public.record_files r where o.name=coalesce(r.shopping_id,r.task_id,r.transaction_id)::text||'/'||r.id::text)
  ) jobs order by path limit 50
 );
end $$;
create function public.cleanup_records(b text,removed text[]) returns text[] language sql security invoker set search_path='' as $$
 select private.cleanup_records(b,removed);
$$;
revoke all on function private.cleanup_records(text,text[]),public.cleanup_records(text,text[]) from public,anon,authenticated,service_role;
grant execute on function private.cleanup_records(text,text[]),public.cleanup_records(text,text[]) to service_role;
