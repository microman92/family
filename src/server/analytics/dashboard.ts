import 'server-only';
import { upcomingEvents } from '@/server/calendar/data';
import { loadBudgets } from '@/server/budgets/index.server';
import { loadDebts } from '@/server/debts/index.server';
import { loadGoals } from '@/server/goals/index.server';
import { agenda } from '@/server/recurring/index.server';
import { balances, journal, financeCategories } from '@/server/finance/queries';
import { periodDates, total } from '@/server/modules/analytics/domain/report';
import { area, localDay, type Context, type Scope } from './index.server';

export async function dashboard(ctx: Context, scope: Scope) {
  const { client } = ctx;
  const { key, id } = area(ctx, scope);
  const tasks = client
    .from('tasks')
    .select('id,title,due_on')
    .eq(key, id)
    .eq('status', 'open')
    .eq('archived', false)
    .order('due_on', { nullsFirst: false })
    .order('created_at', { ascending: false })
    .limit(4);
  if (ctx.role === 'child') return { child: true as const, scope, tasks: (await tasks).data };
  const { zone, today } = await localDay(ctx, scope);
  const [
    work,
    list,
    events,
    budget,
    debts,
    bills,
    goals,
    week,
    month,
    accounts,
    categories,
    history,
  ] = await Promise.all([
    tasks,
    client
      .from('shopping_items')
      .select('id,title,planned_qty:remaining_qty,unit')
      .eq(key, id)
      .is('deleted_at', null)
      .gt('remaining_qty', 0)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(4),
    upcomingEvents(ctx, scope, today, zone),
    loadBudgets(ctx, scope),
    loadDebts(ctx, scope),
    agenda(ctx, scope),
    loadGoals(ctx, scope, true),
    journal(client, scope, id, 1, 0, periodDates(today, 'week')),
    journal(client, scope, id, 1, 0, periodDates(today, 'month')),
    balances(client, scope, id),
    financeCategories(client, scope, id),
    activity(ctx, scope),
  ]);
  const assets = accounts?.filter((a) => a.kind === 'asset');
  return {
    child: false as const,
    scope,
    scopeId: id,
    zone,
    tasks: work.data,
    shopping: list.data,
    events,
    budget,
    debts,
    bills,
    goals,
    history,
    week: week?.expense,
    month: month?.expense,
    balance: assets && total(assets.map((a) => a.balance)),
    accounts: assets?.filter((a) => !a.archived_at && a.used),
    categories,
  };
}
async function activity(ctx: Context, scope: Scope) {
  const { key, id } = area(ctx, scope);
  const [tasks, notes, operations] = await Promise.all([
    ctx.client
      .from('task_history')
      .select('recorded_at,action,tasks!inner(id)')
      .eq('tasks.' + key, id)
      .order('recorded_at', { ascending: false })
      .limit(5),
    ctx.client
      .from('note_activity')
      .select('at,action,notes!inner(id)')
      .eq('notes.' + key, id)
      .order('at', { ascending: false })
      .limit(5),
    ctx.client
      .from('finance_activity')
      .select('created_at,type')
      .eq(key, id)
      .order('created_at', { ascending: false })
      .limit(5),
  ]);
  if (tasks.error || notes.error || operations.error) return null;
  return [
    ...tasks.data.map((r) => ({
      at: r.recorded_at as string,
      label:
        r.action === 'complete'
          ? 'Задача выполнена'
          : r.action === 'create'
            ? 'Добавлена задача'
            : 'Изменена задача',
    })),
    ...notes.data.map((r) => ({
      at: r.at as string,
      label: r.action === 'create' ? 'Добавлена заметка' : 'Изменена заметка',
    })),
    ...operations.data.map((r) => ({
      at: r.created_at as string,
      label: r.type === 'reversal' ? 'Записана отмена операции' : 'Обновлён финансовый журнал',
    })),
  ]
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, 5);
}
export type Dashboard = Awaited<ReturnType<typeof dashboard>>;
