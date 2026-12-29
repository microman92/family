-- Access only through the server. No browser-supplied actor, Telegram ID or chat ID.
create table public.telegram_notification_links (
  user_id uuid primary key references auth.users(id) on delete cascade,
  chat_id text check (chat_id ~ '^[1-9][0-9]{0,15}$'),
  verified_at timestamptz,
  enabled boolean not null default false,
  token_hash text unique check (token_hash ~ '^[0-9a-f]{64}$'),
  proof_hash text check (proof_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz,
  attempts smallint not null default 0 check (attempts between 0 and 5),
  last_test_at timestamptz,
  check (not enabled or verified_at is not null),
  check ((verified_at is null and token_hash is not null and expires_at is not null)
    or (verified_at is not null and chat_id is not null and token_hash is null and proof_hash is null and expires_at is null))
);
create unique index telegram_one_verified_chat on public.telegram_notification_links(chat_id)
  where verified_at is not null;
alter table public.telegram_notification_links enable row level security;
revoke all on public.telegram_notification_links from public, anon, authenticated;
grant select, insert, update, delete on public.telegram_notification_links to service_role;

create function public.begin_bot_link(actor uuid, digest text)
returns boolean language plpgsql security invoker set search_path = ''
as $$
begin
  insert into public.telegram_notification_links as current_link(user_id, token_hash, expires_at)
    values (actor, digest, clock_timestamp()+interval '10 minutes')
    on conflict(user_id) do update set token_hash=excluded.token_hash,
      expires_at=excluded.expires_at, chat_id=null, proof_hash=null, attempts=0
    where current_link.verified_at is null and current_link.expires_at <= clock_timestamp()+interval '9 minutes 30 seconds';
  return found;
end;
$$;

-- A retry from the same private chat repeats the same challenge without resetting the attempt budget.
create function public.claim_bot_link(digest text, chat text, proof text)
returns boolean language plpgsql security invoker set search_path = ''
as $$
begin
  if chat is null or proof is null then return false; end if;
  update public.telegram_notification_links set chat_id=chat, proof_hash=proof
  where token_hash=digest and verified_at is null and expires_at > clock_timestamp()
    and attempts < 5 and (chat_id is null or (chat_id=chat and proof_hash=proof));
  return found;
end;
$$;

create function public.confirm_bot_link(actor uuid, proof text)
returns text language plpgsql security invoker set search_path = ''
as $$
declare pending public.telegram_notification_links%rowtype;
begin
  select * into pending from public.telegram_notification_links where user_id=actor for update;
  if not found or pending.verified_at is not null or pending.expires_at <= clock_timestamp()
    or pending.attempts >= 5 then return 'expired'; end if;
  if pending.proof_hash is null or pending.chat_id is null then return 'waiting'; end if;
  if proof is distinct from pending.proof_hash then
    update public.telegram_notification_links set attempts=attempts+1 where user_id=actor;
    return case when pending.attempts=4 then 'expired' else 'invalid' end;
  end if;
  update public.telegram_notification_links set verified_at=clock_timestamp(), token_hash=null,
    proof_hash=null, expires_at=null, attempts=0 where user_id=actor;
  return 'ok';
exception when unique_violation then return 'conflict';
end;
$$;
revoke all on function public.begin_bot_link(uuid,text), public.claim_bot_link(text,text,text),
  public.confirm_bot_link(uuid,text) from public,anon,authenticated;
grant execute on function public.begin_bot_link(uuid,text), public.claim_bot_link(text,text,text),
  public.confirm_bot_link(uuid,text) to service_role;

-- The invitation still requires the same private chat and explicit acceptance.
-- Keep existing OIDC proofs valid alongside verified bot connections.
create or replace function public.accept_telegram_invite(handoff_hash text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare actor uuid := auth.uid(); tg_id text; handoff private.telegram_invite_handoffs%rowtype; invite public.family_invites%rowtype;
begin
  if actor is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if handoff_hash !~ '^[0-9a-f]{64}$' then raise exception 'Invalid invitation' using errcode = '22023'; end if;
  select b.telegram_user_id into tg_id from private.telegram_identity_bindings b
    join auth.identities a on a.user_id = b.user_id and a.provider = 'custom:telegram' and a.provider_id = b.subject
    where b.user_id = actor limit 1;

  select * into handoff from private.telegram_invite_handoffs where token_hash = pg_catalog.decode(handoff_hash, 'hex') for update;
  if handoff.id is null or (
    handoff.telegram_user_id is distinct from tg_id and not exists (
      select 1 from public.telegram_notification_links l where l.user_id=actor
        and l.verified_at is not null and l.chat_id=handoff.telegram_user_id
    )) or handoff.expires_at <= pg_catalog.clock_timestamp() or handoff.consumed_at is not null then
    raise exception 'Invitation unavailable' using errcode = '42501';
  end if;
  select * into invite from public.family_invites where id = handoff.invite_id for update;
  if invite.id is null or invite.expires_at <= pg_catalog.clock_timestamp() or invite.revoked_at is not null or invite.accepted_at is not null then
    raise exception 'Invitation unavailable' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor::text, 0));
  if exists (select 1 from public.family_members where user_id = actor and status = 'active') then
    raise exception 'Already belongs to a family' using errcode = '23505';
  end if;
  insert into public.family_members (family_id, user_id, role, status) values (invite.family_id, actor, invite.role, 'active')
    on conflict (family_id, user_id) do update set role = excluded.role, status = 'active';
  update public.family_invites set accepted_by = actor, accepted_at = now() where id = invite.id;
  update private.telegram_invite_handoffs set consumed_at = now() where id = handoff.id;
  return invite.family_id;
end;
$$;
revoke all on function public.accept_telegram_invite(text) from public, anon;
grant execute on function public.accept_telegram_invite(text) to authenticated;

create or replace function public.inspect_telegram_invite(handoff_hash text)
returns table (family_name text, invited_role text)
language sql stable security definer set search_path = ''
as $$
  select f.name, i.role from private.telegram_invite_handoffs h
  join public.family_invites i on i.id = h.invite_id
  join public.families f on f.id = i.family_id
  where handoff_hash ~ '^[0-9a-f]{64}$' and h.token_hash = pg_catalog.decode(handoff_hash, 'hex')
    and h.expires_at > now() and h.consumed_at is null
    and i.expires_at > now() and i.revoked_at is null and i.accepted_at is null
    and (exists (select 1 from public.telegram_notification_links l where l.user_id=auth.uid()
      and l.verified_at is not null and l.chat_id=h.telegram_user_id)
      or exists (select 1 from private.telegram_identity_bindings b join auth.identities a
      on a.user_id = b.user_id and a.provider = 'custom:telegram' and a.provider_id = b.subject
      where b.user_id = auth.uid() and b.telegram_user_id = h.telegram_user_id));
$$;
revoke all on function public.inspect_telegram_invite(text) from public, anon;
grant execute on function public.inspect_telegram_invite(text) to authenticated;
