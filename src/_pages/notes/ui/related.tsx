import Link from 'next/link';
import { Button } from '@/shared/ui';
import type { Journal, Note, Target } from '@/server/modules/notes/domain/notes';
import s from './notes.module.scss';

export function Related({
  data,
  note,
  busy,
  send,
}: {
  data: Journal;
  note: Note;
  busy: boolean;
  send: (action: string, values: Record<string, unknown>) => void;
}) {
  const ids = new Set(note.note_tasks.map((n) => n.task_id));
  const tasks = data.tasks.filter((t) => !ids.has(t.id));
  const events = data.events
    .filter((e) => !e.note_id)
    .map((e) => ({ ...e, title: e.title + ' · ' + e.start_day.split('-').reverse().join('.') }));
  function picker(label: string, items: Target[], action: string) {
    if (!items.length || note.archived) return null;
    return (
      <form
        className={s.stack}
        onSubmit={(e) => {
          e.preventDefault();
          send(action, { linked: new FormData(e.currentTarget).get('linked') });
        }}
      >
        <label>
          {label}
          <select required name="linked" defaultValue="">
            <option value="">Выберите из списка</option>
            {items.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
          </select>
        </label>
        <Button variant="outline" disabled={busy}>
          {action === 'linkTask' ? 'Привязать задачу' : 'Привязать событие'}
        </Button>
      </form>
    );
  }
  function link(t: Target, href: string, action: string) {
    return (
      <div key={t.id} className={s.row}>
        <Link href={href} className={s.textLink}>
          {t.title}
        </Link>
        {!note.archived && (
          <Button variant="ghost" disabled={busy} onClick={() => send(action, { linked: t.id })}>
            Отвязать
          </Button>
        )}
      </div>
    );
  }
  return (
    <>
      <h2>Задачи</h2>
      {data.tasks
        .filter((t) => ids.has(t.id))
        .map((t) =>
          link(t, '/tasks?scope=' + data.scope + '&item=' + t.id + '#record-' + t.id, 'unlinkTask'),
        )}
      {!note.archived && (
        <details>
          <summary>Создать задачу из заметки</summary>
          <form
            className={s.stack}
            onSubmit={(e) => {
              e.preventDefault();
              const form = new FormData(e.currentTarget);
              send('task', { title: form.get('title'), due: form.get('due') || null });
            }}
          >
            <label>
              Название задачи
              <input name="title" required maxLength={100} defaultValue={note.title} />
            </label>
            <label>
              Срок
              <input name="due" type="date" />
            </label>
            <Button disabled={busy}>Создать задачу</Button>
          </form>
        </details>
      )}
      {picker('Готовая задача', tasks, 'linkTask')}
      <h2>Календарь</h2>
      {data.events
        .filter((e) => e.note_id === note.id)
        .map((e) =>
          link(
            e,
            '/calendar?scope=' + data.scope + '&date=' + e.start_day + '&edit=' + e.id,
            'unlinkEvent',
          ),
        )}
      {picker('Событие', events, 'linkEvent')}
      {!data.events.length && (
        <Link className={s.textLink} href={'/calendar?scope=' + data.scope}>
          Перейти в календарь
        </Link>
      )}
    </>
  );
}
