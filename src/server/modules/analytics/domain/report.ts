import { Temporal } from '@js-temporal/polyfill';

export type Period = 'week' | 'month' | 'year' | 'custom';
export function periodDates(today: string, period: Exclude<Period, 'custom'>) {
  const day = Temporal.PlainDate.from(today);
  const start =
    period === 'week'
      ? day.subtract({ days: day.dayOfWeek - 1 })
      : period === 'year'
        ? day.with({ month: 1, day: 1 })
        : day.with({ day: 1 });
  const next = start.add(
    period === 'week' ? { weeks: 1 } : period === 'year' ? { years: 1 } : { months: 1 },
  );
  return { from: start.toString(), to: next.subtract({ days: 1 }).toString() };
}
export type Fact = {
  occurred_at: string;
  income: string;
  expense: string;
  cash_flow: string;
  category_name: string | null;
  shopping_item_id: string | null;
  quantity: string | null;
  kind: string | null;
};
export function total(rows: readonly string[]) {
  return rows.reduce((n, v) => n + BigInt(v), 0n).toString();
}
function planned(qty: string, price: string) {
  const [whole, fraction = ''] = qty.split('.');
  return BigInt(whole! + fraction.padEnd(3, '0')) * BigInt(price);
}
function sumParts(value: bigint) {
  const digits = (value < 0n ? -value : value).toString().padStart(4, '0');
  return (
    (value < 0n ? '-' : '') + digits.slice(0, -3) + ('.' + digits.slice(-3)).replace(/\.?0+$/, '')
  );
}
export function summarize(
  entries: Fact[],
  zone: string,
  dates: { from: string; to: string },
  prices: Map<string, string | null>,
) {
  const groups = new Map<string, bigint>();
  const months = new Map<string, { income: bigint; expense: bigint; cash: bigint }>();
  const first = Temporal.PlainYearMonth.from(dates.from.slice(0, 7)),
    last = Temporal.PlainYearMonth.from(dates.to.slice(0, 7));
  // Keep empty months visible for short ranges. Avoid generating centuries of empty rows.
  if (first.until(last).months <= 120) {
    for (let m = first; Temporal.PlainYearMonth.compare(m, last) <= 0; m = m.add({ months: 1 })) {
      months.set(m.toString(), { income: 0n, expense: 0n, cash: 0n });
    }
  }
  let actual = 0n,
    plan = 0n,
    unknown = 0,
    known = 0;
  for (const row of entries) {
    const month = Temporal.Instant.from(row.occurred_at)
      .toZonedDateTimeISO(zone)
      .toPlainDate()
      .toString()
      .slice(0, 7);
    const amount = BigInt(row.expense);
    const bucket = months.get(month) ?? { income: 0n, expense: 0n, cash: 0n };
    bucket.income += BigInt(row.income);
    bucket.expense += amount;
    bucket.cash += BigInt(row.cash_flow);
    months.set(month, bucket);
    if (amount !== 0n) {
      const name = row.category_name || 'Без категории';
      groups.set(name, (groups.get(name) ?? 0n) + amount);
    }
    if (row.shopping_item_id) {
      actual += amount;
      if (row.kind === 'purchase' || row.kind === 'reversal') {
        const price = prices.get(row.shopping_item_id);
        if (price == null || !row.quantity) unknown++;
        else {
          known++;
          plan += planned(row.quantity, price) * (row.kind === 'purchase' ? 1n : -1n);
        }
      }
    }
  }
  return {
    months: [...months]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, r]) => ({
        month,
        income: String(r.income),
        expense: String(r.expense),
        cash: String(r.cash),
      })),
    categories: [...groups]
      .sort(([, a], [, b]) => (a > b ? -1 : a < b ? 1 : 0))
      .map(([name, value]) => ({ name, value: String(value) })),
    shopping: { actual: String(actual), plan: known ? sumParts(plan) : null, unknown, known },
  };
}
