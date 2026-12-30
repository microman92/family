import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import styles from './budget.module.scss';

type Progress = {
  actual: string;
  limit: string | null;
  remaining: string | null;
  percent: string | null;
  fill: number;
  status: 'normal' | 'warning' | 'full' | 'over' | 'unset';
};
export function sums(value: string) {
  return BigInt(value).toLocaleString('ru-RU') + ' сум';
}
export function monthName(period: string) {
  const month = new Intl.DateTimeFormat('ru-RU', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(period + '-01T00:00:00Z'));
  return month[0]!.toUpperCase() + month.slice(1);
}
export function BudgetMeter({ value, name }: { value: Progress; name: string }) {
  const over = value.status === 'over';
  const negative = BigInt(value.actual) < 0n;
  return (
    <div className={styles.meter} data-status={value.status}>
      <div className={styles.numbers}>
        <span>
          {negative ? 'Возвраты превысили расходы на ' : 'Потрачено '}
          <strong>{sums(negative ? value.actual.slice(1) : value.actual)}</strong>
          {!negative && value.limit && ' из ' + sums(value.limit)}
        </span>
        {value.percent !== null && <strong>{value.percent}%</strong>}
      </div>
      {value.limit && value.remaining !== null && (
        <>
          <div
            className={styles.track}
            role="progressbar"
            aria-label={name}
            aria-valuenow={value.fill}
            aria-valuetext={value.percent + '% бюджета'}
          >
            <span style={{ width: value.fill + '%' }} />
          </div>
          <div className={styles.note}>
            {value.status === 'full'
              ? 'Лимит исчерпан'
              : over
                ? 'Перерасход ' + sums(value.remaining.slice(1))
                : (value.status === 'warning' ? 'Близко к лимиту. Осталось ' : 'Осталось ') +
                  sums(value.remaining)}
          </div>
        </>
      )}
    </div>
  );
}
export function BudgetPreview({
  budget,
  scope,
}: {
  budget: { period: string; overall: Progress; categories: (Progress & { name: string })[] } | null;
  scope: 'private' | 'family';
}) {
  const title = scope === 'family' ? 'Семейный бюджет' : 'Личный бюджет';
  const best = budget?.categories.filter((c) => c.limit).sort((a, b) => b.fill - a.fill)[0];
  const category = !budget?.overall.limit ? best : undefined;
  return (
    <section className={styles.preview} aria-label={title}>
      <div className={styles.heading}>
        <h2>{title}</h2>
        <Link href={'/finance/budgets?scope=' + scope}>
          {budget && !budget.overall.limit && !best ? 'Задать лимит' : 'Бюджеты'}
          <ArrowUpRight size={16} aria-hidden />
        </Link>
      </div>
      {budget ? (
        <>
          <p>
            {monthName(budget.period)}
            {category ? ' · ' + category.name : ''}
          </p>
          <BudgetMeter value={category ?? budget.overall} name={category?.name ?? title} />
        </>
      ) : (
        <p>Не удалось загрузить бюджет.</p>
      )}
    </section>
  );
}
