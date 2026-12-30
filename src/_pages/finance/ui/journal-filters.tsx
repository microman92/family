import Link from 'next/link';
import { Button } from '@/shared/ui';
import { operationNames, sourceNames, type JournalFilters } from '@/server/finance/index.server';
import styles from './finance.module.scss';

type Choice = { id: string; name: string };

export function Filters({
  scope,
  filters,
  accounts,
  categories,
  authors,
}: {
  scope: string;
  filters: JournalFilters;
  accounts: Choice[];
  categories: (Choice & { type: string })[];
  authors: Map<string, string>;
}) {
  return (
    <form className={styles.filters} method="get" action="/finance/transactions">
      <input type="hidden" name="scope" value={scope} />
      <label className={styles.search}>
        Поиск
        <input
          name="q"
          type="search"
          maxLength={100}
          defaultValue={filters.q}
          placeholder="Название, счёт или комментарий"
        />
      </label>
      <label>
        С даты
        <input type="date" name="from" defaultValue={filters.from} />
      </label>
      <label>
        По дату
        <input type="date" name="to" defaultValue={filters.to} />
      </label>
      <label>
        Счёт
        <select name="account" defaultValue={filters.account ?? ''}>
          <option value="">Все счета</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Тип операции
        <select name="type" defaultValue={filters.type ?? ''}>
          <option value="">Все типы</option>
          {Object.entries(operationNames).map(([v, n]) => (
            <option key={v} value={v}>
              {n}
            </option>
          ))}
        </select>
      </label>
      <label>
        Категория
        <select name="category" defaultValue={filters.category ?? ''}>
          <option value="">Все категории</option>
          {['income', 'expense'].map((type) => (
            <optgroup key={type} label={type === 'income' ? 'Доходы' : 'Расходы'}>
              {categories
                .filter((c) => c.type === type)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
      </label>
      <label>
        Источник операции
        <select name="source" defaultValue={filters.source ?? ''}>
          <option value="">Все источники</option>
          {Object.entries(sourceNames).map(([v, n]) => (
            <option key={v} value={v}>
              {n}
            </option>
          ))}
        </select>
      </label>
      {filters.origin && (
        <div>
          <input type="hidden" name="origin" value={filters.origin} />
          Только связанные операции
          <Link href={'/finance/transactions?scope=' + scope}>Весь журнал</Link>
        </div>
      )}
      {scope === 'family' && (
        <label>
          Автор
          <select name="author" defaultValue={filters.author ?? ''}>
            <option value="">Все участники</option>
            {Array.from(authors).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className={styles.controls}>
        <Button type="submit">Применить</Button>
        <Link href={'/finance/transactions?scope=' + scope}>Сбросить</Link>
      </div>
    </form>
  );
}
