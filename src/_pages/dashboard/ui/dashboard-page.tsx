import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowUpRight, ChevronRight, Plus } from 'lucide-react';
import { Button, HomeScene, Icon, PageHeading } from '@/shared/ui';
import styles from './dashboard-page.module.scss';

type ShoppingPreviewItem = {
  id: string;
  title: string;
  planned_qty: string | number;
  unit: string;
};

const shortcuts = [
  { href: '/family', label: 'Семья', description: 'Участники семьи', icon: 'family' },
  { href: '/settings', label: 'Настройки', description: 'Профиль и оформление', icon: 'settings' },
] as const;

const planning = [
  { href: '/calendar', label: 'Календарь', icon: 'calendar' },
  { href: '/tasks', label: 'Задачи', icon: 'tasks' },
  { href: '/notes', label: 'Заметки', icon: 'notes' },
] as const;

export function DashboardPage({
  tasks,
  recentShopping,
  budget,
  debtDates,
  bills,
  goals,
}: {
  tasks?: ReactNode;
  budget?: ReactNode;
  debtDates?: ReactNode;
  bills?: ReactNode;
  goals?: ReactNode;
  recentShopping?: ShoppingPreviewItem[] | null;
}) {
  return (
    <div className={styles.page}>
      <PageHeading title="Главная" />
      <div className={styles.overview}>
        <section className={styles.shopping} aria-labelledby="dashboard-shopping-title">
          <div className={styles.shoppingHeader}>
            <div className={styles.shoppingIcon}>
              <Icon name="shopping" size={24} />
            </div>
            <div className={styles.shoppingHeading}>
              <h2 id="dashboard-shopping-title">Покупки</h2>
              <p>
                {recentShopping === undefined
                  ? 'Список покупок'
                  : 'Недавно добавили в общий список'}
              </p>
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
              {recentShopping === undefined
                ? 'Откройте список, чтобы спланировать покупки.'
                : recentShopping === null
                  ? 'Не удалось загрузить покупки.'
                  : 'В общем списке пока нет покупок.'}
            </p>
          )}
          <div className={styles.actions}>
            <Button asChild>
              <Link href="/shopping#shopping-add">
                <Plus aria-hidden="true" />
                Добавить покупку
              </Link>
            </Button>
            <Link className={styles.textLink} href="/shopping">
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
      {tasks}
      {budget}
      {bills}
      {debtDates}
      {goals}
      <section className={styles.planning} aria-labelledby="dashboard-planning-title">
        <h2 id="dashboard-planning-title">Планы и дела</h2>
        <div className={styles.planningLinks}>
          {planning.map(({ href, label, icon }) => (
            <Link href={href} key={href}>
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
