import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { botAdmin } from '@/server/telegram/bot';
import { send, web } from '@/server/telegram/transport';
import { kinds, visibility, names, sections } from '@/server/modules/telegram/domain/assistant';

const jobs = z.array(
  z.object({
    id: z.uuid(),
    lease: z.uuid(),
    chat_id: z.string(),
    kind: kinds,
    scope: visibility,
    label: z.string(),
  }),
);
export async function POST(request: Request) {
  const key = process.env.TELEGRAM_REMINDER_SECRET;
  const auth = Buffer.from(request.headers.get('authorization') ?? '');
  const expected = Buffer.from('Bearer ' + key);
  if (!key || auth.length !== expected.length || !timingSafeEqual(auth, expected))
    return new Response(null, { status: 401 });
  if (!process.env.TELEGRAM_BOT_TOKEN) return new Response(null, { status: 503 });
  const client = botAdmin();
  const { data, error } = await client.rpc('bot_delivery', {
    finished: null,
    token: null,
    delivered: false,
  });
  if (error) return new Response(null, { status: 503 });
  const pending = jobs.parse(data);
  const sent = await Promise.all(
    pending.map(async (j) => {
      let ok = false;
      try {
        await send(
          j.chat_id,
          'Напоминание · ' + names[j.kind] + '\n' + j.label,
          web('Открыть Family', sections[j.kind] + '?scope=' + j.scope),
        );
        ok = true;
      } catch {
        ok = false;
      }
      const done = await client.rpc('bot_delivery', {
        finished: j.id,
        token: j.lease,
        delivered: ok,
      });
      return ok && !done.error;
    }),
  );
  return Response.json({ count: pending.length, failed: sent.filter((x) => !x).length });
}
