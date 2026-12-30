import Link from 'next/link';
import { ArrowDownLeft, ArrowUpRight, ShoppingBasket, Wallet } from 'lucide-react';
import { Button, PageHeading } from '@/shared/ui';
import { requireFinancePageAccess } from '@/server/access/index.server';
import { balances, journal, paymentOptions, recordOperation } from '@/server/finance/index.server';
import { OperationForm } from '@/features/finance';
import styles from './finance.module.scss';

function money(amount: string | bigint) {
  return BigInt(amount).toLocaleString('ru-RU') + ' сум';
}
const date = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Asia/Tashkent',
});

export async function FinancePage({
  searchParams,
  history = false,
}: {
  searchParams: Promise<{ scope?: string; page?: string }>;
  history?: boolean;
}) {
  const { client, user, familyId } = await requireFinancePageAccess();
  const params = await searchParams;
  const scope = params.scope === 'private' ? 'private' : 'family';
  const scopeId = scope === 'private' ? user.id : familyId;
  const base = history ? '/finance/transactions' : '/finance';
  const page = history && /^[1-9]\d{0,5}$/.test(params.page ?? '') ? Number(params.page) : 1;
  const [rows, activity] = await Promise.all([
    balances(client, scope, scopeId),
    journal(client, scope, scopeId, page, history ? 25 : 8),
  ]);
  const accounts = paymentOptions(rows ?? []);
  const sum = (kind: string) =>
    (rows ?? []).filter((a) => a.kind === kind).reduce((total, a) => total + BigInt(a.balance), 0n);
  const form = { accounts, scope, scopeId, save: recordOperation } as const;
  const transactions = '/finance/transactions?scope=' + scope;
  const unused = accounts.filter((a) => !a.used);
  return (
    <div className={styles.page}>
      <PageHeading title={history ? 'Операции' : 'Финансы'}>
        <Button asChild variant="outline">
          <Link href={history ? '/finance?scope=' + scope : '/shopping?scope=' + scope}>
            {history ? <Wallet /> : <ShoppingBasket />}
            {history ? 'К счетам' : 'К покупкам'}
          </Link>
        </Button>
      </PageHeading>
      <nav className={styles.tabs} aria-label="Пространство финансов">
        <Link href={base + '?scope=family'} aria-current={scope === 'family' ? 'page' : undefined}>
          Общее
        </Link>
        <Link
          href={base + '?scope=private'}
          aria-current={scope === 'private' ? 'page' : undefined}
        >
          Личное
        </Link>
      </nav>
      {!rows || !activity ? (
        <p role="alert">Не удалось загрузить журнал. Обновите страницу.</p>
      ) : (
        <>
          {!history && (
            <section className={styles.summary} aria-label="Состояние счетов">
              <div className={styles.balance}>
                <h2>{scope === 'family' ? 'Деньги семьи' : 'Мои деньги'}</h2>
                <strong>{money(sum('asset'))}</strong>
                <dl>
                  {accounts.map((account) => (
                    <div key={account.id}>
                      <dt>{account.name}</dt>
                      <dd>{money(account.balance)}</dd>
                    </div>
                  ))}
                </dl>
              </div>
              <dl className={styles.totals}>
                <div>
                  <dt>Расходы за всё время</dt>
                  <dd>{money(sum('expense'))}</dd>
                </div>
                <div>
                  <dt>Осталось оплатить</dt>
                  <dd>{money(sum('liability'))}</dd>
                </div>
              </dl>
            </section>
          )}
          {!history && (
            <div className={styles.controls}>
              {unused.length > 0 && (
                <OperationForm {...form} accounts={unused} operation="opening" />
              )}
              <OperationForm {...form} operation="income" />
              {accounts.some((a) => a.used) && (
                <OperationForm
                  {...form}
                  accounts={accounts.filter((a) => a.used)}
                  operation="expense"
                />
              )}
            </div>
          )}
          <section className={styles.panel}>
            <header>
              <h2>{history ? 'Журнал' : 'Последние операции'}</h2>
              {!history && <Link href={transactions}>Все операции</Link>}
            </header>
            {activity.entries.length === 0 && (
              <p className={styles.empty}>
                {page > 1
                  ? 'Больше операций нет.'
                  : 'Записей пока нет. Укажите начальный остаток или отметьте покупку с оплатой позже.'}
              </p>
            )}
            <ul>
              {activity.entries.map((entry) => {
                const purchase = entry.kind === 'purchase';
                const credit = ['opening', 'income', 'reversal'].includes(entry.type);
                const tag =
                  entry.kind === 'settlement'
                    ? 'Погашение долга'
                    : entry.kind === 'reversal'
                      ? 'Отмена покупки'
                      : entry.reversed
                        ? 'Отменено'
                        : entry.deferred
                          ? entry.settled
                            ? 'Долг погашен'
                            : 'Оплата позже'
                          : entry.related_event_id
                            ? 'Исправление'
                            : entry.account;
                const action = {
                  ...form,
                  source: entry.event_id ?? undefined,
                  amount: entry.amount,
                };
                return (
                  <li key={entry.id}>
                    <div className={styles.row}>
                      <span className={styles.icon}>
                        {credit ? <ArrowDownLeft aria-hidden /> : <ArrowUpRight aria-hidden />}
                      </span>
                      <div className={styles.info}>
                        <strong>{entry.description ?? 'Операция'}</strong>
                        <small>
                          {[
                            entry.quantity &&
                              Number(entry.quantity).toLocaleString('ru-RU') + ' ' + entry.unit,
                            tag,
                            date.format(new Date(entry.occurred_at)),
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </small>
                      </div>
                      <strong className={styles.value}>
                        {credit ? '+' : '−'}
                        {money(entry.amount)}
                      </strong>
                    </div>
                    {purchase && !entry.reversed && (
                      <div className={styles.controls}>
                        {entry.deferred && !entry.settled && (
                          <OperationForm {...action} operation="settle" />
                        )}
                        <OperationForm
                          {...action}
                          operation="correct"
                          quantity={entry.quantity ?? undefined}
                          unit={entry.unit ?? undefined}
                          payment={
                            entry.deferred && !entry.settled
                              ? 'payable'
                              : accounts.find((a) => a.id === entry.account_id)?.id
                          }
                        />
                        <OperationForm {...action} operation="return" />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            {history && (
              <nav className={styles.pages} aria-label="Страницы операций">
                {page > 1 && <Link href={transactions + '&page=' + (page - 1)}>Новее</Link>}
                {activity.more && <Link href={transactions + '&page=' + (page + 1)}>Старее</Link>}
              </nav>
            )}
            {activity.entries.length > 0 && <small>Время указано по Ташкенту.</small>}
          </section>
        </>
      )}
    </div>
  );
}
