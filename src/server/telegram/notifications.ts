import 'server-only';
import { botAdmin, links, sendBotMessage } from './bot';
import { getTelegramBotUsername } from '@/server/auth/config';

export function botReady() {
  return Boolean(
    getTelegramBotUsername() &&
    process.env.TELEGRAM_BOT_TOKEN &&
    process.env.TELEGRAM_WEBHOOK_SECRET &&
    process.env.SUPABASE_SECRET_KEY &&
    process.env.NEXT_PUBLIC_SUPABASE_URL,
  );
}

export async function botStatus(userId: string) {
  if (!botReady()) return 'unavailable';
  const { data, error } = await botAdmin()
    .from(links)
    .select('verified_at,enabled,expires_at')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) return 'unavailable';
  if (data?.verified_at) return data.enabled ? 'enabled' : 'linked';
  return data && Date.parse(data.expires_at) > Date.now() ? 'pending' : 'idle';
}

export async function notifyShopping(familyId: string, authorId: string) {
  if (!botReady()) return;
  const admin = botAdmin();
  const { data: members, error } = await admin
    .from('family_members')
    .select('user_id')
    .eq('family_id', familyId)
    .eq('status', 'active')
    .in('role', ['admin', 'member'])
    .neq('user_id', authorId);
  if (error || !members.length) return;
  const { data: targets } = await admin
    .from(links)
    .select('chat_id')
    .in(
      'user_id',
      members.map((m) => m.user_id),
    )
    .eq('enabled', true)
    .not('verified_at', 'is', null);
  await Promise.all(
    (targets ?? []).map((target) =>
      sendBotMessage(target.chat_id, 'В общий список Family добавили покупку.'),
    ),
  );
}
