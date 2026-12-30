import { Linked } from '@/_pages/calendar';
export const metadata = { title: 'Задачи' };
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ scope?: string }>;
}) {
  return (
    <Linked
      section="tasks"
      scope={(await searchParams).scope === 'private' ? 'private' : 'family'}
    />
  );
}
