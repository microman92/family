import { DashboardPage } from '@/_pages/dashboard';
import { AccessDeniedError, requireCurrentFamilyCapability } from '@/server/access/index.server';
import { dashboard } from '@/server/analytics/dashboard';
import { BillDates, DebtDates, GoalsPreview } from '@/_pages/finance';
import { BudgetPreview } from '@/entities/budget';
import { PageHeading } from '@/shared/ui';
export const metadata = { title: 'Главная' };
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ scope?: string }>;
}) {
  const scope = (await searchParams).scope === 'private' ? 'private' : 'family';
  let data;
  try {
    const ctx = await requireCurrentFamilyCapability('tasks.read');
    data = await dashboard(ctx, scope);
  } catch (e) {
    if (e instanceof AccessDeniedError)
      return <PageHeading title="Главная" description="Для просмотра нужна активная семья." />;
    throw e;
  }
  return (
    <DashboardPage data={data} key={scope}>
      {!data.child && (
        <>
          <BudgetPreview scope={scope} budget={data.budget} />
          {data.bills && <BillDates items={data.bills} scope={scope} mode="dashboard" />}
          {data.debts && <DebtDates book={data.debts} compact scope={scope} />}
          {data.goals && <GoalsPreview scope={scope} goals={data.goals} />}
          {(!data.bills || !data.debts || !data.goals) && (
            <p role="alert">Не все финансовые данные доступны. Обновите страницу.</p>
          )}
        </>
      )}
    </DashboardPage>
  );
}
