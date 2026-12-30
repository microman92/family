import { birthdayMessages } from '@/server/calendar/data';
import Link from 'next/link';
import { PageHeading, Button } from '@/shared/ui';

import { AccessDeniedError, requireCurrentFamilyCapability } from '@/server/access/index.server';
import { records, type Context } from '@/server/calendar/data';
import type { Scope } from '@/server/modules/calendar/domain/dates';
import s from './calendar.module.scss';

export async function Linked({ section, scope }: { section: 'tasks' | 'notes'; scope: Scope }) {
  let ctx;
  try {
    ctx = await requireCurrentFamilyCapability('calendar.read');
  } catch (e) {
    if (e instanceof AccessDeniedError)
      return (
        <PageHeading
          title={section === 'tasks' ? 'Задачи' : 'Заметки'}
          description="Для вашей роли раздел недоступен."
        />
      );
    throw e;
  }
  const data = await records(ctx, scope);
  const list = data[section];
  return (
    <div className={s.root}>
      <PageHeading
        title={section === 'tasks' ? 'Задачи' : 'Заметки'}
        description="Записи из календаря"
      >
        <Button asChild variant="outline">
          <Link href={'/calendar?scope=' + scope}>К календарю</Link>
        </Button>
      </PageHeading>
      <nav className={s.tabs} aria-label="Видимость">
        <Link
          href={'/' + section + '?scope=family'}
          aria-current={scope === 'family' ? 'page' : undefined}
        >
          Семья
        </Link>
        <Link
          href={'/' + section + '?scope=private'}
          aria-current={scope === 'private' ? 'page' : undefined}
        >
          Личное
        </Link>
      </nav>
      {!list.length && <p>Здесь можно открыть записи, добавленные в форме события.</p>}
      {list.map((row) => (
        <section className={s.card} key={row.id} id={'record-' + row.id}>
          <h2>{row.title}</h2>
          {'due_on' in row ? (
            <Link href={'/calendar?scope=' + scope + '&date=' + row.due_on + '&day=' + row.due_on}>
              Срок · {row.due_on.split('-').reverse().join('.')}
            </Link>
          ) : (
            <p>{row.body_markdown}</p>
          )}
        </section>
      ))}
    </div>
  );
}

export async function BirthdayInbox({ ctx, scope }: { ctx: Context; scope: Scope }) {
  const { data, error } = await birthdayMessages(ctx, scope);
  if (error) return <p role="alert">Не удалось загрузить напоминания о днях рождения.</p>;
  if (!data.length) return null;
  return (
    <section className={s.card}>
      <h2>Дни рождения</h2>
      {data.map((row) => (
        <Link
          key={row.event_id + row.rule}
          href={'/calendar?scope=' + scope + '&date=' + row.occurs + '&edit=' + row.event_id}
        >
          <small>
            {new Date(row.scheduled_at).toLocaleString('ru-RU', {
              timeZone: row.timezone,
              dateStyle: 'short',
              timeStyle: 'short',
            })}{' '}
            · {row.timezone}
          </small>
          {row.rule === 'early' ? 'Завтра' : row.rule === 'soon' ? 'Через 2 часа' : 'Сегодня'} день
          рождения · {row.title} · {row.occurs.split('-').reverse().slice(0, 2).join('.')}
        </Link>
      ))}
    </section>
  );
}
