'use client';
import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Button } from '@/shared/ui';
import {
  localTime,
  nextAlerts,
  plain,
  rules,
  type Alert,
  type Person,
  type CalendarEvent,
  type Scope,
  type LinkTarget,
} from '@/server/modules/calendar/domain/dates';
import s from './calendar.module.scss';

type Props = {
  scope: Scope;
  family: string;
  user: string;
  people: Person[];
  date: string;
  now: string;
  familyZone: string;
  myZone: string;
  event?: CalendarEvent;
  subject?: Person;
  day?: string;
  tasks: (LinkTarget & { due_on: string | null })[];
  notes: LinkTarget[];
  zones: string[];
  initialFrequency: string;
  back: string;
};
const keys = Object.keys(rules) as Alert[];
const months =
  'января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split(' ');
function preview(start: string, zone: string, now: string, skip: string[]) {
  try {
    return nextAlerts(start, zone, now, skip);
  } catch {
    return null;
  }
}
export function Editor({
  event: e,
  subject,
  day,
  date,
  scope: initial,
  people,
  user,
  family,
  familyZone,
  myZone,
  now,
  zones,
  initialFrequency,
  tasks,
  notes,
  back,
}: Props) {
  const router = useRouter();
  const [scope, setScope] = useState(initial);
  const [kind, setKind] = useState<string>(e?.event_kind ?? (subject ? 'birthday' : 'meeting'));
  const [all, setAll] = useState(!e?.local_time);
  const [freq, setFreq] = useState(initialFrequency);
  const [zone, setZone] = useState(e?.timezone ?? (scope === 'family' ? familyZone : myZone));
  const start = e?.start_day ?? date;
  const [month, setMonth] = useState(start.slice(5, 7));
  const [num, setNum] = useState(start.slice(8));
  const [year, setYear] = useState(
    e?.event_kind === 'birthday' && e.year_known ? start.slice(0, 4) : '',
  );
  const [alerts, setAlerts] = useState(e?.event_kind === 'birthday' ? e.reminders : keys);
  const [task, setTask] = useState(e?.task_id ?? '');
  const [note, setNote] = useState(e?.note_id ?? '');
  const [error, setError] = useState('');
  const [pending, busy] = useState(false);
  const [confirm, ask] = useState<'skip' | 'delete' | null>(null);
  const [title, setTitle] = useState(e?.title ?? subject?.name ?? '');
  const born = kind === 'birthday';
  const shared = scope === 'family';
  const birthday = (year || '2000') + '-' + month + '-' + num;
  const times = born
    ? preview(
        birthday,
        zone,
        now,
        e?.start_day === birthday ? e.event_exceptions.map((x) => x.skipped_day) : [],
      )
    : null;
  async function send(action: 'save' | 'delete' | 'skip', fields: Record<string, unknown> = {}) {
    if (pending) return;
    busy(true);
    setError('');
    try {
      const response = await fetch('/api/v1/calendar/events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          id: e?.id ?? null,
          version: e?.version ?? null,
          scope: action === 'save' ? scope : initial,
          family,
          day,
          ...fields,
        }),
      });
      const result = await response.json();
      if (!response.ok) {
        setError(result.error);
        busy(false);
        return;
      }
      let target = back;
      if (action === 'save') {
        let anchor = String(fields.start);
        if (born) {
          const current = plain(date);
          const original = plain(anchor);
          anchor = original
            .with({ year: Math.max(year ? original.year : 0, current.year) })
            .toString();
        } else if (e?.rrule && start === anchor) anchor = date;
        else if (typeof fields.time === 'string') {
          anchor = localTime(
            anchor,
            fields.time,
            zone,
            scope === 'family' ? familyZone : myZone,
          ).day;
        }
        target = '/calendar?scope=' + scope + '&date=' + anchor;
      }
      router.replace(target);
      router.refresh();
    } catch {
      busy(false);
      setError('Не удалось подтвердить сохранение. Проверьте календарь.');
    }
  }
  function save(evt: FormEvent<HTMLFormElement>) {
    evt.preventDefault();
    const values = new FormData(evt.currentTarget);
    const text = (k: string) => String(values.get(k) ?? '').trim();
    if (born && !times) {
      setError('Укажите существующую дату рождения.');
      return;
    }
    void send('save', {
      title,
      kind,
      timezone: zone,
      known: !born || !!year,
      start: born ? birthday : text('start'),
      time: text('time') || null,
      end: text('end') || null,
      description: text('description'),
      location: text('location'),
      people: values.getAll('people'),
      subject: text('subject') || null,
      reminders: born ? alerts : [],
      frequency: born ? 'YEARLY' : freq,
      rule: text('rule'),
      task: task === 'new' ? null : task || null,
      note: note === 'new' ? null : note || null,
      newTask: text('newTask') || null,
      due: text('due') || null,
      newNote: text('newNote') || null,
      noteText: text('noteText'),
    });
  }
  return (
    <form onSubmit={save} className={s.editor} aria-busy={pending}>
      <div className={s.fields}>
        <label>
          Тип события
          <select value={kind} onChange={(a) => setKind(a.target.value)}>
            <option value="meeting">Встреча</option>
            <option value="plan">Планы</option>
            <option value="birthday">День рождения</option>
          </select>
        </label>
        <label>
          Видимость
          <select
            disabled={!!e && e.created_by !== user}
            value={scope}
            onChange={(a) => {
              const next = a.target.value as Scope;
              setScope(next);
              setZone(next === 'family' ? familyZone : myZone);
              setTask('');
              setNote('');
            }}
          >
            <option value="family">Вся семья</option>
            <option value="private">Только я</option>
          </select>
        </label>
        {scope !== initial && (
          <p className={s.wide}>
            {shared
              ? 'Название, описание и место будут видны семье.'
              : 'Событие исчезнет из общего календаря.'}{' '}
            Ссылки и участники будут сброшены.
          </p>
        )}
        {born && shared && (
          <label>
            Профиль участника
            <select
              name="subject"
              defaultValue={subject?.id ?? ''}
              onChange={(ev) => {
                const person = people.find((p) => p.id === ev.target.value);
                if (person) setTitle(person.name);
              }}
            >
              <option value="">Без привязки</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          {born ? 'Имя' : 'Название события'}
          <input
            required
            value={title}
            maxLength={100}
            onChange={(a) => setTitle(a.target.value)}
          />
        </label>
        <label>
          Часовой пояс
          <select value={zone} onChange={(a) => setZone(a.target.value)}>
            {zones.map((z) => (
              <option key={z}>{z}</option>
            ))}
          </select>
        </label>
        {born ? (
          <fieldset className={s.wide}>
            <legend>Дата рождения · каждый год, весь день</legend>
            <div className={s.birth}>
              <label>
                День
                <input
                  type="number"
                  min={1}
                  max={31}
                  required
                  value={Number(num) || ''}
                  onChange={(a) => setNum(a.target.value ? a.target.value.padStart(2, '0') : '')}
                />
              </label>
              <label>
                Месяц
                <select value={month} onChange={(a) => setMonth(a.target.value)}>
                  {months.map((m, i) => (
                    <option key={m} value={String(i + 1).padStart(2, '0')}>
                      {m}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Год, если известен
                <input
                  type="number"
                  min={1000}
                  max={2199}
                  value={year}
                  onChange={(a) => setYear(a.target.value)}
                />
              </label>
            </div>
            {month === '02' && num === '29' && <p>В невисокосный год отметим 28 февраля.</p>}
          </fieldset>
        ) : (
          <>
            <label>
              Дата
              <input
                name="start"
                type="date"
                required
                min="1900-01-01"
                max="2199-12-31"
                defaultValue={start}
              />
            </label>
            <label className={s.check}>
              <input type="checkbox" checked={all} onChange={(a) => setAll(a.target.checked)} />
              Весь день
            </label>
            {!all && (
              <>
                <label>
                  Начало
                  <input
                    name="time"
                    type="time"
                    required
                    defaultValue={e?.local_time?.slice(0, 5) ?? '10:00'}
                  />
                </label>
                <label>
                  Окончание
                  <input name="end" type="time" defaultValue={e?.end_time?.slice(0, 5)} />
                </label>
              </>
            )}
            <label>
              Повтор
              <select value={freq} onChange={(a) => setFreq(a.target.value)}>
                <option value="">Один раз</option>
                <option value="DAILY">Ежедневно</option>
                <option value="WEEKLY">Каждую неделю</option>
                <option value="MONTHLY">Каждый месяц</option>
                <option value="YEARLY">Каждый год</option>
                <option value="CUSTOM">Своё правило RRULE</option>
              </select>
            </label>
            {freq === 'CUSTOM' && (
              <label>
                Правило RRULE
                <input
                  name="rule"
                  required
                  maxLength={250}
                  defaultValue={e?.rrule ?? ''}
                  placeholder="FREQ=WEEKLY;BYDAY=MO,FR"
                />
              </label>
            )}
          </>
        )}
      </div>
      {born && (
        <fieldset className={s.alerts}>
          <legend>Ближайшие напоминания · {zone}</legend>
          {keys.map((k) => {
            const t = times?.get(k);
            return (
              <label key={k} className={s.check}>
                <input
                  type="checkbox"
                  checked={alerts.includes(k)}
                  onChange={(a) =>
                    setAlerts(a.target.checked ? [...alerts, k] : alerts.filter((x) => x !== k))
                  }
                />
                <span>
                  {rules[k]}
                  <small>
                    {!alerts.includes(k)
                      ? 'Выключено'
                      : t
                        ? t.toPlainDate().toString().split('-').reverse().join('.') +
                          ' · ' +
                          t.toPlainTime().toString().slice(0, 5)
                        : 'Проверьте дату'}
                  </small>
                </span>
              </label>
            );
          })}
        </fieldset>
      )}
      <div className={s.fields}>
        <label>
          Место
          <input name="location" maxLength={180} defaultValue={e?.location} />
        </label>
        <label>
          Описание
          <textarea rows={2} name="description" maxLength={2000} defaultValue={e?.description} />
        </label>
        {shared && (
          <fieldset className={s.wide}>
            <legend>Участники</legend>
            <div className={s.row}>
              {people.map(
                (p) =>
                  p.user && (
                    <label className={s.check} key={p.id}>
                      <input
                        type="checkbox"
                        name="people"
                        value={p.user}
                        defaultChecked={
                          e
                            ? e.event_attendees.some((a) => a.user_id === p.user)
                            : !born && p.user === user
                        }
                      />
                      {p.name}
                    </label>
                  ),
              )}
            </div>
          </fieldset>
        )}
        <label>
          Связанная задача
          <select value={task} onChange={(a) => setTask(a.target.value)}>
            <option value="">Без задачи</option>
            <option value="new">Создать задачу</option>
            {scope === initial &&
              tasks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                  {t.due_on ? ' · ' + t.due_on.split('-').reverse().join('.') : ''}
                </option>
              ))}
          </select>
        </label>
        {task === 'new' ? (
          <>
            <label>
              Название задачи
              <input name="newTask" required maxLength={100} />
            </label>
            <label>
              Срок задачи
              <input name="due" type="date" required defaultValue={date} />
            </label>
          </>
        ) : (
          task && (
            <Link href={'/tasks?scope=' + scope + '&item=' + task + '#record-' + task}>
              Открыть задачу
            </Link>
          )
        )}
        <label>
          Связанная заметка
          <select value={note} onChange={(a) => setNote(a.target.value)}>
            <option value="">Без заметки</option>
            <option value="new">Создать заметку</option>
            {note && note !== 'new' && scope === initial && !notes.some((t) => t.id === note) && (
              <option value={note}>Связанная заметка в архиве</option>
            )}
            {scope === initial &&
              notes.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
          </select>
        </label>
        {note === 'new' ? (
          <>
            <label>
              Заголовок заметки
              <input name="newNote" maxLength={100} required />
            </label>
            <label>
              Текст заметки
              <textarea name="noteText" rows={3} maxLength={4000} />
            </label>
          </>
        ) : (
          note && <Link href={'/notes?scope=' + scope + '&item=' + note}>Открыть заметку</Link>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {e?.rrule && (
        <p>Изменения относятся ко всей серии. При смене даты или правила пропуски сбросятся.</p>
      )}
      {confirm ? (
        <div className={s.row}>
          <p>
            {confirm === 'skip'
              ? 'Пропустить только выбранную дату?'
              : 'Удалить событие и все его повторы? Связанные задачи и заметки сохранятся.'}
          </p>
          <Button type="button" disabled={pending} onClick={() => void send(confirm)}>
            Подтвердить
          </Button>
          <Button type="button" variant="outline" onClick={() => ask(null)}>
            Отмена
          </Button>
        </div>
      ) : (
        <div className={s.row}>
          <Button type="submit" disabled={pending}>
            Сохранить событие
          </Button>
          <Button asChild variant="outline">
            <Link href={back}>Отмена</Link>
          </Button>
          {e?.rrule && day && (
            <Button type="button" variant="outline" onClick={() => ask('skip')}>
              Пропустить эту дату
            </Button>
          )}
          {e && (
            <Button type="button" variant="outline" onClick={() => ask('delete')}>
              Удалить событие
            </Button>
          )}
        </div>
      )}
    </form>
  );
}
