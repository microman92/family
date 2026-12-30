'use client';

import { useRef, useState, type FormEvent } from 'react';
import { Button } from '@/shared/ui';
import type { AuthState } from '@/shared/lib/auth';
import styles from './operation-form.module.scss';

const buttons = {
  account: 'Добавить счёт',
  category: 'Новая категория',
  archive: 'В архив',
  restore: 'Восстановить',
  comment: 'Добавить комментарий',
};
type Props = {
  action: keyof typeof buttons;
  scope: 'family' | 'private';
  scopeId: string;
  id?: string;
  name?: string;
  save: (data: FormData) => Promise<AuthState>;
};

export function ManageForm({ action, scope, scopeId, id, name, save }: Props) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<AuthState>({});
  const request = useRef<string | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  function close() {
    setOpen(false);
    toggle.current?.focus();
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget);
    setPending(true);
    setFeedback({});
    try {
      request.current ??= crypto.randomUUID();
      data.set('scope', scope);
      data.set('scopeId', scopeId);
      data.set('action', action);
      data.set('request', request.current);
      if (id) data.set('id', id);
      const state = await save(data);
      setFeedback(state);
      if (state.message) {
        request.current = null;
        close();
      }
    } catch {
      setFeedback({ error: 'Не удалось подтвердить изменение. Обновите страницу.' });
    } finally {
      setPending(false);
    }
  }
  return (
    <div className={styles.wrapper}>
      <button
        type="button"
        className={styles.toggle}
        ref={toggle}
        aria-expanded={open}
        aria-label={name ? buttons[action] + ' «' + name + '»' : undefined}
        onClick={() => {
          setOpen(!open);
          setFeedback({});
          request.current = null;
        }}
        disabled={pending}
      >
        {buttons[action]}
      </button>
      {open && (
        <form onSubmit={submit} className={styles.form} aria-busy={pending}>
          {action === 'account' && (
            <>
              <label>
                Тип счёта
                <select name="kind">
                  <option value="card">Карта</option>
                  <option value="savings">Сбережения</option>
                  <option value="wallet">Другой счёт</option>
                </select>
              </label>
              <label>
                Название счёта
                <input
                  name="value"
                  maxLength={64}
                  required
                  autoComplete="off"
                  placeholder="Например, Семейная карта"
                />
              </label>
              <p>
                Укажите только название, без реквизитов карты. Начальный остаток можно внести после
                создания счёта.
              </p>
            </>
          )}
          {action === 'category' && (
            <>
              <label>
                Тип категории
                <select name="kind">
                  <option value="expense">Расход</option>
                  <option value="income">Доход</option>
                </select>
              </label>
              <label>
                Название категории
                <input name="value" required maxLength={64} />
              </label>
            </>
          )}
          {action === 'comment' && (
            <label>
              Комментарий
              <input name="value" required maxLength={500} />
            </label>
          )}
          {action === 'archive' && (
            <p>
              Перенести «{name}» в архив? История сохранится. Выбирать этот счёт для оплаты можно
              будет после восстановления.
            </p>
          )}
          {action === 'restore' && <p>Вернуть «{name}» в список доступных счетов?</p>}
          <div className={styles.actions}>
            <Button type="submit" disabled={pending}>
              {pending
                ? 'Сохраняем…'
                : action === 'archive'
                  ? 'Подтвердить архивирование'
                  : 'Сохранить'}
            </Button>
            <Button type="button" variant="ghost" onClick={close} disabled={pending}>
              Отмена
            </Button>
          </div>
          {feedback.error && <p role="alert">{feedback.error}</p>}
        </form>
      )}
      {feedback.message && <p role="status">{feedback.message}</p>}
    </div>
  );
}
