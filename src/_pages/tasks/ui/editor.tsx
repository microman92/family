import { useState, useRef, type FormEvent } from 'react';
import { ArrowDown, ArrowUp, Plus, X, SlidersHorizontal } from 'lucide-react';
import { Button } from '@/shared/ui';
import {
  type Data,
  type Task,
  priorities,
  periods,
  assignees,
} from '@/server/modules/tasks/domain/tasks';
import s from './tasks.module.scss';

export type Send = (fields: Record<string, unknown>, success?: () => void) => void;
const days = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
type Step = { id: string; title: string; done: boolean };
export function Editor({
  data,
  task,
  close,
  busy,
  send,
}: {
  data: Data;
  task?: Task;
  close?: () => void;
  busy: boolean;
  send: Send;
}) {
  const edit = !!task;
  const [details, toggle] = useState(edit);
  const [repeat, setRepeat] = useState('');
  const [steps, setSteps] = useState<Step[]>(task?.task_checklist_items ?? []);
  const key = useRef('');
  const assigned = task ? assignees(task) : [];
  const move = (idx: number, offset: number) => {
    const list = steps.slice();
    const [row] = list.splice(idx, 1);
    if (row) {
      list.splice(idx + offset, 0, row);
      setSteps(list);
    }
  };
  function submit(evt: FormEvent<HTMLFormElement>) {
    evt.preventDefault();
    const form = evt.currentTarget;
    const fields = new FormData(form);
    const get = (key: string) => String(fields.get(key) ?? '').trim();
    key.current ||= crypto.randomUUID();
    const input = edit
      ? { action: 'edit', id: task.id, version: task.version }
      : { action: 'create', requestId: key.current };
    send(
      {
        ...input,
        title: get('title'),
        description: get('description'),
        category: get('category'),
        priority: get('priority') || 'normal',
        due: task?.series_id ? task.due_on : get('due') || null,
        members: fields.getAll('members'),
        profiles: fields.getAll('profiles'),
        shopping: get('shopping') || null,
        repeat: details ? repeat || null : null,
        days: fields.getAll('days').map(Number),
        checklist: (details ? steps : []).map(({ title, done }) => ({ title: title.trim(), done })),
      },
      () => {
        if (edit) close?.();
        else {
          form.reset();
          key.current = '';
          setRepeat('');
          setSteps([]);
          toggle(false);
        }
      },
    );
  }
  return (
    <form
      className={s.editor}
      aria-label={edit ? 'Изменить задачу' : 'Новая задача'}
      onSubmit={submit}
    >
      <div className={s.quick}>
        <input
          name="title"
          aria-label="Название задачи"
          placeholder="Что нужно сделать?"
          required
          maxLength={100}
          defaultValue={task?.title}
        />
        {!edit && (
          <Button
            type="button"
            variant="outline"
            aria-expanded={details}
            onClick={() => toggle(!details)}
          >
            <SlidersHorizontal />
            Подробности
          </Button>
        )}
        {!details && (
          <Button disabled={busy} type="submit">
            <Plus />
            Добавить
          </Button>
        )}
      </div>
      <fieldset hidden={!details} disabled={!details}>
        <div className={s.fields}>
          <label>
            Срок
            <input
              name="due"
              type="date"
              disabled={!!task?.series_id}
              required={!!repeat}
              min="1900-01-01"
              max="2199-12-31"
              defaultValue={task?.due_on ?? ''}
            />
          </label>
          <label>
            Приоритет
            <select name="priority" defaultValue={task?.priority ?? 'normal'}>
              {Object.entries(priorities).map(([k, name]) => (
                <option key={k} value={k}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Категория
            <input
              name="category"
              maxLength={40}
              defaultValue={task?.category}
              placeholder="Например, дом"
            />
          </label>
          {!task?.series_id && (
            <label>
              Повтор
              <select name="repeat" value={repeat} onChange={(e) => setRepeat(e.target.value)}>
                <option value="">Один раз</option>
                {Object.entries(periods).map(([v, label]) => (
                  <option key={v} value={v}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {repeat === 'weekdays' && (
            <fieldset className={s.wide}>
              <legend>Дни повтора, включая первый срок</legend>
              <div className={s.row}>
                {days.map((d, i) => (
                  <label className={s.check} key={d}>
                    <input type="checkbox" name="days" value={i + 1} />
                    {d}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {task?.series_id && (
            <p className={s.wide}>Изменения относятся к этой дате. Остальные повторы сохранятся.</p>
          )}
          {data.scope === 'family' && (
            <fieldset className={s.wide}>
              <legend>Исполнители</legend>
              <div className={s.row}>
                {data.people.map((p) => (
                  <label key={p.id} className={s.check}>
                    <input
                      type="checkbox"
                      name={p.profile ? 'profiles' : 'members'}
                      value={p.id}
                      defaultChecked={assigned.includes(p.id)}
                    />
                    {p.name}
                    {p.profile ? ' · без входа' : ''}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {!data.child && (
            <label>
              Связанная покупка
              <select name="shopping" defaultValue={task?.shopping_id ?? ''}>
                <option value="">Без покупки</option>
                {data.purchases.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className={s.wide}>
            Описание
            <textarea
              name="description"
              rows={2}
              maxLength={2000}
              defaultValue={task?.description}
            />
          </label>
          <fieldset className={s.wide}>
            <legend>Чек-лист</legend>
            {steps.map((step, i) => (
              <div className={s.step} key={step.id}>
                <input
                  required
                  maxLength={150}
                  aria-label={'Пункт ' + (i + 1)}
                  value={step.title}
                  onChange={(e) =>
                    setSteps(
                      steps.map((row, n) => (n === i ? { ...row, title: e.target.value } : row)),
                    )
                  }
                />
                <div className={s.order}>
                  <Button
                    variant="ghost"
                    size="icon"
                    type="button"
                    disabled={i === 0}
                    onClick={() => move(i, -1)}
                    aria-label={'Пункт ' + (i + 1) + ' выше'}
                  >
                    <ArrowUp />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    type="button"
                    disabled={i === steps.length - 1}
                    onClick={() => move(i, 1)}
                    aria-label={'Пункт ' + (i + 1) + ' ниже'}
                  >
                    <ArrowDown />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    type="button"
                    onClick={() => setSteps(steps.filter((_, n) => n !== i))}
                    aria-label={'Удалить пункт ' + (i + 1)}
                  >
                    <X />
                  </Button>
                </div>
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              disabled={steps.length >= 40}
              onClick={() =>
                setSteps([...steps, { id: crypto.randomUUID(), title: '', done: false }])
              }
            >
              <Plus />
              Добавить пункт
            </Button>
          </fieldset>
        </div>
      </fieldset>
      {details && (
        <div className={s.row}>
          <Button type="submit" disabled={busy}>
            {edit ? 'Сохранить изменения' : 'Добавить задачу'}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={(event) => {
              if (edit) close?.();
              else {
                event.currentTarget.form?.reset();
                key.current = '';
                toggle(false);
                setSteps([]);
                setRepeat('');
              }
            }}
          >
            Отмена
          </Button>
        </div>
      )}
    </form>
  );
}
