import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { AccessDeniedError, requireCurrentFamilyCapability } from '@/server/access/index.server';
import { calendar } from './data';
import { parseRule, standardRule } from '@/server/modules/recurring/domain/schedule';
import { plain } from '@/server/modules/calendar/domain/dates';
const id = z.uuid();
const date = z.iso.date();
const clock = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
  .nullable();
const name = z.string().trim().min(1).max(100);
const base = z.object({ family: id, scope: z.enum(['family', 'private']) });
const existing = base.extend({ id, version: z.number().int().positive() });
const schema = z.discriminatedUnion('action', [
  existing.extend({ action: z.literal('delete') }),
  existing.extend({ action: z.literal('skip'), day: date }),
  base.extend({
    action: z.literal('save'),
    id: id.nullable(),
    version: z.number().int().nullable(),
    title: name,
    kind: z.enum(['meeting', 'birthday', 'plan']),
    start: date,
    time: clock,
    end: clock,
    timezone: z.string().max(100),
    known: z.boolean(),
    subject: id.nullable(),
    people: z.array(id),
    reminders: z.array(z.enum(['early', 'soon', 'today'])),
    description: z.string().trim().max(2000),
    location: z.string().trim().max(180),
    frequency: z.enum(['', 'DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY', 'CUSTOM']),
    rule: z.string().max(250),
    task: id.nullable(),
    note: id.nullable(),
    newTask: name.nullable(),
    due: date.nullable(),
    newNote: name.nullable(),
    noteText: z.string().max(4000),
  }),
]);
function reply(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } });
}
const fail = (error: string, status = 400) => reply({ error }, status);
function caught(e: unknown) {
  return e instanceof AccessDeniedError
    ? fail('Нет доступа к календарю.', 403)
    : fail('Не удалось загрузить календарь. Проверьте соединение.', 503);
}
export async function list(request: Request) {
  try {
    const ctx = await requireCurrentFamilyCapability('calendar.read');
    const q = Object.fromEntries(new URL(request.url).searchParams);
    const { scope, window, zone, items } = await calendar(ctx, q);
    return reply({ scope, window, zone, items });
  } catch (e) {
    return caught(e);
  }
}
export async function mutate(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin || !URL.canParse(origin) || new URL(origin).host !== request.headers.get('host'))
    return fail('Недопустимый источник.', 403);
  const input = schema.safeParse(await request.json().catch(() => null));
  if (!input.success) return fail('Проверьте название, дату и обязательные поля.');
  const body = input.data;
  if (body.action === 'save') {
    if (body.newTask && !body.due) return fail('Укажите срок задачи.');
    if (body.end && (!body.time || body.end <= body.time))
      return fail('Окончание должно быть позже начала.');
    try {
      const day = plain(body.start);
      const local = day.toZonedDateTime({
        timeZone: body.timezone,
        plainTime: body.time ?? '00:00',
      });
      if (body.time && local.toPlainTime().toString().slice(0, 5) !== body.time) throw new Error();
    } catch {
      return fail('Проверьте время и часовой пояс.');
    }
    const rule =
      body.kind === 'birthday'
        ? 'FREQ=YEARLY'
        : body.frequency === 'CUSTOM'
          ? body.rule.trim().toUpperCase()
          : body.frequency
            ? standardRule(body.start, body.frequency)
            : null;
    if (rule)
      try {
        parseRule(body.start, rule);
      } catch {
        return fail('Проверьте правило RRULE, например FREQ=WEEKLY;BYDAY=MO,FR.');
      }
    Object.assign(body, { rule });
  }
  try {
    const ctx = await requireCurrentFamilyCapability('calendar.write');
    if (body.family !== ctx.familyId) throw new AccessDeniedError();
    const { data, error } = await ctx.client.rpc('save_calendar', { body });
    if (error?.code === '42501') throw new AccessDeniedError();
    if (error?.code === '23505')
      return fail('День рождения уже добавлен. Откройте его через профиль участника.', 409);
    if (error?.code === 'PT409' || error?.code === '40001')
      return fail('Событие изменилось. Обновите страницу.', 409);
    if (error || !data) return fail('Проверьте данные события и связанные записи.');
    for (const path of ['/calendar', '/family', '/tasks', '/notes', '/notifications', '/dashboard'])
      revalidatePath(path);
    return reply({ id: data });
  } catch (e) {
    return caught(e);
  }
}
