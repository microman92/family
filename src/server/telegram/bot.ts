import 'server-only';
import { cb } from './transport';
import { createHash, createHmac } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

export const links = 'telegram_notification_links';
export const digest = (input: string) => createHash('sha256').update(input).digest('hex');

export function botAdmin() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function codeFor(token: string, chat: string, secret: string) {
  const bytes = createHmac('sha256', secret)
    .update('family-chat-code:' + token + ':' + chat)
    .digest();
  return String(bytes.readUInt32BE(0) % 100000000).padStart(8, '0');
}
export function proofFor(code: string, tokenHash: string) {
  return createHmac('sha256', process.env.TELEGRAM_BOT_TOKEN!)
    .update('family-chat-proof:' + tokenHash + ':' + code)
    .digest('hex');
}

export async function sendBotMessage(chat: string, text: string) {
  try {
    const response = await fetch(
      'https://api.telegram.org/bot' + process.env.TELEGRAM_BOT_TOKEN + '/sendMessage',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chat,
          text,
          reply_markup: { inline_keyboard: [[cb('Меню Family', 'home')]] },
        }),
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
        redirect: 'error',
      },
    );
    return response.ok && (await response.json()).ok === true;
  } catch {
    return false;
  }
}
