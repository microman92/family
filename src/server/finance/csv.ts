import type { JournalEntry } from './queries';
import { operationNames, sourceNames } from './filters';

export function csvText(value: string | null) {
  const text = value ?? '';
  // Quoting alone doesn't disable formulas in spreadsheets.
  const prefix = /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/u.test(text) ? "'" : '';
  return '"' + prefix + text.replaceAll('"', '""') + '"';
}
export function journalCsv(entries: JournalEntry[], authors: Map<string, string>) {
  const header =
    'ID,Дата UTC,Тип,Описание,Категория,Счёт,Куда,Источник,ID источника,Автор,Причина,Комментарии,Сумма UZS,Доход UZS,Расход UZS,Изменение остатка UZS';
  const rows = entries.map((e) => {
    const fields = [
      e.id,
      new Date(e.occurred_at).toISOString(),
      e.adjustment === 'refund' ? 'Возврат' : operationNames[e.type],
      e.description,
      e.category_name,
      e.account,
      e.destination_name,
      sourceNames[e.source],
      e.source_id,
      authors.get(e.actor_user_id) ?? 'Бывший участник',
      e.reason,
      e.comments.map((n) => n.body).join('\n'),
    ];
    return [...fields.map(csvText), e.amount, e.income, e.expense, e.cash_flow].join(',');
  });
  return '\uFEFF' + [header, ...rows, ''].join('\r\n');
}
