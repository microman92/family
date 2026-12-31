import 'server-only';
import { Temporal } from '@js-temporal/polyfill';
import { z } from 'zod';
import { AccessDeniedError, requireCurrentFamilyCapability } from '@/server/access/index.server';
import { balances, financeAuthors, financeCategories, journal } from '@/server/finance/queries';
import { readFilters } from '@/server/finance/filters';
import { loadBudgets } from '@/server/budgets/index.server';
import { loadDebts } from '@/server/debts/index.server';
import { loadGoals } from '@/server/goals/index.server';
import { periodDates, summarize, total } from '@/server/modules/analytics/domain/report';

export type Context = Awaited<ReturnType<typeof requireCurrentFamilyCapability>>;
export type Scope = 'family' | 'private';
export type Params = Record<string, string | undefined>;
export class ReportError extends Error {
  constructor(
    message: string,
    readonly status = 503,
  ) {
    super(message);
  }
}
export function area(ctx: Context, scope: Scope) {
  return scope === 'family'
    ? { key: 'family_id', id: ctx.familyId }
    : { key: 'owner_user_id', id: ctx.user.id };
}
export async function localDay(ctx: Context, scope: Scope) {
  const family = scope === 'family';
  const { data, error } = family
    ? await ctx.client.from('families').select('timezone').eq('id', ctx.familyId).single()
    : await ctx.client.from('profiles').select('timezone').eq('user_id', ctx.user.id).maybeSingle();
  if (error) throw new ReportError('Не удалось определить часовой пояс.');
  const zone = String(data?.timezone ?? 'Asia/Tashkent');
  return { today: Temporal.Now.plainDateISO(zone).toString(), zone };
}
async function pricesFor(ctx: Context, scope: Scope, ids: string[]) {
  const { key, id } = area(ctx, scope);
  const prices = new Map<string, string | null>();
  for (let offset = 0; offset < ids.length; offset += 100) {
    const { data, error } = await ctx.client
      .from('shopping_items')
      .select('id,planned_unit_price::text')
      .eq(key, id)
      .in('id', ids.slice(offset, offset + 100));
    if (error) throw new ReportError('Не удалось загрузить план покупок.');
    for (const row of data) prices.set(row.id, row.planned_unit_price);
  }
  return prices;
}
export async function getFinanceOverview(ctx: Context, q: Params) {
  const range = z
    .object({
      scope: z.enum(['family', 'private']).default('family'),
      period: z
        .enum(['week', 'month', 'year', 'custom'])
        .default(q.from || q.to ? 'custom' : 'month'),
    })
    .safeParse(q);
  if (!range.success) throw new ReportError('Проверьте пространство и период.', 400);
  const { scope, period } = range.data;
  const { today } = await localDay(ctx, scope);
  const dates = period === 'custom' ? { from: q.from, to: q.to } : periodDates(today, period);
  const parsed = readFilters({
    ...dates,
    category: q.category,
    type: q.type,
    account: q.account,
    author: q.author,
  });
  if (
    !parsed.success ||
    !parsed.data.from ||
    !parsed.data.to ||
    parsed.data.from < '1000-01-01' ||
    (scope === 'private' && parsed.data.author)
  )
    throw new ReportError(
      'Проверьте даты и фильтры. Начальная дата должна быть не позже конечной.',
      400,
    );
  const { from, to } = parsed.data;
  const { id } = area(ctx, scope);
  const { client } = ctx;
  const [report, accounts, categories, names, budget, book, goals] = await Promise.all([
    journal(client, scope, id, 1, 10000, parsed.data),
    balances(client, scope, id),
    financeCategories(client, scope, id),
    financeAuthors(client, scope, ctx.user.id),
    loadBudgets(ctx, scope, to.slice(0, 7)),
    loadDebts(ctx, scope),
    loadGoals(ctx, scope, true),
  ]);
  if (!report || !accounts || !categories || !budget || !book || !goals)
    throw new ReportError('Не удалось загрузить отчёт. Повторите попытку.');
  if (report.more)
    throw new ReportError(
      'Больше 10 000 операций. Выберите более короткий период для отчёта и CSV.',
      413,
    );
  const assets = accounts
    .filter((a) => a.kind === 'asset')
    .map(({ id, name, balance }) => ({ id, name, balance }));
  const authors = Array.from(names, ([id, name]) => ({ id, name }));
  if (
    (parsed.data.author && !names.has(parsed.data.author)) ||
    (parsed.data.account && !assets.some((a) => a.id === parsed.data.account)) ||
    (parsed.data.category && !categories.some((c) => c.id === parsed.data.category))
  )
    throw new ReportError('Фильтр недоступен в этом пространстве.', 400);
  const prices = await pricesFor(ctx, scope, [
    ...new Set(report.entries.flatMap((e) => (e.shopping_item_id ? [e.shopping_item_id] : []))),
  ]);
  const details = summarize(report.entries, report.timezone, { from, to }, prices);
  const { income, expense, cash_flow, count, timezone } = report;
  if (
    total(details.months.map((m) => m.expense)) !== expense ||
    total(details.categories.map((c) => c.value)) !== expense ||
    total(details.months.map((m) => m.income)) !== income ||
    total(details.months.map((m) => m.cash)) !== cash_flow
  )
    throw new ReportError('Не удалось сверить отчёт с журналом.');
  const principal = (direction: string) =>
    total(book.debts.filter((d) => d.direction === direction).map((d) => d.balance));
  return {
    scope,
    period,
    filters: { ...parsed.data, from, to },
    today,
    timezone,
    count,
    income,
    expense,
    cash_flow,
    result: String(BigInt(income) - BigInt(expense)),
    ...details,
    assets,
    balance: total(assets.map((a) => a.balance)),
    authors,
    choices: categories,
    budget: { period: budget.period, overall: budget.overall, categories: budget.categories },
    payable: principal('payable'),
    receivable: principal('receivable'),
    goals: goals.map(({ id, name, saved, target, fill, percent }) => ({
      id,
      name,
      saved,
      target,
      fill,
      percent,
    })),
  };
}
export type Overview = Awaited<ReturnType<typeof getFinanceOverview>>;
export async function read(request: Request) {
  const headers = { 'Cache-Control': 'private, no-store' };
  try {
    const ctx = await requireCurrentFamilyCapability('finance.read');
    return Response.json(
      await getFinanceOverview(ctx, Object.fromEntries(new URL(request.url).searchParams)),
      { headers },
    );
  } catch (e) {
    if (e instanceof AccessDeniedError)
      return Response.json({ error: 'Доступ запрещён.' }, { status: 403, headers });
    const err = e instanceof ReportError ? e : new ReportError('Отчёт временно недоступен.');
    return Response.json({ error: err.message }, { status: err.status, headers });
  }
}
