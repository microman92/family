import { TasksPreview } from '@/_pages/tasks';
import { loadGoals } from '@/server/goals/index.server';
import { agenda } from '@/server/recurring/index.server';
import { BillDates, DebtDates, GoalsPreview } from '@/_pages/finance';
import { loadDebts } from '@/server/debts/index.server';
import { BudgetPreview } from '@/entities/budget';
import { loadBudgets } from '@/server/budgets/index.server';
import { hasFamilyCapability } from '@/server/modules/access/domain/capability';
import { DashboardPage } from '@/_pages/dashboard';
import { AccessDeniedError, requireCurrentFamilyCapability } from '@/server/access/index.server';

export const metadata = { title: 'Главная' };

export default async function Page() {
  let family;
  try {
    family = await requireCurrentFamilyCapability('shopping.read');
  } catch (error) {
    if (!(error instanceof AccessDeniedError)) throw error;
  }
  if (!family) return <DashboardPage />;

  const finance = hasFamilyCapability(family.role, 'finance.read');
  const [{ data, error }, budget, debts, goals, bills, tasks] = await Promise.all([
    family.client
      .from('shopping_items')
      .select('id,title,planned_qty:remaining_qty,unit')
      .eq('visibility', 'family')
      .eq('family_id', family.familyId)
      .is('deleted_at', null)
      .gt('remaining_qty', 0)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(4),
    finance ? loadBudgets(family, 'family') : undefined,
    finance ? loadDebts(family, 'family') : undefined,
    finance ? loadGoals(family, 'family', true) : undefined,
    finance ? agenda(family, 'family') : undefined,
    family.client
      .from('tasks')
      .select('id,title,due_on')
      .eq('family_id', family.familyId)
      .eq('status', 'open')
      .eq('archived', false)
      .not('due_on', 'is', null)
      .order('due_on')
      .limit(3),
  ]);

  return (
    <DashboardPage
      tasks={tasks.data && <TasksPreview tasks={tasks.data} />}
      goals={goals && <GoalsPreview goals={goals} />}
      bills={bills && <BillDates items={bills} scope="family" mode="dashboard" />}
      debtDates={debts && <DebtDates book={debts} compact scope="family" />}
      budget={budget !== undefined && <BudgetPreview scope="family" budget={budget} />}
      recentShopping={error ? null : (data ?? [])}
    />
  );
}
