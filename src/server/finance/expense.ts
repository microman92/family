import 'server-only';
import type { getCurrentUser } from '@/server/access/index.server';
import { postExpense } from '@/server/modules/finance/application/post-expense';

type ManualEntry = {
  scope: 'family' | 'private';
  scopeId: string;
  operation: 'income' | 'expense' | 'transfer';
  requestId: string;
  occurredAt: string;
  amount: string;
  payment: string;
  destination?: string;
  category?: string;
  description: string;
  comment?: string;
};

export async function postManualEntry(
  client: Awaited<ReturnType<typeof getCurrentUser>>['client'],
  entry: ManualEntry,
) {
  async function post(amount: string) {
    const { data, error } = await client.rpc('post_manual_operation', {
      v: entry.scope,
      fam: entry.scope === 'family' ? entry.scopeId : null,
      op: entry.operation,
      request_key: entry.requestId,
      happened_at: entry.occurredAt,
      amount_uzs: amount,
      account_ref: entry.payment,
      destination: entry.destination ?? null,
      category_ref: entry.category ?? null,
      label: entry.description,
      comment_body: entry.comment || null,
    });
    if (error) throw error;
    if (typeof data !== 'string') throw new Error('Missing journal confirmation');
    return data;
  }
  if (entry.operation !== 'expense') return post(entry.amount);
  return postExpense(
    {
      cashAccountId: entry.payment,
      amount: entry.amount,
      requestId: entry.requestId,
      occurredAt: entry.occurredAt,
      categoryId: entry.category ?? null,
      description: entry.description,
    },
    { postExpense: (expense) => post(expense.amount) },
  );
}
