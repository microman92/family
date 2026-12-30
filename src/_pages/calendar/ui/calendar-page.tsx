import Link from 'next/link';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { Button, PageHeading } from '@/shared/ui';

import { AccessDeniedError, requireCurrentFamilyCapability } from '@/server/access/index.server';
import { calendar, type Query, type Item } from '@/server/calendar/data';
import { kinds, plain } from '@/server/modules/calendar/domain/dates';
import { frequencyFor } from '@/server/modules/recurring/domain/schedule';
import { Editor } from './editor';
import s from './calendar.module.scss';
const views = { month: 'Месяц', week: 'Неделя', list: 'Список' };
const format = (date: string) =>
  plain(date).toLocaleString('ru-RU', { day: 'numeric', month: 'long', weekday: 'short' });
const weekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
function Line({ i }: { i: Item }) {
  return (
    <li className={s.item} data-kind={i.kind}>
      <div>
        <strong>{i.time ?? 'Весь день'}</strong>
        <small>{kinds[i.kind]}</small>
      </div>
      <div>
        <Link href={i.url}>{i.title}</Link>
        {i.detail && <small>{i.detail}</small>}
      </div>
    </li>
  );
}
export async function CalendarPage({ query: q }: { query: Query }) {
  let ctx;
  try {
    ctx = await requireCurrentFamilyCapability('calendar.read');
  } catch (e) {
    if (e instanceof AccessDeniedError)
      return <PageHeading title="Календарь" description="Для вашей роли календарь недоступен." />;
    throw e;
  }
  const data = await calendar(ctx, q);
  const { scope, mode, date, zone, window: w, today, people, items, events } = data;
  const home = '/calendar?scope=' + scope;
  const link = (options: Query = {}) =>
    '/calendar?' +
    new URLSearchParams({
      scope,
      date,
      view: mode,
      kind: q.kind ?? '',
      who: q.who ?? '',
      ...options,
    }).toString();
  const profile = scope === 'family' ? q.subject : undefined;
  const e = profile
    ? events.find((x) => x.subject_member_id === profile || x.subject_member_profile_id === profile)
    : events.find((x) => x.id === q.edit);
  const person = people.find(
    (p) => p.id === (profile ?? e?.subject_member_id ?? e?.subject_member_profile_id),
  );
  if (q.edit || profile) {
    if ((profile && !person) || (!profile && q.edit !== 'new' && !e))
      return (
        <div className={s.root}>
          <PageHeading title="Событие недоступно" />
          <Link href={home}>Вернуться в календарь</Link>
        </div>
      );
    const title = e ? 'Изменить событие' : profile ? 'День рождения' : 'Новое событие';
    const zones = Array.from(
      new Set([
        zone,
        data.myZone,
        data.familyZone,
        e?.timezone ?? zone,
        'UTC',
        ...Intl.supportedValuesOf('timeZone'),
      ]),
    );
    return (
      <div className={s.root}>
        <PageHeading title={title} description={e?.title ?? person?.name} />
        <Editor
          key={(e?.id ?? 'new') + scope + (person?.id ?? '')}
          event={e}
          date={date}
          day={q.day}
          scope={scope}
          family={ctx.familyId}
          user={ctx.user.id}
          people={people}
          subject={person}
          now={data.now}
          familyZone={data.familyZone}
          myZone={data.myZone}
          tasks={data.tasks}
          notes={data.notes}
          zones={zones}
          initialFrequency={e?.rrule ? frequencyFor(e.start_day, e.rrule) : ''}
          back={profile ? '/family' : link()}
        />
      </div>
    );
  }
  const grouped = new Map<string, Item[]>();
  for (const i of items) {
    const group = grouped.get(i.day) ?? [];
    group.push(i);
    grouped.set(i.day, group);
  }
  const period =
    mode === 'week'
      ? format(w.first) + ' — ' + format(w.last) + ' ' + w.last.slice(0, 4)
      : plain(date).toLocaleString('ru-RU', { month: 'long', year: 'numeric' });
  const focus = q.day === date;
  const groups = focus ? [[date, grouped.get(date) ?? []] as const] : [...grouped.entries()];
  return (
    <div className={s.root}>
      <PageHeading
        title="Календарь"
        description={(scope === 'family' ? 'Общие события' : 'Личные события') + ' · ' + zone}
      >
        <Button asChild>
          <Link href={home + '&edit=new&date=' + date}>
            <Plus />
            Добавить событие
          </Link>
        </Button>
      </PageHeading>
      <div className={s.bar}>
        <nav aria-label="Видимость календаря" className={s.tabs}>
          <Link
            aria-current={scope === 'family' ? 'page' : undefined}
            href={link({ scope: 'family', who: '' })}
          >
            Семья
          </Link>
          <Link
            aria-current={scope === 'private' ? 'page' : undefined}
            href={link({ scope: 'private', who: '' })}
          >
            Личное
          </Link>
        </nav>
        <nav className={s.tabs} aria-label="Вид календаря">
          {Object.entries(views).map(([key, label]) => (
            <Link
              key={key}
              href={link({ view: key })}
              aria-current={mode === key ? 'page' : undefined}
            >
              {label}
            </Link>
          ))}
        </nav>
      </div>
      <section className={s.card} aria-label="Даты">
        <div className={s.bar}>
          <div className={s.period}>
            <Link href={link({ date: w.prev })} aria-label="Назад">
              <ChevronLeft />
            </Link>
            <h2>{period}</h2>
            <Link href={link({ date: w.next })} aria-label="Вперёд">
              <ChevronRight />
            </Link>
          </div>
          <Link className={s.today} href={link({ date: today, day: today }) + '#agenda'}>
            Сегодня
          </Link>
        </div>
        {mode !== 'list' && (
          <div className={s.grid}>
            {weekdays.map((x) => (
              <strong key={x}>{x}</strong>
            ))}
            {w.days.map((d) => {
              const list = grouped.get(d) ?? [];
              return (
                <Link
                  key={d}
                  href={link({ date: d, day: d }) + '#agenda'}
                  aria-label={format(d) + ', событий ' + list.length}
                  aria-current={today === d ? 'date' : undefined}
                  data-focus={focus && d === date}
                  data-out={d < w.first || d > w.last}
                >
                  <span>{Number(d.slice(8))}</span>
                  {list.length > 0 && (
                    <div className={s.marks}>
                      {list.slice(0, 3).map((i) => (
                        <i key={i.key} data-kind={i.kind} />
                      ))}
                    </div>
                  )}
                  {list[0] && (
                    <small>
                      {list[0].title}
                      {list.length > 1 ? ' +' + (list.length - 1) : ''}
                    </small>
                  )}
                </Link>
              );
            })}
          </div>
        )}
      </section>
      <form className={s.filters} action="/calendar">
        <input type="hidden" name="scope" value={scope} />
        <input type="hidden" name="view" value={mode} />
        <label>
          Перейти к дате
          <input type="date" name="date" key={date} defaultValue={date} />
        </label>
        <label>
          Тип
          <select name="kind" defaultValue={q.kind ?? ''}>
            <option value="">Все типы</option>
            {Object.entries(kinds).map(([k, label]) => (
              <option value={k} key={k}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {scope === 'family' && (
          <label>
            Участник
            <select name="who" defaultValue={q.who ?? ''}>
              <option value="">Все участники</option>
              {people.map((p) => (
                <option key={p.id} value={p.user ?? p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <Button type="submit" variant="outline">
          Показать
        </Button>
        {(q.kind || q.who) && <Link href={link({ kind: '', who: '' })}>Сбросить</Link>}
      </form>
      <section id="agenda" className={s.card} aria-label="Расписание">
        <div className={s.bar}>
          <h2>{focus ? format(date) : 'Расписание'}</h2>
          {focus && <Link href={link()}>Весь период</Link>}
        </div>
        {data.financeError && <p role="alert">Не удалось загрузить часть финансовых сроков.</p>}
        {(!items.length || (focus && !grouped.has(date))) && (
          <p>На эти даты ничего не запланировано.</p>
        )}
        {groups.map(([day, rows]) => (
          <div key={day}>
            {!focus && (
              <h3>
                {format(day)}
                {day === today ? ' · сегодня' : ''}
              </h3>
            )}
            <ul>
              {rows.map((i) => (
                <Line key={i.key} i={i} />
              ))}
            </ul>
          </div>
        ))}
        {focus && <Link href={home + '&edit=new&date=' + date}>Добавить на этот день</Link>}
      </section>
    </div>
  );
}
