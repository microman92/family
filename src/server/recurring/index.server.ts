import { reportFailure } from '@/server/monitoring';
import 'server-only';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { AccessDeniedError, requireCurrentFamilyCapability } from '@/server/access/index.server';
import { frequencyFor, parseRule, standardRule } from '@/server/modules/recurring/domain/schedule';
import { cleanNotes, cleanRecords } from '@/server/notes/storage';
import { generateBills, extendTasks } from './jobs';

type Context = Awaited<ReturnType<typeof requireCurrentFamilyCapability>>;
const scope = z.enum(['family', 'private']);
type Scope = z.infer<typeof scope>;
const amount = z
  .string()
  .regex(/^[1-9]\d{0,18}$/)
  .refine((v) => v.length < 19 || v <= '9223372036854775807');
const date = z.iso.date();
const meta = z.object({
  title: z.string().trim().min(1).max(80),
  account: z.uuid(),
  category: z.string().min(1).max(36),
  amount: amount.nullable(),
  responsible: z.uuid(),
  version: z.number().int().positive(),
});
const template = meta
  .extend({
    id: z.uuid(),
    start: date,
    end: date.nullable(),
    rule: z.string(),
    timezone: z.string(),
    reminder: z.number().nullable(),
  })
  .transform((bill) => ({ ...bill, frequency: frequencyFor(bill.start, bill.rule) }));
const occurrence = meta.extend({
  id: z.uuid(),
  bill_id: z.uuid(),
  due: date,
  today: date,
  paid: z.string().regex(/^\d+$/),
  status: z.enum(['pending', 'partial', 'skipped', 'paid']),
  notified: z.boolean(),
  history: z.array(
    z.object({
      action: z.enum(['pay', 'partial', 'skip', 'change']),
      amount: amount.nullable(),
      due: date.nullable(),
      at: z.string(),
      actor: z.uuid(),
    }),
  ),
});
export type Bill = z.infer<typeof template>;
export type Occurrence = z.infer<typeof occurrence>;
export const views = z.enum(['upcoming', 'overdue', 'paid', 'skipped', 'templates']);
export async function loadBills(ctx: Context, v: Scope) {
  const { data, error } = await ctx.client
    .from('bill_templates')
    .select('*')
    .eq('visibility', v)
    .eq(v === 'family' ? 'family_id' : 'owner_user_id', v === 'family' ? ctx.familyId : ctx.user.id)
    .order('title');
  const result = template.array().safeParse(data);
  return error || !result.success ? null : result.data;
}
export async function agenda(
  ctx: Context,
  v: Scope,
  mode: 'open' | 'paid' | 'skipped' | 'inbox' = 'open',
  item?: string,
) {
  if (item && !z.uuid().safeParse(item).success) return [];
  const rows: Occurrence[] = [];
  for (let offset = 0; ; offset += 500) {
    let query = ctx.client
      .from('bill_agenda')
      .select('*')
      .eq('visibility', v)
      .eq(
        v === 'family' ? 'family_id' : 'owner_user_id',
        v === 'family' ? ctx.familyId : ctx.user.id,
      );
    if (item) query = query.eq('id', item);
    else if (mode === 'inbox') query = query.eq('notified', true);
    else if (mode === 'open') query = query.in('status', ['pending', 'partial']);
    else query = query.eq('status', mode);
    const { data, error } = await query
      .order('due', { ascending: mode === 'open' || mode === 'inbox' })
      .order('id')
      .range(offset, offset + 499);
    const result = occurrence.array().safeParse(data);
    if (error || !result.success) return null;
    rows.push(...result.data);
    if (result.data.length < 500) return rows;
  }
}

function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
}
function failed(e: unknown) {
  if (e instanceof AccessDeniedError)
    return reply({ error: 'Нет доступа к платежу или счёту.' }, 403);
  return reply({ error: 'Нет подтверждения. Проверьте список и журнал.' }, 503);
}
function refresh() {
  for (const path of [
    '/finance/recurring',
    '/finance',
    '/finance/transactions',
    '/finance/budgets',
    '/finance/goals',
    '/calendar',
    '/notifications',
    '/dashboard',
  ])
    revalidatePath(path);
}
export async function runBillScheduler(request: Request) {
  const secret = process.env.CRON_SECRET;
  const auth = Buffer.from(request.headers.get('authorization') ?? '');
  const expected = Buffer.from('Bearer ' + secret);
  if (!secret || auth.length !== expected.length || !timingSafeEqual(auth, expected))
    return reply({ error: 'Unauthorized' }, 401);
  try {
    const [result, tasks] = await Promise.all([generateBills(), extendTasks()]);
    if (result.inserted || tasks) refresh();
    if (tasks) revalidatePath('/tasks');
    await Promise.all([
      cleanNotes(),
      cleanRecords('shopping-photos'),
      cleanRecords('record-documents'),
    ]);
    if (result.failed) reportFailure('cron.bills');
    return reply({ ...result, tasks }, result.failed ? 503 : 200);
  } catch {
    const incident = reportFailure('cron.bills');
    return reply({ error: 'Schedule unavailable', incident }, 503);
  }
}
export async function getBills(request: Request) {
  const params = new URL(request.url).searchParams;
  const v = scope.safeParse(params.get('scope'));
  const mode = z
    .enum(['open', 'paid', 'skipped', 'inbox'])
    .safeParse(params.get('status') ?? 'open');
  if (!v.success || !mode.success) return reply({ error: 'Неверный фильтр.' }, 400);
  try {
    const ctx = await requireCurrentFamilyCapability('finance.read');
    const [templates, occurrences] = await Promise.all([
      loadBills(ctx, v.data),
      agenda(ctx, v.data, mode.data),
    ]);
    return templates && occurrences ? reply({ templates, occurrences }) : failed(null);
  } catch (e) {
    return failed(e);
  }
}

const base = z.object({ scope, scopeId: z.uuid(), requestId: z.uuid() });
const version = z.number().int().positive();
const method = z.union([z.uuid(), z.literal('cash')]);
const plan = base.extend({
  ...meta.omit({ version: true, account: true }).shape,
  account: method,
  start: date,
  end: date.nullable(),
  frequency: z.enum(['WEEKLY', 'MONTHLY', 'YEARLY', 'DAILY', 'CUSTOM']),
  rule: z.string().max(250),
  reminder: z.number().int().min(0).max(30).nullable(),
});
const modify = base.extend({ bill: z.uuid(), occurrence: z.uuid(), version });
const change = z.discriminatedUnion('action', [
  plan.extend({ action: z.literal('create') }).strict(),
  plan.extend({ action: z.literal('edit'), bill: z.uuid(), version }).strict(),
  modify.extend({ action: z.literal('skip') }).strict(),
  modify.extend({ action: z.literal('change'), due: date, amount: amount.nullable() }).strict(),
]);
const payment = base
  .extend({ action: z.enum(['pay', 'partial']), version, amount, account: method })
  .strict();
const errors: Record<string, string> = {
  'Insufficient funds': 'Недостаточно денег на счёте.',
  'Invalid partial':
    'Для полного расчёта выберите «Оплачено». Для частичной оплаты укажите сумму меньше остатка.',
  'Bill changed': 'Данные изменились. Обновите страницу и проверьте историю.',
  'Request changed': 'Запрос уже выполнен. Проверьте историю.',
  'Invalid override':
    'Новую дату можно только отложить. Плановая сумма должна превышать уже оплаченную.',
};
export async function saveBill(request: Request, ids?: { bill: string; occurrence: string }) {
  try {
    if (new URL(request.headers.get('origin') ?? '').host !== request.headers.get('host'))
      return failed(new AccessDeniedError());
  } catch {
    return failed(new AccessDeniedError());
  }
  const parsed = (ids ? payment : change).safeParse(await request.json().catch(() => null));
  if (
    !parsed.success ||
    (ids && (!z.uuid().safeParse(ids.bill).success || !z.uuid().safeParse(ids.occurrence).success))
  )
    return reply({ error: 'Проверьте суммы, даты и обязательные поля.' }, 400);
  const { scope: v, scopeId, requestId, ...fields } = parsed.data;
  let body: object = { ...fields, ...ids };
  const scheduling = fields.action === 'create' || fields.action === 'edit';
  if (scheduling) {
    const { frequency, rule, ...rest } = fields;
    const value =
      frequency === 'CUSTOM' ? rule.trim().toUpperCase() : standardRule(fields.start, frequency);
    if (fields.end && fields.end < fields.start)
      return reply({ error: 'Дата окончания раньше начала.' }, 400);
    try {
      parseRule(fields.start, value);
    } catch {
      return reply({ error: 'Проверьте правило RRULE, например FREQ=WEEKLY;BYDAY=MO,FR.' }, 400);
    }
    body = { ...rest, rule: value };
  }
  try {
    const ctx = await requireCurrentFamilyCapability('finance.write');
    if (scopeId !== (v === 'family' ? ctx.familyId : ctx.user.id)) throw new AccessDeniedError();
    const { data, error } = await ctx.client.rpc('record_bill', {
      v,
      scope_id: scopeId,
      req: requestId,
      body,
    });
    if (error?.code === '42501') throw new AccessDeniedError();
    if (error || !data)
      return reply(
        {
          error:
            errors[error?.message ?? ''] ?? 'Не удалось сохранить платёж. Проверьте параметры.',
        },
        error?.code === 'PT409' || error?.code === '40001' ? 409 : 400,
      );
    let delayed = false;
    if (scheduling)
      try {
        delayed = (await generateBills(data)).failed > 0;
      } catch {
        delayed = true;
      }
    refresh();
    return reply({ id: data, delayed });
  } catch (e) {
    return failed(e);
  }
}
