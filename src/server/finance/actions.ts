'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { AccessDeniedError, requireCurrentFamilyCapability } from '@/server/access/index.server';
import { parseMoneyUZS } from '@/server/modules/finance/domain/money';
import { postExpense } from './expense';
import type { AuthState } from '@/shared/lib/auth';

const base = z.object({
  operation: z.enum(['opening', 'income', 'expense', 'purchase', 'correct', 'return', 'settle']),
  scope: z.enum(['family', 'private']),
  scopeId: z.uuid(),
  requestId: z.uuid(),
  occurredAt: z.iso.datetime(),
  payment: z.union([z.uuid(), z.literal('cash'), z.literal('payable')]).default('cash'),
  description: z.string().trim().min(1).max(160).optional(),
  itemId: z.uuid().optional(),
  version: z.coerce.number().int().positive().optional(),
  source: z.uuid().optional(),
  quantity: z
    .string()
    .regex(/^\d{1,9}(\.\d{1,3})?$/)
    .refine((q) => Number(q) > 0)
    .optional(),
  amount: z.string().optional(),
});
const messages = {
  opening: 'Начальный остаток записан.',
  income: 'Счёт пополнен.',
  expense: 'Расход записан.',
  purchase: 'Покупка записана.',
  correct: 'Покупка исправлена.',
  return: 'Возврат записан.',
  settle: 'Долг погашен.',
};
const errors: Record<string, string> = {
  'Insufficient funds':
    'Недостаточно денег на счёте. Пополните его или выберите другой способ оплаты.',
  'Account already in use': 'На этом счёте уже есть операции. Обновите страницу.',
  'Item changed': 'Позиция изменилась. Обновите список и проверьте остаток.',
  'Quantity exceeds plan': 'Количество превышает остаток по плану. Проверьте количество.',
  'Already reversed': 'Покупка уже отменена или исправлена. Обновите журнал.',
  'No outstanding debt': 'По этой покупке нет задолженности. Обновите журнал.',
  'Request changed': 'Эта операция уже записана. Обновите страницу перед повтором.',
};
export async function recordOperation(form: FormData): Promise<AuthState> {
  const parsed = base.safeParse(Object.fromEntries(form));
  const invalid = { error: 'Проверьте сумму, количество и дату операции.' };
  if (!parsed.success) return invalid;
  const p = parsed.data;
  const op = p.operation;
  if (
    (op === 'purchase' && (!p.itemId || !p.version)) ||
    (['correct', 'return', 'settle'].includes(op) && !p.source) ||
    (['purchase', 'correct'].includes(op) && !p.quantity) ||
    (op === 'expense' && (!p.description || !z.uuid().safeParse(p.payment).success))
  )
    return invalid;
  let amount: string | null = null;
  if (op !== 'return' && op !== 'settle') {
    try {
      amount = parseMoneyUZS(p.amount ?? '').toString();
    } catch {
      return { error: 'Укажите целую положительную сумму в сумах.' };
    }
  }
  const denied = { error: 'Нет доступа к выбранному счёту. Обновите страницу.' };
  try {
    const { client, user, familyId } = await requireCurrentFamilyCapability('finance.write');
    if (p.scopeId !== (p.scope === 'family' ? familyId : user.id)) return denied;
    if (op === 'expense') {
      const { data } = await client
        .from('finance_accounts')
        .select('id')
        .eq('id', p.payment)
        .eq('visibility', p.scope)
        .eq(p.scope === 'family' ? 'family_id' : 'owner_user_id', p.scopeId)
        .maybeSingle();
      if (!data) return denied;
      await postExpense(client, {
        cashAccountId: p.payment,
        amount: amount!,
        requestId: p.requestId,
        occurredAt: p.occurredAt,
        categoryId: null,
        description: p.description!,
      });
    } else {
      const { error } = await client.rpc('post_purchase_operation', {
        target_visibility: p.scope,
        target_family: p.scope === 'family' ? familyId : null,
        request_key: p.requestId,
        operation: op,
        happened_at: p.occurredAt,
        item_id: p.itemId ?? null,
        expected_version: p.version ?? null,
        source_event: p.source ?? null,
        quantity: p.quantity ?? null,
        amount_uzs: amount,
        payment: p.payment,
      });
      if (error) throw error;
    }
  } catch (error) {
    if (error instanceof AccessDeniedError) return denied;
    const details = z.object({ code: z.string(), message: z.string() }).safeParse(error);
    if (details.success) {
      if (details.data.code === '42501') return denied;
      const message = errors[details.data.message];
      if (typeof message === 'string') return { error: message };
    }
    return { error: 'Не удалось подтвердить запись. Проверьте журнал перед повтором.' };
  }
  for (const path of ['/finance', '/finance/transactions', '/shopping', '/dashboard'])
    revalidatePath(path);
  return { message: messages[op] };
}
