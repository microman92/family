import { describe, it, expect } from 'vitest';
import { periodDates, summarize, total, type Fact } from '@/server/modules/analytics/domain/report';
const base: Fact = {
  occurred_at: '2026-12-31T19:00:00Z',
  expense: '0',
  income: '0',
  cash_flow: '0',
  category_name: null,
  shopping_item_id: null,
  quantity: null,
  kind: null,
};
const range = { from: '2026-12-01', to: '2027-01-31' };
describe('Финансовая сводка', () => {
  it('учитывает понедельник, границы года и високосный февраль', () => {
    expect(periodDates('2027-01-03', 'week')).toEqual({ from: '2026-12-28', to: '2027-01-03' });
    expect(periodDates('2028-02-29', 'month').to).toBe('2028-02-29');
    expect(periodDates('2027-02-01', 'year')).toEqual({ from: '2027-01-01', to: '2027-12-31' });
  });
  it('сверяет доход, возврат, перевод и тело долга на границе местного месяца', () => {
    const facts = [
      {
        ...base,
        occurred_at: '2026-12-31T18:59:59Z',
        income: '9007199254740993',
        cash_flow: '9007199254740993',
      },
      { ...base, category_name: 'Дом', expense: '1200', cash_flow: '-1200' },
      { ...base, category_name: 'Дом', expense: '-300', cash_flow: '300' },
      { ...base, cash_flow: '-1000' }, // Transfer out of the selected account
      { ...base, expense: '100', cash_flow: '-5100' },
    ]; // Interest and principal
    const result = summarize(facts, 'Asia/Tashkent', range, new Map());
    expect(result.months).toEqual([
      { month: '2026-12', income: '9007199254740993', expense: '0', cash: '9007199254740993' },
      { month: '2027-01', income: '0', expense: '1000', cash: '-7000' },
    ]);
    expect(total(result.categories.map((c) => c.value))).toBe('1000');
    expect(total(result.months.map((m) => m.cash))).toBe('9007199254733993');
  });
  it('считает дробное количество и возврат без повторного учёта погашения', () => {
    const purchase = {
      ...base,
      kind: 'purchase',
      shopping_item_id: 'a',
      quantity: '0.125',
      expense: '15',
    };
    const result = summarize(
      [
        purchase,
        { ...purchase, kind: 'settlement', expense: '0' },
        { ...purchase, kind: 'reversal', expense: '-15' },
        purchase,
        { ...purchase, shopping_item_id: 'b' },
      ],
      'UTC',
      range,
      new Map([
        ['a', '101'],
        ['b', null],
      ]),
    );
    expect(result.shopping).toEqual({ actual: '30', plan: '12.625', unknown: 1, known: 3 });
  });
});
