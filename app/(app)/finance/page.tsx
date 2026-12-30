import { FinancePage } from '@/_pages/finance';

export const metadata = { title: 'Финансы' };
export default function Page({ searchParams }: { searchParams: Promise<{ scope?: string }> }) {
  return <FinancePage searchParams={searchParams} />;
}
