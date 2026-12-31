import 'server-only';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { AccessDeniedError, requireCurrentFamilyCapability } from '@/server/access/index.server';
import { budgetProgress } from '@/server/modules/budgets/domain/progress';
import { parseMoneyUZS } from '@/server/modules/finance/domain/money';

type Context = Awaited<ReturnType<typeof requireCurrentFamilyCapability>>;
const scopeSchema = z.enum(['family', 'private']);
type Scope = z.infer<typeof scopeSchema>;
export const budgetMonth = z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/);
const amount = z
  .string()
  .regex(/^[1-9]\d*$/)
  .nullable();
const signed = z.string().regex(/^-?\d+$/);
const version = z.number().int().positive();
const budgetSchema = z.object({
  period: budgetMonth,
  current: budgetMonth,
  zone: z.string(),
  actual: signed,
  limits: z.array(
    z.object({
      category: z.string().nullable(),
      name: z.string().nullable(),
      amount,
      spent: signed,
      version,
    }),
  ),
  history: z.array(
    z.object({ category: z.string().nullable(), actor: z.uuid(), at: z.string(), amount, version }),
  ),
});

export async function loadBudgets(
  ctx: Context,
  scope: Scope,
  period?: string,
  withHistory = false,
) {
  const scopeId = scope === 'family' ? ctx.familyId : ctx.user.id;
  const { data, error } = await ctx.client.rpc('monthly_budgets', {
    v: scope,
    scope_id: scopeId,
    period: period ?? null,
    with_history: withHistory,
  });
  const parsed = budgetSchema.safeParse(data);
  if (error || !parsed.success) return null;
  const { limits, actual, ...meta } = parsed.data;
  const overall = limits.find((b) => b.category === null);
  return {
    ...meta,
    overall: { version: overall?.version ?? 0, ...budgetProgress(actual, overall?.amount ?? null) },
    categories: limits.flatMap((b) =>
      b.category && b.name
        ? [
            {
              category: b.category,
              name: b.name,
              version: b.version,
              ...budgetProgress(b.spent, b.amount),
            },
          ]
        : [],
    ),
  };
}
const command = z
  .object({
    scope: scopeSchema,
    scopeId: z.uuid(),
    period: budgetMonth,
    category: z.union([z.uuid(), z.string().regex(/^[a-z_]{1,32}$/)]).nullable(),
    amount: amount.refine((value) => {
      if (value === null) return true;
      try {
        parseMoneyUZS(value);
        return true;
      } catch {
        return false;
      }
    }),
    version: z.number().int().min(0).max(2147483646),
  })
  .strict();
function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
}
function failure(error: unknown) {
  return error instanceof AccessDeniedError
    ? reply({ error: 'Нет доступа к бюджету.' }, 403)
    : reply({ error: 'Не удалось загрузить бюджет. Обновите страницу.' }, 503);
}
export async function getBudget(request: Request) {
  const params = new URL(request.url).searchParams;
  const parsed = z
    .object({ scope: scopeSchema, month: budgetMonth.optional() })
    .strict()
    .safeParse(Object.fromEntries(params));
  if (!parsed.success) return reply({ error: 'Проверьте месяц и пространство.' }, 400);
  try {
    const ctx = await requireCurrentFamilyCapability('finance.read');
    const report = await loadBudgets(ctx, parsed.data.scope, parsed.data.month, true);
    return report ? reply(report) : failure(null);
  } catch (error) {
    return failure(error);
  }
}

export async function putBudget(request: Request) {
  const origin = request.headers.get('origin');
  let validOrigin = false;
  try {
    validOrigin = !!origin && new URL(origin).host === request.headers.get('host');
  } catch {
    validOrigin = false;
  }
  if (!validOrigin) return reply({ error: 'Недопустимый источник запроса.' }, 403);
  const parsed = command.safeParse(await request.json().catch(() => null));
  if (!parsed.success)
    return reply({ error: 'Укажите месяц и положительный лимит в целых сумах.' }, 400);
  const p = parsed.data;
  try {
    const ctx = await requireCurrentFamilyCapability('finance.write');
    if (p.scopeId !== (p.scope === 'family' ? ctx.familyId : ctx.user.id))
      throw new AccessDeniedError();
    const { data, error } = await ctx.client.rpc('set_budget', {
      v: p.scope,
      scope_id: p.scopeId,
      period: p.period,
      category_ref: p.category,
      amount_uzs: p.amount,
      expected_version: p.version,
    });
    if (error?.code === 'PT409' || error?.code === '40001')
      return reply({ error: 'Лимит уже изменили. Обновите страницу и проверьте сумму.' }, 409);
    if (error?.code === '42501') throw new AccessDeniedError();
    if (error?.code === '22023')
      return reply(
        {
          error:
            error.message === 'Closed month'
              ? 'Прошлый месяц закрыт.'
              : 'Проверьте категорию и сумму.',
        },
        400,
      );
    if (error || typeof data !== 'number')
      return reply({ error: 'Не удалось сохранить лимит. Проверьте историю перед повтором.' }, 503);
    for (const path of ['/finance/budgets', '/finance', '/dashboard']) revalidatePath(path);
    return reply({ version: data });
  } catch (error) {
    return failure(error);
  }
}
