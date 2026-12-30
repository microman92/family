'use client';
import { useState, useTransition, useRef, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Plus } from 'lucide-react';
import { Button } from '@/shared/ui';
import common from './budgets.module.scss';

type Goal = {
  id: string;
  version: number;
  name: string;
  icon: string;
  target: string;
  due: string | null;
  responsible_id: string;
  saved: string;
  remaining: string;
  account_id: string;
};
type Props = {
  scope: 'family' | 'private';
  scopeId: string;
  userId: string;
  goal?: Goal;
  people: { id: string; name: string }[];
  accounts: { id: string; name: string; balance: string }[];
};
const actions = {
  create: 'Новая цель',
  edit: 'Изменить',
  contribute: 'Пополнить',
  withdraw: 'Снять',
  complete: 'Завершить',
  archive: 'В архив',
};
type Mode = keyof typeof actions;
const confirmation = {
  create: 'Создать цель',
  edit: 'Сохранить изменения',
  contribute: 'Перевести в цель',
  withdraw: 'Подтвердить снятие',
  complete: 'Завершить цель',
  archive: 'Архивировать цель',
};
const icons = {
  target: 'Мишень',
  home: 'Дом',
  trip: 'Путешествие',
  car: 'Автомобиль',
  study: 'Учёба',
  gift: 'Подарок',
};

export function GoalForm({ scope, scopeId, userId, goal, people, accounts }: Props) {
  const router = useRouter();
  const [mode, select] = useState<Mode | null>(null);
  const [pending, start] = useTransition();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const request = useRef('');
  const settings = mode === 'create' || mode === 'edit';
  const transfer = mode === 'contribute' || mode === 'withdraw';
  const choices = accounts.filter((a) => a.id !== goal?.account_id);
  const modes: Mode[] = goal
    ? ['contribute', 'withdraw', 'edit', goal.remaining === '0' ? 'complete' : 'archive']
    : ['create'];
  const responsible = people.some((p) => p.id === goal?.responsible_id)
    ? goal?.responsible_id
    : userId;
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!mode || pending) return;
    const data = Object.fromEntries(new FormData(event.currentTarget));
    const base = '/api/v1/finance/goals';
    const url = transfer
      ? base + '/' + goal!.id + (mode === 'contribute' ? '/contributions' : '/withdrawals')
      : base;
    request.current ||= crypto.randomUUID();
    const payload = {
      ...data,
      scope,
      scopeId,
      requestId: request.current,
      ...(goal ? { version: goal.version } : {}),
      ...(!transfer ? { action: mode, goal: goal?.id } : {}),
      ...(settings ? { due: data.due || null } : {}),
    };
    setError('');
    start(async () => {
      try {
        const response = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const result = await response.json();
        if (!response.ok || !result.id) {
          setError(result.error ?? 'Не удалось сохранить цель.');
          return;
        }
        setNotice(
          transfer
            ? 'Перевод записан.'
            : mode === 'create'
              ? 'Цель создана.'
              : 'Изменения сохранены.',
        );
        select(null);
        router.refresh();
      } catch {
        setError('Нет подтверждения. Проверьте журнал перед повтором.');
      }
    });
  }
  return (
    <div className={common.editor}>
      {!mode &&
        modes.map((m) => (
          <Button
            key={m}
            type="button"
            variant={
              m === 'create' || m === 'contribute'
                ? 'default'
                : m === 'withdraw'
                  ? 'outline'
                  : 'ghost'
            }
            disabled={pending || (m === 'withdraw' && goal?.saved === '0')}
            onClick={() => {
              select(m);
              setError('');
              setNotice('');
              request.current = crypto.randomUUID();
            }}
          >
            {m === 'create' && <Plus aria-hidden />}
            {actions[m]}
          </Button>
        ))}
      {mode && (
        <form
          aria-label={actions[mode]}
          className={common.form}
          onSubmit={submit}
          aria-busy={pending}
        >
          {settings && (
            <>
              <label>
                Название цели
                <input
                  required
                  name="name"
                  maxLength={64}
                  defaultValue={goal?.name}
                  placeholder="Например, поездка к морю"
                />
              </label>
              <label>
                Сумма цели, сум
                <input
                  required
                  name="target"
                  inputMode="numeric"
                  maxLength={19}
                  pattern="[1-9][0-9]*"
                  defaultValue={goal?.target}
                />
              </label>
              <label>
                Желаемая дата
                <input type="date" name="due" defaultValue={goal?.due ?? ''} />
              </label>
              <label>
                Значок
                <select name="icon" defaultValue={goal?.icon ?? 'target'}>
                  {Object.entries(icons).map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              {scope === 'family' ? (
                <label>
                  Ответственный
                  <select name="responsible" defaultValue={responsible}>
                    {people.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <input type="hidden" name="responsible" value={userId} />
              )}
            </>
          )}
          {(mode === 'create' || transfer) && (
            <label>
              {mode === 'create'
                ? 'Накопительный счёт'
                : mode === 'contribute'
                  ? 'Откуда перевести'
                  : 'Куда перевести'}
              <select
                required
                name="account"
                defaultValue={mode === 'create' ? 'new' : choices[0]?.id}
              >
                {mode === 'create' && <option value="new">Создать счёт с названием цели</option>}
                {choices.map((a) => (
                  <option value={a.id} key={a.id}>
                    {a.name} · {BigInt(a.balance).toLocaleString('ru-RU')} сум
                  </option>
                ))}
              </select>
            </label>
          )}
          {mode === 'create' && (
            <p>
              {scope === 'family'
                ? 'Цель увидят взрослые участники семьи.'
                : 'Цель видна только вам.'}{' '}
              Весь остаток выбранного счёта пойдёт в зачёт цели.
            </p>
          )}
          {transfer && (
            <label>
              Сумма перевода, сум
              <input
                required
                name="amount"
                maxLength={19}
                pattern="[1-9][0-9]*"
                inputMode="numeric"
              />
            </label>
          )}
          {transfer && (
            <p>
              {mode === 'contribute'
                ? 'Деньги поступят на накопительный счёт.'
                : 'Накопленная сумма уменьшится.'}{' '}
              Перевод не изменит доходы и расходы.
            </p>
          )}
          {(mode === 'complete' || mode === 'archive') && (
            <p>
              {mode === 'complete' ? 'Завершить' : 'Архивировать'} цель «{goal?.name}»? Зафиксируем
              итог и освободим счёт для другой цели. Деньги останутся на счёте. Возобновить эту цель
              нельзя.
            </p>
          )}
          <div className={common.buttons}>
            <Button type="submit" disabled={pending}>
              {pending ? 'Сохраняем…' : confirmation[mode]}
            </Button>
            <Button type="button" variant="outline" disabled={pending} onClick={() => select(null)}>
              Отмена
            </Button>
          </div>
          {error && <p role="alert">{error}</p>}
        </form>
      )}
      {notice && <small role="status">{notice}</small>}
    </div>
  );
}
