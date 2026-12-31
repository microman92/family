import { birthdayMessages } from '@/server/calendar/data';
import Link from 'next/link';
import type { Context } from '@/server/calendar/data';
import type { Scope } from '@/server/modules/calendar/domain/dates';
import s from './calendar.module.scss';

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
