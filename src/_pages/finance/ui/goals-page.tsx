import Link from 'next/link';
import { Car, Gift, GraduationCap, House, Plane, Target, Wallet } from 'lucide-react';
import { Button, PageHeading } from '@/shared/ui';
import { sums } from '@/entities/budget';
import { requireFinancePageAccess } from '@/server/access/index.server';
import { loadGoals, type SavingGoal } from '@/server/goals/index.server';
import { balances } from '@/server/finance/index.server';
import { GoalForm } from './goal-form';
import layout from './finance.module.scss';
import styles from './goals.module.scss';

const icons = {
  home: House,
  car: Car,
  trip: Plane,
  target: Target,
  gift: Gift,
  study: GraduationCap,
};
const day = (s: string) => s.split('-').reverse().join('.');

function Progress({ goal: g }: { goal: SavingGoal }) {
  const Icon = icons[g.icon];
  return (
    <div className={styles.progress}>
      <div className={styles.title}>
        <span className={layout.icon}>
          <Icon aria-hidden />
        </span>
        <h3>{g.name}</h3>
        <strong>{g.percent}%</strong>
      </div>
      <div
        className={styles.track}
        role="progressbar"
        aria-label={g.name}
        aria-valuenow={g.fill}
        aria-valuetext={g.percent + '% цели'}
      >
        <span style={{ width: g.fill + '%' }} />
      </div>
      <div className={styles.amount}>
        <strong>{sums(g.saved)}</strong> из {sums(g.target)}
      </div>
      {g.extra !== '0' ? (
        <strong>Сверх цели · {sums(g.extra)}</strong>
      ) : g.remaining === '0' ? (
        <strong>Сумма собрана</strong>
      ) : (
        <span>
          {g.status === 'active' ? 'Осталось' : 'Не хватило'} {sums(g.remaining)}
        </span>
      )}
    </div>
  );
}

export function GoalsPreview({
  goals,
  scope = 'family',
}: {
  goals: SavingGoal[];
  scope?: 'private' | 'family';
}) {
  if (!goals.length) return null;
  const total = goals.reduce((sum, g) => sum + BigInt(g.saved), 0n);
  return (
    <div className={layout.page}>
      <section
        className={layout.panel}
        aria-label={scope === 'family' ? 'Семейные накопления' : 'Личные накопления'}
      >
        <header>
          <h2>{scope === 'family' ? 'Семейные накопления' : 'Личные накопления'}</h2>
          <Link href={'/finance/goals?scope=' + scope}>Все цели</Link>
        </header>
        <p>На счетах активных целей · {sums(total.toString())}</p>
        <div className={styles.preview}>
          {goals.slice(0, 3).map((g) => (
            <Progress key={g.id} goal={g} />
          ))}
        </div>
      </section>
    </div>
  );
}

export async function GoalsPage({ searchParams }: { searchParams: Promise<{ scope?: string }> }) {
  const ctx = await requireFinancePageAccess();
  const scope = (await searchParams).scope === 'private' ? 'private' : 'family';
  const scopeId = scope === 'family' ? ctx.familyId : ctx.user.id;
  const [goals, accounts, roster] = await Promise.all([
    loadGoals(ctx, scope),
    balances(ctx.client, scope, scopeId),
    scope === 'family' ? ctx.client.rpc('family_roster') : null,
  ]);
  if (!goals || !accounts || roster?.error)
    return (
      <div className={layout.page}>
        <PageHeading title="Накопления" />
        <p role="alert">Не удалось загрузить цели. Обновите страницу.</p>
      </div>
    );
  const people: { id: string; name: string }[] = [{ id: ctx.user.id, name: 'Я' }];
  for (const p of roster?.data ?? [])
    if (p.user_id && p.user_id !== ctx.user.id && ['admin', 'member'].includes(p.role))
      people.push({ id: p.user_id, name: p.display_name });
  const form = { scope, scopeId, userId: ctx.user.id, people } as const;
  const active = goals.filter((g) => g.status === 'active');
  const closed = goals.filter((g) => g.status !== 'active');
  const cash = accounts.filter((a) => a.kind === 'asset' && !a.archived_at);
  const free = cash.filter(
    (a) => a.subtype === 'savings' && !active.some((g) => g.account_id === a.id),
  );
  const journal = '/finance/transactions?scope=' + scope;
  function card(g: SavingGoal) {
    const open = g.status === 'active';
    return (
      <section key={g.id} id={'goal-' + g.id} className={layout.panel} aria-label={g.name}>
        <Progress goal={g} />
        <div className={styles.metadata}>
          {open && g.monthly && <span>Ориентир · {sums(g.monthly)} в месяц</span>}
          {g.due && (
            <span>
              {open && g.overdue ? 'Срок прошёл' : 'Срок'} · {day(g.due)}
            </span>
          )}
          {!open && (
            <strong>
              {g.status === 'completed' ? 'Цель завершена' : 'В архиве'} · сумма зафиксирована
            </strong>
          )}
          {scope === 'family' && (
            <span>
              Ответственный ·{' '}
              {people.find((p) => p.id === g.responsible_id)?.name ?? 'Бывший участник'}
            </span>
          )}
          <span>Счёт · {g.account_name}</span>
        </div>
        {open && (
          <GoalForm
            {...form}
            goal={{
              id: g.id,
              version: g.version,
              name: g.name,
              icon: g.icon,
              target: g.target,
              due: g.due,
              responsible_id: g.responsible_id,
              saved: g.saved,
              remaining: g.remaining,
              account_id: g.account_id,
            }}
            accounts={cash.map(({ id, name, balance }) => ({ id, name, balance }))}
          />
        )}
        <div className={layout.controls}>
          <Link href={journal + '&source=goal&origin=' + g.id}>Переводы цели</Link>
          {open && <Link href={journal + '&account=' + g.account_id}>История счёта</Link>}
        </div>
      </section>
    );
  }
  return (
    <div className={layout.page} key={scopeId}>
      <PageHeading title="Накопления">
        <Button asChild variant="outline">
          <Link href={'/finance?scope=' + scope}>
            <Wallet />К счетам
          </Link>
        </Button>
      </PageHeading>
      <nav className={layout.tabs} aria-label="Пространство накоплений">
        <Link
          href="/finance/goals?scope=family"
          aria-current={scope === 'family' ? 'page' : undefined}
        >
          Общее
        </Link>
        <Link
          href="/finance/goals?scope=private"
          aria-current={scope === 'private' ? 'page' : undefined}
        >
          Личное
        </Link>
      </nav>
      <section className={layout.panel}>
        <h2>{scope === 'family' ? 'Семейные цели' : 'Мои цели'}</h2>
        <p className={styles.hint}>
          {active.length
            ? 'Прогресс каждой цели равен остатку на её счёте.'
            : 'Создайте цель и выберите накопительный счёт. Для новой цели можно сразу открыть отдельный счёт.'}
        </p>
        <GoalForm
          {...form}
          accounts={free.map(({ id, name, balance }) => ({ id, name, balance }))}
        />
      </section>
      <div className={styles.cards}>{active.map(card)}</div>
      {closed.length > 0 && (
        <>
          <h2>Завершённые и архивные · {closed.length}</h2>
          <div className={styles.cards}>{closed.map(card)}</div>
        </>
      )}
    </div>
  );
}
