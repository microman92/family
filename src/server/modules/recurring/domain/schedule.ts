import { RRule } from 'rrule';

// Work with floating calendar dates. Postgres converts local midnight in the
// template's IANA zone to an instant, independently for each date (including DST).
const date = (day: string) => new Date(day + 'T00:00:00.000Z');
export function standardRule(start: string, frequency: string) {
  const day = Number(start.slice(-2));
  if (frequency === 'MONTHLY' && day > 28) {
    return (
      'FREQ=MONTHLY;BYMONTHDAY=' +
      Array.from({ length: day - 27 }, (_, i) => 28 + i).join(',') +
      ';BYSETPOS=-1'
    );
  }
  if (frequency === 'YEARLY' && start.endsWith('-02-29'))
    return 'FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=28,29;BYSETPOS=-1';
  return 'FREQ=' + frequency;
}
export function frequencyFor(start: string, rule: string) {
  return (
    ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].find((f) => standardRule(start, f) === rule) ??
    'CUSTOM'
  );
}

export function parseRule(start: string, rule: string, last?: string) {
  const fields: Record<string, RegExp> = {
    FREQ: /^(DAILY|WEEKLY|MONTHLY|YEARLY)$/,
    INTERVAL: /^[1-9]\d{0,2}$/,
    COUNT: /^[1-9]\d{0,4}$/,
    BYDAY: /^-?[1-5]?(MO|TU|WE|TH|FR|SA|SU)$/,
    BYMONTHDAY: /^-?([1-9]|[12]\d|3[01])$/,
    BYMONTH: /^([1-9]|1[0-2])$/,
    BYSETPOS: /^-?([1-9]|[12]\d|3[01])$/,
    WKST: /^(MO|TU|WE|TH|FR|SA|SU)$/,
  };
  const seen = new Set<string>();
  if (rule.length > 250 || !rule.startsWith('FREQ=')) throw new Error('Invalid frequency');
  for (const field of rule.split(';')) {
    const [key, value, ...rest] = field.split('=');
    if (!key || !value || rest.length || seen.has(key) || !Object.hasOwn(fields, key))
      throw new Error('Invalid RRULE');
    const parts = value.split(',');
    if (
      parts.length > 31 ||
      (parts.length > 1 && !key.startsWith('BY')) ||
      parts.some((v) => !fields[key]!.test(v) || /^-[A-Z]/.test(v))
    )
      throw new Error('Invalid RRULE value');
    seen.add(key);
  }
  return new RRule(
    { ...RRule.parseString(rule), dtstart: date(start), until: last ? date(last) : null },
    true,
  );
}
export function expandOccurrences(start: string, rule: string, first: string, last: string) {
  if (first > last || start > last) return [];
  const recurrence = parseRule(start, rule, last);
  // rrule checks UNTIL only after finding a match. A non-existent day would
  // otherwise scan all the way to year 9999. Use a leap year as the upper bound.
  const { bymonth, bymonthday, bynmonthday, bysetpos, freq } = recurrence.options;
  const days = [...bymonthday, ...bynmonthday];
  if (
    bymonth?.length &&
    days.length &&
    bymonth.every((month) => {
      const max = new Date(Date.UTC(2000, month, 0)).getUTCDate();
      return days.every((day) => Math.abs(day) > max);
    })
  )
    return [];
  if (bysetpos?.length && freq === RRule.DAILY && bysetpos.every((pos) => Math.abs(pos) > 1))
    return [];
  return recurrence.between(date(first), date(last), true).map((d) => d.toISOString().slice(0, 10));
}
