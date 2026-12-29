'use client';

import { useActionState } from 'react';
import { Button, Input } from '@/shared/ui';
import type { AuthState, BotState, BotStatus } from '@/shared/lib/auth';
import styles from './connections.module.scss';

function Feedback({ state }: { state: AuthState }) {
  return state.error ? (
    <p role="alert">{state.error}</p>
  ) : state.message ? (
    <p role="status">{state.message}</p>
  ) : null;
}

export function GoogleConnection({
  linked,
  failed,
  connect,
}: {
  linked: boolean;
  failed: boolean;
  connect: () => Promise<AuthState>;
}) {
  const [state, dispatch, busy] = useActionState<AuthState, FormData>(connect, {});
  if (linked) return <p>Google подключён. Можно входить в этот профиль через Google.</p>;
  return (
    <form className={styles.connection} action={dispatch}>
      <p>Подключите Google к этому профилю, чтобы сохранить доступ к семье при следующем входе.</p>
      <Button variant="outline" disabled={busy} type="submit">
        {busy ? 'Подключаем…' : 'Подключить Google'}
      </Button>
      <Feedback
        state={
          failed && !state.error && !state.message
            ? {
                error:
                  'Не удалось подключить Google. Если этот адрес уже занят, войдите прежним способом.',
              }
            : state
        }
      />
    </form>
  );
}

export function TelegramConnection({
  status,
  action,
  invite = false,
}: {
  status: BotStatus;
  action: (previous: BotState, form: FormData) => Promise<BotState>;
  invite?: boolean;
}) {
  const [state, dispatch, busy] = useActionState<BotState, FormData>(async (previous, form) => {
    const result = await action({}, form);
    // Keep the original URL in this browser during cooldown or a retry.
    return result.pending && !result.url ? { ...result, url: previous.url } : result;
  }, {});
  if (status === 'unavailable') return <p>Подключение бота пока недоступно.</p>;
  const linked = status === 'linked' || status === 'enabled';
  const enabled = status === 'enabled';
  const pending = state.pending ?? (status === 'pending' && !state.error);
  return (
    <div className={styles.connection} aria-busy={busy}>
      {linked ? (
        <>
          <p>
            {invite
              ? 'Приглашение открыли в другом Telegram. Проверьте выбранный профиль Family или отключите текущую привязку и подключите нужный чат.'
              : enabled
                ? 'Telegram подключён. Бот сообщает о новых общих покупках других участников.'
                : 'Telegram подключён. Уведомления о новых общих покупках выключены.'}
          </p>
          <form action={dispatch} className={styles.controls}>
            {!invite && (
              <Button
                disabled={busy}
                name="intent"
                value={enabled ? 'disable' : 'enable'}
                variant="outline"
              >
                {enabled ? 'Выключить уведомления' : 'Включить уведомления'}
              </Button>
            )}
            {!invite && enabled && (
              <Button variant="outline" disabled={busy} name="intent" value="test">
                Отправить проверку
              </Button>
            )}
            <Button variant="ghost" disabled={busy} name="intent" value="disconnect">
              Отключить Telegram
            </Button>
          </form>
        </>
      ) : (
        <>
          {!pending && (
            <p>
              {invite
                ? 'Подключите Telegram, в котором получили приглашение.'
                : 'Свяжите личный чат с профилем. Уведомления о покупках можно включить отдельно.'}
            </p>
          )}
          {pending && (
            <>
              <p>Нажмите «Старт» в боте и введите код здесь. Ссылка действует 10 минут.</p>
              {state.url && (
                <Button asChild>
                  <a href={state.url} target="_blank" rel="noreferrer">
                    Открыть бота в Telegram
                  </a>
                </Button>
              )}
              <form action={dispatch} className={styles.code}>
                <label htmlFor="bot-code">Код из Telegram</label>
                <Input
                  id="bot-code"
                  name="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={8}
                  pattern="[0-9]{8}"
                  placeholder="8 цифр"
                  required
                />
                <Button disabled={busy} name="intent" value="verify">
                  Подтвердить код
                </Button>
              </form>
            </>
          )}
          <form action={dispatch}>
            <Button
              disabled={busy}
              name="intent"
              value="start"
              variant={pending ? 'ghost' : 'outline'}
            >
              {pending ? 'Создать новую ссылку' : 'Подключить Telegram'}
            </Button>
          </form>
        </>
      )}
      <Feedback state={state} />
    </div>
  );
}
