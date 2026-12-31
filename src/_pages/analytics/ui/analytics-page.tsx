import Link from 'next/link';
import { Download } from 'lucide-react';
import { PageHeading, Button } from '@/shared/ui';
import { BudgetMeter, monthName, sums } from '@/entities/budget';
import {
  getFinanceOverview,
  ReportError,
  type Params,
  type Context,
  type Overview,
} from '@/server/analytics/index.server';
import { Filters } from './filters';
import s from './analytics.module.scss';

function amount(value: string) {
  const [whole, part] = value.split('.');
  if (!part) return sums(value);
  const integer = whole === '-0' ? '-0' : BigInt(whole!).toLocaleString('ru-RU');
  return integer + ',' + part + ' сум';
}
function bars(rows: { label: string; value: string }[]) {
  const max = rows.reduce((n, row) => Math.max(n, Math.abs(Number(row.value))), 0) || 1;
  return (
    <div className={s.bars}>
      {rows.map(({ label, value }) => {
        const negative = Number(value) < 0;
        return (
          <div key={label}>
            <div className={s.line}>
              <span>{label}</span>
              <strong>{amount(value)}</strong>
            </div>
            <div className={s.track} aria-hidden>
              <span
                data-negative={negative}
                style={{ width: (Math.abs(Number(value)) * 100) / max + '%' }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
function date(v: string) {
  return v.split('-').reverse().join('.');
}
function Snapshot({ data: d }: { data: Overview }) {
  const query = '?scope=' + d.scope;
  return (
    <>
      <div className={s.line}>
        <h2>Бюджет · {monthName(d.budget.period)}</h2>
        <Link href={'/finance/budgets' + query}>К лимитам</Link>
      </div>
      <p>Полный месяц, в котором заканчивается период. Фильтры операций здесь не применяются.</p>
      <section className={s.panel} aria-label="Исполнение бюджета">
        <h3>Все расходы</h3>
        <BudgetMeter name="Все расходы" value={d.budget.overall} />
        {d.budget.categories
          .filter((c) => c.limit !== null)
          .map((c) => (
            <div key={c.category}>
              <h3>{c.name}</h3>
              <BudgetMeter name={c.name} value={c} />
            </div>
          ))}
      </section>
      <h2>На сегодня · {date(d.today)}</h2>
      <p>Все счета, остаток основного долга и активные цели в выбранном пространстве.</p>
      <div className={s.split}>
        <section className={s.panel}>
          <div className={s.line}>
            <h3>На счетах</h3>
            <Link href={'/finance' + query}>Все счета</Link>
          </div>
          <strong className={s.large}>{sums(d.balance)}</strong>
          {d.assets.map((a) => (
            <div className={s.line} key={a.id}>
              <span>{a.name}</span>
              <strong>{sums(a.balance)}</strong>
            </div>
          ))}
          <div className={s.line}>
            <h3>Долги</h3>
            <Link href={'/finance/debts' + query}>Договоры</Link>
          </div>
          <div className={s.line}>
            <span>{d.scope === 'private' ? 'Я должен' : 'Мы должны'}</span>
            <strong>{sums(d.payable)}</strong>
          </div>
          <div className={s.line}>
            <span>{d.scope === 'private' ? 'Мне должны' : 'Нам должны'}</span>
            <strong>{sums(d.receivable)}</strong>
          </div>
        </section>
        <section className={s.panel}>
          <div className={s.line}>
            <h3>Накопления</h3>
            <Link href={'/finance/goals' + query}>К целям</Link>
          </div>
          {d.goals.length === 0 && <p>Активных целей пока нет.</p>}
          {d.goals.map((g) => (
            <div key={g.id}>
              <div className={s.line}>
                <strong>{g.name}</strong>
                <span>{g.percent}%</span>
              </div>
              <p>
                {sums(g.saved)} из {sums(g.target)}
              </p>
              <div className={s.track} aria-hidden>
                <span style={{ width: g.fill + '%' }} />
              </div>
            </div>
          ))}
        </section>
      </div>
    </>
  );
}
function Results({ data: d }: { data: Overview }) {
  const { scope, period, filters, assets, authors, choices, shopping } = d;
  const query = new URLSearchParams({ scope });
  for (const [key, v] of Object.entries(filters)) if (v) query.set(key, v);
  const totals = [
    ['Доходы', d.income],
    ['Расходы', d.expense],
    ['Доходы минус расходы', d.result],
    ['Изменение остатка', d.cash_flow],
  ] as const;
  const metrics =
    shopping.plan === null
      ? []
      : [
          { label: shopping.unknown ? 'План по известным ценам' : 'План', value: shopping.plan },
          { label: 'Фактические расходы', value: shopping.actual },
        ];
  return (
    <>
      <Filters
        key={query.toString() + period}
        {...{ scope, period, filters, assets, authors, choices }}
      />
      <div className={s.line}>
        <div>
          <h2>
            {date(filters.from)} — {date(filters.to)}
          </h2>
          <p>
            {d.timezone} · Операций за период — {d.count}
          </p>
        </div>
        <div className={s.row}>
          <Link href={'/finance/transactions?' + query}>К журналу</Link>
          <Button variant="outline" asChild>
            <a href={'/api/v1/export?' + query} download>
              <Download />
              Скачать CSV
            </a>
          </Button>
        </div>
      </div>
      <dl className={s.totals}>
        {totals.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{sums(value)}</dd>
          </div>
        ))}
      </dl>
      {!d.count && (
        <p role="status">
          По этим условиям нет операций. Попробуйте другие даты или сбросьте фильтры.
        </p>
      )}
      <div className={s.split}>
        <section className={s.panel}>
          <h3>Расходы по категориям</h3>
          {d.categories.length ? (
            bars(d.categories.map((c) => ({ label: c.name, value: c.value })))
          ) : (
            <p>Расходов за период нет.</p>
          )}
        </section>
        <section className={s.panel}>
          <h3>Покупки · план и факт</h3>
          {metrics.length ? (
            bars(metrics)
          ) : (
            <div className={s.line}>
              <span>Фактические расходы</span>
              <strong>{sums(shopping.actual)}</strong>
            </div>
          )}
          {shopping.unknown > 0 && (
            <p>Без плановой цены — {shopping.unknown}. Эти операции учтены только в факте.</p>
          )}
          {!shopping.known && !shopping.unknown ? (
            <p>За период нет покупок для сравнения.</p>
          ) : (
            <p>
              План по текущим ценам списка за купленное количество с учётом возвратов. Погашение
              долга повторно в расходы не входит.
            </p>
          )}
        </section>
      </div>
      <section className={s.panel}>
        <h3>Денежный поток по месяцам</h3>
        <p>
          Изменение остатка на счетах включает поступления и выплаты по займам. Переводы между
          своими счетами взаимно погашаются при выборе всех счетов.
        </p>
        {bars(d.months.map((m) => ({ label: monthName(m.month), value: m.cash })))}
        <details>
          <summary>Таблица доходов, расходов и денежного потока</summary>
          <div className={s.scroll} role="region" tabIndex={0} aria-label="Суммы по месяцам">
            <table>
              <thead>
                <tr>
                  <th scope="col">Месяц</th>
                  <th scope="col">Доходы</th>
                  <th scope="col">Расходы</th>
                  <th scope="col">Поток</th>
                </tr>
              </thead>
              <tbody>
                {d.months.map((m) => (
                  <tr key={m.month}>
                    <th scope="row">{monthName(m.month)}</th>
                    <td>
                      <span className={s.mobileLabel} aria-hidden="true">
                        Доходы
                      </span>
                      <span>{sums(m.income)}</span>
                    </td>
                    <td>
                      <span className={s.mobileLabel} aria-hidden="true">
                        Расходы
                      </span>
                      <span>{sums(m.expense)}</span>
                    </td>
                    <td>
                      <span className={s.mobileLabel} aria-hidden="true">
                        Поток
                      </span>
                      <span>{sums(m.cash)}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">Итого</th>
                  <td>
                    <span className={s.mobileLabel} aria-hidden="true">
                      Доходы
                    </span>
                    <span>{sums(d.income)}</span>
                  </td>
                  <td>
                    <span className={s.mobileLabel} aria-hidden="true">
                      Расходы
                    </span>
                    <span>{sums(d.expense)}</span>
                  </td>
                  <td>
                    <span className={s.mobileLabel} aria-hidden="true">
                      Поток
                    </span>
                    <span>{sums(d.cash_flow)}</span>
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </details>
      </section>
      <Snapshot data={d} />
    </>
  );
}
export async function AnalyticsPage({ ctx, q }: { ctx: Context; q: Params }) {
  const scope = q.scope === 'private' ? 'private' : 'family';
  let data: Overview | undefined;
  let message = 'Не удалось загрузить данные. Повторите попытку.';
  try {
    data = await getFinanceOverview(ctx, q);
  } catch (e) {
    if (e instanceof ReportError) message = e.message;
  }
  return (
    <div className={s.root}>
      <PageHeading
        title="Аналитика"
        description={scope === 'private' ? 'Только ваши личные операции.' : 'Общие операции семьи.'}
      />
      <nav className={s.row} aria-label="Пространство аналитики">
        {(['family', 'private'] as const).map((v) => (
          <Button asChild key={v} variant={scope === v ? 'default' : 'outline'}>
            <Link aria-current={scope === v ? 'page' : undefined} href={'/analytics?scope=' + v}>
              {v === 'family' ? 'Семья' : 'Личное'}
            </Link>
          </Button>
        ))}
      </nav>
      {data ? (
        <Results data={data} />
      ) : (
        <section className={s.panel}>
          <p role="alert">{message}</p>
          <form action="/analytics" className={s.filters}>
            <input type="hidden" name="scope" value={scope} />
            <input type="hidden" name="period" value="custom" />
            <label>
              С даты
              <input type="date" required name="from" defaultValue={q.from} />
            </label>
            <label>
              По дату включительно
              <input type="date" required name="to" defaultValue={q.to} />
            </label>
            <Button type="submit">Показать за период</Button>
          </form>
          <Link href={'/analytics?scope=' + scope}>Открыть текущий месяц</Link>
        </section>
      )}
    </div>
  );
}
