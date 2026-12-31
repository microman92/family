import { AnalyticsPage } from '@/_pages/analytics';
import { requireFinancePageAccess } from '@/server/access/index.server';
export const metadata = { title: 'Аналитика' };
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const ctx = await requireFinancePageAccess();
  return <AnalyticsPage ctx={ctx} q={await searchParams} />;
}
