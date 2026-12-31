-- Extend the existing calendar and Telegram notes in place.
alter table public.notes
 drop constraint notes_body_markdown_check,
 add constraint notes_body_limit check(length(body_markdown)<=30000),
 add column folder text not null default '' check(length(folder)<=60),
 add column pinned boolean not null default false,
 add column archived boolean not null default false,
 add column updated_at timestamptz not null default now(),
 add column creation_key uuid,
 add constraint notes_request unique(created_by,creation_key),
 add column document tsvector generated always as (
   to_tsvector('russian'::regconfig,title||' '||folder||' '||body_markdown)
 ) stored;
create index notes_document on public.notes using gin(document);

create table public.note_tags (
 note_id uuid references public.notes on delete cascade,
 tag text not null check(length(btrim(tag)) between 1 and 32),
 primary key(note_id,tag)
);
create table public.note_tasks (
 note_id uuid references public.notes on delete cascade,
 task_id uuid references public.tasks on delete cascade,
 primary key(note_id,task_id)
);
create index note_tasks_task on public.note_tasks(task_id);
create table public.note_activity (
 note_id uuid references public.notes on delete cascade,
 version int not null, action text not null, at timestamptz not null default now(),
 primary key(note_id,version)
);
create table public.note_attachments (
 id uuid primary key,
 note_id uuid not null references public.notes on delete cascade,
 filename text not null check(length(filename) between 1 and 150),
 mime text not null check(mime in ('image/webp','text/plain')),
 bytes integer not null check(bytes between 1 and 3145728)
);
create index note_attachments_note on public.note_attachments(note_id);
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('note-files','note-files',false,3145728,array['image/webp','text/plain']);
-- The private bucket has no direct user upload or read policy. Links are signed by the server.
alter table public.note_tags enable row level security;
revoke all on public.note_tags from public,anon,authenticated,service_role;
grant select on public.note_tags to authenticated;
create policy note_tags_read on public.note_tags for select to authenticated
 using(exists(select from public.notes n where n.id=note_id));
alter table public.note_attachments enable row level security;
revoke all on public.note_attachments from public,anon,authenticated,service_role;
grant select on public.note_attachments to authenticated;
create policy note_attachments_read on public.note_attachments for select to authenticated
 using(exists(select from public.notes n where n.id=note_id));
alter table public.note_tasks enable row level security;
revoke all on public.note_tasks from public,anon,authenticated,service_role;
grant select on public.note_tasks to authenticated;
create policy note_tasks_read on public.note_tasks for select to authenticated
 using(exists(select from public.notes n where n.id=note_id));
alter table public.note_activity enable row level security;
revoke all on public.note_activity from public,anon,authenticated,service_role;
grant select on public.note_activity to authenticated;
create policy note_activity_read on public.note_activity for select to authenticated
 using(exists(select from public.notes n where n.id=note_id));

-- Search is evaluated as the caller. Metadata, matches and excerpts share the note's RLS.
create function public.find_notes(fam uuid, personal boolean, archived_only boolean, term text, exact_tag text default null)
returns setof public.notes language sql stable security invoker set search_path='' as $$
 select n.* from public.notes n where
 (case when personal then n.owner_user_id=auth.uid() else n.family_id=fam end)
 and (exact_tag is null or exists(select from public.note_tags t where t.note_id=n.id and t.tag=exact_tag))
 and n.archived=archived_only and (
   btrim(term)='' or n.document @@ websearch_to_tsquery('russian',left(term,150))
   or strpos(lower(n.title||' '||n.folder||' '||n.body_markdown),lower(left(term,150)))>0
   or exists(select from public.note_tags t where t.note_id=n.id and strpos(t.tag,lower(left(term,150)))>0)
 )
 order by n.pinned desc,n.updated_at desc,n.id;
$$;
revoke all on function public.find_notes(uuid,boolean,boolean,text,text) from public,anon,authenticated,service_role;
grant execute on function public.find_notes(uuid,boolean,boolean,text,text) to authenticated;

-- Also guard writes from the calendar while another session changes visibility.
create function private.check_event_note() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.note_id is not null and not exists(select from public.notes n where n.id=new.note_id
   and n.family_id is not distinct from new.family_id and n.owner_user_id is not distinct from new.owner_user_id for share)
 then raise exception 'Invalid note scope' using errcode='42501'; end if;
 return new;
end $$;
revoke all on function private.check_event_note() from public,anon,authenticated,service_role;
create trigger event_note_scope before insert or update of family_id,owner_user_id,note_id on public.calendar_events
 for each row execute function private.check_event_note();

create function private.note_command(body jsonb) returns uuid language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid(); fam uuid; f uuid; u uuid; op text:=body->>'action';
 target uuid:=(body->>'id')::uuid; req uuid:=(body->>'requestId')::uuid; n public.notes;
 linked uuid:=(body->>'linked')::uuid; v integer; label text; tags text[]; file_id uuid;
begin
 select family_id into fam from public.family_members where user_id=actor and status='active' and role in ('admin','member') for share;
 if not found or fam is distinct from (body->>'family')::uuid or body->>'scope' is null or body->>'scope' not in ('family','private')
   then raise exception 'Denied' using errcode='42501'; end if;
 if body->>'scope'='private' then u:=actor; else f:=fam; end if;
 if op is null or octet_length(body::text)>150000 then raise exception 'Invalid command'; end if;
 if op='create' then
   if req is null then raise exception 'Missing request'; end if;
   insert into public.notes(family_id,owner_user_id,title,created_by,creation_key)
    values(f,u,btrim(body->>'title'),actor,req)
    on conflict(created_by,creation_key) do nothing returning id into target;
   if not found then
     select id into strict target from public.notes where created_by=actor and creation_key=req
       and family_id is not distinct from f and owner_user_id is not distinct from u;
     return target;
   end if;
 else
   select * into n from public.notes where id=target and family_id is not distinct from f
     and owner_user_id is not distinct from u for update;
   if not found then raise exception 'Denied' using errcode='42501'; end if;
   if n.version is distinct from (body->>'version')::int then raise exception 'Conflict' using errcode='PT409'; end if;
   if n.archived<>(op='restore') and op<>'detach' then raise exception 'Archived'; end if;
 end if;
 if op in ('create','edit') then
   tags:=array(select distinct lower(btrim(value)) from jsonb_array_elements_text(body->'tags') where btrim(value)<>'');
   if cardinality(tags)>12 then raise exception 'Tag limit'; end if;
   update public.notes set title=btrim(body->>'title'),body_markdown=coalesce(body->>'text',''),
     folder=btrim(coalesce(body->>'folder','')) where id=target;
   delete from public.note_tags where note_id=target;
   insert into public.note_tags(note_id,tag) select target,unnest(tags);
 elsif op in ('archive','restore') then
   update public.notes set archived=(op='archive') where id=target;
 elsif op='pin' then
   update public.notes set pinned=not pinned where id=target;
 elsif op in ('share','personal') then
   if (body->>'confirmed') is distinct from 'true' or n.created_by<>actor or (op='share')<>(u is not null)
     then raise exception 'Denied' using errcode='42501'; end if;
   if exists(select from public.note_tasks where note_id=target) or exists(select from public.calendar_events where note_id=target)
     then raise exception 'Unlink first' using errcode='22023'; end if;
   update public.notes set family_id=case when op='share' then fam end,
     owner_user_id=case when op='personal' then actor end where id=target;
 elsif op='task' then
   linked:=private.task_command(jsonb_build_object('family',fam,'scope',body->>'scope','title',btrim(body->>'title'),
     'action','create','requestId',gen_random_uuid(),'due',body->>'due'));
   insert into public.note_tasks values(target,linked);
 elsif op='shopping' then
   label:=btrim(body->>'selection');
   if label is null or length(label) not between 1 and 200 or strpos(n.body_markdown,label)=0
      then raise exception 'Invalid selection'; end if;
   insert into public.shopping_items(visibility,family_id,owner_user_id,title) values(body->>'scope',f,u,label);
 elsif op='linkTask' then
   if not exists(select from public.tasks t where t.id=linked and not t.archived
     and t.family_id is not distinct from f and t.owner_user_id is not distinct from u for share)
     then raise exception 'Denied' using errcode='42501'; end if;
   insert into public.note_tasks values(target,linked);
 elsif op='unlinkTask' then
   delete from public.note_tasks where note_id=target and task_id=linked;
   if not found then raise exception 'Missing link'; end if;
 elsif op in ('linkEvent','unlinkEvent') then
   update public.calendar_events e set note_id=case when op='linkEvent' then target end,version=e.version+1
   where e.id=linked and e.family_id is not distinct from f and e.owner_user_id is not distinct from u
     and ((op='linkEvent' and e.note_id is null) or (op='unlinkEvent' and e.note_id=target));
   if not found then raise exception 'Denied' using errcode='42501'; end if;
 elsif op='attach' then
   file_id:=(body->>'file')::uuid;
   if exists(select from private.note_file_cleanup where path=target::text||'/'||file_id::text) then raise exception 'Removed file'; end if;
   if (select count(*) from public.note_attachments where note_id=target)>=8 then raise exception 'Attachment limit'; end if;
   insert into public.note_attachments(id,note_id,filename,mime,bytes)
    select file_id,target,body->>'name',metadata->>'mimetype',(metadata->>'size')::integer from storage.objects
    where bucket_id='note-files' and created_at > now()-interval '15 minutes' and name=target::text||'/'||file_id::text;
   if not found then raise exception 'Missing file'; end if;
 elsif op='detach' then
   delete from public.note_attachments where id=linked and note_id=target;
   if not found then raise exception 'Missing file'; end if;
 else raise exception 'Unknown action';
 end if;
 update public.notes set version=version+case when op='create' then 0 else 1 end,updated_at=clock_timestamp()
 where id=target returning version into v;
 insert into public.note_activity values(target,v,op,now());
 return target;
end $$;
create function public.note_command(body jsonb) returns uuid language sql security invoker set search_path='' as $$
 select private.note_command(body);
$$;
revoke all on function private.note_command(jsonb),public.note_command(jsonb) from public,anon,authenticated,service_role;
grant execute on function private.note_command(jsonb),public.note_command(jsonb) to authenticated;

create table private.note_file_cleanup (
 path text primary key, queued_at timestamptz not null default now()
);
alter table private.note_file_cleanup enable row level security;
revoke all on private.note_file_cleanup from public,anon,authenticated,service_role;
create function private.queue_note_file() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into private.note_file_cleanup(path) values(old.note_id::text||'/'||old.id::text) on conflict do nothing;
 return old;
end $$;
revoke all on function private.queue_note_file() from public,anon,authenticated,service_role;
create trigger discard_file after delete on public.note_attachments for each row execute function private.queue_note_file();
create function private.note_cleanup(removed text[]) returns text[] language plpgsql security definer set search_path='' as $$
begin
 delete from private.note_file_cleanup where path=any(removed);
 -- Recover uploads interrupted before metadata registration.
 insert into private.note_file_cleanup(path)
 select o.name from storage.objects o where o.bucket_id='note-files'
 and o.created_at < now()-interval '1 hour' and not exists (
   select from public.note_attachments a where a.id::text=split_part(o.name,'/',2) and a.note_id::text=split_part(o.name,'/',1)
 ) on conflict do nothing;
 return array(select path from private.note_file_cleanup order by queued_at limit 50);
end $$;
create function public.note_cleanup(removed text[]) returns text[] language sql security invoker set search_path='' as $$
 select private.note_cleanup(removed);
$$;
revoke all on function private.note_cleanup(text[]),public.note_cleanup(text[]) from public,anon,authenticated,service_role;
grant execute on function private.note_cleanup(text[]),public.note_cleanup(text[]) to service_role;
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
     union all select title from public.notes where family_id is not distinct from f and owner_user_id is not distinct from u and not archived and args->>'kind'='note'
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
