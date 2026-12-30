import { Temporal } from '@js-temporal/polyfill';
export const rules = { early: 'За 12 часов', soon: 'За 2 часа', today: 'В день рождения в 10:00' };
export type Alert = keyof typeof rules;
export const kinds = {
  meeting: 'Встреча',
  plan: 'Планы',
  birthday: 'День рождения',
  task: 'Задача',
  debt: 'Взнос',
  bill: 'Платёж',
};
export const plain = Temporal.PlainDate.from;
export function birthday(year: number, month: number, day: number) {
  const base = plain({ year: 2000, month, day }, { overflow: 'reject' });
  return base.with({ year });
}
export function nextAlerts(start: string, zone: string, now: string, skip: string[] = []) {
  const instant = Temporal.Instant.from(now);
  const date = plain(start);
  const year = Math.max(date.year, instant.toZonedDateTimeISO(zone).year);
  const results = new Map<Alert, Temporal.ZonedDateTime>();
  for (let y = year; y < year + skip.length + 3 && results.size < 3; y++) {
    const occurs = birthday(y, date.month, date.day);
    if (skip.includes(occurs.toString())) continue;
    const midnight = occurs.toZonedDateTime(zone);
    const times = {
      early: midnight.subtract({ hours: 12 }),
      soon: midnight.subtract({ hours: 2 }),
      today: occurs.toZonedDateTime({ timeZone: zone, plainTime: '10:00' }),
    };
    for (const key of Object.keys(times) as Alert[])
      if (!results.has(key) && Temporal.Instant.compare(times[key].toInstant(), instant) >= 0)
        results.set(key, times[key]);
  }
  return results;
}
export function windowFor(anchor: string, mode: string) {
  const d = plain(anchor);
  const first = mode === 'week' ? d.subtract({ days: d.dayOfWeek - 1 }) : d.with({ day: 1 });
  const last = mode === 'week' ? first.add({ days: 6 }) : first.with({ day: first.daysInMonth });
  const start = first.subtract({ days: first.dayOfWeek - 1 });
  const length = mode === 'week' ? 7 : Math.ceil((last.day + first.dayOfWeek - 1) / 7) * 7;
  const days = Array.from({ length }, (_, i) => start.add({ days: i }).toString());
  const by = mode === 'week' ? { weeks: 1 } : { months: 1 };
  return {
    days,
    first: first.toString(),
    last: last.toString(),
    prev: d.subtract(by).toString(),
    next: d.add(by).toString(),
  };
}
export function localTime(day: string, time: string, zone: string, displayZone: string) {
  const local = plain(day)
    .toZonedDateTime({ timeZone: zone, plainTime: time })
    .withTimeZone(displayZone);
  return { day: local.toPlainDate().toString(), time: local.toPlainTime().toString().slice(0, 5) };
}
export type Scope = 'family' | 'private';
export type Person = { id: string; name: string; user: string | null };
export type LinkTarget = { id: string; title: string };
export type CalendarEvent = {
  id: string;
  version: number;
  created_by: string;
  title: string;
  description: string;
  location: string;
  start_day: string;
  local_time: string | null;
  end_time: string | null;
  timezone: string;
  rrule: string | null;
  event_kind: 'meeting' | 'plan' | 'birthday';
  year_known: boolean;
  subject_member_id: string | null;
  subject_member_profile_id: string | null;
  task_id: string | null;
  note_id: string | null;
  reminders: Alert[];
  event_attendees: { user_id: string }[];
  event_exceptions: { skipped_day: string }[];
};
