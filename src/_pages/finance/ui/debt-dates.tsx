import Link from 'next/link';
import type { DebtBook } from '@/server/debts/index.server';
import { sums } from '@/entities/budget';
import layout from './finance.module.scss';

export function DebtDates({
  book,
  scope,
  compact = false,
}: {
  book: DebtBook;
  scope: 'family' | 'private';
  compact?: boolean;
}) {
  const events = compact ? book.events.slice(0, 3) : book.events;
  const base = '/finance/debts?scope=' + scope;
  if (compact && !events.length) return null;
  return (
    <div className={layout.page}>
      <section className={layout.panel} aria-label="Взносы по договорам">
        <header>
          <h2>{compact ? 'Ближайшие взносы' : 'Взносы по договорам'}</h2>
          <Link href={base}>Все договоры</Link>
        </header>
        {!events.length && <p>Нет предстоящих взносов.</p>}
        <ul>
          {events.map((e) => (
            <li key={e.source_id}>
              <strong>
                {e.due.split('-').reverse().join('.')} · {e.overdue ? 'Просрочено · ' : ''}
                {e.direction === 'payable' ? 'К оплате' : 'К получению'} {sums(e.left)}
              </strong>
              <div>
                <Link href={base + '#debt-' + e.debt}>{e.party}</Link>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
