import Link from 'next/link';
import { Button, PageHeading } from '@/shared/ui';
import { sums } from '@/entities/budget';
import { requireFinancePageAccess } from '@/server/access/index.server';
import { loadDebts } from '@/server/debts/index.server';
import { balances, paymentOptions } from '@/server/finance/index.server';
import { DebtForm } from './debt-form';
import styles from './debts.module.scss';
import layout from './finance.module.scss';

const kinds = {
  balance: 'Начальный долг',
  loan: 'Заём',
  purchase: 'Покупка в рассрочку',
  installment: 'Рассрочка',
};
const day = (s: string) => s.split('-').reverse().join('.');
export async function DebtsPage({
  searchParams,
}: {
  searchParams: Promise<{ scope?: string; purchase?: string }>;
}) {
  const ctx = await requireFinancePageAccess();
  const params = await searchParams;
  const scope = params.scope === 'private' ? 'private' : 'family';
  const scopeId = scope === 'private' ? ctx.user.id : ctx.familyId;
  const [book, rows] = await Promise.all([
    loadDebts(ctx, scope, true),
    balances(ctx.client, scope, scopeId),
  ]);
  if (!book || !rows)
    return (
      <div className={layout.page}>
        <PageHeading title="Долги" />
        <p role="alert">Не удалось загрузить договоры. Обновите страницу.</p>
      </div>
    );
  const form = {
    scope,
    scopeId,
    today: book.today,
    accounts: paymentOptions(rows).map(({ id, name }) => ({ id, name })),
  } as const;
  const selected = book.purchases.find((p) => p.id === params.purchase)?.id;
  const sum = (direction: string) =>
    book.debts
      .filter((d) => d.direction === direction)
      .reduce((s, d) => s + BigInt(d.outstanding), 0n)
      .toString();
  return (
    <div className={layout.page} key={scopeId}>
      <PageHeading title="Долги">
        <Button asChild variant="outline">
          <Link href={'/finance?scope=' + scope}>К счетам</Link>
        </Button>
      </PageHeading>
      <nav className={layout.tabs} aria-label="Пространство долгов">
        <Link
          aria-current={scope === 'family' ? 'page' : undefined}
          href="/finance/debts?scope=family"
        >
          Общее
        </Link>
        <Link
          aria-current={scope === 'private' ? 'page' : undefined}
          href="/finance/debts?scope=private"
        >
          Личное
        </Link>
      </nav>
      <section className={layout.panel} aria-label="По договорам">
        <div className={styles.totals}>
          {['payable', 'receivable'].map((side) => (
            <div key={side}>
              <h2>{side === 'payable' ? 'Мы должны' : 'Нам должны'}</h2>
              <strong>{sums(sum(side))}</strong>
            </div>
          ))}
        </div>
        <p>Остатки по договорам включают проценты и комиссии.</p>
        {params.purchase && !selected && (
          <p role="alert">Эта покупка уже недоступна для привязки.</p>
        )}
        <DebtForm
          key={selected ?? 'new'}
          {...form}
          purchases={book.purchases}
          selected={selected}
        />
      </section>
      {!book.debts.length && (
        <p className={layout.empty}>
          Договоров пока нет. Добавьте заём, существующий долг или рассрочку.
        </p>
      )}
      {[...book.debts]
        .sort((a, b) => (a.next?.due ?? 'z').localeCompare(b.next?.due ?? 'z'))
        .map((d) => {
          const outgoing = d.direction === 'payable';
          const next = d.next;
          return (
            <section className={layout.panel} id={'debt-' + d.id} key={d.id} aria-label={d.party}>
              <header>
                <h2>{d.party}</h2>
                <Link href={'/finance/transactions?scope=' + scope + '&source=debt&origin=' + d.id}>
                  В журнале
                </Link>
              </header>
              <small>
                {kinds[d.kind]} · {outgoing ? 'Мы должны' : 'Нам должны'} · от {day(d.started)}
              </small>
              <div className={styles.stats}>
                <span>
                  Основной долг <strong>{sums(d.principal)}</strong>
                </span>
                <span>
                  Осталось по основному долгу <strong>{sums(d.balance)}</strong>
                </span>
                <span>
                  Всего осталось <strong>{sums(d.outstanding)}</strong>
                </span>
              </div>
              {next ? (
                <div className={styles.next} data-late={next.overdue}>
                  <strong>
                    {next.overdue
                      ? 'Просрочено с'
                      : next.due === book.today
                        ? 'Платёж сегодня ·'
                        : 'Ближайший взнос до'}{' '}
                    {day(next.due)} · {sums(next.left)}
                  </strong>
                  <DebtForm
                    key={d.payments.length}
                    {...form}
                    payment={{
                      id: d.id,
                      version: d.payments.length + 1,
                      started: d.started,
                      outgoing,
                      next: { principal: next.principal, interest: next.interest, fee: next.fee },
                      remaining: d.remaining,
                    }}
                  />
                </div>
              ) : (
                <p className={styles.closed}>Договор закрыт</p>
              )}
              <details className={layout.details}>
                <summary>График · {d.lines.length}</summary>
                <ul>
                  {d.lines.map((row) => (
                    <li key={row.id} id={'due-' + row.id}>
                      <strong>
                        {day(row.due)} ·{' '}
                        {row.left === '0'
                          ? 'Оплачено'
                          : row.overdue
                            ? 'Просрочено'
                            : row.paid !== '0'
                              ? 'Частично оплачено'
                              : 'Предстоит'}
                      </strong>
                      <p>
                        По графику · основной долг {sums(row.scheduled.principal)}, проценты{' '}
                        {sums(row.scheduled.interest)}, комиссия {sums(row.scheduled.fee)}
                      </p>
                      <p>
                        Оплачено {sums(row.paid)} из {sums(row.planned)}
                      </p>
                      {row.left !== '0' && (
                        <small>
                          Остаток по взносу · основной долг {sums(row.principal)}, проценты{' '}
                          {sums(row.interest)}, комиссия {sums(row.fee)}
                        </small>
                      )}
                    </li>
                  ))}
                </ul>
              </details>
              <details className={layout.details}>
                <summary>История платежей · {d.payments.length}</summary>
                {!d.payments.length && <p>Платежей ещё нет.</p>}
                <ul>
                  {d.payments.map((p) => (
                    <li key={p.id}>
                      <strong>{day(p.date)}</strong>
                      <p>
                        Основной долг {sums(p.principal)}, проценты {sums(p.interest)}, комиссия{' '}
                        {sums(p.fee)}
                      </p>
                    </li>
                  ))}
                </ul>
              </details>
            </section>
          );
        })}
    </div>
  );
}
