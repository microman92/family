import 'server-only';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { AccessDeniedError, requireCurrentFamilyCapability } from '@/server/access/index.server';
import { worker } from './dispatch';
import { endpoint, subscription, seal, vapidPublic, hashEndpoint } from './push';

type Ctx = Awaited<ReturnType<typeof requireCurrentFamilyCapability>>;
const item = z.object({
  id: z.uuid(),
  kind: z.string(),
  rule: z.string(),
  title: z.string(),
  target: z.uuid(),
  destination: z.string(),
  scheduled_at: z.string(),
  read_at: z.string().nullable(),
  occurs: z.string(),
});
const options = z
  .array(z.enum(['day', 'hour', 'due']))
  .max(3)
  .refine((v) => v.includes('due'));
const inbox = z.object({
  items: item.array(),
  rules: z.record(z.string(), options),
  linked: z.boolean(),
  telegram: z.boolean(),
  unread: z.number(),
  total: z.number(),
});
export type Inbox = z.infer<typeof inbox>;
export type Scope = 'family' | 'private';
const common = z.strictObject({ family: z.uuid(), scope: z.enum(['family', 'private']) });
const command = z.discriminatedUnion('action', [
  common.extend({ action: z.literal('read'), id: z.uuid() }),
  common.extend({ action: z.literal('all') }),
  common.extend({ action: z.literal('telegram'), enabled: z.boolean() }),
  common.extend({
    action: z.literal('rules'),
    rules: z.strictObject({ task: options, bill: options, event: options, debt: options }),
  }),
  common.extend({ action: z.literal('subscribe'), subscription }),
  common.extend({ action: z.enum(['unsubscribe', 'device']), endpoint }),
]);
export async function loadInbox(
  ctx: Ctx,
  scope: Scope,
  filter: string | undefined,
  unread: boolean,
  page: number,
) {
  const { data, error } = await ctx.client.rpc('notification_center', {
    body: { family: ctx.familyId, scope, action: 'list', filter, unread, offset: (page - 1) * 30 },
  });
  if (error) return null;
  return inbox.safeParse(data).data ?? null;
}
export async function change(request: Request) {
  const headers = { 'Cache-Control': 'private, no-store' };
  const reply = (error: string, status: number) => Response.json({ error }, { status, headers });
  try {
    const origin = request.headers.get('origin');
    if (!origin || !URL.canParse(origin) || new URL(origin).host !== request.headers.get('host'))
      throw new AccessDeniedError();
    const ctx = await requireCurrentFamilyCapability('tasks.read');
    const parsed = command.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return reply('Проверьте настройки.', 400);
    const body = parsed.data;
    if (body.family !== ctx.familyId) throw new AccessDeniedError();
    if (body.action === 'subscribe' || body.action === 'unsubscribe' || body.action === 'device') {
      const info = body.action === 'subscribe' ? body.subscription : null;
      if (info && !vapidPublic()) return reply('Web Push ещё не настроен.', 503);
      const enabled = await worker({
        user: ctx.user.id,
        family: ctx.familyId,
        action: body.action,
        hash: hashEndpoint('endpoint' in body ? body.endpoint : body.subscription.endpoint),
        data: info ? seal(info, ctx.user.id) : undefined,
      });
      return Response.json({ enabled }, { headers });
    }
    const { error } = await ctx.client.rpc('notification_center', { body });
    if (error) return reply('Проверьте подключение и обновите страницу.', 400);
    revalidatePath('/notifications');
    return Response.json({ ok: true }, { headers });
  } catch (e) {
    return e instanceof AccessDeniedError
      ? reply('Доступ запрещён.', 403)
      : reply('Не удалось изменить настройки.', 503);
  }
}
