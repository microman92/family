import { Attachments } from '@/features/attachments';
import { BudgetPreview } from '@/entities/budget';
import { loadBudgets } from '@/server/budgets/index.server';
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
  operationNames,
  sourceNames,
  type JournalEntry,
} from '@/server/finance/index.server';
import { Filters } from './journal-filters';
import { OperationForm, ManageForm } from '@/features/finance';
import styles from './finance.module.scss';

function operationTag(entry: JournalEntry) {
  if (entry.adjustment === 'refund') return 'Возврат';
  if (entry.adjustment === 'reverse') return 'Сторно';
  if (entry.reversed) return 'Отменено';
  if (entry.adjustment === 'replace') return 'Исправление';
  if (entry.kind === 'settlement') return 'Погашение долга';
  if (entry.kind === 'reversal') return 'Отмена покупки';
  if (entry.deferred) return entry.settled ? 'Долг погашен' : 'Оплата позже';
  return entry.related_event_id ? 'Исправление' : entry.account;
}

function money(amount: string | bigint) {
  return BigInt(amount).toLocaleString('ru-RU') + ' сум';
}
export async function FinancePage({
  searchParams,
  history = false,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
  history?: boolean;
}) {
  const ctx = await requireFinancePageAccess();
  const { client, user, familyId } = ctx;
  const params = await searchParams;
  const scope = params.scope === 'private' ? 'private' : 'family';
  const scopeId = scope === 'private' ? user.id : familyId;
  const base = history ? '/finance/transactions' : '/finance';
  const page = history && /^[1-9]\d{0,5}$/.test(params.page ?? '') ? Number(params.page) : 1;
  const parsed = readFilters(history ? params : {});
  const filters = parsed.success ? parsed.data : {};
  const [rows, activity, categories, authors, budget] = await Promise.all([
    balances(client, scope, scopeId),
    journal(client, scope, scopeId, page, history ? 25 : 8, filters),
    financeCategories(client, scope, scopeId),
    financeAuthors(client, scope, user.id),
    history ? null : loadBudgets(ctx, scope),
  ]);
  const date = new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: activity?.timezone ?? 'Asia/Tashkent',
  });

  const deferredIds =
    activity?.entries.flatMap((e) => (e.deferred && e.event_id ? [e.event_id] : [])) ?? [];
  const linked = deferredIds.length
    ? await client.from('debts').select('id,purchase_event_id').in('purchase_event_id', deferredIds)
    : null;
  const debts = new Map(linked?.data?.map((d) => [d.purchase_event_id, d.id]));
  const accounts = paymentOptions(rows ?? []);
  const sum = (kind: string) =>
    (rows ?? []).filter((a) => a.kind === kind).reduce((total, a) => total + BigInt(a.balance), 0n);
  const form = { accounts, scope, scopeId, save: recordOperation } as const;
  const manage = { scope, scopeId, save: manageFinance } as const;
  const assets = (rows ?? []).filter((a) => a.kind === 'asset');
  const archived = assets.filter((a) => a.archived_at);
  const query = new URLSearchParams({ scope, ...filters }).toString();
  const pagination = '/finance/transactions?' + query;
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
      {!rows || !activity || !categories || linked?.error ? (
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
              <Button asChild variant="outline">
                <Link href={'/finance/debts?scope=' + scope}>Долги и кредиты</Link>
              </Button>
              <Button asChild variant="outline">
                <Link href={'/finance/goals?scope=' + scope}>Накопления</Link>
              </Button>
              <Button asChild variant="outline">
                <Link href={'/finance/recurring?scope=' + scope}>Регулярные платежи</Link>
              </Button>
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
          {!history && <BudgetPreview scope={scope} budget={budget} />}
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
            {history && parsed.success && (
              <section className={styles.report} aria-label="Итоги по фильтрам">
                <header>
                  <h3>Итоги по фильтрам · {activity.count}</h3>
                  {activity.count > 10000 ? (
                    <small>Для выгрузки выберите до 10 000 операций.</small>
                  ) : (
                    activity.count > 0 && (
                      <a href={'/api/v1/export?' + query} download>
                        Скачать CSV
                      </a>
                    )
                  )}
                </header>
                <dl>
                  <div>
                    <dt>Доходы</dt>
                    <dd>{money(activity.income)}</dd>
                  </div>
                  <div>
                    <dt>Расходы с учётом возвратов</dt>
                    <dd>{money(activity.expense)}</dd>
                  </div>
                  <div>
                    <dt>Изменение остатка</dt>
                    <dd>
                      {BigInt(activity.cash_flow) > 0n ? '+' : ''}
                      {money(activity.cash_flow)}
                    </dd>
                  </div>
                </dl>
                <small>
                  Учтены все страницы. Изменение остатка включает начальные суммы и движение денег
                  по выбранным счетам.
                </small>
              </section>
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
                const transfer =
                  (entry.type === 'transfer' || entry.original_type === 'transfer') &&
                  (entry.source === 'manual' || entry.source === 'goal');
                const refundable = BigInt(entry.amount) - BigInt(entry.refunded);
                const editableType =
                  entry.source === 'manual' &&
                  entry.type !== 'reversal' &&
                  entry.type !== 'debt' &&
                  !entry.reversed
                    ? entry.type
                    : null;
                const editAccounts =
                  entry.type === 'opening'
                    ? accounts.filter((a) => a.id === entry.account_id)
                    : accounts;
                const active =
                  accounts.some((a) => a.id === entry.account_id) &&
                  (!transfer || accounts.some((a) => a.id === entry.destination_id));
                const direction = transfer ? entry.account + ' → ' + entry.destination_name : null;
                const author = (id: string) => authors.get(id) ?? 'Бывший участник';
                const purchase = entry.kind === 'purchase';
                const related = debts.get(entry.event_id);
                const neutral = transfer || (entry.type === 'debt' && entry.cash_flow === '0');
                const credit =
                  (entry.type === 'debt' && BigInt(entry.cash_flow) > 0n) ||
                  entry.type === 'income' ||
                  entry.type === 'opening' ||
                  (entry.type === 'reversal' &&
                    !['income', 'opening'].includes(entry.original_type ?? ''));
                const tag = related ? 'В договоре' : operationTag(entry);
                const action = {
                  ...form,
                  source: entry.event_id ?? undefined,
                  amount: entry.amount,
                };
                return (
                  <li key={entry.id}>
                    <div className={styles.row}>
                      <span className={styles.icon}>
                        {neutral ? (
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
                            direction && (entry.reversed || entry.adjustment)
                              ? direction + ' · ' + tag
                              : (direction ?? tag),
                            entry.category_name,
                            date.format(new Date(entry.occurred_at)),
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </small>
                      </div>
                      <strong className={styles.value}>
                        {neutral ? '' : credit ? '+' : '−'}
                        {money(entry.amount)}
                      </strong>
                    </div>
                    <details className={styles.details}>
                      <summary>Подробности</summary>
                      <Attachments
                        kind="transaction"
                        family={familyId}
                        scope={scope}
                        id={entry.id}
                        version={1}
                      />
                      <dl>
                        <div>
                          <dt>Тип</dt>
                          <dd>
                            {entry.adjustment === 'refund' ? 'Возврат' : operationNames[entry.type]}
                          </dd>
                        </div>
                        <div>
                          <dt>Автор</dt>
                          <dd>{author(entry.actor_user_id)}</dd>
                        </div>
                        <div>
                          <dt>Источник</dt>
                          <dd>
                            <Link
                              href={
                                transactions +
                                '&source=' +
                                entry.source +
                                '&origin=' +
                                entry.source_id
                              }
                            >
                              {sourceNames[entry.source]} · Связанные операции
                            </Link>
                          </dd>
                        </div>
                        <div>
                          <dt>Счёт</dt>
                          <dd>{direction ?? entry.account ?? 'Без движения денег'}</dd>
                        </div>
                        {entry.reason && (
                          <div>
                            <dt>Причина</dt>
                            <dd>{entry.reason}</dd>
                          </div>
                        )}
                        {entry.refunded !== '0' && (
                          <div>
                            <dt>Возвращено</dt>
                            <dd>{money(entry.refunded)}</dd>
                          </div>
                        )}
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
                      <div className={styles.controls}>
                        <ManageForm {...manage} id={entry.id} action="comment" />
                        {editableType && active && (
                          <>
                            {entry.refunded === '0' && (
                              <>
                                <OperationForm
                                  {...form}
                                  operation={editableType}
                                  accounts={editAccounts}
                                  source={entry.id}
                                  payment={entry.account_id ?? undefined}
                                  amount={entry.amount}
                                  categories={categories}
                                  edit={{
                                    description: entry.description,
                                    category: entry.category_ref,
                                    destination: entry.destination_id,
                                    occurredAt: entry.occurred_at,
                                  }}
                                />
                                <OperationForm
                                  {...form}
                                  source={entry.id}
                                  amount={entry.amount}
                                  operation="reverse"
                                />
                              </>
                            )}
                            {entry.type === 'expense' && refundable > 0n && (
                              <OperationForm
                                {...form}
                                source={entry.id}
                                amount={refundable.toString()}
                                operation="refund"
                              />
                            )}
                          </>
                        )}
                      </div>
                      {editableType && !active && (
                        <p>Чтобы исправить операцию, восстановите счёт из архива.</p>
                      )}
                    </details>
                    {entry.source === 'recurring' && (
                      <Link href={'/finance/recurring?scope=' + scope + '&item=' + entry.source_id}>
                        К платежу
                      </Link>
                    )}
                    {entry.source === 'goal' && (
                      <Link href={'/finance/goals?scope=' + scope + '#goal-' + entry.source_id}>
                        К цели
                      </Link>
                    )}
                    {(related || entry.source === 'debt') && (
                      <Link
                        href={
                          '/finance/debts?scope=' + scope + '#debt-' + (related ?? entry.source_id)
                        }
                      >
                        К договору
                      </Link>
                    )}
                    {purchase && !entry.reversed && !related && (
                      <div className={styles.controls}>
                        {entry.deferred && !entry.settled && (
                          <>
                            <OperationForm {...action} operation="settle" />
                            <Link
                              href={'/finance/debts?scope=' + scope + '&purchase=' + entry.event_id}
                            >
                              Оформить рассрочку
                            </Link>
                          </>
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
            {activity.entries.length > 0 && (
              <small>Часовой пояс журнала — {activity.timezone}.</small>
            )}
          </section>
        </>
      )}
    </div>
  );
}
