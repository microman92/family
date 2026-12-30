import { expect, it } from 'vitest';
import { validateTransfer } from '@/server/modules/finance/domain/transfer';

const cash = {
  id: 'cash',
  scope: { visibility: 'family' as const, familyId: 'a' },
  balance: '9007199254740993',
  kind: 'asset',
  archived: false,
};
const card = { ...cash, id: 'card', balance: '0' };

it('разрешает перевод всего остатка и отклоняет перерасход в один сум без округления', () => {
  expect(validateTransfer(cash, card, '9007199254740993')).toBe('valid');
  expect(validateTransfer(cash, card, '9007199254740994')).toBe('insufficient');
  expect(() => validateTransfer(cash, card, '0')).toThrow();
});

it('не переводит деньги на тот же счёт, в архив, на обязательство или в другое пространство', () => {
  for (const target of [
    cash,
    { ...card, archived: true },
    { ...card, kind: 'liability' },
    { ...card, scope: { visibility: 'private' as const, ownerUserId: 'me' } },
    { ...card, scope: { visibility: 'family' as const, familyId: 'b' } },
  ]) {
    expect(validateTransfer(cash, target, '1')).toBe('invalid');
  }
});
