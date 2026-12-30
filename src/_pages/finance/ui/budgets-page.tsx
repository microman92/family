import Link from 'next/link';
import { ChevronLeft, ChevronRight, Wallet } from 'lucide-react';
import { BudgetMeter, monthName, sums } from '@/entities/budget';
import { Button, PageHeading } from '@/shared/ui';
import { requireFinancePageAccess } from '@/server/access/index.server';
import { financeAuthors, financeCategories } from '@/server/finance/index.server';
import { budgetMonth, loadBudgets } from '@/server/budgets/index.server';
import { BudgetForm } from './budget-form';
import layout from './finance.module.scss';
import styles from './budgets.module.scss';

function shift(period: string, delta: number) {
  const date = new Date(period + '-01T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + delta);
  return date.toISOString().slice(0, 7);
}
export async function BudgetsPage({
  searchParams,
}: {
  searchParams: Promise<{ scope?: string; month?: string }>;
}) {
  const ctx = await requireFinancePageAccess();
  const params = await searchParams;
  const scope = params.scope === 'private' ? 'private' : 'family';
  const scopeId = scope === 'family' ? ctx.familyId : ctx.user.id;
  const month = budgetMonth.optional().safeParse(params.month);
  if (
    !month.success ||
    (params.scope !== undefined && params.scope !== 'family' && params.scope !== 'private')
  ) {
    return (
      <div className={layout.page}>
        <PageHeading title="Бюджеты" />
        <p role="alert">Проверьте месяц и пространство бюджета.</p>
        <Link href={'/finance/budgets?scope=' + scope}>Открыть текущий месяц</Link>
      </div>
    );
  }
  const [budget, categories, authors] = await Promise.all([
    loadBudgets(ctx, scope, month.data, true),
    financeCategories(ctx.client, scope, scopeId),
    financeAuthors(ctx.client, scope, ctx.user.id),
  ]);
  const base = '/finance/budgets?scope=' + scope;
  const returnLink = (
    <Button asChild variant="outline">
      <Link href={'/finance?scope=' + scope}>
        <Wallet />К счетам
      </Link>
    </Button>
  );
  if (!budget || !categories)
    return (
      <div className={layout.page}>
        <PageHeading title="Бюджеты">{returnLink}</PageHeading>
        <p role="alert">Не удалось загрузить бюджет. Обновите страницу.</p>
      </div>
    );
  const { period, current, overall, history } = budget;
  const previous = period < current;
  const form = { scope, scopeId, period } as const;
  const choices = categories
    .filter((c) => c.type === 'expense')
    .flatMap((c) => {
      const match = budget.categories.find((b) => b.category === c.id);
      return match?.limit ? [] : [{ ...c, version: match?.version ?? 0 }];
    });
  const active = budget.categories.filter((c) => c.limit);
  const date = new Intl.DateTimeFormat('ru-RU', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: budget.zone,
  });
  const last = new Date(period + '-01T00:00:00Z');
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  const journal =
    '/finance/transactions?scope=' +
    scope +
    '&from=' +
    period +
    '-01&to=' +
    last.toISOString().slice(0, 10);
  const suffix = '&month=' + period;
  return (
    <div className={layout.page} key={scopeId + period}>
      <PageHeading title="Бюджеты">{returnLink}</PageHeading>
      <div className={styles.toolbar}>
        <nav className={layout.tabs} aria-label="Пространство бюджета">
          <Link
            href={'/finance/budgets?scope=family' + suffix}
            aria-current={scope === 'family' ? 'page' : undefined}
          >
            Общее
          </Link>
          <Link
            href={'/finance/budgets?scope=private' + suffix}
            aria-current={scope === 'private' ? 'page' : undefined}
          >
            Личное
          </Link>
        </nav>
        <nav className={styles.month} aria-label="Месяц бюджета">
          {period !== '1000-01' && (
            <Link aria-label="Предыдущий месяц" href={base + '&month=' + shift(period, -1)}>
              <ChevronLeft size={18} />
            </Link>
          )}
          <strong>{monthName(period)}</strong>
          {period !== '9999-12' && (
            <Link aria-label="Следующий месяц" href={base + '&month=' + shift(period, 1)}>
              <ChevronRight size={18} />
            </Link>
          )}
        </nav>
        {period !== current && (
          <Link className={styles.today} href={base}>
            Текущий месяц
          </Link>
        )}
      </div>
      {previous && (
        <small>Месяц закрыт. Лимиты сохранены, расходы учитывают исправления в журнале.</small>
      )}
      <section className={layout.panel} aria-label="Общий лимит">
        <header>
          <h2>{scope === 'family' ? 'Бюджет семьи' : 'Мой бюджет'}</h2>
          <Link href={journal}>Операции за месяц</Link>
        </header>
        <div className={styles.overall}>
          <BudgetMeter value={overall} name="Общий лимит" />
        </div>
        {!overall.limit && <p className={styles.hint}>Общий лимит на этот месяц не задан.</p>}
        {!previous && (
          <BudgetForm
            {...form}
            name="Общий лимит"
            amount={overall.limit}
            version={overall.version}
          />
        )}
      </section>
      <section className={layout.panel} aria-label="Лимиты по категориям">
        <h2>Лимиты по категориям</h2>
        <p className={styles.hint}>
          Расходы каждой категории уже входят в общую сумму. Предупреждения с 80% лимита не мешают
          оплачивать покупки.
        </p>
        {!active.length && <p className={styles.hint}>Для категорий лимитов пока нет.</p>}
        {active.map((item) => (
          <section key={item.category} className={styles.category} aria-label={item.name}>
            <header>
              <h3>{item.name}</h3>
              <Link href={journal + '&category=' + item.category}>Операции</Link>
            </header>
            <BudgetMeter name={item.name} value={item} />
            {!previous && (
              <BudgetForm
                {...form}
                name={item.name}
                category={item.category}
                amount={item.limit}
                version={item.version}
              />
            )}
          </section>
        ))}
        {!previous && choices.length > 0 && (
          <BudgetForm {...form} name="Лимиты по категориям" choices={choices} />
        )}
      </section>
      <details className={styles.history}>
        <summary>История лимитов · {history.length}</summary>
        {history.length === 0 ? (
          <p>За этот месяц изменений нет.</p>
        ) : (
          <ol>
            {history.map((item, i) => (
              <li key={i}>
                <div>
                  <strong>{item.category ?? 'Общий лимит'}</strong>
                  <small>
                    {authors.get(item.actor) ?? 'Бывший участник'} ·{' '}
                    {date.format(new Date(item.at))}
                  </small>
                </div>
                <span>{item.amount ? sums(item.amount) : 'Лимит снят'}</span>
              </li>
            ))}
          </ol>
        )}
      </details>
      <small>
        Часовой пояс — {budget.zone}. Расходы учитываются по дате операции с учётом возвратов.
        Переводы и погашение долга не расходуют лимит.
      </small>
    </div>
  );
}
