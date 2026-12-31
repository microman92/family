'use client';
import { useState } from 'react';
import Link from 'next/link';
import { Button } from '@/shared/ui';
import type { Overview } from '@/server/analytics/index.server';
import { operationNames } from '@/server/finance/filters';
import s from './analytics.module.scss';
export function Filters({
  scope,
  period,
  filters,
  assets,
  authors,
  choices,
}: Pick<Overview, 'scope' | 'period' | 'filters' | 'assets' | 'authors' | 'choices'>) {
  const [range, setRange] = useState<string>(period);
  return (
    <form action="/analytics" className={s.filters}>
      <input type="hidden" name="scope" value={scope} />
      <label>
        Период
        <select name="period" value={range} onChange={(e) => setRange(e.target.value)}>
          <option value="week">Эта неделя</option>
          <option value="month">Этот месяц</option>
          <option value="year">Этот год</option>
          <option value="custom">Свои даты</option>
        </select>
      </label>
      {range === 'custom' && (
        <>
          <label>
            С даты
            <input required type="date" name="from" defaultValue={filters.from} />
          </label>
          <label>
            По дату включительно
            <input required type="date" name="to" defaultValue={filters.to} />
          </label>
        </>
      )}
      <label>
        Категория
        <select name="category" defaultValue={filters.category}>
          <option value="">Все категории</option>
          {choices.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} · {operationNames[c.type]}
            </option>
          ))}
        </select>
      </label>
      <label>
        Счёт
        <select name="account" defaultValue={filters.account}>
          <option value="">Все счета</option>
          {assets.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </label>
      {scope === 'family' && (
        <label>
          Автор
          <select name="author" defaultValue={filters.author}>
            <option value="">Все участники</option>
            {authors.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        Тип операции
        <select name="type" defaultValue={filters.type}>
          <option value="">Все типы</option>
          {Object.entries(operationNames).map(([id, name]) => (
            <option value={id} key={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <div className={s.row}>
        <Button type="submit">Применить</Button>
        <Link href={'/analytics?scope=' + scope}>Сбросить</Link>
      </div>
    </form>
  );
}
