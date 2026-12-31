import 'server-only';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { AccessDeniedError, requireCurrentFamilyCapability } from '@/server/access/index.server';
import { goalProgress } from '@/server/modules/goals/domain/progress';

type Context = Awaited<ReturnType<typeof requireCurrentFamilyCapability>>;
const scope = z.enum(['family', 'private']);
const icon = z.enum(['target', 'home', 'trip', 'car', 'study', 'gift']);
const amount = z
  .string()
  .regex(/^[1-9]\d{0,18}$/)
  .refine((v) => v.length < 19 || (v.length === 19 && v <= '9223372036854775807'));
const date = z.iso.date();
const row = z.object({
  id: z.uuid(),
  name: z.string(),
  icon,
  responsible_id: z.uuid(),
  target: amount,
  due: date.nullable(),
  status: z.enum(['active', 'completed', 'archived']),
  version: z.number().int().positive(),
  account_id: z.uuid(),
  account_name: z.string(),
  saved: z.string().regex(/^\d+$/),
  today: date,
  closed_at: z.string().nullable(),
});
export async function loadGoals(ctx: Context, v: z.infer<typeof scope>, activeOnly = false) {
  let query = ctx.client
    .from('goal_overview')
    .select('*')
    .eq('visibility', v)
    .eq(v === 'family' ? 'family_id' : 'owner_user_id', v === 'family' ? ctx.familyId : ctx.user.id)
    .order('due', { ascending: true, nullsFirst: false })
    .order('created_at', { ascending: false })
    .order('id');
  if (activeOnly) query = query.eq('status', 'active');
  const { data, error } = await query;
  const result = row.array().safeParse(data);
  if (error || !result.success) return null;
  return result.data.map((g) => ({ ...g, ...goalProgress(g.saved, g.target, g.due, g.today) }));
}
export type SavingGoal = NonNullable<Awaited<ReturnType<typeof loadGoals>>>[number];

const base = z.object({ scope, scopeId: z.uuid(), requestId: z.uuid() });
const details = {
  name: z.string().trim().min(1).max(64),
  icon,
  due: date.nullable(),
  target: amount,
  responsible: z.uuid(),
};
const version = z.number().int().positive();
const edit = base.extend({ goal: z.uuid(), version });
const command = z.discriminatedUnion('action', [
  base
    .extend({
      ...details,
      action: z.literal('create'),
      account: z.union([z.uuid(), z.literal('new')]),
    })
    .strict(),
  edit.extend({ ...details, action: z.literal('edit') }).strict(),
  edit.extend({ action: z.enum(['complete', 'archive']) }).strict(),
]);
const movement = base.extend({ version, account: z.uuid(), amount }).strict();
function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
}
const denied = () => reply({ error: 'Нет доступа к цели, участнику или счёту.' }, 403);
const invalid = () =>
  reply({ error: 'Проверьте поля. Сумма должна быть целой и больше нуля.' }, 400);
const messages: Record<string, string> = {
  'Insufficient funds': 'Недостаточно денег на счёте.',
  'Account linked': 'У счёта уже есть активная цель. Обновите страницу.',
  'Goal changed': 'Цель уже изменили. Обновите страницу и проверьте остаток.',
  'Goal not reached': 'Для завершения нужно накопить указанную сумму.',
  'Duplicate name': 'Счёт с таким названием уже есть. Выберите его или измените название цели.',
  'Request changed': 'Проверьте историю. Этот перевод уже проведён.',
};
export async function getGoals(request: Request) {
  const v = scope.safeParse(new URL(request.url).searchParams.get('scope'));
  if (!v.success) return invalid();
  try {
    const ctx = await requireCurrentFamilyCapability('finance.read');
    const goals = await loadGoals(ctx, v.data);
    return goals ? reply({ goals }) : reply({ error: 'Не удалось загрузить цели.' }, 503);
  } catch (e) {
    if (e instanceof AccessDeniedError) return denied();
    throw e;
  }
}
export async function saveGoal(
  request: Request,
  move?: { id: string; action: 'contribute' | 'withdraw' },
) {
  try {
    if (new URL(request.headers.get('origin') ?? '').host !== request.headers.get('host'))
      return denied();
  } catch {
    return denied();
  }
  const parsed = (move ? movement : command).safeParse(await request.json().catch(() => null));
  if (!parsed.success || (move && !z.uuid().safeParse(move.id).success)) return invalid();
  const { scope: v, scopeId, requestId, ...fields } = parsed.data;
  try {
    const ctx = await requireCurrentFamilyCapability('finance.write');
    if (scopeId !== (v === 'family' ? ctx.familyId : ctx.user.id)) return denied();
    const body = move ? { ...fields, goal: move.id, action: move.action } : fields;
    const { data, error } = await ctx.client.rpc('save_goal', {
      v,
      scope_id: scopeId,
      req: requestId,
      body,
    });
    if (error?.code === '42501') return denied();
    if (error || !data)
      return reply(
        {
          error:
            messages[error?.message ?? ''] ??
            'Не удалось подтвердить запись. Проверьте журнал перед повтором.',
        },
        error?.code === 'PT409' || error?.code === '40001'
          ? 409
          : error?.code.startsWith('22')
            ? 400
            : 503,
      );
    for (const path of [
      '/finance/goals',
      '/finance',
      '/finance/recurring',
      '/finance/transactions',
      '/dashboard',
      '/shopping',
      '/finance/debts',
    ])
      revalidatePath(path);
    return reply({ id: data });
  } catch (e) {
    if (e instanceof AccessDeniedError) return denied();
    throw e;
  }
}
