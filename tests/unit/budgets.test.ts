import { it, expect } from 'vitest';
import { budgetProgress } from '@/server/modules/budgets/domain/progress';

it('uses exact thresholds without rounding a warning up to 100%', () => {
  expect(budgetProgress('7999', '10000')).toMatchObject({
    status: 'normal',
    percent: '79,9',
    remaining: '2001',
  });
  expect(budgetProgress('8000', '10000')).toMatchObject({ status: 'warning', fill: 80 });
  expect(budgetProgress('10000', '10000')).toMatchObject({ status: 'full', remaining: '0' });
  expect(budgetProgress('12500', '10000')).toMatchObject({
    status: 'over',
    percent: '125',
    fill: 100,
    remaining: '-2500',
  });
  expect(budgetProgress('9223372036854775808', '9223372036854775807')).toMatchObject({
    status: 'over',
    remaining: '-1',
  });
});
it('keeps net refunds, missing limits and zero limits distinct', () => {
  expect(budgetProgress('-30', '100')).toMatchObject({ remaining: '130', fill: 0, actual: '-30' });
  expect(budgetProgress('1', null)).toMatchObject({ status: 'unset', percent: null });
  expect(() => budgetProgress('1', '0')).toThrow(RangeError);
});
