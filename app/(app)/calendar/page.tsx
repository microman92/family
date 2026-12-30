import Link from 'next/link';
import { PageHeading } from '@/shared/ui';
import { SectionPage } from '@/_pages/section';
import { agenda } from '@/server/recurring/index.server';
import { DebtDates, BillDates } from '@/_pages/finance';
import { AccessDeniedError, requireCurrentFamilyCapability } from '@/server/access/index.server';
import { loadDebts } from '@/server/debts/index.server';

export const metadata = { title: 'Календарь' };
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ scope?: string }>;
}) {
  const scope = (await searchParams).scope === 'private' ? 'private' : 'family';
  let ctx;
  try {
    ctx = await requireCurrentFamilyCapability('finance.read');
  } catch (error) {
    if (!(error instanceof AccessDeniedError)) throw error;
  }
  if (!ctx) return <SectionPage section="calendar" />;
  const [book, bills] = await Promise.all([loadDebts(ctx, scope), agenda(ctx, scope)]);
  return (
    <>
      <PageHeading
        title="Календарь"
        description={scope === 'private' ? 'Личные платежи' : 'Семейные платежи'}
      >
        <Link href={'/calendar?scope=' + (scope === 'private' ? 'family' : 'private')}>
          {scope === 'private' ? 'Семейные платежи' : 'Личные платежи'}
        </Link>
      </PageHeading>
      <BillDates items={bills} scope={scope} mode="calendar" />
      {book ? (
        <DebtDates scope={scope} book={book} />
      ) : (
        <p role="alert">Не удалось загрузить график.</p>
      )}
    </>
  );
}
