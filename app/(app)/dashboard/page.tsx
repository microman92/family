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

  const { data, error } = await family.client
    .from('shopping_items')
    .select('id,title,planned_qty:remaining_qty,unit')
    .eq('visibility', 'family')
    .eq('family_id', family.familyId)
    .is('deleted_at', null)
    .gt('remaining_qty', 0)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(4);

  return <DashboardPage recentShopping={error ? null : (data ?? [])} />;
}
