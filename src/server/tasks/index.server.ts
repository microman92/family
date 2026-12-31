import 'server-only';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { AccessDeniedError, requireCurrentFamilyCapability } from '@/server/access/index.server';
import type { Data, Task, Scope, Person } from '@/server/modules/tasks/domain/tasks';
import { Temporal } from '@js-temporal/polyfill';

export async function loadTasks(scope: Scope): Promise<Data> {
  const { client, user, familyId, role } = await requireCurrentFamilyCapability('tasks.read');
  const child = role === 'child';
  const shared = scope === 'family';
  const col = shared ? 'family_id' : 'owner_user_id';
  const id = shared ? familyId : user.id;
  const [zoneInfo, roster, children, shopping] = await Promise.all([
    shared
      ? client.from('families').select('timezone').eq('id', id).single()
      : client.from('profiles').select('timezone').eq('user_id', id).maybeSingle(),
    !child && shared ? client.rpc('family_roster') : null,
    !child && shared
      ? client
          .from('member_profiles')
          .select('id,display_name')
          .eq('family_id', familyId)
          .is('linked_member_id', null)
      : null,
    !child
      ? client
          .from('shopping_items')
          .select('id,title')
          .eq(col, id)
          .is('deleted_at', null)
          .order('title')
      : null,
  ]);
  if (zoneInfo.error || roster?.error || children?.error || shopping?.error)
    throw new Error('Не удалось загрузить участников и покупки.');
  const zone = String(zoneInfo.data?.timezone ?? 'Asia/Tashkent');
  const people: Person[] = [{ id: user.id, name: 'Я', profile: false }];
  for (const p of roster?.data ?? [])
    if (p.user_id !== user.id) people.push({ id: p.user_id, name: p.display_name, profile: false });
  for (const p of children?.data ?? [])
    people.push({ id: p.id, name: p.display_name, profile: true });
  const rows: Task[] = [];
  for (let offset = 0; ; offset += 300) {
    const { data, error } = await client
      .from('tasks')
      .select(
        'id,title,description,category,priority,state,due_on,assigned_to,member_ids,profile_ids,shopping_id,version,status,series_id,recurrence,series_stopped,note_tasks(notes(id,title)),task_checklist_items(id,title,done,sort_order),task_history(version,recorded_at,actor,action)',
      )
      .eq(col, id)
      .order('due_on', { nullsFirst: false })
      .order('created_at', { ascending: false })
      .order('id')
      .range(offset, offset + 299);
    if (error) throw new Error('Не удалось получить задачи.');
    for (const row of data as unknown as Task[]) {
      row.task_checklist_items.sort((a, b) => a.sort_order - b.sort_order);
      row.task_history.sort((a, b) => b.version - a.version);
      rows.push(row);
    }
    if (data.length < 300) break;
  }
  return {
    scope,
    family: familyId,
    user: user.id,
    zone,
    today: Temporal.Now.plainDateISO(zone).toString(),
    child,
    people,
    rows,
    purchases: shopping?.data ?? [],
  };
}
const id = z.uuid();
const scope = z.enum(['family', 'private']);
const base = z.object({ scope, family: id });
const fields = z.object({
  title: z.string().trim().min(1).max(100),
  description: z.string().trim().max(2000).default(''),
  category: z.string().trim().max(40).default(''),
  priority: z.enum(['low', 'normal', 'high']).default('normal'),
  due: z.iso.date().nullable().default(null),
  members: z.array(id).max(100).default([]),
  profiles: z.array(id).max(100).default([]),
  shopping: id.nullable().default(null),
  repeat: z.enum(['daily', 'weekly', 'monthly', 'weekdays']).nullable().default(null),
  days: z.array(z.number().int().min(1).max(7)).max(7).default([]),
  checklist: z
    .array(z.object({ title: z.string().trim().min(1).max(150), done: z.boolean() }))
    .max(40)
    .default([]),
});
const current = base.extend({ id, version: z.number().int().positive() });
const create = base
  .extend({ ...fields.shape, action: z.literal('create'), requestId: id })
  .strict();
const change = z.discriminatedUnion('action', [
  current.extend({ ...fields.shape, action: z.literal('edit') }).strict(),
  current.extend({ action: z.literal('check'), item: id }).strict(),
  current
    .extend({
      action: z.enum(['complete', 'undo', 'archive', 'restore', 'start', 'pause', 'stop']),
    })
    .strict(),
]);
function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
}
function failure(e: unknown) {
  return e instanceof AccessDeniedError
    ? reply({ error: 'Задача недоступна.' }, 403)
    : reply({ error: 'Не удалось подтвердить запись. Проверьте список.' }, 503);
}
export async function read(request: Request) {
  const v = scope.safeParse(new URL(request.url).searchParams.get('scope') ?? 'family');
  if (!v.success) return reply({ error: 'Выберите пространство.' }, 400);
  try {
    return reply(await loadTasks(v.data));
  } catch (e) {
    return failure(e);
  }
}
export async function write(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin || !URL.canParse(origin) || new URL(origin).host !== request.headers.get('host'))
    return failure(new AccessDeniedError());
  const parsed = (request.method === 'POST' ? create : change).safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) return reply({ error: 'Проверьте название, дату и пункты списка.' }, 400);
  const body = parsed.data;
  try {
    const ctx = await requireCurrentFamilyCapability('tasks.write');
    if (ctx.familyId !== body.family) throw new AccessDeniedError();
    const { data, error } = await ctx.client.rpc('task_command', { body });
    if (error?.code === '42501') throw new AccessDeniedError();
    if (error?.code === 'PT409' || error?.code === '40001')
      return reply({ error: 'Задача изменилась. Обновите страницу и повторите действие.' }, 409);
    if (error?.message === 'Invalid recurrence')
      return reply(
        { error: 'Выберите первый срок в один из дней повтора. Он не может быть старше 31 дня.' },
        400,
      );
    if (error || !data)
      return reply({ error: 'Проверьте параметры задачи и связи с покупками.' }, 400);
    for (const path of ['/tasks', '/calendar', '/dashboard', '/shopping']) revalidatePath(path);
    return reply({ id: data });
  } catch (e) {
    return failure(e);
  }
}
