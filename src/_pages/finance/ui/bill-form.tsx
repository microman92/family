'use client';
import { useRouter } from 'next/navigation';
import { useState, useTransition, useRef, type FormEvent } from 'react';
import { Button } from '@/shared/ui';
import type { Bill, Occurrence } from '@/server/recurring/index.server';
import common from './budgets.module.scss';

type Option = { id: string; name: string };
type Base = { scope: 'family' | 'private'; scopeId: string; accounts: Option[] };
const api = '/api/v1/finance/recurring';
function useCommand() {
  const router = useRouter();
  const key = useRef('');
  const [pending, start] = useTransition();
  const [error, setError] = useState('');
  const [notice, say] = useState('');
  function reset() {
    key.current = crypto.randomUUID();
    setError('');
    say('');
  }
  function send(url: string, fields: object, close: () => void) {
    if (pending) return;
    setError('');
    start(async () => {
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...fields, requestId: key.current }),
        });
        const data = await res.json();
        if (!res.ok || !data.id) {
          setError(data.error ?? 'Не удалось сохранить.');
          return;
        }
        say(
          data.delayed
            ? 'Шаблон сохранён. Даты появятся при следующем запуске планировщика.'
            : 'Сохранено.',
        );
        close();
        router.refresh();
      } catch {
        setError('Нет подтверждения. Перед повтором проверьте историю.');
      }
    });
  }
  return {
    pending,
    reset,
    send,
    feedback: (
      <>
        {error && <p role="alert">{error}</p>}
        {notice && <small role="status">{notice}</small>}
      </>
    ),
  };
}

function Account({ accounts, id }: { accounts: Option[]; id?: string }) {
  const missing = id && !accounts.some((a) => a.id === id);
  return (
    <label>
      Счёт оплаты
      <select required name="account" defaultValue={missing ? '' : (id ?? accounts[0]?.id)}>
        {missing && <option value="">Выберите доступный счёт</option>}
        {accounts.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
      </select>
    </label>
  );
}

export function BillForm({
  scope,
  scopeId,
  accounts,
  categories,
  people,
  bill,
}: Base & { categories: Option[]; people: Option[]; bill?: Bill }) {
  const [open, toggle] = useState(false);
  const initial = bill?.frequency ?? 'MONTHLY';
  const [frequency, choose] = useState(initial);
  const command = useCommand();
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.currentTarget));
    command.send(
      api,
      {
        scope,
        scopeId,
        ...data,
        rule: data.rule ?? '',
        frequency,
        amount: data.amount || null,
        end: data.end || null,
        reminder: data.reminder === '' ? null : Number(data.reminder),
        action: bill ? 'edit' : 'create',
        bill: bill?.id,
        version: bill?.version,
      },
      () => toggle(false),
    );
  }
  return (
    <div className={common.editor}>
      {!open && (
        <Button
          disabled={command.pending}
          variant={bill ? 'outline' : 'default'}
          onClick={() => {
            command.reset();
            choose(initial);
            toggle(true);
          }}
        >
          {bill ? 'Изменить шаблон' : 'Новый платёж'}
        </Button>
      )}
      {open && (
        <form className={common.form} onSubmit={save} aria-busy={command.pending}>
          <label>
            Название платежа
            <input
              required
              name="title"
              maxLength={80}
              placeholder="Например, интернет"
              defaultValue={bill?.title}
            />
          </label>
          <label>
            Плановая сумма, сум
            <input
              name="amount"
              inputMode="numeric"
              pattern="[1-9][0-9]*"
              maxLength={19}
              placeholder="Для переменной оставьте пустым"
              defaultValue={bill?.amount ?? ''}
            />
          </label>
          <label>
            Категория расхода
            <select required name="category" defaultValue={bill?.category ?? 'utilities'}>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <Account accounts={accounts} id={bill?.account} />
          <label>
            Ответственный
            <select required name="responsible" defaultValue={bill?.responsible ?? people[0]?.id}>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Первый срок
            <input
              required
              name="start"
              type="date"
              min="2000-01-01"
              max="2199-12-31"
              defaultValue={bill?.start}
            />
          </label>
          <label>
            Повтор
            <select value={frequency} onChange={(e) => choose(e.target.value)}>
              <option value="DAILY">Каждый день</option>
              <option value="WEEKLY">Каждую неделю</option>
              <option value="MONTHLY">Каждый месяц</option>
              <option value="YEARLY">Каждый год</option>
              <option value="CUSTOM">Своё правило RRULE</option>
            </select>
          </label>
          {frequency === 'CUSTOM' && (
            <label>
              Правило RRULE
              <input
                name="rule"
                required
                maxLength={250}
                placeholder="FREQ=WEEKLY;BYDAY=MO,FR"
                defaultValue={bill?.rule}
              />
            </label>
          )}
          <label>
            Последняя дата (необязательно)
            <input name="end" type="date" max="2199-12-31" defaultValue={bill?.end ?? ''} />
          </label>
          <label>
            Дополнительно напомнить о платеже
            <select name="reminder" defaultValue={bill ? (bill.reminder ?? '') : 1}>
              <option value="">Только по правилам центра уведомлений</option>
              {bill?.reminder === 0 && <option value="0">В день платежа</option>}
              <option value="1">За день</option>
              <option value="3">За 3 дня</option>
              <option value="7">За неделю</option>
            </select>
          </label>
          <p>
            {bill
              ? 'Изменятся только будущие сроки без платежей и ручных правок.'
              : 'Расписание не списывает деньги. Каждую оплату вы подтверждаете отдельно.'}
          </p>
          <div className={common.buttons}>
            <Button disabled={command.pending} type="submit">
              Сохранить шаблон
            </Button>
            <Button
              variant="outline"
              disabled={command.pending}
              type="button"
              onClick={() => {
                toggle(false);
                command.reset();
              }}
            >
              Отмена
            </Button>
          </div>
          {command.feedback}
        </form>
      )}
      {!open && command.feedback}
    </div>
  );
}

const labels = {
  pay: 'Оплачено',
  partial: 'Частично',
  change: 'Перенести или изменить',
  skip: 'Пропустить',
};
export function BillActions({ scope, scopeId, accounts, item }: Base & { item: Occurrence }) {
  const [action, select] = useState<keyof typeof labels | null>(null);
  const command = useCommand();
  const paying = action === 'pay' || action === 'partial';
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fields = Object.fromEntries(new FormData(e.currentTarget));
    const url = paying ? api + '/' + item.bill_id + '/occurrences/' + item.id + '/pay' : api;
    command.send(
      url,
      {
        scope,
        scopeId,
        action,
        version: item.version,
        ...fields,
        ...(!paying ? { bill: item.bill_id, occurrence: item.id } : {}),
        ...(action === 'change' ? { amount: fields.amount || null } : {}),
      },
      () => select(null),
    );
  }
  return (
    <div className={common.editor}>
      {!action &&
        (Object.keys(labels) as (keyof typeof labels)[]).map((k) => (
          <Button
            key={k}
            disabled={command.pending}
            variant={k === 'pay' ? 'default' : k === 'partial' ? 'outline' : 'ghost'}
            onClick={() => {
              command.reset();
              select(k);
            }}
          >
            {labels[k]}
          </Button>
        ))}
      {action && (
        <form className={common.form} onSubmit={save} aria-busy={command.pending}>
          {paying && (
            <>
              <Account accounts={accounts} id={item.account} />
              <label>
                Фактическая сумма, сум
                <input
                  name="amount"
                  required
                  inputMode="numeric"
                  pattern="[1-9][0-9]*"
                  maxLength={19}
                  defaultValue={
                    action === 'pay' && item.amount
                      ? (BigInt(item.amount) - BigInt(item.paid)).toString()
                      : ''
                  }
                />
              </label>
              <p>
                {action === 'pay'
                  ? 'Укажите только новый платёж. Он закроет этот срок, даже если сумма отличается от плана.'
                  : 'Запишем только эту часть. Срок останется открытым.'}
              </p>
            </>
          )}
          {action === 'change' && (
            <>
              <label>
                Срок платежа
                <input name="due" required type="date" defaultValue={item.due} min={item.due} />
              </label>
              <label>
                Сумма за весь период, сум
                <input
                  name="amount"
                  inputMode="numeric"
                  pattern="[1-9][0-9]*"
                  maxLength={19}
                  defaultValue={item.amount ?? ''}
                />
              </label>
              <p>Изменения касаются только этого срока.</p>
            </>
          )}
          {action === 'skip' && (
            <p>Пропустить этот срок? Уже внесённые суммы останутся в журнале.</p>
          )}
          <div className={common.buttons}>
            <Button type="submit" disabled={command.pending}>
              {paying
                ? 'Подтвердить оплату'
                : action === 'skip'
                  ? 'Подтвердить пропуск'
                  : 'Сохранить срок'}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={command.pending}
              onClick={() => {
                command.reset();
                select(null);
              }}
            >
              Отмена
            </Button>
          </div>
          {command.feedback}
        </form>
      )}
      {!action && command.feedback}
    </div>
  );
}
