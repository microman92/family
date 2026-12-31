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
    return Response.json(await dispatch(), { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return Response.json({ error: 'Очередь недоступна.' }, { status: 503 });
  }
}
