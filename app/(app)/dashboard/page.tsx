import { loadGoals } from '@/server/goals/index.server';
import { DebtDates, GoalsPreview } from '@/_pages/finance';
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
  const [{ data, error }, budget, debts, goals] = await Promise.all([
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
  ]);

  return (
    <DashboardPage
      goals={goals && <GoalsPreview goals={goals} />}
      debtDates={debts && <DebtDates book={debts} compact scope="family" />}
      budget={budget !== undefined && <BudgetPreview scope="family" budget={budget} />}
      recentShopping={error ? null : (data ?? [])}
    />
  );
}
