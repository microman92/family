'use client';
import { useState, useTransition, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/shared/ui';
import styles from './budgets.module.scss';

type Props = {
  scope: 'family' | 'private';
  scopeId: string;
  period: string;
  choices?: { id: string; name: string; version: number }[];
  category?: string;
  name: string;
  amount?: string | null;
  version?: number;
};
export function BudgetForm({
  scope,
  scopeId,
  period,
  choices,
  category,
  name,
  amount,
  version = 0,
}: Props) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [open, toggle] = useState(false);
  const [removing, remove] = useState(false);
  const [error, setError] = useState('');
  const [saved, markSaved] = useState(false);
  const label = choices ? 'Добавить категорию' : amount ? 'Изменить лимит' : 'Задать лимит';
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget);
    const chosen = choices?.find((c) => c.id === data.get('category'));
    if (choices && !chosen) return;
    setError('');
    start(async () => {
      try {
        const response = await fetch('/api/v1/finance/budgets', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            scope,
            scopeId,
            period,
            category: chosen?.id ?? category ?? null,
            version: chosen?.version ?? version,
            amount: removing ? null : data.get('amount'),
          }),
        });
        const result = await response.json();
        if (!response.ok || !result.version) {
          setError(result.error ?? 'Не удалось сохранить лимит. Обновите страницу.');
          return;
        }
        toggle(false);
        markSaved(true);
        remove(false);
        router.refresh();
      } catch {
        setError('Не удалось подтвердить изменение. Обновите страницу и проверьте историю.');
      }
    });
  }
  return (
    <div className={styles.editor}>
      {!open && (
        <Button
          type="button"
          variant={amount ? 'outline' : 'default'}
          disabled={pending}
          aria-label={label + ' · ' + name}
          onClick={() => {
            toggle(true);
            markSaved(false);
          }}
        >
          {' '}
          {label}
        </Button>
      )}
      {open && (
        <form className={styles.form} onSubmit={save} aria-label={name} aria-busy={pending}>
          {choices && (
            <label>
              Категория расхода
              <select required name="category" defaultValue="">
                <option value="" disabled>
                  Выберите категорию
                </option>
                {choices.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {removing ? (
            <p>Снять лимит «{name}» на этот месяц? Расходы и история сохранятся.</p>
          ) : (
            <label>
              Лимит на месяц, сум
              <input
                type="text"
                inputMode="numeric"
                required
                pattern="[1-9][0-9]*"
                maxLength={19}
                defaultValue={amount ?? ''}
                name="amount"
                placeholder="Например, 500000"
              />
            </label>
          )}
          <div className={styles.buttons}>
            <Button type="submit" disabled={pending}>
              {pending ? 'Сохраняем…' : removing ? 'Подтвердить снятие' : 'Сохранить лимит'}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => {
                toggle(false);
                remove(false);
                setError('');
              }}
            >
              Отмена
            </Button>
            {amount && !removing && (
              <Button
                type="button"
                variant="ghost"
                disabled={pending}
                onClick={() => {
                  remove(true);
                  setError('');
                }}
              >
                Снять лимит
              </Button>
            )}
          </div>
          {error && <p role="alert">{error}</p>}
        </form>
      )}
      {saved && <small role="status">Изменения сохранены.</small>}
    </div>
  );
}
