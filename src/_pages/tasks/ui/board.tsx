'use client';
import { Attachments } from '@/features/attachments';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Check, ChevronDown, Repeat2, ShoppingBasket } from 'lucide-react';
import { Button } from '@/shared/ui';
import {
  assignees,
  dateText,
  matches,
  periods,
  priorities,
  states,
  verbs,
  views,
  type Task,
  type Data,
} from '@/server/modules/tasks/domain/tasks';
import { Editor, type Send } from './editor';
import s from './tasks.module.scss';

function Card({
  task: t,
  data,
  busy,
  send,
  selected,
}: {
  task: Task;
  data: Data;
  busy: boolean;
  send: Send;
  selected: boolean;
}) {
  const [expanded, expand] = useState(selected);
  const [edit, setEdit] = useState(false);
  const [confirm, ask] = useState(false);
  const done = t.status === 'done',
    archived = t.state === 'archived';
  const canEdit = !data.child || data.scope === 'private';
  const person = (id: string) => data.people.find((p) => p.id === id)?.name ?? 'Участник';
  const steps = t.task_checklist_items;
  const count = steps.filter((x) => x.done).length;
  const people = assignees(t).map(person);
  const product = data.purchases.find((p) => p.id === t.shopping_id);
  const late = t.due_on && t.due_on < data.today && !done && !archived;
  const action = (action: string, extra: object = {}) =>
    send({ id: t.id, version: t.version, action, ...extra }, () => ask(false));
  const toggle = () => action(done ? 'undo' : 'complete');
  return (
    <li className={s.card} id={'record-' + t.id} data-state={t.state}>
      <div className={s.heading}>
        {!archived && (
          <button
            type="button"
            aria-label={(done ? 'Вернуть в работу · ' : 'Выполнить · ') + t.title}
            aria-pressed={done}
            disabled={busy || edit}
            className={s.tick}
            onClick={toggle}
          >
            <span>{done && <Check size={16} />}</span>
          </button>
        )}
        <button
          type="button"
          className={s.summary}
          aria-expanded={expanded}
          onClick={() => expand(!expanded)}
        >
          <span>{t.title}</span>
          <ChevronDown size={18} />
        </button>
      </div>
      <div className={s.meta}>
        {t.due_on && (
          <span className={late ? s.late : undefined}>
            {late ? 'Просрочено · ' : ''}
            {t.due_on === data.today ? 'Сегодня' : dateText(t.due_on)}
          </span>
        )}
        {t.state !== 'todo' && <strong>{states[t.state]}</strong>}
        {t.priority !== 'normal' && (
          <span className={t.priority === 'high' ? s.late : undefined}>
            {priorities[t.priority]} приоритет
          </span>
        )}
        {data.scope === 'family' && (
          <span>{people.length ? people.join(', ') : 'Не назначено'}</span>
        )}
        {t.category && <span>{t.category}</span>}
        {t.recurrence && (
          <span>
            <Repeat2 size={14} />
            {t.series_stopped ? 'Повторы остановлены' : periods[t.recurrence]}
          </span>
        )}
        {!!steps.length && (
          <span>
            Чек-лист · {count}/{steps.length}
          </span>
        )}
      </div>
      {expanded && (
        <div className={s.details}>
          {edit ? (
            <Editor task={t} busy={busy} data={data} close={() => setEdit(false)} send={send} />
          ) : (
            <>
              {t.description && <p>{t.description}</p>}
              {steps.length > 0 && (
                <div>
                  {steps.map((step) => (
                    <label key={step.id} className={s.check}>
                      <input
                        type="checkbox"
                        checked={step.done}
                        disabled={busy || done || archived}
                        onChange={() => action('check', { item: step.id })}
                      />
                      <span>{step.title}</span>
                    </label>
                  ))}
                </div>
              )}
              {!data.child && (
                <Attachments
                  kind="task"
                  family={data.family}
                  scope={data.scope}
                  id={t.id}
                  version={t.version}
                />
              )}
              {t.note_tasks?.map(
                ({ notes: n }) =>
                  n && (
                    <Link key={n.id} href={'/notes?scope=' + data.scope + '&item=' + n.id}>
                      Заметка «{n.title}»
                    </Link>
                  ),
              )}
              {product && (
                <Link href={'/shopping?scope=' + data.scope + '#purchase-' + product.id}>
                  <ShoppingBasket size={17} />
                  {product.title}
                </Link>
              )}
              {t.due_on && !data.child && !done && !archived && (
                <Link
                  href={
                    '/calendar?scope=' +
                    data.scope +
                    '&date=' +
                    t.due_on +
                    '&day=' +
                    t.due_on +
                    '#agenda'
                  }
                >
                  В календаре
                </Link>
              )}
              <div className={s.row}>
                {!archived && !done && (
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => action(t.state === 'in_progress' ? 'pause' : 'start')}
                  >
                    {t.state === 'in_progress' ? 'Отложить' : 'Начать'}
                  </Button>
                )}
                {!archived && (
                  <Button disabled={busy} onClick={toggle}>
                    {done ? 'Отменить выполнение' : 'Выполнить'}
                  </Button>
                )}
                {canEdit && !archived && !done && (
                  <Button variant="outline" disabled={busy} onClick={() => setEdit(true)}>
                    Изменить
                  </Button>
                )}
                {canEdit && (
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => action(archived ? 'restore' : 'archive')}
                  >
                    {archived ? 'Восстановить' : 'В архив'}
                  </Button>
                )}
                {canEdit && t.series_id && !archived && !t.series_stopped && !confirm && (
                  <Button variant="outline" onClick={() => ask(true)}>
                    Остановить повторы
                  </Button>
                )}
              </div>
              {confirm && (
                <div className={s.row}>
                  <p>Будущие задачи без изменений перейдут в архив. Выбранная дата сохранится.</p>
                  <Button disabled={busy} onClick={() => action('stop')}>
                    Подтвердить остановку
                  </Button>
                  <Button variant="outline" onClick={() => ask(false)}>
                    Отмена
                  </Button>
                </div>
              )}
              {!!t.task_history.length && (
                <details>
                  <summary>История · {t.task_history.length}</summary>
                  {t.task_history.map((h) => (
                    <p key={h.version}>
                      {verbs[h.action]} · {person(h.actor)} ·{' '}
                      {new Date(h.recorded_at).toLocaleString('ru-RU', {
                        timeZone: data.zone,
                        dateStyle: 'short',
                        timeStyle: 'short',
                      })}
                    </p>
                  ))}
                </details>
              )}
            </>
          )}
        </div>
      )}
    </li>
  );
}
export function Board({ data, item }: { data: Data; item?: string }) {
  const router = useRouter();
  const [busy, run] = useTransition();
  const [view, choose] = useState<keyof typeof views>('active');
  const [priority, filter] = useState('');
  const [who, assign] = useState('');
  const [category, categorize] = useState('');
  const [status, state] = useState('');
  const [amount, limit] = useState(25);
  const [feedback, notify] = useState({ error: false, text: '' });
  const [all, showAll] = useState(false);
  const send: Send = (fields, success) => {
    if (busy) return;
    notify({ error: false, text: '' });
    run(async () => {
      try {
        const res = await fetch('/api/v1/tasks', {
          method: fields.action === 'create' ? 'POST' : 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...fields, scope: data.scope, family: data.family }),
        });
        const result = await res.json();
        if (!res.ok) {
          notify({ error: true, text: result.error });
          return;
        }
        success?.();
        if (fields.action === 'create') {
          choose('active');
          clear();
        }
        notify({
          error: false,
          text:
            fields.action === 'create'
              ? 'Задача добавлена.'
              : fields.action === 'complete'
                ? 'Задача выполнена. Отменить можно в разделе «Выполнено».'
                : 'Изменения сохранены.',
        });
        router.refresh();
      } catch {
        notify({ error: true, text: 'Нет подтверждения. Проверьте список перед повтором.' });
      }
    });
  };
  function clear() {
    filter('');
    assign('');
    categorize('');
    state('');
    limit(25);
  }
  const categories = Array.from(new Set(data.rows.map((t) => t.category).filter(Boolean))).sort();
  const list = data.rows.filter((t) =>
    item
      ? t.id === item
      : matches(t, view, data.user, data.today) &&
        (!priority || priority === t.priority) &&
        (!who || assignees(t).includes(who)) &&
        (!category || category === t.category) &&
        (!status || status === t.state),
  );
  // Put undated tasks between today's work and future dates.
  if (view !== 'done' && view !== 'archived')
    list.sort((a, b) => {
      const bucket = (t: Task) => (!t.due_on ? 1 : t.due_on <= data.today ? 0 : 2);
      return bucket(a) - bucket(b);
    });
  const seen = new Set<string>();
  const rows =
    all || item || view === 'done' || view === 'archived'
      ? list
      : list.filter((t) => {
          if (!t.series_id || !t.due_on || t.due_on <= data.today) return true;
          if (seen.has(t.series_id)) return false;
          seen.add(t.series_id);
          return true;
        });
  const base = '/tasks?scope=' + data.scope;
  return (
    <div className={s.root} aria-busy={busy}>
      <nav className={s.tabs} aria-label="Пространство задач">
        <Link
          href="/tasks?scope=family"
          aria-current={data.scope === 'family' ? 'page' : undefined}
        >
          Семейные
        </Link>
        <Link
          href="/tasks?scope=private"
          aria-current={data.scope === 'private' ? 'page' : undefined}
        >
          Личные
        </Link>
      </nav>
      {item ? (
        <Link href={base}>Все задачи</Link>
      ) : (
        <>
          {data.child && data.scope === 'family' ? (
            <p>Здесь доступны порученные вам дела. Свои задачи можно добавить в личном списке.</p>
          ) : (
            <section className={s.card} id="task-add">
              <Editor data={data} busy={busy} send={send} />
            </section>
          )}
          <div className={s.tabs} role="group" aria-label="Список задач">
            {Object.entries(views).map(([v, label]) => (
              <button
                key={v}
                type="button"
                aria-pressed={v === view}
                onClick={() => {
                  choose(v as keyof typeof views);
                  clear();
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <details className={s.filters}>
            <summary>Фильтры{priority || who || category || status ? ' · применены' : ''}</summary>
            <div className={s.fields}>
              {data.scope === 'family' && !data.child && (
                <label>
                  Исполнитель
                  <select value={who} onChange={(e) => assign(e.target.value)}>
                    <option value="">Все</option>
                    {data.people.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                Приоритет
                <select value={priority} onChange={(e) => filter(e.target.value)}>
                  <option value="">Любой</option>
                  {Object.entries(priorities).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Категория
                <select value={category} onChange={(e) => categorize(e.target.value)}>
                  <option value="">Все</option>
                  {categories.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              {!['done', 'archived'].includes(view) && (
                <label>
                  Статус
                  <select value={status} onChange={(e) => state(e.target.value)}>
                    <option value="">Все</option>
                    <option value="todo">К выполнению</option>
                    <option value="in_progress">В работе</option>
                  </select>
                </label>
              )}
              <Button variant="outline" onClick={clear}>
                Сбросить
              </Button>
            </div>
          </details>
          {(all || rows.length < list.length) && (
            <label className={s.check}>
              <input type="checkbox" checked={all} onChange={(e) => showAll(e.target.checked)} />
              Показывать все будущие повторы
            </label>
          )}
        </>
      )}
      {feedback.text && <p role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
      {!rows.length && (
        <p className={s.empty}>{item ? 'Задача недоступна.' : 'В этом списке пока нет задач.'}</p>
      )}
      <ul className={s.list}>
        {rows.slice(0, amount).map((t) => (
          <Card key={t.id} data={data} task={t} send={send} busy={busy} selected={!!item} />
        ))}
      </ul>
      {rows.length > amount && (
        <Button variant="outline" onClick={() => limit(amount + 25)}>
          Показать ещё
        </Button>
      )}
    </div>
  );
}
