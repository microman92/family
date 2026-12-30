'use client';

import { useRef, useState, type FormEvent } from 'react';
import { ChevronDown, Check } from 'lucide-react';
import { Button } from '@/shared/ui';
import type { AuthState } from '@/shared/lib/auth';
import styles from './operation-form.module.scss';

const labels = {
  purchase: 'Куплено',
  correct: 'Исправить',
  return: 'Вернуть покупку',
  settle: 'Погасить долг',
  opening: 'Начальный остаток',
  income: 'Записать доход',
  transfer: 'Перевести',
  expense: 'Записать расход',
};
type Props = {
  operation: keyof typeof labels;
  scope: 'private' | 'family';
  scopeId: string;
  accounts: { id: string; name: string; balance: string }[];
  save: (form: FormData) => Promise<AuthState>;
  itemId?: string;
  version?: number;
  source?: string;
  unit?: string;
  quantity?: string;
  amount?: string;
  payment?: string;
  categories?: { id: string; name: string; type: string }[];
};
function localTime() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
export function OperationForm({
  operation,
  accounts,
  save,
  scope,
  scopeId,
  itemId,
  version,
  source,
  unit,
  quantity,
  amount,
  payment,
  categories = [],
}: Props) {
  const categorized = operation === 'income' || operation === 'expense';
  const manual = categorized || operation === 'transfer';
  const [from, setFrom] = useState(payment ?? accounts[0]?.id);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<AuthState>({});
  const [time, setTime] = useState('');
  const request = useRef<string | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const purchase = operation === 'purchase' || operation === 'correct';
  const fixed = operation === 'return' || operation === 'settle';
  function close() {
    setOpen(false);
    toggle.current?.focus();
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    setPending(true);
    setFeedback({});
    try {
      request.current ??= crypto.randomUUID();
      form.set('occurredAt', new Date(time).toISOString());
      form.set('operation', operation);
      form.set('scope', scope);
      form.set('scopeId', scopeId);
      form.set('requestId', request.current);
      if (itemId && version) {
        form.set('itemId', itemId);
        form.set('version', String(version));
      }
      if (source) form.set('source', source);
      const state = await save(form);
      setFeedback(state);
      if (state.message) {
        request.current = null;
        close();
      }
    } catch {
      setFeedback({ error: 'Связь прервалась. Проверьте журнал или повторите отправку.' });
    } finally {
      setPending(false);
    }
  }
  return (
    <div className={styles.wrapper}>
      <button
        ref={toggle}
        type="button"
        className={styles.toggle}
        aria-expanded={open}
        disabled={pending}
        onClick={() => {
          if (!open) {
            setFrom(payment ?? accounts[0]?.id);
            setTime(localTime());
            setFeedback({});
            request.current = null;
          }
          setOpen(!open);
        }}
      >
        {operation === 'purchase' && <Check size={16} aria-hidden />}
        {labels[operation]}
        <ChevronDown size={15} aria-hidden />
      </button>
      {open && (
        <form className={styles.form} onSubmit={submit} aria-busy={pending}>
          {categorized && (
            <>
              <label>
                {operation === 'income' ? 'Источник дохода' : 'На что потратили'}
                <input name="description" maxLength={160} required />
              </label>
              <label>
                Категория
                <select name="category" required defaultValue="">
                  <option value="" disabled>
                    Выберите категорию
                  </option>
                  {categories
                    .filter((c) => c.type === operation)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </select>
              </label>
            </>
          )}
          {purchase && (
            <label>
              Количество, {unit}
              <input
                required
                name="quantity"
                type="number"
                inputMode="decimal"
                min="0.001"
                step="0.001"
                max={operation === 'purchase' ? quantity : '999999999.999'}
                defaultValue={quantity}
              />
            </label>
          )}
          {!fixed && (
            <label>
              {purchase ? 'Сумма за всё, сум' : 'Сумма, сум'}
              <input
                required
                name="amount"
                inputMode="numeric"
                pattern="[0-9]+"
                maxLength={19}
                defaultValue={amount}
                placeholder="0"
              />
            </label>
          )}
          {operation !== 'return' && (
            <label>
              {purchase ? 'Оплата' : operation === 'transfer' ? 'Откуда' : 'Счёт'}
              <select
                name="payment"
                required
                defaultValue={payment ?? accounts[0]?.id}
                onChange={(e) => setFrom(e.target.value)}
              >
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} · {BigInt(a.balance).toLocaleString('ru-RU')} сум
                  </option>
                ))}
                {purchase && <option value="payable">Оплата позже</option>}
              </select>
            </label>
          )}
          {operation === 'transfer' && (
            <label>
              Куда
              <select
                key={from}
                name="destination"
                required
                defaultValue={accounts.length === 2 ? accounts.find((a) => a.id !== from)?.id : ''}
              >
                <option value="" disabled>
                  Выберите другой счёт
                </option>
                {accounts
                  .filter((a) => a.id !== from)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {manual && (
            <label>
              Комментарий
              <input name="comment" maxLength={500} placeholder="Необязательно" />
            </label>
          )}
          <label>
            Дата и время
            <input
              type="datetime-local"
              required
              value={time}
              onChange={(e) => setTime(e.target.value)}
            />
          </label>
          {purchase && (
            <p>
              Укажите фактическую сумму за выбранное количество. При оплате позже она попадёт в
              долг.
            </p>
          )}
          {operation === 'transfer' && (
            <p>Перевод меняет только остатки на двух счетах. В доходы и расходы он не входит.</p>
          )}
          {operation === 'opening' && (
            <p>Остаток можно задать до первой операции. В доходы он не входит.</p>
          )}
          {operation === 'return' && (
            <p>
              Отменится вся запись на {BigInt(amount!).toLocaleString('ru-RU')} сум. Деньги вернутся
              на счёт или уменьшится долг. Для частичного возврата выберите «Исправить».
            </p>
          )}
          {operation === 'settle' && (
            <p>
              Со счёта спишется {BigInt(amount!).toLocaleString('ru-RU')} сум. Расход уже учтён при
              покупке.
            </p>
          )}
          <div className={styles.actions}>
            <Button type="submit" disabled={pending}>
              {pending
                ? 'Сохраняем…'
                : operation === 'return'
                  ? 'Подтвердить возврат'
                  : operation === 'settle'
                    ? 'Подтвердить оплату'
                    : operation === 'purchase'
                      ? 'Записать покупку'
                      : 'Подтвердить'}
            </Button>
            <Button type="button" variant="ghost" disabled={pending} onClick={close}>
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
