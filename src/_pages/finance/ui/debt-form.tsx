'use client';
import { useRef, useState, useTransition, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/shared/ui';
import common from './budgets.module.scss';
import styles from './debts.module.scss';

type Parts = { principal: string; interest: string; fee: string };
type Props = {
  scope: 'private' | 'family';
  scopeId: string;
  today: string;
  accounts: { id: string; name: string }[];
  purchases?: { id: string; title: string; amount: string }[];
  selected?: string;
  payment?: {
    id: string;
    version: number;
    outgoing: boolean;
    started: string;
    next: Parts;
    remaining: Parts;
  };
};
const fields = { principal: 'Основной долг', interest: 'Проценты', fee: 'Комиссия' } as const;
const empty = { principal: '', interest: '0', fee: '0' };
export function DebtForm({
  scope,
  scopeId,
  today,
  accounts,
  purchases = [],
  selected,
  payment,
}: Props) {
  const router = useRouter();
  const [kind, choose] = useState(selected ? 'purchase' : 'loan');
  const [open, toggle] = useState(!!selected);
  const [purchase, pick] = useState(selected ?? purchases[0]?.id);
  const [direction, setDirection] = useState('payable');
  const [values, setValues] = useState<Parts>(payment?.next ?? empty);
  const [error, setError] = useState('');
  const [pending, start] = useTransition();
  const [saved, setSaved] = useState(false);
  const request = useRef('');
  const linked = !payment && kind === 'purchase';
  const cash = !!payment || kind === 'loan';
  const incoming = payment ? !payment.outgoing : direction === 'payable';
  const current = linked
    ? { ...values, principal: purchases.find((p) => p.id === purchase)?.amount ?? '' }
    : values;
  const label = payment
    ? payment.outgoing
      ? 'Внести платёж'
      : 'Записать возврат'
    : 'Новый договор';
  const amount = Object.values(current).reduce(
    (sum, n) => sum + (/^\d+$/.test(n) ? BigInt(n) : 0n),
    0n,
  );
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    request.current ||= crypto.randomUUID();
    const payload = {
      ...fields,
      ...current,
      scope,
      scopeId,
      requestId: request.current,
      ...(payment
        ? { version: payment.version }
        : { kind, direction, count: Number(fields.count) }),
    };
    setError('');
    start(async () => {
      try {
        const url = '/api/v1/finance/debts' + (payment ? '/' + payment.id + '/payments' : '');
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const result = await res.json();
        if (!res.ok || !result.transaction) {
          setError(result.error ?? 'Проверьте данные договора.');
          return;
        }
        request.current = '';
        toggle(false);
        setSaved(true);
        router.refresh();
        if (selected) router.replace('/finance/debts?scope=' + scope);
      } catch {
        setError('Нет подтверждения. Проверьте журнал или повторите отправку.');
      }
    });
  }
  return (
    <div className={common.editor}>
      {!open && (
        <Button
          disabled={pending}
          onClick={() => {
            choose('loan');
            setDirection('payable');
            setValues(payment?.next ?? empty);
            setError('');
            setSaved(false);
            request.current = '';
            toggle(true);
          }}
        >
          {label}
        </Button>
      )}
      {saved && <small role="status">{payment ? 'Платёж записан.' : 'Договор добавлен.'}</small>}
      {open && (
        <form className={common.form} onSubmit={submit} aria-label={label} aria-busy={pending}>
          {!payment && (
            <>
              <label>
                Тип договора
                <select
                  value={kind}
                  onChange={(e) => {
                    choose(e.target.value);
                    if (['purchase', 'installment'].includes(e.target.value))
                      setDirection('payable');
                  }}
                >
                  <option value="loan">Заём или кредит с движением денег</option>
                  <option value="balance">Существующий долг без движения денег</option>
                  <option value="installment">Рассрочка без зачисления денег</option>
                  {purchases.length > 0 && (
                    <option value="purchase">Покупка с оплатой позже</option>
                  )}
                </select>
              </label>
              {!linked && kind !== 'installment' && (
                <label>
                  Направление
                  <select value={direction} onChange={(e) => setDirection(e.target.value)}>
                    <option value="payable">Мы должны</option>
                    <option value="receivable">Нам должны</option>
                  </select>
                </label>
              )}
              <label>
                {direction === 'payable' ? 'Кому должны' : 'Кто должен'}
                <input name="party" required maxLength={80} placeholder="Имя или организация" />
              </label>
              {linked && (
                <label>
                  Покупка
                  <select
                    required
                    name="purchase"
                    value={purchase}
                    onChange={(e) => pick(e.target.value)}
                  >
                    {purchases.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title} · {BigInt(p.amount).toLocaleString('ru-RU')} сум
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {linked && (
                <p>
                  Расход уже есть в журнале. После привязки погашайте эту покупку только по
                  договору. Отменить привязку нельзя.
                </p>
              )}
            </>
          )}
          <label>
            {payment ? 'Дата платежа' : 'Дата договора'}
            <input
              type="date"
              min={payment?.started}
              max={today}
              name="date"
              defaultValue={today}
              required
            />
          </label>
          {cash && (
            <label>
              {incoming ? 'Счёт зачисления' : 'Счёт списания'}
              <select name="account" required>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!payment && (
            <>
              <label>
                Первый взнос
                <input type="date" name="due" required />
              </label>
              <label>
                Число ежемесячных взносов
                <input name="count" type="number" min="1" max="360" defaultValue="1" required />
              </label>
              <p>
                Укажите суммы за весь срок. Каждый месяц взнос приходится на выбранное число или
                последний день короткого месяца.
              </p>
            </>
          )}
          {payment && (
            <div className={common.buttons}>
              <Button type="button" variant="outline" onClick={() => setValues(payment.next)}>
                Ближайший взнос
              </Button>
              <Button type="button" variant="outline" onClick={() => setValues(payment.remaining)}>
                Весь остаток
              </Button>
            </div>
          )}
          {(Object.keys(fields) as (keyof Parts)[]).map((key) => (
            <label key={key}>
              {fields[key]}, сум
              <input
                name={key}
                required
                inputMode="numeric"
                pattern="0|[1-9][0-9]*"
                maxLength={19}
                value={current[key]}
                readOnly={linked && key === 'principal'}
                onChange={(e) => setValues({ ...current, [key]: e.target.value })}
              />
            </label>
          ))}
          <p className={styles.amount}>
            {payment ? (incoming ? 'К получению' : 'К оплате') : 'Всего по договору'} ·{' '}
            {amount.toLocaleString('ru-RU')} сум
          </p>
          {payment && (
            <p>
              Для частичного взноса укажите фактические суммы. Неоплаченную часть оставьте на
              следующие платежи.
            </p>
          )}
          <div className={common.buttons}>
            <Button disabled={pending} type="submit">
              {pending ? 'Сохраняем…' : payment ? 'Подтвердить платёж' : 'Сохранить договор'}
            </Button>
            <Button
              disabled={pending}
              variant="outline"
              type="button"
              onClick={() => toggle(false)}
            >
              Отмена
            </Button>
          </div>
          {error && <p role="alert">{error}</p>}
        </form>
      )}
    </div>
  );
}
