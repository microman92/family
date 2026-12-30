import { it, expect } from 'vitest';
import { goalProgress } from '@/server/modules/goals/domain/progress';

it('includes both calendar months and rounds the suggested installment up', () => {
  expect(goalProgress('200000', '500001', '2027-01-01', '2026-12-31')).toMatchObject({
    remaining: '300001',
    monthly: '150001',
    percent: '39,9',
  });
  expect(goalProgress('0', '12', '2026-12-31', '2026-12-31').monthly).toBe('12');
  expect(goalProgress('1', '12', '2026-12-30', '2026-12-31')).toMatchObject({
    overdue: true,
    monthly: null,
  });
});
it('uses exact balances and shows amounts above target', () => {
  expect(goalProgress('250000', '200000', null, '2026-12-31')).toMatchObject({
    fill: 100,
    percent: '125',
    remaining: '0',
    extra: '50000',
    monthly: null,
  });
  expect(goalProgress('9223372036854775808', '9223372036854775807', null, '2026-12-31').extra).toBe(
    '1',
  );
  expect(() => goalProgress('0', '0', null, '2026-12-31')).toThrow();
});
