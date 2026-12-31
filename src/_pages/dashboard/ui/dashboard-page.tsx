import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowUpRight, ChevronRight, Plus } from 'lucide-react';
import { Button, HomeScene, Icon, PageHeading } from '@/shared/ui';
import styles from './dashboard-page.module.scss';

import { OperationForm } from '@/features/finance';
import { recordOperation } from '@/server/finance/index.server';
import { sums } from '@/entities/budget';
import type { Dashboard } from '@/server/analytics/dashboard';

const shortcuts = [
  { href: '/family', label: 'Семья', description: 'Участники семьи', icon: 'family' },
  { href: '/settings', label: 'Настройки', description: 'Профиль и оформление', icon: 'settings' },
] as const;

const planning = [
  { href: '/calendar', label: 'Календарь', icon: 'calendar' },
  { href: '/tasks', label: 'Задачи', icon: 'tasks' },
  { href: '/notes', label: 'Заметки', icon: 'notes' },
] as const;

export function DashboardPage({ data: d, children }: { data: Dashboard; children: ReactNode }) {
  const { scope } = d;
  const query = '?scope=' + scope;
  const heading = (
    <>
      <PageHeading title="Главная" />
      <nav className={styles.quick} aria-label="Пространство на главной">
        {(['family', 'private'] as const).map((v) => (
          <Button key={v} variant={v === scope ? 'default' : 'outline'} asChild>
            <Link href={'/dashboard?scope=' + v} aria-current={v === scope ? 'page' : undefined}>
              {v === 'family' ? 'Семья' : 'Личное'}
            </Link>
          </Button>
        ))}
      </nav>
    </>
  );
  const taskList = (
    <section className={styles.panel}>
      <div className={styles.line}>
        <h2>Ближайшие задачи</h2>
        <Link href={'/tasks' + query}>Все задачи</Link>
      </div>
      {d.tasks?.length ? (
        d.tasks.map((t) => (
          <div key={t.id} className={styles.line}>
            <Link href={'/tasks' + query + '&item=' + t.id}>{t.title}</Link>
            <small>{t.due_on?.split('-').reverse().join('.') ?? 'Без срока'}</small>
          </div>
        ))
      ) : (
        <p>{d.tasks ? 'Открытых задач нет.' : 'Не удалось загрузить задачи.'}</p>
      )}
    </section>
  );
  if (d.child)
    return (
      <div className={styles.page}>
        {heading}
        {taskList}
        <Link href="/tasks?scope=private#task-add">Добавить личную задачу</Link>
      </div>
    );
  const recentShopping = d.shopping;
  const shopping = scope === 'family' ? '/shopping' : '/shopping' + query;
  const fmt = new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: d.zone,
  });
  return (
    <div className={styles.page}>
      {heading}
      <section className={styles.panel} aria-label="Сводка финансов">
        <div className={styles.line}>
          <h2>{scope === 'family' ? 'Деньги семьи' : 'Мои деньги'}</h2>
          <Link href={'/analytics' + query}>Вся аналитика</Link>
        </div>
        <div className={styles.numbers}>
          {(
            [
              ['На счетах', d.balance, '/finance' + query],
              ['Расходы за неделю', d.week, '/analytics' + query + '&period=week'],
              ['Расходы за месяц', d.month, '/analytics' + query + '&period=month'],
            ] as const
          ).map(([title, value, href]) => (
            <Link key={title} href={href}>
              {title}
              <strong>{value === undefined ? 'Нет данных' : sums(value)}</strong>
            </Link>
          ))}
        </div>
        <div className={styles.quick}>
          <Button asChild variant="outline">
            <Link href={'/tasks' + query + '#task-add'}>Добавить задачу</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href={'/calendar' + query + '&edit=new'}>Добавить событие</Link>
          </Button>
          {d.accounts?.length && d.categories ? (
            <OperationForm
              scope={scope}
              scopeId={d.scopeId}
              operation="expense"
              save={recordOperation}
              accounts={d.accounts}
              categories={d.categories}
            />
          ) : (
            <Link href={'/finance' + query}>Настроить счёт для расходов</Link>
          )}
        </div>
      </section>
      <div className={styles.columns}>
        {taskList}
        <section className={styles.panel}>
          <div className={styles.line}>
            <h2>События на 7 дней</h2>
            <Link href={'/calendar' + query + '&view=week'}>Календарь</Link>
          </div>
          {d.events?.length ? (
            d.events.map((e) => (
              <div className={styles.line} key={e.url}>
                <Link href={e.url}>{e.title}</Link>
                <small>
                  {e.day.split('-').reverse().join('.')} {e.time}
                </small>
              </div>
            ))
          ) : (
            <p>
              {d.events ? 'На ближайшую неделю событий нет.' : 'Не удалось загрузить календарь.'}
            </p>
          )}
        </section>
      </div>
      <div className={styles.overview}>
        <section className={styles.shopping} aria-labelledby="dashboard-shopping-title">
          <div className={styles.shoppingHeader}>
            <div className={styles.shoppingIcon}>
              <Icon name="shopping" size={24} />
            </div>
            <div className={styles.shoppingHeading}>
              <h2 id="dashboard-shopping-title">Покупки</h2>
              <p>{scope === 'private' ? 'Нужно купить для себя' : 'Нужно купить для семьи'}</p>
            </div>
          </div>
          {recentShopping?.length ? (
            <ul className={styles.items}>
              {recentShopping.map((item) => (
                <li key={item.id}>
                  <span className={styles.itemName}>{item.title}</span>
                  <span className={styles.quantity}>
                    {item.planned_qty} {item.unit}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles.empty}>
              {recentShopping === null
                ? 'Не удалось загрузить покупки.'
                : 'Все покупки сделаны или список пока пуст.'}
            </p>
          )}
          <div className={styles.actions}>
            <Button asChild>
              <Link href={shopping + '#shopping-add'}>
                <Plus aria-hidden="true" />
                Добавить покупку
              </Link>
            </Button>
            <Link className={styles.textLink} href={shopping}>
              Открыть список
              <ArrowUpRight size={16} aria-hidden="true" />
            </Link>
          </div>
        </section>
        <section className={styles.household} aria-labelledby="dashboard-household-title">
          <HomeScene variant="breakfast" className={styles.scene} />
          <h2 id="dashboard-household-title">Дом и семья</h2>
          {shortcuts.map(({ href, label, description, icon }) => (
            <Link href={href} key={href}>
              <span className={styles.shortcutIcon}>
                <Icon name={icon} size={21} />
              </span>
              <div>
                <strong>{label}</strong>
                <span>{description}</span>
              </div>
              <ChevronRight size={18} aria-hidden="true" />
            </Link>
          ))}
        </section>
      </div>

      {children}
      <section className={styles.panel} aria-label="Последние действия">
        <h2>Последние действия</h2>
        {d.history?.length ? (
          d.history.map((r, i) => (
            <div key={r.at + i} className={styles.line}>
              <span>{r.label}</span>
              <time dateTime={r.at}>{fmt.format(new Date(r.at))}</time>
            </div>
          ))
        ) : (
          <p>
            {d.history
              ? 'Здесь появятся изменения задач, заметок и финансов.'
              : 'Не удалось загрузить историю.'}
          </p>
        )}
      </section>
      <section className={styles.planning} aria-labelledby="dashboard-planning-title">
        <h2 id="dashboard-planning-title">Планы и дела</h2>
        <div className={styles.planningLinks}>
          {planning.map(({ href, label, icon }) => (
            <Link href={href + query} key={href}>
              <Icon name={icon} size={19} />
              <span>{label}</span>
              <ChevronRight size={16} aria-hidden="true" />
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
