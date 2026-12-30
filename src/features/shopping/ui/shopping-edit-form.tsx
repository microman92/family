'use client';

import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/shared/ui';
import styles from './shopping-edit-form.module.scss';

export function ShoppingEditForm({ children }: { children: ReactNode }) {
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [pending, setPending] = useState(false);
  const requestId = useRef<string | null>(null);
  const router = useRouter();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const button = (event.nativeEvent as SubmitEvent).submitter;
    const copy = button instanceof HTMLButtonElement && button.value === 'copy';
    if (pending || conflict !== copy) return;
    const body = new FormData(event.currentTarget);
    setPending(true);
    setError('');
    try {
      if (copy) {
        requestId.current ??= crypto.randomUUID();
        body.set('intent', 'copy');
        body.set('requestId', requestId.current);
      }
      const response = await fetch('/api/shopping/item', {
        method: 'POST',
        headers: { Accept: 'application/json' },
        body,
      });
      if (response.status === 409) {
        setConflict(true);
      } else if (
        response.redirected ||
        !response.headers.get('content-type')?.includes('application/json')
      ) {
        setError('Проверьте, что вы вошли в аккаунт, и повторите попытку.');
      } else if (!response.ok) {
        const result = await response.json();
        setError(
          result.error || 'Не удалось сохранить покупку. Проверьте данные и попробуйте снова.',
        );
      } else {
        router.refresh();
      }
    } catch {
      setError('Не удалось связаться с сервером. Попробуйте снова.');
    } finally {
      setPending(false);
    }
  }
  return (
    <form action="/api/shopping/item" method="post" onSubmit={submit} aria-busy={pending}>
      {children}
      {conflict ? (
        <div className={styles.conflict}>
          <p role="alert">
            <strong>Покупка изменилась или удалена.</strong> Ваши правки остались в форме. Сохраните
            их отдельной позицией или обновите список, чтобы отменить свои изменения.
          </p>
          <div className={styles.actions}>
            <Button type="submit" value="copy" disabled={pending}>
              {pending ? 'Сохраняем…' : 'Сохранить копию'}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => window.location.reload()}
            >
              Обновить список
            </Button>
          </div>
        </div>
      ) : (
        <Button type="submit" variant="outline" disabled={pending}>
          {pending ? 'Сохраняем…' : 'Сохранить'}
        </Button>
      )}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
