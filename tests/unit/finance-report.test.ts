import { it, expect } from 'vitest';
import { csvText } from '@/server/finance/csv';
import { readFilters } from '@/server/finance/filters';
it('quotes commas, quotes and line breaks, and neutralizes spreadsheet formulas', () => {
  expect(csvText('Покупка, "дом"\nвчера')).toBe('"Покупка, ""дом""\nвчера"');
  for (const value of [' =1+2', '+3', '-1', '@example', '\t=cmd'])
    expect(csvText(value)).toBe(`"'${value}"`);
});
it('accepts only known sources and ordered report dates', () => {
  expect(readFilters({ source: 'manual', from: '2026-01-02', to: '2026-01-01' }).success).toBe(
    false,
  );
  expect(readFilters({ source: 'invalid' }).success).toBe(false);
  expect(readFilters({ source: 'shopping', from: '2026-01-02', to: '2026-01-02' }).success).toBe(
    true,
  );
});
