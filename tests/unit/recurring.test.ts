import { expect, it } from 'vitest';
import {
  expandOccurrences,
  frequencyFor,
  standardRule,
} from '@/server/modules/recurring/domain/schedule';
it('anchors month end and leap anniversaries', () => {
  const start = '2024-01-31';
  expect(frequencyFor(start, standardRule(start, 'MONTHLY'))).toBe('MONTHLY');
  expect(frequencyFor(start, 'FREQ=MONTHLY;BYMONTHDAY=10')).toBe('CUSTOM');
  expect(
    expandOccurrences(start, 'FREQ=DAILY;BYMONTH=2;BYMONTHDAY=31', start, '2025-02-28'),
  ).toEqual([]);
  expect(expandOccurrences(start, standardRule(start, 'MONTHLY'), start, '2024-04-30')).toEqual([
    '2024-01-31',
    '2024-02-29',
    '2024-03-31',
    '2024-04-30',
  ]);
  expect(
    expandOccurrences(
      '2024-02-29',
      standardRule('2024-02-29', 'YEARLY'),
      '2025-01-01',
      '2025-03-01',
    ),
  ).toEqual(['2025-02-28']);
});
it('keeps calendar dates through DST and rejects subdaily and malformed rules', () => {
  expect(expandOccurrences('2026-03-01', 'FREQ=DAILY', '2026-03-07', '2026-03-09')).toEqual([
    '2026-03-07',
    '2026-03-08',
    '2026-03-09',
  ]);
  expect(
    expandOccurrences(
      '2026-01-01',
      'FREQ=WEEKLY;BYDAY=MO,WE;INTERVAL=2',
      '2026-01-01',
      '2026-01-18',
    ),
  ).toEqual(['2026-01-12', '2026-01-14']);
  for (const rule of ['FREQ=SECONDLY', 'FREQ=DAILY;INTERVAL=0', 'FREQ=YEARLY;BYMONTHDAY=99'])
    expect(() => expandOccurrences('2026-01-01', rule, '2026-01-01', '2026-01-10')).toThrow();
});

it('skips impossible month days but retains leap days, negative offsets and mixed month lists', () => {
  const dates = (parts: string) =>
    expandOccurrences('2024-01-01', 'FREQ=DAILY;' + parts, '2024-01-01', '2024-04-30');
  expect(dates('BYMONTH=2;BYMONTHDAY=-30')).toEqual([]);
  expect(dates('BYMONTH=2,4;BYMONTHDAY=31')).toEqual([]);
  expect(dates('BYMONTH=2,3;BYMONTHDAY=31')).toEqual(['2024-03-31']);
  expect(dates('BYMONTH=2;BYMONTHDAY=29,30')).toEqual(['2024-02-29']);
  expect(dates('BYMONTH=2;BYMONTHDAY=-1')).toEqual(['2024-02-29']);
});
