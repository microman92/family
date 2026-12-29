'use client';

import { useActionState, useState } from 'react';
import { useFormStatus } from 'react-dom';
import { Send } from 'lucide-react';
import { Button, Input } from '@/shared/ui';
import type { AuthState } from '@/shared/lib/auth';
import styles from './auth-form.module.scss';

type Action = (state: AuthState, data: FormData) => Promise<AuthState>;

function SwitchAccountButton({ disabled }: { disabled: boolean }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant="outline" className="w-full" disabled={disabled || pending}>
      {pending ? 'Выходим…' : 'Сменить аккаунт'}
    </Button>
  );
}

export function AuthForm({
  mode,
  action,
  google,
  telegram,
  configured,
  invited = false,
  switchAccount,
}: {
  mode: 'login' | 'register' | 'reset' | 'update' | 'onboarding';
  action: Action;
  google?: Action;
  telegram?: Action;
  configured: boolean;
  invited?: boolean;
  switchAccount?: () => Promise<void>;
}) {
  const [missingName, setMissingName] = useState(false);
  const [state, dispatch, pending] = useActionState(action, {});
  const [googleState, googleDispatch, googlePending] = useActionState(google ?? action, {});
  const [telegramState, telegramDispatch, telegramPending] = useActionState(telegram ?? action, {});
  const email = mode === 'login' || mode === 'register' || mode === 'reset';
  const password = mode === 'login' || mode === 'register' || mode === 'update';
  return (
    <div className={styles.wrapper}>
      {google && (
        <form action={googleDispatch}>
          <Button type="submit" disabled={!configured || googlePending} className="w-full">
            {googlePending ? 'Переходим в Google…' : 'Войти через Google'}
          </Button>
          {googleState.error && (
            <p role="alert" className={styles.error}>
              {googleState.error}
            </p>
          )}
        </form>
      )}
      {telegram && (
        <form action={telegramDispatch}>
          <Button
            type="submit"
            variant="outline"
            disabled={!configured || telegramPending}
            className="w-full"
          >
            <Send aria-hidden="true" />
            {telegramPending ? 'Переходим в Telegram…' : 'Войти через Telegram'}
          </Button>
          {telegramState.error && (
            <p className={styles.error} role="alert">
              {telegramState.error}
            </p>
          )}
        </form>
      )}
      {google && !invited && (
        <p className={styles.hint}>
          Уже создавали семью через Telegram? Войдите как раньше и подключите Google в настройках.
        </p>
      )}
      {telegram && !invited && <div className={styles.divider}>или</div>}
      {!invited && (
        <form action={dispatch} className={styles.form}>
          {email && (
            <div className={styles.field}>
              <label htmlFor="email">
                {mode === 'login' ? 'Электронная почта или логин' : 'Электронная почта'}
              </label>
              <Input
                id="email"
                name="email"
                type={mode === 'login' ? 'text' : 'email'}
                autoComplete={mode === 'login' ? 'username' : 'email'}
                required
                maxLength={254}
                disabled={!configured || pending}
              />
            </div>
          )}
          {password && (
            <div className={styles.field}>
              <label htmlFor="password">{mode === 'update' ? 'Новый пароль' : 'Пароль'}</label>
              <Input
                id="password"
                name="password"
                type="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                minLength={8}
                maxLength={128}
                required
                disabled={!configured || pending}
              />
              {mode !== 'login' && <small>Не менее 8 символов.</small>}
            </div>
          )}
          {mode === 'onboarding' && (
            <div className={styles.field}>
              <label htmlFor="name">Название семьи</label>
              <Input
                id="name"
                name="name"
                autoComplete="organization"
                placeholder="Например, Ивановы"
                required
                pattern={String.raw`.*\S.*`}
                aria-invalid={missingName}
                aria-describedby={missingName ? 'name-error' : undefined}
                onInvalid={(event) => {
                  event.preventDefault();
                  setMissingName(true);
                  event.currentTarget.focus();
                }}
                onInput={(event) => setMissingName(!event.currentTarget.value.trim())}
                maxLength={100}
                disabled={!configured || pending}
              />
              {missingName && (
                <p id="name-error" className={styles.error} role="alert">
                  Введите название семьи.
                </p>
              )}
            </div>
          )}
          {state.error && (
            <p className={styles.error} role="alert">
              {state.error}
            </p>
          )}
          {state.message && (
            <p className={styles.message} role="status">
              {state.message}
            </p>
          )}
          {!configured && (
            <p className={styles.message} role="status">
              Для входа необходимо настроить подключение к Supabase.
            </p>
          )}
          <Button
            type="submit"
            variant={telegram ? 'outline' : 'default'}
            disabled={!configured || pending}
          >
            {pending
              ? 'Подождите…'
              : {
                  login: 'Войти',
                  register: 'Зарегистрироваться',
                  reset: 'Отправить письмо',
                  update: 'Сохранить пароль',
                  onboarding: 'Создать семью',
                }[mode]}
          </Button>
        </form>
      )}
      {mode === 'onboarding' && configured && switchAccount && (
        <form action={switchAccount}>
          <SwitchAccountButton disabled={pending} />
        </form>
      )}
    </div>
  );
}
