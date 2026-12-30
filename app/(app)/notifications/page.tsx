import { BirthdayInbox } from '@/_pages/calendar';
import Link from 'next/link';
import { PageHeading } from '@/shared/ui';
import { SectionPage } from '@/_pages/section';
import { BillDates } from '@/_pages/finance';
import { AccessDeniedError, requireCurrentFamilyCapability } from '@/server/access/index.server';
import { agenda } from '@/server/recurring/index.server';
export const metadata = { title: 'Уведомления' };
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
  if (!ctx) return <SectionPage section="notifications" />;
  return (
    <>
      <PageHeading title="Уведомления" description={scope === 'private' ? 'Личные' : 'Семейные'}>
        <Link href={'/notifications?scope=' + (scope === 'private' ? 'family' : 'private')}>
          {scope === 'private' ? 'Семейные' : 'Личные'}
        </Link>
      </PageHeading>
      <BirthdayInbox ctx={ctx} scope={scope} />
      <BillDates items={await agenda(ctx, scope, 'inbox')} scope={scope} mode="inbox" />
    </>
  );
}
