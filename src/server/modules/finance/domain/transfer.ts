import { parseMoneyUZS } from './money';
import { sameScope, type Scope } from '../../access/domain/scope';

type TransferAccount = {
  id: string;
  scope: Scope;
  balance: string;
  archived: boolean;
  kind: string;
};

export function validateTransfer(from: TransferAccount, to: TransferAccount, amount: string) {
  if (
    from.id === to.id ||
    !sameScope(from.scope, to.scope) ||
    from.archived ||
    to.archived ||
    from.kind !== 'asset' ||
    to.kind !== 'asset'
  )
    return 'invalid';
  return parseMoneyUZS(amount) > BigInt(from.balance) ? 'insufficient' : 'valid';
}
