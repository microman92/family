import Link from 'next/link';
import { PageHeading } from '@/shared/ui';
import { AccessDeniedError } from '@/server/access/index.server';
import { loadTasks } from '@/server/tasks/index.server';
import { dateText } from '@/server/modules/tasks/domain/tasks';
import { Board } from './board';
import s from './tasks.module.scss';
export async function TasksPage({ scope, item }: { scope?: string; item?: string }) {
  let data;
  try {
    data = await loadTasks(scope === 'private' ? 'private' : 'family');
  } catch (error) {
    return (
      <div className={s.root}>
        <PageHeading title="Задачи" />
        <p role="alert">
          {error instanceof AccessDeniedError
            ? 'Задачи доступны участникам семьи.'
            : 'Не удалось загрузить задачи. Обновите страницу.'}
        </p>
      </div>
    );
  }
  return (
    <div className={s.root}>
      <PageHeading
        title="Задачи"
        description={data.scope === 'private' ? 'Только ваши дела' : 'Общие дела семьи'}
      />
      <Board key={data.scope + (item ?? '')} data={data} item={item} />
    </div>
  );
}
export function TasksPreview({
  tasks,
}: {
  tasks: { id: string; title: string; due_on: string }[];
}) {
  if (!tasks.length) return null;
  return (
    <section className={s.preview}>
      <div className={s.bar}>
        <h2>Ближайшие задачи</h2>
        <Link href="/tasks">Все задачи</Link>
      </div>
      {tasks.map((t) => (
        <div className={s.bar} key={t.id}>
          <Link href={'/tasks?scope=family&item=' + t.id}>{t.title}</Link>
          <small>{dateText(t.due_on)}</small>
        </div>
      ))}
    </section>
  );
}
