'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Check, CheckCheck, SlidersHorizontal } from 'lucide-react';
import { Button, PageHeading } from '@/shared/ui';
import type { Inbox, Scope } from '@/server/notifications/index.server';
import { PushControl } from './push-control';
import s from './center.module.scss';

type Item = Inbox['items'][number];
const labels: Record<string, string> = {
  task: 'Задачи',
  bill: 'Платежи',
  debt: 'Долги',
  event: 'События',
  birthday: 'Дни рождения',
  shopping: 'Покупки',
  bot: 'Из бота',
};
const hints: Record<string, string> = {
  due: 'Срок наступил',
  day: 'За день',
  hour: 'За час',
  late: 'Просрочено',
  advance: 'Предстоящий платёж',
  early: 'Завтра день рождения',
  soon: 'Через два часа день рождения',
  today: 'Сегодня день рождения',
  custom: 'Личное напоминание',
  new: 'Добавили в общий список',
};
function destination(item: Item, scope: Scope) {
  const q = '?scope=' + scope,
    id = item.target;
  switch (item.destination) {
    case 'task':
      return '/tasks' + q + '&item=' + id;
    case 'event':
      return '/calendar' + q + '&edit=' + id + '&date=' + item.occurs;
    case 'bill':
      return '/finance/recurring' + q + '&item=' + id;
    case 'debt':
    case 'payable':
    case 'receivable':
      return '/finance/debts' + q + '#debt-' + id;
    case 'shopping':
      return '/shopping' + q + '#purchase-' + id;
    case 'note':
      return '/notes' + q + '&item=' + id;
    default:
      return '/notifications' + q;
  }
}
type Props = {
  data: Inbox;
  scope: Scope;
  family: string;
  page: number;
  unread: boolean;
  filter?: string;
  child: boolean;
  publicKey: string | null;
};
export function Center({ data, scope, family, filter, unread, page, child, publicKey }: Props) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [message, setMessage] = useState('');
  const base = '/notifications?scope=' + scope;
  const url = base + (filter ? '&kind=' + filter : '') + (unread ? '&unread=1' : '');
  const rules = child ? ['task'] : ['task', 'event', 'bill', 'debt'];
  function send(action: string, extra: object = {}) {
    start(async () => {
      setMessage('');
      try {
        const response = await fetch('/api/v1/notifications', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scope, family, action, ...extra }),
        });
        if (!response.ok) throw new Error();
        if (unread && page > 1 && (action === 'all' || data.items.length === 1))
          router.replace(url);
        router.refresh();
        setMessage(
          action === 'rules' || action === 'telegram'
            ? 'Настройки сохранены.'
            : 'Отмечено как прочитанное.',
        );
      } catch {
        setMessage('Изменения не подтверждены. Обновите страницу и повторите действие.');
      }
    });
  }
  return (
    <div className={s.root}>
      <PageHeading
        title="Уведомления"
        description={'Непрочитанных в этом разделе — ' + data.unread}
      >
        <Button disabled={!data.unread || busy} variant="outline" onClick={() => send('all')}>
          <CheckCheck />
          Прочитать все
        </Button>
      </PageHeading>
      <nav className={s.row} aria-label="Пространство уведомлений">
        {(['family', 'private'] as const).map((v) => (
          <Button key={v} asChild variant={scope === v ? 'default' : 'outline'}>
            <Link
              href={'/notifications?scope=' + v}
              aria-current={scope === v ? 'page' : undefined}
            >
              {v === 'family' ? 'Семья' : 'Личное'}
            </Link>
          </Button>
        ))}
      </nav>
      <div className={s.layout}>
        <section className={s.panel} aria-label="Список уведомлений">
          <div className={s.row}>
            <select
              aria-label="Тип уведомлений"
              value={filter ?? ''}
              onChange={(e) =>
                router.push(
                  base +
                    (e.target.value ? '&kind=' + e.target.value : '') +
                    (unread ? '&unread=1' : ''),
                )
              }
            >
              <option value="">Все типы</option>
              {Object.entries(labels)
                .filter(([k]) => !child || k === 'task')
                .map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
            </select>
            <label>
              <input
                type="checkbox"
                checked={unread}
                onChange={() =>
                  router.push(
                    base + (filter ? '&kind=' + filter : '') + (!unread ? '&unread=1' : ''),
                  )
                }
              />
              Только непрочитанные
            </label>
          </div>
          <p role="status">{message}</p>
          {!data.items.length && (
            <p>
              {filter || unread
                ? 'Нет уведомлений по выбранным условиям.'
                : 'Нет активных напоминаний.'}
            </p>
          )}
          {data.items.map((item) => (
            <article key={item.id} className={s.item} data-new={!item.read_at}>
              <div className={s.meta}>
                <span>
                  {labels[item.kind]} ·{' '}
                  {item.rule.startsWith('done-') ? 'Задача выполнена' : hints[item.rule]}
                </span>
                <time dateTime={item.scheduled_at} suppressHydrationWarning>
                  {new Date(item.scheduled_at).toLocaleString('ru-RU', {
                    day: 'numeric',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </time>
              </div>
              <div className={s.row}>
                <Link className={s.title} href={destination(item, scope)}>
                  {item.title}
                </Link>
                {item.read_at ? (
                  <small>Прочитано</small>
                ) : (
                  <Button
                    disabled={busy}
                    variant="outline"
                    aria-label={'Прочитано · ' + item.title}
                    onClick={() => send('read', { id: item.id })}
                  >
                    <Check />
                    Прочитано
                  </Button>
                )}
              </div>
            </article>
          ))}
          <div className={s.row}>
            {page > 1 && <Link href={url + '&page=' + (page - 1)}>Назад</Link>}
            {page * 30 < data.total && <Link href={url + '&page=' + (page + 1)}>Дальше</Link>}
          </div>
        </section>
        <aside className={s.panel} aria-label="Каналы и сроки">
          <h2>Каналы доставки</h2>
          <p>В приложении напоминания доступны всегда. Настройки действуют для обоих разделов.</p>
          <PushControl family={family} scope={scope} publicKey={publicKey} />
          {!child && (
            <div className={s.stack}>
              <h3>Telegram</h3>
              {data.linked ? (
                <>
                  <p>
                    Бот отправит короткое сообщение без названия и суммы. Оповещения о покупках
                    настраиваются отдельно в профиле.
                  </p>
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => send('telegram', { enabled: !data.telegram })}
                  >
                    {data.telegram ? 'Выключить напоминания' : 'Включить напоминания'}
                  </Button>
                </>
              ) : (
                <Link href="/settings">Подключить Telegram в настройках</Link>
              )}
            </div>
          )}
          <details>
            <summary>
              <SlidersHorizontal size={17} aria-hidden />
              Когда напоминать
            </summary>
            <form
              className={s.stack}
              onSubmit={(e) => {
                e.preventDefault();
                const form = new FormData(e.currentTarget);
                const next = Object.fromEntries(
                  ['task', 'event', 'bill', 'debt'].map((k) => [
                    k,
                    rules.includes(k) ? ['due', ...form.getAll(k)] : (data.rules[k] ?? ['due']),
                  ]),
                );
                send('rules', { rules: next });
              }}
            >
              <p>
                В срок напомним всегда. Дополнительные напоминания действуют для будущих сроков.
              </p>
              {rules.map((k) => (
                <fieldset key={k}>
                  <legend>{labels[k]}</legend>
                  <div className={s.row}>
                    {(['day', 'hour'] as const).map((key) => (
                      <label key={key}>
                        <input
                          type="checkbox"
                          name={k}
                          value={key}
                          defaultChecked={data.rules[k]?.includes(key)}
                        />
                        {hints[key]}
                      </label>
                    ))}
                  </div>
                </fieldset>
              ))}
              {!child && (
                <p>
                  Для дней рождения выберите напоминания в календаре. У платежей также действуют
                  настройки шаблона.
                </p>
              )}
              <Button disabled={busy}>Сохранить сроки</Button>
            </form>
          </details>
        </aside>
      </div>
    </div>
  );
}
