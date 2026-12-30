import { FinancePage } from '@/_pages/finance';

export const metadata = { title: 'Операции' };
export default function Page({
  searchParams,
}: {
  searchParams: Promise<{ scope?: string; page?: string }>;
}) {
  return <FinancePage searchParams={searchParams} history />;
}
