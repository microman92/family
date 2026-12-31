import 'server-only';
import { Temporal } from '@js-temporal/polyfill';
import { z } from 'zod';
import { web } from '@/server/telegram/transport';
import { botAdmin } from '@/server/telegram/bot';
import { expandOccurrences } from '@/server/modules/recurring/domain/schedule';
import { push, vapidPublic } from './push';

const lease = z.object({ id: z.uuid(), token: z.uuid(), device: z.uuid() });
const job = z.object({
  channel: z.enum(['push', 'telegram']),
  notification: z.uuid(),
  recipient: z.uuid(),
  personal: z.boolean(),
  address: z.string(),
  kind: z.string(),
});
export async function worker(body: object) {
  const { data, error } = await botAdmin().rpc('reminder_worker', { body });
  if (error) throw new Error('Reminder queue unavailable');
  return data;
}

export async function schedule() {
  const events = z
    .array(
      z.object({ id: z.uuid(), start_day: z.string(), version: z.number(), rrule: z.string() }),
    )
    .parse(await worker({ action: 'series' }));
  const day = Temporal.Now.plainDateISO('UTC');
  const first = day.subtract({ days: 2 }).toString(),
    last = day.add({ days: 3 }).toString();
  const dates = events.flatMap((e) => {
    try {
      return expandOccurrences(e.start_day, e.rrule, first, last).map((date) => ({
        id: e.id,
        version: e.version,
        day: date,
      }));
    } catch {
      return [];
    }
  });
  await worker({ action: 'tick', dates });
}
type Outcome = { result: 'sent' | 'blocked' | 'retry' | 'failed' | 'unknown'; delay?: number };
export function status(code: number, delay?: number): Outcome {
  if ([403, 404, 410].includes(code)) return { result: 'blocked' };
  if (code === 429 || code >= 500)
    return { result: 'retry', delay: Math.ceil(Number(delay) || 30) };
  return { result: 'failed' };
}
async function deliver(j: z.infer<typeof job>): Promise<Outcome> {
  if (j.channel === 'push') {
    try {
      await push(j.address, j.recipient, j.notification, j.personal);
      return { result: 'sent' };
    } catch (error) {
      const res = error as { statusCode?: number; headers?: Record<string, string> };
      return res.statusCode
        ? status(res.statusCode, Number(res.headers?.['retry-after']))
        : { result: 'unknown' };
    }
  }
  const button = web(
    'Открыть уведомления',
    '/notifications?scope=' + (j.personal ? 'private' : 'family'),
  );
  try {
    const response = await fetch(
      'https://api.telegram.org/bot' + process.env.TELEGRAM_BOT_TOKEN + '/sendMessage',
      {
        method: 'POST',
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.timeout(6000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: j.address,
          text:
            j.kind === 'shopping'
              ? 'В общий список Family добавили покупку.'
              : 'В Family Space новое напоминание.',
          ...(button.length ? { reply_markup: { inline_keyboard: button } } : {}),
        }),
      },
    );
    const body = await response.json().catch(() => null);
    if (response.ok && body?.ok === true) return { result: 'sent' };
    if (!body?.error_code && response.ok) return { result: 'unknown' };
    return status(body?.error_code ?? response.status, body?.parameters?.retry_after);
  } catch {
    return { result: 'unknown' };
  }
}

export async function dispatch(family?: string) {
  const batch = lease.array().parse(
    await worker({
      action: 'claim',
      family,
      telegram: !!process.env.TELEGRAM_BOT_TOKEN,
      push: !!vapidPublic(),
    }),
  );
  const sent = new Set<string>();
  let failed = 0;
  await Promise.all(
    batch.map(async (item) => {
      // Distinct devices can be processed concurrently. Leave additional leases for the next tick.
      if (sent.has(item.device)) return;
      sent.add(item.device);
      const j = job.nullable().parse(await worker({ ...item, action: 'begin' }));
      if (!j) return;
      const outcome = await deliver(j);
      if (outcome.result !== 'sent') failed++;
      await worker({ ...item, action: 'finish', ...outcome });
    }),
  );
  return { count: sent.size, failed };
}
