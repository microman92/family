-- Project-owned schemas. Checking effective grants also covers inherited PUBLIC access.
do $$
declare r record;
begin
 for r in select oid,relname,relkind,relrowsecurity,reloptions from pg_class
   where relnamespace in ('public'::regnamespace,'private'::regnamespace)
     and relkind in ('r','p','v','m') loop
   if r.relkind in ('r','p') and not r.relrowsecurity then raise exception 'RLS disabled on %',r.relname; end if;
   if r.relkind in ('v','m') and not coalesce(r.reloptions @> array['security_invoker=true'],false)
     then raise exception 'Non-invoker view %',r.relname; end if;
   if has_any_column_privilege('anon',r.oid,'select,insert,update,references')
      or has_table_privilege('anon',r.oid,'delete,truncate,trigger')
     then raise exception 'Anonymous access to %',r.relname; end if;
 end loop;
 for r in select oid,proname,prosecdef,proconfig,prorettype from pg_proc
   where pronamespace in ('public'::regnamespace,'private'::regnamespace) loop
   -- Hosted Supabase installs ensure_rls as a DDL event trigger, not a callable RPC.
   if has_function_privilege('anon',r.oid,'execute') and not (
     r.prorettype='event_trigger'::regtype and r.proname='rls_auto_enable'
     and exists(select from pg_event_trigger where evtfoid=r.oid and evtname='ensure_rls')
   ) then raise exception 'Anonymous RPC %',r.proname; end if;
   if r.prosecdef and not exists(select from unnest(r.proconfig) v where v like 'search_path=%')
     then raise exception 'Missing search path in %',r.proname; end if;
 end loop;
 if exists(select from pg_policies where schemaname in ('public','private','storage')
   and cmd in ('INSERT','UPDATE','ALL') and (with_check is null or with_check in ('true','(true)')))
 then raise exception 'Missing explicit write policy check'; end if;
 if exists(select from storage.buckets where public and id in ('profile-avatars','shopping-photos','note-files','record-documents'))
 then raise exception 'Public file bucket'; end if;
 if exists(select from pg_proc where pronamespace='public'::regnamespace and proname in
    ('reminder_worker','cleanup_records','note_cleanup','bind_verified_telegram_identity')
    and has_function_privilege('authenticated',oid,'execute'))
 then raise exception 'Worker accessible by authenticated'; end if;
end $$;
select 'PASS: effective grants, RLS, invoker views, RPC, write policies and storage';
