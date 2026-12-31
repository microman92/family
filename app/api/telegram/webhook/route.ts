import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { NextResponse, type NextRequest } from 'next/server';
import { codeFor, proofFor, digest, links, sendBotMessage } from '@/server/telegram/bot';
import { assistant } from '@/server/telegram/assistant';
import { z } from 'zod';

export const runtime = 'nodejs';
export const maxDuration = 90;
const updateSchema = z.object({
  update_id: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  message: z.object({
    text: z.string().max(512),
    from: z.object({ id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER) }),
    chat: z.object({
      id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
      type: z.literal('private'),
    }),
  }),
});

export async function POST(request: NextRequest) {
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  const supplied = request.headers.get('x-telegram-bot-api-secret-token');
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SECRET_KEY;
  if (
    !secret ||
    !supplied ||
    Buffer.byteLength(secret) !== Buffer.byteLength(supplied) ||
    !timingSafeEqual(Buffer.from(secret), Buffer.from(supplied))
  )
    return new NextResponse(null, { status: 401 });
  if (!token || !supabaseUrl || !serviceKey) return new NextResponse(null, { status: 503 });
  const size = Number(request.headers.get('content-length') ?? 0);
  if (size > 16_384) return new NextResponse(null, { status: 413 });
  const body = await request.text();
  if (Buffer.byteLength(body) > 16_384) return new NextResponse(null, { status: 413 });
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return new NextResponse(null, { status: 400 });
  }
  const update = updateSchema.safeParse(parsed);
  if (!update.success) {
    await assistant(parsed);
    return new NextResponse(null, { status: 200 });
  }
  const message = update.data.message;
  if (message.from.id !== message.chat.id) return new NextResponse(null, { status: 200 });
  const link = /^\/start(?:@[A-Za-z0-9_]+)?\s+link_([A-Za-z0-9_-]{32})$/.exec(message.text);
  const stop = /^\/stop(?:@[A-Za-z0-9_]+)?$/.test(message.text);
  if (link?.[1] || stop) {
    const db = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const chat = String(message.chat.id);
    if (stop) {
      const { error } = await db.from(links).delete().eq('chat_id', chat);
      if (error) return new NextResponse(null, { status: 500 });
      return NextResponse.json({
        method: 'sendMessage',
        chat_id: chat,
        text: 'Уведомления отключены. Для повторной привязки откройте настройки Family.',
      });
    }
    const raw = link![1]!;
    const code = codeFor(raw, chat, token);
    const tokenHash = digest(raw);
    const { data, error } = await db.rpc('claim_bot_link', {
      digest: tokenHash,
      chat,
      proof: proofFor(code, tokenHash),
    });
    if (error) return new NextResponse(null, { status: 500 });
    const sent = await sendBotMessage(
      chat,
      data
        ? 'Код подключения Telegram к Family: ' +
            code +
            '. Введите его в Family там, где создали ссылку. После подтверждения нажмите «Меню Family». Никому не пересылайте код. Если не запрашивали привязку, отправьте /stop.'
        : 'Ссылка недействительна. Создайте новую в Family.',
    );
    return new NextResponse(null, { status: sent ? 200 : 500 });
  }
  const invite = /^\/start(?:@[A-Za-z0-9_]+)?\s+invite_([A-Za-z0-9_-]{32})$/.exec(message.text);
  if (!invite?.[1]) {
    await assistant(parsed);
    return new NextResponse(null, { status: 200 });
  }
  // A Telegram retry must preserve the link already delivered for this update.
  const handoff = createHmac('sha256', token)
    .update(
      JSON.stringify([
        'family-invite-handoff-v1',
        update.data.update_id,
        message.from.id,
        invite[1],
      ]),
    )
    .digest('base64url')
    .slice(0, 32);
  const hash = (value: string) => createHash('sha256').update(value).digest('hex');
  const client = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.rpc('prepare_telegram_invite', {
    invite_hash: hash(invite[1]),
    handoff_hash: hash(handoff),
    telegram_id: String(message.from.id),
    chat_id: String(message.chat.id),
    telegram_update: update.data.update_id,
  });
  if (error) return new NextResponse(null, { status: 500 });
  const appUrl = new URL(process.env.NEXT_PUBLIC_APP_URL || 'http://127.0.0.1:3000');
  const invitationUrl = new URL(`/invite/${handoff}`, appUrl).toString();
  const payload = data
    ? {
        chat_id: message.chat.id,
        text: 'Вас приглашают в Family. Откройте ссылку, войдите в приложение и подтвердите этот Telegram-аккаунт.',
        reply_markup: { inline_keyboard: [[{ text: 'Открыть приглашение', url: invitationUrl }]] },
      }
    : {
        chat_id: message.chat.id,
        text: 'Приглашение недоступно или истекло. Попросите новую ссылку.',
      };
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      cache: 'no-store',
    });
    if (!response.ok) return new NextResponse(null, { status: 500 });
  } catch {
    return new NextResponse(null, { status: 500 });
  }
  return new NextResponse(null, { status: 200 });
}
