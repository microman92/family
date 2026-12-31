import { reportFailure } from '@/server/monitoring';
import { timingSafeEqual } from 'node:crypto';
import { dispatch, schedule } from '@/server/notifications/dispatch';

export async function POST(request: Request) {
  const key = process.env.TELEGRAM_REMINDER_SECRET;
  const auth = Buffer.from(request.headers.get('authorization') ?? '');
  const expected = Buffer.from('Bearer ' + key);
  if (!key || auth.length !== expected.length || !timingSafeEqual(auth, expected))
    return new Response(null, { status: 401 });
  try {
    await schedule();
    const result = await dispatch();
    if (result.failed) reportFailure('cron.reminders');
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    const incident = reportFailure('cron.reminders');
    return Response.json({ error: 'Очередь недоступна.', incident }, { status: 503 });
  }
}
