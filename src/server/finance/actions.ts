'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { AccessDeniedError, requireCurrentFamilyCapability } from '@/server/access/index.server';
import { parseMoneyUZS } from '@/server/modules/finance/domain/money';
import { postManualEntry } from './expense';
import { validateTransfer } from '@/server/modules/finance/domain/transfer';
import { scopeFromColumns } from '@/server/modules/access/domain/scope';
import type { AuthState } from '@/shared/lib/auth';

const base = z.object({
  operation: z.enum([
    'reverse',
    'refund',
    'opening',
    'income',
    'expense',
    'transfer',
    'purchase',
    'correct',
    'return',
    'settle',
  ]),
  reason: z.string().trim().min(1).max(300).optional(),
  scope: z.enum(['family', 'private']),
  scopeId: z.uuid(),
  requestId: z.uuid(),
  occurredAt: z.iso.datetime(),
  payment: z.union([z.uuid(), z.literal('cash'), z.literal('payable')]).default('cash'),
  destination: z.uuid().optional(),
  category: z
    .string()
    .regex(/^(?:[a-z_]{1,32}|[0-9a-f-]{36})$/)
    .optional(),
  comment: z.string().trim().max(500).optional(),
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
  reverse: 'Операция отменена.',
  refund: 'Возврат записан.',
  opening: 'Начальный остаток записан.',
  income: 'Доход записан.',
  transfer: 'Перевод выполнен.',
  expense: 'Расход записан.',
  purchase: 'Покупка записана.',
  correct: 'Покупка исправлена.',
  return: 'Возврат записан.',
  settle: 'Долг погашен.',
};
const errors: Record<string, string> = {
  'Invalid adjustment': 'Проверьте причину, сумму и дату исправления.',
  'Invalid refund': 'Сумма больше остатка или дата возврата раньше расхода.',
  'Already adjusted': 'По операции уже есть исправление или возврат. Обновите журнал.',
  'Purchase financed': 'Покупка привязана к договору. Откройте раздел «Долги».',
  'Invalid category': 'Проверьте категорию операции.',
  'Account archived': 'Восстановите счёт из архива перед операцией.',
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
  const replace = !!p.source && ['opening', 'income', 'expense', 'transfer'].includes(op);
  const adjust = replace || op === 'reverse' || op === 'refund';
  if (adjust && (!p.source || !p.reason)) return { error: 'Укажите причину изменения.' };
  if (
    (op === 'purchase' && (!p.itemId || !p.version)) ||
    (['correct', 'return', 'settle'].includes(op) && !p.source) ||
    (['purchase', 'correct'].includes(op) && !p.quantity) ||
    ((op === 'income' || op === 'expense') && (!p.description || !p.category || p.destination)) ||
    (op === 'transfer' &&
      (!p.destination ||
        p.payment === p.destination ||
        p.category ||
        !z.uuid().safeParse(p.payment).success))
  )
    return invalid;
  let amount: string | null = null;
  if (op !== 'return' && op !== 'settle' && op !== 'reverse') {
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
    if (adjust) {
      const { error } = await client.rpc('adjust_finance', {
        v: p.scope,
        fam: p.scope === 'family' ? familyId : null,
        target: p.source,
        mode: replace ? 'replace' : op,
        reason_text: p.reason,
        request_key: p.requestId,
        happened_at: op === 'reverse' ? null : p.occurredAt,
        amount_uzs: amount,
        account_ref: replace ? p.payment : null,
        destination: p.destination ?? null,
        category_ref: p.category ?? null,
        label: p.description ?? (op === 'transfer' ? 'Перевод между счетами' : null),
        comment_body: p.comment || null,
      });
      if (error) throw error;
    } else if (op === 'income' || op === 'expense' || op === 'transfer') {
      if (p.payment === 'payable') return denied;
      const column = p.scope === 'family' ? 'family_id' : 'owner_user_id';
      if (p.payment !== 'cash') {
        const ids = p.destination ? [p.payment, p.destination] : [p.payment];
        const { data } = await client
          .from('finance_balances')
          .select('*')
          .eq('visibility', p.scope)
          .eq(column, p.scopeId)
          .eq('kind', 'asset')
          .is('archived_at', null)
          .in('id', ids);
        if (!data || data.length !== ids.length) return denied;
        if (op === 'transfer') {
          const account = (id: string) => {
            const row = data.find((a) => a.id === id)!;
            return {
              id,
              kind: row.kind,
              archived: !!row.archived_at,
              balance: row.balance,
              scope: scopeFromColumns({
                visibility: row.visibility,
                family_id: row.family_id,
                owner_user_id: row.owner_user_id,
              }),
            };
          };
          const check = validateTransfer(account(p.payment), account(p.destination!), amount!);
          if (check === 'invalid') return denied;
          // A successful retry may now exceed the available balance. The locked RPC verifies the original payload.
          if (check === 'insufficient') {
            const { data: prior } = await client
              .from('finance_transactions')
              .select('id')
              .eq(column, p.scopeId)
              .eq('request_id', p.requestId)
              .maybeSingle();
            if (!prior) return { error: errors['Insufficient funds']! };
          }
        }
      }
      if (p.category) {
        const custom = z.uuid().safeParse(p.category).success;
        const query = custom
          ? client
              .from('finance_categories')
              .select('id')
              .eq(column, p.scopeId)
              .eq('id', p.category)
              .is('archived_at', null)
          : client.from('finance_category_presets').select('code').eq('code', p.category);
        const { data } = await query.eq('type', op).maybeSingle();
        if (!data) return { error: 'Выберите категорию из этого списка.' };
      }
      await postManualEntry(client, {
        ...p,
        operation: op,
        amount: amount!,
        description: p.description ?? 'Перевод между счетами',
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
  for (const path of [
    '/finance',
    '/finance/recurring',
    '/finance/transactions',
    '/finance/budgets',
    '/finance/goals',
    '/finance/debts',
    '/shopping',
    '/dashboard',
  ])
    revalidatePath(path);
  return { message: replace ? 'Исправление сохранено.' : messages[op] };
}
