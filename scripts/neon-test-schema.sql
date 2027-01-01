-- Disposable Neon SQL test branch only. Never configure these substitutes as a login service.
do $$ begin
 if current_database() <> 'neondb' or to_regnamespace('auth') is not null
    or to_regnamespace('storage') is not null or to_regnamespace('private') is not null
    or exists(select from pg_tables where schemaname='public') then
   raise exception 'Expected a blank Neon test database';
 end if;
end $$;
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;
grant anon, authenticated, service_role to current_user with inherit false, set true;
create schema auth;
create table auth.users(id uuid primary key, aud text, role text, email text, raw_user_meta_data jsonb not null default '{}');
create table auth.identities(user_id uuid references auth.users(id),provider text,provider_id text,identity_data jsonb);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
grant usage on schema auth to anon, authenticated, service_role;
create schema storage;
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text,metadata jsonb,created_at timestamptz default now());
alter table storage.objects enable row level security;
grant usage on schema storage to authenticated;
grant select,insert,delete on storage.objects to authenticated;
create function storage.foldername(text) returns text[] language sql immutable as $$
 select (string_to_array($1,'/'))[1:array_length(string_to_array($1,'/'),1)-1]
$$;
create schema stage_checks;
create table stage_checks.migrations(version text primary key, applied_at timestamptz not null default now());
