import { expect, it } from 'vitest';
import { summarizeDebt } from '@/server/modules/debts/domain/schedule';

const line = {
  id: 'one',
  due: '2026-05-31',
  planned: '100',
  principal: '35',
  interest: '7',
  fee: '1',
};
it('keeps overdue amounts, never closes on principal alone and skips paid dates', () => {
  const paid = { ...line, principal: '0', interest: '0', fee: '0' };
  const partial = summarizeDebt('35', [paid, { ...line, id: 'two' }], '2026-06-01');
  expect(partial.next).toMatchObject({ id: 'two', overdue: true, left: '43', paid: '57' });
  expect(summarizeDebt('0', [{ ...line, principal: '0' }], line.due).next).toMatchObject({
    overdue: false,
    left: '8',
  });
  expect(summarizeDebt('0', [paid], line.due).next).toBeNull();
  expect(() => summarizeDebt('12', [line], line.due)).toThrow();
});
