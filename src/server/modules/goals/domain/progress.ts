// One suggested contribution per calendar month, including today’s and the deadline's months.
export function goalProgress(saved: string, target: string, due: string | null, today: string) {
  const balance = BigInt(saved);
  const cap = BigInt(target);
  if (cap <= 0n || balance < 0n) throw new RangeError('Invalid goal amounts');
  const gap = cap - balance;
  const tenths = (balance * 1000n) / cap;
  const percent = (tenths / 10n).toString() + (tenths % 10n ? ',' + String(tenths % 10n) : '');
  const month = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));
  const months = due && due >= today ? BigInt(month(due) - month(today) + 1) : 0n;
  return {
    percent,
    fill: tenths >= 1000n ? 100 : Number(tenths) / 10,
    remaining: gap > 0n ? gap.toString() : '0',
    extra: gap < 0n ? (-gap).toString() : '0',
    monthly: gap > 0n && months > 0n ? ((gap + months - 1n) / months).toString() : null,
    overdue: !!due && due < today && gap > 0n,
  };
}
