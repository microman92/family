'use client';
import { useActionState } from 'react';
import type { AuthState } from '@/shared/lib/auth';
import { Button } from '@/shared/ui';
import s from './settings-page.module.scss';
export function TimeZone({
  zone,
  zones,
  save,
}: {
  zone: string;
  zones: string[];
  save: (prev: AuthState, data: FormData) => Promise<AuthState>;
}) {
  const [state, action, pending] = useActionState(save, {});
  return (
    <form action={action} className={s.time}>
      <label>
        Личный часовой пояс
        <select name="timezone" defaultValue={zone}>
          {zones.map((z) => (
            <option key={z}>{z}</option>
          ))}
        </select>
      </label>
      <p>Время семьи и уже созданных событий останется прежним.</p>
      <Button type="submit" disabled={pending}>
        Сохранить часовой пояс
      </Button>
      {state.message && <span role="status">{state.message}</span>}
      {state.error && <span role="alert">{state.error}</span>}
    </form>
  );
}
