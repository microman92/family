import { TasksPage } from '@/_pages/tasks';
export const metadata = { title: 'Задачи' };
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ scope?: string; item?: string }>;
}) {
  return <TasksPage {...await searchParams} />;
}
