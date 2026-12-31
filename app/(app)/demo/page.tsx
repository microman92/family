import { redirect } from 'next/navigation';
import { Demo } from '@/_pages/demo';
import { AccessDeniedError, requireCurrentFamilyCapability } from '@/server/access/index.server';
export const metadata = { title: 'Демоверсия' };
export default async function Page() {
  try {
    await requireCurrentFamilyCapability('family.manage');
  } catch (e) {
    if (e instanceof AccessDeniedError) redirect('/settings');
    throw e;
  }
  return <Demo />;
}
