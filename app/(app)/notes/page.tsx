import { NotesPage } from '@/_pages/notes';
import type { Query } from '@/server/modules/notes/domain/notes';
export const metadata = { title: 'Заметки' };
export default async function Page({ searchParams }: { searchParams: Promise<Query> }) {
  const params = await searchParams;
  const query = Object.fromEntries(Object.entries(params).filter(([, v]) => typeof v === 'string'));
  return <NotesPage query={query} />;
}
