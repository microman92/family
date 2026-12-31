import { PageHeading } from '@/shared/ui';
import { AccessDeniedError, requireCurrentFamilyCapability } from '@/server/access/index.server';
import { loadInbox } from '@/server/notifications/index.server';
import { vapidPublic } from '@/server/notifications/push';
import { Center } from '@/_pages/notifications';
export const metadata = { title: 'Уведомления' };
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const q = await searchParams;
  const scope = q.scope === 'private' ? 'private' : 'family';
  const page = Math.min(10001, Math.max(1, parseInt(q.page ?? '1', 10) || 1));
  const filter = ['event', 'task', 'bill', 'birthday', 'debt', 'shopping', 'bot'].find(
    (v) => v === q.kind,
  );
  const unread = q.unread === '1';
  let ctx;
  try {
    ctx = await requireCurrentFamilyCapability('tasks.read');
  } catch (e) {
    if (e instanceof AccessDeniedError)
      return <PageHeading title="Уведомления" description="Нужна активная семья." />;
    throw e;
  }
  const data = await loadInbox(ctx, scope, filter, unread, page);
  if (!data)
    return (
      <PageHeading
        title="Уведомления"
        description="Не удалось загрузить уведомления. Обновите страницу."
      />
    );
  return (
    <Center
      key={scope}
      family={ctx.familyId}
      scope={scope}
      page={page}
      filter={filter}
      unread={unread}
      data={data}
      child={ctx.role === 'child'}
      publicKey={vapidPublic()}
    />
  );
}
