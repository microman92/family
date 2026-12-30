export function budgetProgress(actual: string, limit: string | null) {
  const spent = BigInt(actual);
  if (limit === null)
    return { actual, limit, remaining: null, percent: null, fill: 0, status: 'unset' as const };
  const cap = BigInt(limit);
  if (cap <= 0n) throw new RangeError('Invalid budget limit');
  const remaining = (cap - spent).toString();
  const status =
    spent > cap ? 'over' : spent === cap ? 'full' : spent * 5n >= cap * 4n ? 'warning' : 'normal';
  // A net refund increases the remaining amount without drawing a negative bar.
  const tenths = spent > 0n ? (spent * 1000n) / cap : 0n;
  const percent = (tenths / 10n).toString() + (tenths % 10n ? ',' + String(tenths % 10n) : '');
  return {
    actual,
    limit,
    remaining,
    percent,
    fill: tenths >= 1000n ? 100 : Number(tenths) / 10,
    status,
  } as const;
}
