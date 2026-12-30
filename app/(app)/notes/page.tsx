import { Linked } from '@/_pages/calendar';
export const metadata = { title: 'Заметки' };
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ scope?: string }>;
}) {
  return (
    <Linked
      section="notes"
      scope={(await searchParams).scope === 'private' ? 'private' : 'family'}
    />
  );
}
