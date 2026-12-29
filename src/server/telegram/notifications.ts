import 'server-only';
import { z } from 'zod';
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
  const { data: targets, error } = await botAdmin().rpc('shopping_notification_recipients', {
    target_family: familyId,
    author: authorId,
  });
  if (error) throw new Error('Не удалось определить получателей уведомления.');
  const recipients = z
    .array(z.object({ chat_id: z.string().regex(/^[1-9][0-9]{0,15}$/) }))
    .parse(targets);
  const sent = await Promise.all(
    recipients.map((target) =>
      sendBotMessage(target.chat_id, 'В общий список Family добавили покупку.'),
    ),
  );
  if (sent.includes(false)) throw new Error('Не все уведомления удалось доставить.');
}
