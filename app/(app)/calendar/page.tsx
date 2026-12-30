import { CalendarPage } from '@/_pages/calendar';
import type { Query } from '@/server/calendar/data';
export const metadata = { title: 'Календарь' };
export default async function Page({ searchParams }: { searchParams: Promise<Query> }) {
  return <CalendarPage query={await searchParams} />;
}
