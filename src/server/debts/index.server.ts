import 'server-only';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { AccessDeniedError, requireCurrentFamilyCapability } from '@/server/access/index.server';
import { summarizeDebt, total } from '@/server/modules/debts/domain/schedule';

type Context = Awaited<ReturnType<typeof requireCurrentFamilyCapability>>;
const scope = z.enum(['family', 'private']);
const kind = z.enum(['loan', 'installment', 'purchase', 'balance']);
const direction = z.enum(['payable', 'receivable']);
const amount = z.string().regex(/^(0|[1-9]\d{0,18})$/);
const parts = z.object({ principal: amount, interest: amount, fee: amount });
const date = z.iso.date();
const book = z.object({
  today: date,
  purchases: z.array(z.object({ id: z.uuid(), title: z.string(), amount })),
  contracts: z.array(
    z.object({
      id: z.uuid(),
      party: z.string(),
      kind,
      direction,
      started: date,
      purchase: z.uuid().nullable(),
      principal: amount,
      balance: amount,
      schedule: z.array(
        parts.extend({ id: z.uuid(), due: date, planned: amount, scheduled: parts }),
      ),
      payments: z.array(parts.extend({ id: z.uuid(), date })),
    }),
  ),
});

export async function loadDebts(ctx: Context, v: z.infer<typeof scope>, full = false) {
  const { data, error } = await ctx.client.rpc('debt_book', {
    v,
    scope_id: v === 'family' ? ctx.familyId : ctx.user.id,
    full_details: full,
  });
  const parsed = book.safeParse(data);
  if (error || !parsed.success) return null;
  const { today, contracts, purchases } = parsed.data;
  const debts = contracts.map(({ schedule, ...d }) => ({
    ...d,
    ...summarizeDebt(d.balance, schedule, today),
  }));
  const events = debts
    .flatMap((d) =>
      d.lines
        .filter((line) => line.left !== '0')
        .map((line) => ({
          source_type: 'debt' as const,
          source_id: line.id,
          debt: d.id,
          party: d.party,
          direction: d.direction,
          due: line.due,
          left: line.left,
          overdue: line.overdue,
        })),
    )
    .sort((a, b) => a.due.localeCompare(b.due));
  return { today, purchases, debts, events };
}
export type DebtBook = NonNullable<Awaited<ReturnType<typeof loadDebts>>>;

const account = z.union([z.uuid(), z.literal('cash')]);
const base = parts.extend({ scope, scopeId: z.uuid(), requestId: z.uuid(), date });
const opening = base
  .extend({
    party: z.string().trim().min(1).max(80),
    kind,
    direction,
    account: account.optional(),
    purchase: z.uuid().optional(),
    due: date,
    count: z.number().int().min(1).max(360),
  })
  .strict()
  .refine(
    (p) =>
      p.principal !== '0' &&
      p.date <= p.due &&
      (p.kind === 'purchase') === !!p.purchase &&
      (p.kind === 'loan') === !!p.account,
  );
const installment = base.extend({ account, version: z.number().int().positive() }).strict();

function response(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
}
function denied() {
  return response({ error: 'Нет доступа к этому договору или счёту.' }, 403);
}
export async function getDebts(request: Request) {
  const parsed = scope.safeParse(new URL(request.url).searchParams.get('scope'));
  if (!parsed.success) return response({ error: 'Выберите пространство.' }, 400);
  try {
    const ctx = await requireCurrentFamilyCapability('finance.read');
    const data = await loadDebts(ctx, parsed.data, true);
    return data ? response(data) : response({ error: 'Не удалось получить список долгов.' }, 503);
  } catch (e) {
    if (e instanceof AccessDeniedError) return denied();
    throw e;
  }
}
const messages: Record<string, string> = {
  'Debt changed': 'Уже есть новый платёж. Обновите страницу и проверьте остаток.',
  'Request changed': 'Запись уже сохранена. Обновите страницу.',
  'Purchase unavailable': 'Проверьте дату и статус покупки. Возможно, она уже оплачена.',
  'Insufficient funds': 'Недостаточно денег на счёте.',
  'Excess payment': 'Сумма по долгу, процентам или комиссии превышает остаток.',
  'Invalid date': 'Укажите дату не позднее сегодняшней.',
  'Invalid payment': 'Проверьте сумму и дату взноса.',
  'Invalid contract': 'Проверьте условия договора, срок и количество взносов.',
};
export async function recordDebt(request: Request, debt?: string) {
  try {
    if (new URL(request.headers.get('origin') ?? '').host !== request.headers.get('host'))
      return denied();
  } catch {
    return denied();
  }
  const parsed = (debt ? installment : opening).safeParse(await request.json().catch(() => null));
  if (
    !parsed.success ||
    (debt !== undefined && !z.uuid().safeParse(debt).success) ||
    total(parsed.data) <= 0n ||
    total(parsed.data) > 9223372036854775807n
  )
    return response({ error: 'Проверьте суммы и даты договора.' }, 400);
  const { scope: v, scopeId, requestId, ...fields } = parsed.data;
  try {
    const ctx = await requireCurrentFamilyCapability('finance.write');
    if (scopeId !== (v === 'family' ? ctx.familyId : ctx.user.id)) return denied();
    const { data, error } = await ctx.client.rpc('record_debt', {
      v,
      scope_id: scopeId,
      req: requestId,
      body: { ...fields, debt },
    });
    if (error?.code === '42501') return denied();
    if (error)
      return response(
        { error: messages[error.message] ?? 'Не удалось подтвердить операцию. Проверьте журнал.' },
        error.code === 'PT409' || error.code === '40001'
          ? 409
          : error.code.startsWith('22')
            ? 400
            : 503,
      );
    for (const path of [
      '/finance',
      '/finance/debts',
      '/finance/transactions',
      '/finance/budgets',
      '/finance/goals',
      '/dashboard',
      '/calendar',
    ])
      revalidatePath(path);
    return response({ transaction: data });
  } catch (e) {
    if (e instanceof AccessDeniedError) return denied();
    throw e;
  }
}
