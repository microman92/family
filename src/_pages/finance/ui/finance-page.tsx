import Link from 'next/link';
import {
  ArrowDownLeft,
  ArrowUpRight,
  ArrowRightLeft,
  CreditCard,
  PiggyBank,
  ShoppingBasket,
  Wallet,
} from 'lucide-react';
import { Button, PageHeading } from '@/shared/ui';
import { requireFinancePageAccess } from '@/server/access/index.server';
import {
  balances,
  journal,
  paymentOptions,
  recordOperation,
  manageFinance,
  financeCategories,
  financeAuthors,
  readFilters,
} from '@/server/finance/index.server';
import { Filters, operationNames } from './journal-filters';
import { OperationForm, ManageForm } from '@/features/finance';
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
  searchParams: Promise<Record<string, string | undefined>>;
  history?: boolean;
}) {
  const { client, user, familyId } = await requireFinancePageAccess();
  const params = await searchParams;
  const scope = params.scope === 'private' ? 'private' : 'family';
  const scopeId = scope === 'private' ? user.id : familyId;
  const base = history ? '/finance/transactions' : '/finance';
  const page = history && /^[1-9]\d{0,5}$/.test(params.page ?? '') ? Number(params.page) : 1;
  const parsed = readFilters(history ? params : {});
  const filters = parsed.success ? parsed.data : {};
  const [rows, activity, categories, authors] = await Promise.all([
    balances(client, scope, scopeId),
    journal(client, scope, scopeId, page, history ? 25 : 8, filters),
    financeCategories(client, scope, scopeId),
    financeAuthors(client, scope, user.id),
  ]);
  const accounts = paymentOptions(rows ?? []);
  const sum = (kind: string) =>
    (rows ?? []).filter((a) => a.kind === kind).reduce((total, a) => total + BigInt(a.balance), 0n);
  const form = { accounts, scope, scopeId, save: recordOperation } as const;
  const manage = { scope, scopeId, save: manageFinance } as const;
  const assets = (rows ?? []).filter((a) => a.kind === 'asset');
  const archived = assets.filter((a) => a.archived_at);
  const pagination =
    '/finance/transactions?' + new URLSearchParams({ scope, ...filters }).toString();
  const transactions = '/finance/transactions?scope=' + scope;
  const unused = accounts.filter((a) => !a.used);
  return (
    <div className={styles.page} key={scopeId}>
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
      {!rows || !activity || !categories ? (
        <p role="alert">Не удалось загрузить журнал. Обновите страницу.</p>
      ) : (
        <>
          {!history && (
            <section className={styles.summary} aria-label="Состояние счетов">
              <div className={styles.balance}>
                <h2>{scope === 'family' ? 'Деньги семьи' : 'Мои деньги'}</h2>
                <strong>{money(sum('asset'))}</strong>
                <span>Доступных счетов · {accounts.length}</span>
              </div>
              <dl className={styles.totals}>
                <div>
                  <dt>Доходы за всё время</dt>
                  <dd>{money(sum('income'))}</dd>
                </div>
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
              <OperationForm {...form} categories={categories} operation="income" />
              {accounts.some((a) => a.used) && (
                <OperationForm
                  {...form}
                  accounts={accounts.filter((a) => a.used)}
                  categories={categories}
                  operation="expense"
                />
              )}
              {accounts.length > 1 && <OperationForm {...form} operation="transfer" />}
            </div>
          )}
          {!history && (
            <section className={styles.panel}>
              <header>
                <h2>Счета</h2>
              </header>
              <ul>
                {[...accounts, ...archived].map((a) => {
                  const row = assets.find((r) => r.id === a.id);
                  const inactive = !!row?.archived_at;
                  const cash = !row || row.subtype === 'cash';
                  const AccountIcon =
                    row?.subtype === 'card'
                      ? CreditCard
                      : row?.subtype === 'savings'
                        ? PiggyBank
                        : Wallet;
                  return (
                    <li key={a.id} className={styles.account}>
                      <div className={styles.row}>
                        <span className={styles.icon}>
                          <AccountIcon aria-hidden />
                        </span>
                        <div className={styles.info}>
                          <strong>{a.name}</strong>
                          <small>
                            {inactive
                              ? 'В архиве'
                              : row?.subtype === 'card'
                                ? 'Карта'
                                : row?.subtype === 'savings'
                                  ? 'Сбережения'
                                  : cash
                                    ? 'Наличные'
                                    : 'Денежный счёт'}
                          </small>
                        </div>
                        <strong className={styles.value}>{money(a.balance)}</strong>
                      </div>
                      <div className={styles.controls}>
                        {row && (
                          <Link
                            href={transactions + '&account=' + row.id}
                            aria-label={'История счёта «' + row.name + '»'}
                          >
                            История
                          </Link>
                        )}
                        {!cash && (
                          <ManageForm
                            {...manage}
                            id={a.id}
                            name={a.name}
                            action={inactive ? 'restore' : 'archive'}
                          />
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
              <div className={styles.controls}>
                <ManageForm {...manage} action="account" />
                <ManageForm {...manage} action="category" />
              </div>
            </section>
          )}
          <section className={styles.panel}>
            <header>
              <h2>{history ? 'Журнал' : 'Последние операции'}</h2>
              {!history && <Link href={transactions}>Все операции</Link>}
            </header>
            {history && (
              <Filters
                key={pagination}
                filters={filters}
                scope={scope}
                accounts={assets}
                categories={categories}
                authors={authors}
              />
            )}
            {!parsed.success && (
              <p role="alert">Проверьте даты и значения фильтров. Показан весь журнал.</p>
            )}
            {activity.entries.length === 0 && (
              <p className={styles.empty}>
                {page > 1
                  ? 'Больше операций нет.'
                  : Object.keys(filters).length
                    ? 'По этим фильтрам операций нет.'
                    : 'Записей пока нет. Укажите начальный остаток или отметьте покупку с оплатой позже.'}
              </p>
            )}
            <ul>
              {activity.entries.map((entry) => {
                const transfer = entry.type === 'transfer' && entry.source === 'manual';
                const direction = transfer ? entry.account + ' → ' + entry.destination_name : null;
                const author = (id: string) => authors.get(id) ?? 'Бывший участник';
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
                        {transfer ? (
                          <ArrowRightLeft aria-hidden />
                        ) : credit ? (
                          <ArrowDownLeft aria-hidden />
                        ) : (
                          <ArrowUpRight aria-hidden />
                        )}
                      </span>
                      <div className={styles.info}>
                        <strong>{entry.description ?? 'Операция'}</strong>
                        <small>
                          {[
                            entry.quantity &&
                              Number(entry.quantity).toLocaleString('ru-RU') + ' ' + entry.unit,
                            direction ?? tag,
                            entry.category_name,
                            date.format(new Date(entry.occurred_at)),
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </small>
                      </div>
                      <strong className={styles.value}>
                        {transfer ? '' : credit ? '+' : '−'}
                        {money(entry.amount)}
                      </strong>
                    </div>
                    <details className={styles.details}>
                      <summary>Подробности</summary>
                      <dl>
                        <div>
                          <dt>Тип</dt>
                          <dd>{operationNames[entry.type]}</dd>
                        </div>
                        <div>
                          <dt>Автор</dt>
                          <dd>{author(entry.actor_user_id)}</dd>
                        </div>
                        <div>
                          <dt>Источник</dt>
                          <dd>{entry.source === 'shopping' ? 'Покупки' : 'Вручную'}</dd>
                        </div>
                        <div>
                          <dt>Счёт</dt>
                          <dd>{direction ?? entry.account}</dd>
                        </div>
                        {entry.category_name && (
                          <div>
                            <dt>Категория</dt>
                            <dd>{entry.category_name}</dd>
                          </div>
                        )}
                      </dl>
                      {entry.comments.map((note, i) => (
                        <p key={i}>
                          <small>
                            {author(note.author)} · {date.format(new Date(note.at))}
                          </small>
                          <br />
                          {note.body}
                        </p>
                      ))}
                      <ManageForm {...manage} id={entry.id} action="comment" />
                    </details>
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
                {page > 1 && <Link href={pagination + '&page=' + (page - 1)}>Новее</Link>}
                {activity.more && <Link href={pagination + '&page=' + (page + 1)}>Старее</Link>}
              </nav>
            )}
            {activity.entries.length > 0 && <small>Время указано по Ташкенту.</small>}
          </section>
        </>
      )}
    </div>
  );
}
