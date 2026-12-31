'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Button, PageHeading } from '@/shared/ui';
import { buy, seed, type DemoFamily } from '../model/seed';
import s from './demo.module.scss';

const money = (sum: number) => sum.toLocaleString('ru-RU') + ' сум';
const sections = ['Покупки', 'Финансы', 'Планы'];
export function Demo() {
  const [data, setData] = useState<DemoFamily | null>(null);
  const [section, select] = useState(0);
  return (
    <div className={s.page}>
      <Link href="/settings">← Настройки</Link>
      <PageHeading title="Демоверсия" />
      <div className={s.intro}>
        <div>
          <h2>{data ? 'Учебная семья · 10 октября 2026' : 'Попробуйте вести семейный бюджет'}</h2>
          <p>
            Цены и записи вымышлены. Покупки меняют только учебный баланс. При выходе со страницы
            или обновлении вкладки данные сбросятся.
          </p>
        </div>
        {data ? (
          <Button
            type="button"
            onClick={() => {
              setData(null);
              select(0);
            }}
          >
            Очистить демо
          </Button>
        ) : (
          <Button type="button" onClick={() => setData(seed())}>
            Запустить демо
          </Button>
        )}
      </div>
      {data && (
        <>
          <div className={s.accounts} role="status">
            {data.accounts.map((name) => (
              <div key={name}>
                {name}
                <strong>
                  {money(
                    data.ledger.reduce(
                      (sum, row) => (row.account === name ? sum + row.amount : sum),
                      0,
                    ),
                  )}
                </strong>
              </div>
            ))}
          </div>
          <div className={s.switcher}>
            {sections.map((label, i) => (
              <button
                key={label}
                type="button"
                aria-pressed={i === section}
                onClick={() => select(i)}
              >
                {label}
              </button>
            ))}
          </div>
          {section === 0 && (
            <section>
              <h2>Список покупок · {data.items.length}</h2>
              <ul>
                {data.items.map((item) => (
                  <li key={item.name}>
                    <div>
                      <strong>{item.name}</strong>
                      <small>
                        {money(item.price)} за шт. · Куплено {item.bought} из {item.quantity}
                      </small>
                    </div>
                    {item.bought === item.quantity ? (
                      <span>Куплено</span>
                    ) : (
                      <Button
                        type="button"
                        aria-label={'Купить остаток · ' + item.name}
                        onClick={() => setData((current) => current && buy(current, item))}
                      >
                        Купить за {money(item.price * (item.quantity - item.bought))}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {section === 1 && (
            <>
              <section>
                <h2>Бюджеты · потрачено за период</h2>
                {data.budgets.map((b) => {
                  const spent = data.ledger.reduce(
                    (sum, row) => (row.category === b.name ? sum - row.amount : sum),
                    0,
                  );
                  return (
                    <div key={b.name}>
                      <p>
                        {b.name} · {money(spent)} из {money(b.limit)}
                      </p>
                      <progress aria-label={b.name} value={spent} max={b.limit} />
                    </div>
                  );
                })}
              </section>
              <section>
                <h2>Графики долгов</h2>
                {data.debts.map((d) => (
                  <div key={d.name}>
                    <h3>{d.name}</h3>
                    {d.payments.map(([date, value]) => (
                      <p key={date}>
                        {date} · {money(Number(value))}
                      </p>
                    ))}
                  </div>
                ))}
              </section>
              <section>
                <h2>Журнал операций</h2>
                <ul>
                  {data.ledger
                    .slice()
                    .reverse()
                    .map((row, i) => (
                      <li key={i}>
                        <div>
                          {row.label}
                          <small>
                            {row.date} · {row.account}
                          </small>
                        </div>
                        <strong>{money(row.amount)}</strong>
                      </li>
                    ))}
                </ul>
              </section>
            </>
          )}
          {section === 2 &&
            Object.entries({
              Цели: data.goals.map((g) => g.name + ' · ' + money(g.target)),
              'Каждый месяц': data.bills,
              Календарь: data.events,
              Задачи: data.tasks,
              Заметки: data.notes,
            }).map(([label, rows]) => (
              <section key={label}>
                <h2>{label}</h2>
                <ul>
                  {rows.map((row) => (
                    <li key={row}>{row}</li>
                  ))}
                </ul>
              </section>
            ))}
        </>
      )}
    </div>
  );
}
