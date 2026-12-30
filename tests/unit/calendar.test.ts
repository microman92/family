import { it, expect } from 'vitest';
import { birthday, nextAlerts, windowFor, localTime } from '@/server/modules/calendar/domain/dates';
it('keeps leap birthdays and crosses New Year', () => {
  expect(birthday(2027, 2, 29).toString()).toBe('2027-02-28');
  expect(birthday(2028, 2, 29).toString()).toBe('2028-02-29');
  const a = nextAlerts('2000-01-01', 'Asia/Tashkent', '2026-12-31T08:00Z');
  expect(a.get('early')?.toPlainDateTime().toString()).toBe('2027-12-31T12:00:00');
  expect(a.get('soon')?.toPlainDateTime().toString()).toBe('2026-12-31T22:00:00');
  expect(a.get('today')?.toInstant().toString()).toBe('2027-01-01T05:00:00Z');
});
it('calculates local 10:00 independently from midnight at DST', () => {
  const a = nextAlerts('2000-03-10', 'America/New_York', '2024-03-01T00:00Z');
  expect(a.get('early')?.toInstant().toString()).toBe('2024-03-09T17:00:00Z');
  expect(a.get('today')?.toInstant().toString()).toBe('2024-03-10T14:00:00Z');
  expect(localTime('2026-12-31', '23:00', 'UTC', 'Asia/Tashkent')).toEqual({
    day: '2027-01-01',
    time: '04:00',
  });
  expect(windowFor('2027-01-01', 'week').first).toBe('2026-12-28');
});
