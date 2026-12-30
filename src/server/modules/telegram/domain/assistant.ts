import { z } from 'zod';
import { Temporal } from '@js-temporal/polyfill';

export const names = {
  shopping: 'Купить',
  note: 'Заметка',
  task: 'Задача',
  payable: 'Я должен',
  receivable: 'Мне должны',
  event: 'Событие',
};
export const sections = {
  shopping: '/shopping',
  note: '/notes',
  task: '/tasks',
  event: '/calendar',
  payable: '/finance/debts',
  receivable: '/finance/debts',
};
export const kinds = z.enum(['shopping', 'note', 'task', 'payable', 'receivable', 'event']);
export type Kind = z.infer<typeof kinds>;
export const visibility = z.enum(['family', 'private']);
export type Scope = z.infer<typeof visibility>;
export const action = z
  .object({
    kind: kinds,
    scope: visibility,
    title: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .regex(/^[^\p{Cc}\p{Cf}]+$/u),
    body: z.string().trim().max(1200),
    location: z.string().trim().max(180),
    amount: z.string().regex(/^(?:[1-9]\d{0,14})?$/),
    quantity: z.string().regex(/^(?:\d{1,8}(?:\.\d{1,3})?)?$/),
    unit: z.string().trim().max(24),
    date: z.union([z.iso.date(), z.literal('')]),
    time: z.string().regex(/^(?:([01]\d|2[0-3]):[0-5]\d)?$/),
    reminder: z.union([
      z.iso.datetime({ local: true, precision: -1 }).refine((s) => !s.endsWith('Z')),
      z.literal(''),
    ]),
  })
  .strict();
export type Action = z.infer<typeof action>;
export const proposal = z
  .object({ question: z.string().trim().max(300), actions: z.array(action).max(12) })
  .strict();
export type Proposal = z.infer<typeof proposal>;
export const draft = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('manual'), kind: kinds, scope: visibility }),
  z.object({ mode: z.literal('clarify'), context: z.string().max(3800) }),
  z.object({ mode: z.literal('ready'), actions: z.array(action).min(1).max(12) }),
]);
export type Draft = z.infer<typeof draft>;
export type Zones = { mine: string; shared: string };
export const zone = (a: Scope, zones: Zones) => (a === 'family' ? zones.shared : zones.mine);
const dateText = (d: string) => d.split('-').reverse().join('.');
export function localNow(tz: string) {
  return Temporal.Now.zonedDateTimeISO(tz).toPlainDateTime().toString({ smallestUnit: 'minute' });
}
export const example: Record<Kind, string> = {
  shopping: 'Перечислите товары через запятую. Например, молоко, хлеб, яблоки.',
  note: 'Напишите текст заметки.',
  task: 'Введите задачу и дату через |. Например, Забрать посылку | 2027-04-10.',
  event: 'Введите название, дату и время через |. Например, Врач | 2027-04-10 | 15:00.',
  payable: 'Введите кому, сумму в сумах и срок через |. Например, Али | 150000 | 2027-04-10.',
  receivable:
    'Введите кто должен вам, сумму в сумах и срок через |. Например, Анна | 75000 | 2027-04-10.',
};
export function manual(kind: Kind, scope: Scope, input: string): Proposal {
  const parts = input.split('|').map((s) => s.trim());
  const debt = kind === 'payable' || kind === 'receivable';
  const items =
    kind === 'shopping'
      ? input
          .split(/[,\n]/)
          .map((s) => s.trim())
          .filter(Boolean)
      : [kind === 'note' ? input : (parts[0] ?? '')];
  if (
    (kind === 'task' && parts.length !== 2) ||
    (kind === 'event' && (parts.length < 2 || parts.length > 3)) ||
    (debt && parts.length !== 3)
  )
    throw new Error('format');
  return proposal.parse({
    question: '',
    actions: items.map((t) => ({
      kind,
      scope,
      title: kind === 'note' ? t.split('\n')[0]?.slice(0, 90) || 'Заметка' : t,
      body: kind === 'note' && t !== t.split('\n')[0]?.slice(0, 90) ? t : '',
      amount: debt ? parts[1]?.replaceAll(' ', '') : '',
      quantity: kind === 'shopping' ? '1' : '',
      unit: kind === 'shopping' ? 'шт' : '',
      location: '',
      date: debt ? parts[2] : kind === 'event' || kind === 'task' ? parts[1] : '',
      time: kind === 'event' ? (parts[2] ?? '') : '',
      reminder: '',
    })),
  });
}
export function validate(p: Proposal, zones: Zones): Draft | string {
  if (p.question) return p.question;
  if (!p.actions.length) return 'Что нужно записать?';
  const actions: Action[] = [];
  for (const item of p.actions) {
    const a = { ...item };
    const debt = a.kind === 'payable' || a.kind === 'receivable';
    const now = localNow(zone(a.scope, zones));
    if (debt && (!a.amount || a.title.length > 80))
      return 'Уточните имя и точную сумму долга в сумах.';
    if ((debt || a.kind === 'task' || a.kind === 'event') && !a.date)
      return 'На какую дату записать «' + a.title + '»?';
    if (debt && a.date < now.slice(0, 10))
      return 'Укажите сегодняшний или будущий срок возврата долга.';
    if (a.date && (a.date < '1900-01-01' || a.date > '2199-12-31')) return 'Уточните дату.';
    if (a.kind === 'shopping') {
      a.quantity = a.quantity || '1';
      a.unit = a.unit || 'шт';
      if (Number(a.quantity) <= 0) return 'Уточните количество товара.';
    }
    if (a.kind !== 'event' && a.time && !a.reminder)
      return 'В какое время напомнить о «' + a.title + '»?';
    if (
      a.reminder &&
      (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(a.reminder) ||
        a.reminder.slice(0, 10) > '2199-12-31')
    )
      return 'Укажите местное время напоминания.';
    if (a.kind === 'note' && a.date && !a.reminder)
      return 'Сохранить заметку без даты или добавить напоминание?';
    if (a.reminder && a.reminder <= now) return 'Время напоминания уже прошло. Когда напомнить?';
    if (a.reminder && a.date && a.reminder.slice(0, 10) > a.date)
      return 'Уточните время напоминания до срока события.';
    if (a.kind === 'event' && a.time && a.reminder && a.reminder > a.date + 'T' + a.time)
      return 'Во сколько напомнить до начала встречи?';
    if (!debt && a.amount) return 'Уточните, относится ли указанная сумма к долгу.';
    actions.push(a);
  }
  if (new Set(actions.map((a) => JSON.stringify(a))).size !== actions.length)
    return 'Вижу одинаковые записи. Сколько их нужно сохранить?';
  return { mode: 'ready', actions };
}
export function suggestedTime(a: Action, zones: Zones) {
  if (!a.date) return null;
  const tz = zone(a.scope, zones);
  const when = Temporal.PlainDateTime.from(a.date + 'T' + (a.time || '09:00'));
  const t = (a.time ? when.subtract({ hours: 1 }) : when).toString({ smallestUnit: 'minute' });
  return t > localNow(tz) ? t : null;
}
export function describe(a: Action, zones: Zones) {
  const tz = zone(a.scope, zones);
  const main = [
    names[a.kind] + ' · ' + (a.scope === 'private' ? 'личное' : 'семья'),
    a.title,
    a.kind === 'shopping' ? a.quantity + ' ' + a.unit : '',
    a.amount ? BigInt(a.amount).toLocaleString('ru-RU') + ' сум' : '',
    a.date ? dateText(a.date) + (a.kind === 'event' && a.time ? ' ' + a.time + ' ' + tz : '') : '',
    a.kind === 'event' ? a.location : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return [
    main,
    ['event', 'note'].includes(a.kind) ? a.body : '',
    a.reminder
      ? 'Напомнить мне в Telegram ' +
        dateText(a.reminder.slice(0, 10)) +
        ' в ' +
        a.reminder.slice(11) +
        ' · ' +
        tz
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}
