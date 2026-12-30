import 'server-only';
import { z } from 'zod';
import type { getCurrentUser } from '@/server/access/index.server';

type Client = Awaited<ReturnType<typeof getCurrentUser>>['client'];
type Scope = 'family' | 'private';
const balance = z.object({
  id: z.uuid(),
  name: z.string(),
  kind: z.string(),
  subtype: z.string(),
  balance: z.string().regex(/^-?\d+$/),
  used: z.boolean(),
  archived_at: z.string().nullable(),
});
const activity = z.object({
  id: z.uuid(),
  type: z.string(),
  occurred_at: z.string(),
  description: z.string().nullable(),
  event_id: z.uuid().nullable(),
  quantity: z.string().nullable(),
  unit: z.string().nullable(),
  kind: z.string().nullable(),
  related_event_id: z.uuid().nullable(),
  amount: z.string().regex(/^\d+$/),
  account: z.string().nullable(),
  account_id: z.uuid().nullable(),
  deferred: z.boolean().nullable(),
  reversed: z.boolean(),
  settled: z.boolean(),
});
export async function balances(client: Client, scope: Scope, scopeId: string) {
  const { data, error } = await client
    .from('finance_balances')
    .select('*')
    .eq('visibility', scope)
    .eq(scope === 'family' ? 'family_id' : 'owner_user_id', scopeId)
    .order('name');
  const result = balance.array().safeParse(data);
  return error || !result.success ? null : result.data;
}
export function paymentOptions(rows: z.infer<typeof balance>[]) {
  const options = rows
    .filter((a) => a.kind === 'asset' && !a.archived_at)
    .map(({ id, name, balance, used }) => ({ id, name, balance, used }));
  if (!rows.some((a) => a.kind === 'asset' && a.subtype === 'cash'))
    options.unshift({ id: 'cash', name: 'Наличные', balance: '0', used: false });
  return options;
}
export async function journal(
  client: Client,
  scope: Scope,
  scopeId: string,
  page: number,
  limit: number,
) {
  const start = (page - 1) * limit;
  const { data, error } = await client
    .from('finance_activity')
    .select('*')
    .eq('visibility', scope)
    .eq(scope === 'family' ? 'family_id' : 'owner_user_id', scopeId)
    .order('occurred_at', { ascending: false })
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(start, start + limit);
  const result = activity.array().safeParse(data);
  return error || !result.success
    ? null
    : { entries: result.data.slice(0, limit), more: result.data.length > limit };
}
