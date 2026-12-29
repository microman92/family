-- The service key cannot SELECT the roster. Restrict access to verified delivery targets.
create function private.shopping_notification_recipients(target_family uuid, author uuid)
returns table(chat_id text)
language sql stable security definer set search_path = ''
as $$
  select link.chat_id
  from public.family_members recipient
  join public.telegram_notification_links link on link.user_id = recipient.user_id
  where recipient.family_id = target_family
    and recipient.status = 'active'
    and recipient.role in ('admin', 'member')
    and recipient.user_id <> author
    and link.verified_at is not null and link.enabled
    and exists (
      select 1 from public.family_members sender
      where sender.family_id = target_family and sender.user_id = author and sender.status = 'active'
    )
$$;

create function public.shopping_notification_recipients(target_family uuid, author uuid)
returns table(chat_id text)
language sql stable security invoker set search_path = ''
as $$
  select chat_id from private.shopping_notification_recipients(target_family, author)
$$;

revoke all on function private.shopping_notification_recipients(uuid,uuid),
  public.shopping_notification_recipients(uuid,uuid) from public, anon, authenticated;
grant execute on function private.shopping_notification_recipients(uuid,uuid),
  public.shopping_notification_recipients(uuid,uuid) to service_role;
