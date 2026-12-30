'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { requireCurrentFamilyCapability } from '@/server/access/index.server';
import type { AuthState } from '@/shared/lib/auth';

const schema = z.object({
  action: z.enum(['account', 'category', 'archive', 'restore', 'comment']),
  scope: z.enum(['family', 'private']),
  scopeId: z.uuid(),
  id: z.uuid().optional(),
  value: z.string().trim().min(1).max(500).optional(),
  kind: z.enum(['wallet', 'card', 'savings', 'income', 'expense']).optional(),
  request: z.uuid(),
});
const success = {
  account: 'Счёт добавлен.',
  category: 'Категория добавлена.',
  archive: 'Счёт в архиве.',
  restore: 'Счёт восстановлен.',
  comment: 'Комментарий добавлен.',
};

export async function manageFinance(form: FormData): Promise<AuthState> {
  const parsed = schema.safeParse(Object.fromEntries(form));
  const invalid = { error: 'Проверьте название и выбранный тип.' };
  if (!parsed.success) return invalid;
  const p = parsed.data;
  if (p.action === 'account' || p.action === 'category') {
    if (
      !p.value ||
      p.value.length > 64 ||
      !p.kind ||
      (p.action === 'category') !== ['income', 'expense'].includes(p.kind)
    )
      return invalid;
  } else if (!p.id || (p.action === 'comment' && !p.value)) return invalid;
  try {
    const { client, user, familyId } = await requireCurrentFamilyCapability('finance.write');
    if (p.scopeId !== (p.scope === 'private' ? user.id : familyId))
      return { error: 'Список изменился. Обновите страницу.' };
    const { error } = await client.rpc('manage_finance', {
      v: p.scope,
      fam: p.scope === 'family' ? familyId : null,
      action_name: p.action,
      object_id: p.id ?? null,
      field_value: p.value ?? null,
      kind_name: p.kind ?? null,
      request_key: p.request,
    });
    if (error?.message === 'Duplicate name')
      return { error: 'Такое название уже используется. Проверьте список и архив.' };
    if (error?.message === 'Active saving goal')
      return { error: 'Сначала завершите или архивируйте связанную цель.' };
    if (error?.message === 'Account not empty')
      return { error: 'Сначала переведите остаток на другой счёт и завершите ожидающие операции.' };
    if (error) throw error;
  } catch {
    return { error: 'Изменение не сохранено. Проверьте доступ и обновите страницу.' };
  }
  for (const path of [
    '/finance',
    '/finance/recurring',
    '/finance/transactions',
    '/finance/budgets',
    '/finance/goals',
    '/finance/debts',
    '/shopping',
  ])
    revalidatePath(path);
  return { message: success[p.action] };
}
