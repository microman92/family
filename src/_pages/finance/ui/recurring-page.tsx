import Link from 'next/link';
import { Wallet } from 'lucide-react';
import { Button, PageHeading } from '@/shared/ui';
import { sums } from '@/entities/budget';
import { requireFinancePageAccess } from '@/server/access/index.server';
import { balances, financeCategories, paymentOptions } from '@/server/finance/index.server';
import { agenda, loadBills, views, type Occurrence } from '@/server/recurring/index.server';
import { BillActions, BillForm } from './bill-form';
import layout from './finance.module.scss';
import styles from './recurring.module.scss';

const day = (s: string) => s.split('-').reverse().join('.');
const tabs = {
  upcoming: 'Предстоящие',
  overdue: 'Просроченные',
  paid: 'Оплаченные',
  skipped: 'Пропущенные',
  templates: 'Шаблоны',
};
const actions = {
  pay: 'Оплачено',
  partial: 'Частичная оплата',
  skip: 'Пропущено',
  change: 'Срок или сумма изменены',
};
const periods: Record<string, string> = {
  DAILY: 'Ежедневно',
  WEEKLY: 'Еженедельно',
  MONTHLY: 'Ежемесячно',
  YEARLY: 'Ежегодно',
};
function amountText(item: Occurrence) {
  if (item.status === 'paid') return sums(item.paid);
  return item.amount
    ? sums((BigInt(item.amount) - BigInt(item.paid)).toString())
    : 'Переменная сумма';
}
export function BillDates({
  items,
  scope,
  mode,
}: {
  items: Occurrence[] | null;
  scope: 'family' | 'private';
  mode: 'calendar' | 'inbox' | 'dashboard';
}) {
  if (mode === 'dashboard' && !items?.length) return null;
  const href = '/finance/recurring?scope=' + scope;
  return (
    <div className={layout.page}>
      <section className={layout.panel} aria-label="Регулярные платежи">
        <header>
          <h2>{mode === 'inbox' ? 'Напоминания об оплате' : 'Регулярные платежи'}</h2>
          <Link href={href}>Все платежи</Link>
        </header>
        {!items ? (
          <p role="alert">Не удалось загрузить платежи.</p>
        ) : !items.length ? (
          <p>{mode === 'inbox' ? 'Нет активных напоминаний.' : 'Нет запланированных платежей.'}</p>
        ) : (
          <ul>
            {(mode === 'dashboard' ? items.slice(0, 3) : items).map((item) => (
              <li key={item.id}>
                <strong>
                  {day(item.due)} · {item.due < item.today ? 'Просрочено · ' : ''}
                  {amountText(item)}
                </strong>
                <div>
                  <Link href={href + '&item=' + item.id}>{item.title}</Link>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
export async function RecurringPage({
  searchParams,
}: {
  searchParams: Promise<{ scope?: string; view?: string; item?: string; page?: string }>;
}) {
  const ctx = await requireFinancePageAccess();
  const params = await searchParams;
  const scope = params.scope === 'private' ? 'private' : 'family';
  const scopeId = scope === 'family' ? ctx.familyId : ctx.user.id;
  const view = views.safeParse(params.view).data ?? 'upcoming';
  const base = '/finance/recurring?scope=' + scope;
  const [bills, items, rows, categories, roster] = await Promise.all([
    loadBills(ctx, scope),
    agenda(ctx, scope, view === 'paid' || view === 'skipped' ? view : 'open', params.item),
    balances(ctx.client, scope, scopeId),
    financeCategories(ctx.client, scope, scopeId),
    scope === 'family' ? ctx.client.rpc('family_roster') : null,
  ]);
  if (!rows || !bills || !items || !categories || roster?.error)
    return (
      <div className={layout.page}>
        <PageHeading title="Регулярные платежи" />
        <p role="alert">Не удалось загрузить платежи. Обновите страницу.</p>
      </div>
    );
  const people = [{ id: ctx.user.id, name: 'Я' }];
  for (const p of roster?.data ?? [])
    if (p.user_id && p.user_id !== ctx.user.id && ['admin', 'member'].includes(p.role))
      people.push({ id: p.user_id, name: p.display_name });
  const form = {
    scope,
    scopeId,
    accounts: paymentOptions(rows).map(({ id, name }) => ({ id, name })),
    people,
    categories: categories.filter((c) => c.type === 'expense'),
  } as const;
  const author = (id: string) => people.find((p) => p.id === id)?.name ?? 'Бывший участник';
  const overdue = items.filter((i) => i.due < i.today);
  const list = params.item
    ? items
    : view === 'overdue'
      ? overdue
      : view === 'upcoming'
        ? items.filter((i) => i.due >= i.today)
        : items;
  const page = Number(params.page);
  const start = Number.isSafeInteger(page) && page > 0 && page < 100000 ? (page - 1) * 20 : 0;
  const pageLink = base + '&view=' + view + '&page=';
  return (
    <div className={layout.page} key={scopeId}>
      <PageHeading title="Регулярные платежи">
        <Button asChild variant="outline">
          <Link href={'/finance?scope=' + scope}>
            <Wallet />К счетам
          </Link>
        </Button>
      </PageHeading>
      <nav className={layout.tabs} aria-label="Пространство платежей">
        <Link
          href="/finance/recurring?scope=family"
          aria-current={scope === 'family' ? 'page' : undefined}
        >
          Общее
        </Link>
        <Link
          href="/finance/recurring?scope=private"
          aria-current={scope === 'private' ? 'page' : undefined}
        >
          Личное
        </Link>
      </nav>
      <section className={layout.panel}>
        <h2>Расписание</h2>
        <p className={styles.hint}>
          На 60 дней вперёд. Расходы появятся только после подтверждения оплаты.
        </p>
        <BillForm {...form} />
      </section>
      <nav className={styles.tabs} aria-label="Статус платежа">
        {Object.entries(tabs).map(([key, label]) => (
          <Link
            key={key}
            href={base + '&view=' + key}
            aria-current={!params.item && view === key ? 'page' : undefined}
          >
            {label}
            {key === 'overdue' && view === 'upcoming' && overdue.length > 0 && !params.item
              ? ' · ' + overdue.length
              : ''}
          </Link>
        ))}
      </nav>
      {view === 'templates' && !params.item ? (
        <>
          {!bills.length && <p>Шаблонов пока нет.</p>}
          {bills.map((b) => (
            <section className={layout.panel} key={b.id}>
              <header>
                <h2>{b.title}</h2>
                <strong>{b.amount ? sums(b.amount) : 'Переменная сумма'}</strong>
              </header>
              <p className={styles.hint}>
                {periods[b.frequency] ?? b.rule} · с {day(b.start)}
                {b.end ? ' по ' + day(b.end) : ''} · {b.timezone} · {author(b.responsible)}
              </p>
              <BillForm {...form} bill={b} />
            </section>
          ))}
        </>
      ) : (
        <>
          {!list.length && (
            <p>
              {params.item
                ? 'Срок недоступен. Проверьте расписание.'
                : 'В этом списке пока нет платежей.'}
            </p>
          )}
          {list.slice(start, start + 20).map((item) => {
            const open = item.status === 'partial' || item.status === 'pending';
            const late = open && item.due < item.today;
            const zone = bills.find((b) => b.id === item.bill_id)?.timezone;
            return (
              <section
                className={layout.panel}
                key={item.id}
                aria-label={item.title + ' · ' + day(item.due)}
              >
                <header>
                  <h2>{item.title}</h2>
                  <strong className={styles.amount}>{amountText(item)}</strong>
                </header>
                <p className={styles.date} data-late={late}>
                  {day(item.due)} · {late ? 'Просрочено · ' : ''}
                  {item.status === 'partial'
                    ? 'Частично оплачено'
                    : item.status === 'paid'
                      ? 'Оплачено'
                      : item.status === 'skipped'
                        ? 'Пропущено'
                        : item.today === item.due
                          ? 'Сегодня'
                          : 'К оплате'}
                </p>
                <small>
                  {categories.find((c) => c.id === item.category)?.name ?? 'Расход'} ·{' '}
                  {rows.find((a) => a.id === item.account)?.name ?? 'Счёт'} ·{' '}
                  {author(item.responsible)}
                </small>
                {item.paid !== '0' && (
                  <p>
                    Оплачено {sums(item.paid)}
                    {item.amount ? ' · план ' + sums(item.amount) : ''}
                  </p>
                )}
                {open && <BillActions {...form} item={item} key={item.version} />}
                {item.history.length > 0 && (
                  <details className={layout.details}>
                    <summary>История · {item.history.length}</summary>
                    {item.history.map((h, i) => (
                      <p key={i}>
                        {actions[h.action]}
                        {h.amount ? ' · ' + sums(h.amount) : ''}
                        {h.due ? ' · ' + day(h.due) : ''}
                        <br />
                        <small>
                          {author(h.actor)} ·{' '}
                          {new Date(h.at).toLocaleString('ru-RU', { timeZone: zone })}
                        </small>
                      </p>
                    ))}
                  </details>
                )}
                {item.paid !== '0' && (
                  <Link
                    href={
                      '/finance/transactions?scope=' + scope + '&source=recurring&origin=' + item.id
                    }
                  >
                    В журнале
                  </Link>
                )}
              </section>
            );
          })}
          <nav className={styles.tabs} aria-label="Страницы расписания">
            {start > 0 && <Link href={pageLink + (page - 1)}>Назад</Link>}
            {start + 20 < list.length && <Link href={pageLink + (start / 20 + 2)}>Дальше</Link>}
          </nav>
        </>
      )}
    </div>
  );
}
