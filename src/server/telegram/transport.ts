import 'server-only';
import { z } from 'zod';

type Key = { text: string; callback_data: string } | { text: string; url: string };
export type Keyboard = Key[][];
export const cb = (text: string, value: string) => ({ text, callback_data: 'fs:' + value });
export function web(text: string, path: string): Keyboard {
  try {
    const url = new URL(path, process.env.NEXT_PUBLIC_APP_URL);
    if (url.protocol === 'https:') return [[{ text, url: url.toString() }]];
  } catch {}
  return [];
}
async function call(method: string, body: object) {
  const result = await fetch(
    'https://api.telegram.org/bot' + process.env.TELEGRAM_BOT_TOKEN + '/' + method,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(7500),
    },
  );
  if (!result.ok) throw new Error('Bot unavailable');
  const data = await result.json();
  if (data.ok !== true) throw new Error('Bot rejected request');
  return data.result;
}
export async function send(chat: string, text: string, keyboard: Keyboard = []) {
  await call('sendMessage', {
    chat_id: chat,
    text,
    link_preview_options: { is_disabled: true },
    reply_markup: { inline_keyboard: keyboard },
  });
}
export async function answer(id: string) {
  await call('answerCallbackQuery', { callback_query_id: id }).catch(() => undefined);
}
const limit = 5 * 1024 * 1024;
export async function audio(file: string) {
  const { file_path: path } = z
    .object({
      file_path: z.string().regex(/^voice\/[\w.-]+\.(?:oga|ogg)$/i),
      file_size: z.number().int().max(limit).optional(),
    })
    .parse(await call('getFile', { file_id: file }));
  const res = await fetch(
    'https://api.telegram.org/file/bot' + process.env.TELEGRAM_BOT_TOKEN + '/' + path,
    { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000) },
  );
  if (!res.ok || !res.body || Number(res.headers.get('content-length')) > limit)
    throw new Error('Voice unavailable');
  const chunks: Buffer[] = [];
  let size = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new Error('Too large');
    }
    chunks.push(Buffer.from(value));
  }
  const buf = Buffer.concat(chunks);
  if (buf.toString('ascii', 0, 4) !== 'OggS') throw new Error('Invalid file');
  return buf;
}
