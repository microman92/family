import 'server-only';
import type { JournalFilters } from './filters';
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
  actor_user_id: z.uuid(),
  source: z.enum(['manual', 'shopping']),
  shopping_item_id: z.uuid().nullable(),
  category_name: z.string().nullable(),
  destination_name: z.string().nullable(),
  destination_id: z.uuid().nullable(),
  comments: z.array(z.object({ author: z.uuid(), body: z.string(), at: z.string() })),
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
  let query = client.rpc('find_finance_entries', {
    scope_name: scope,
    scope_id: scopeId,
    query_text: filters.q ?? null,
    filter_account: filters.account ?? null,
  });
  if (filters.type) query = query.eq('type', filters.type);
  if (filters.category) query = query.eq('category_ref', filters.category);
  if (filters.author) query = query.eq('actor_user_id', filters.author);
  if (filters.from) query = query.gte('occurred_at', filters.from + 'T00:00:00+05:00');
  if (filters.to)
    query = query.lt(
      'occurred_at',
      new Date(Date.parse(filters.to + 'T00:00:00+05:00') + 86400000).toISOString(),
    );
  const { data, error } = await query
    .order('occurred_at', { ascending: false })
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(start, start + limit);
  const result = activity.array().safeParse(data);
  return error || !result.success
    ? null
    : { entries: result.data.slice(0, limit), more: result.data.length > limit };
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
