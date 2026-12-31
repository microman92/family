import { reportFailure } from '@/server/monitoring';
import 'server-only';
import { sources, type JournalFilters } from './filters';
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
const signed = z.string().regex(/^-?\d+$/);
const activity = z.object({
  id: z.uuid(),
  type: z.enum(['income', 'expense', 'transfer', 'opening', 'reversal', 'debt']),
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
  actor_user_id: z.uuid(),
  source: sources,
  source_id: z.uuid(),
  original_id: z.uuid().nullable(),
  original_type: z.string().nullable(),
  adjustment: z.enum(['replace', 'reverse', 'refund']).nullable(),
  reason: z.string().nullable(),
  refunded: z.string().regex(/^\d+$/),
  category_ref: z.string().nullable(),
  income: signed,
  expense: signed,
  cash_flow: signed,
  shopping_item_id: z.uuid().nullable(),
  category_name: z.string().nullable(),
  destination_name: z.string().nullable(),
  destination_id: z.uuid().nullable(),
  comments: z.array(z.object({ author: z.uuid(), body: z.string(), at: z.string() })),
});
export type JournalEntry = z.infer<typeof activity>;
const reportSchema = z.object({
  income: signed,
  expense: signed,
  cash_flow: signed,
  count: z.number().int().nonnegative(),
  timezone: z.string(),
  entries: activity.array(),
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
  filters: JournalFilters = {},
) {
  const start = (page - 1) * limit;
  const { data, error } = await client.rpc('finance_report', {
    scope_name: scope,
    scope_id: scopeId,
    filters,
    page_start: start,
    page_size: limit,
  });
  const result = reportSchema.safeParse(data);
  if (error || !result.success) {
    reportFailure('finance.report');
    return null;
  }
  return { ...result.data, more: result.data.count > start + result.data.entries.length };
}

const choice = z.object({ id: z.string(), name: z.string(), type: z.enum(['income', 'expense']) });
export async function financeCategories(client: Client, scope: Scope, scopeId: string) {
  const [presets, custom] = await Promise.all([
    client.from('finance_category_presets').select('id:code,name,type').order('name'),
    client
      .from('finance_categories')
      .select('id,name,type')
      .eq('visibility', scope)
      .eq(scope === 'family' ? 'family_id' : 'owner_user_id', scopeId)
      .is('preset_code', null)
      .is('archived_at', null)
      .order('name'),
  ]);
  if (presets.error || custom.error) return null;
  return choice.array().parse([...presets.data, ...custom.data]);
}
export async function financeAuthors(client: Client, scope: Scope, userId: string) {
  const names = new Map<string, string>();
  if (scope === 'family') {
    const { data } = await client.rpc('family_roster');
    for (const member of data ?? [])
      if (member.user_id) names.set(member.user_id, member.display_name);
  }
  names.set(userId, 'Я');
  return names;
}
