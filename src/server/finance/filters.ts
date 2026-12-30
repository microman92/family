import { z } from 'zod';

export const sourceNames = {
  manual: 'Вручную',
  shopping: 'Покупки',
  recurring: 'Регулярные платежи',
  debt: 'Долги',
  goal: 'Цели',
};
export const operationNames = {
  income: 'Доход',
  expense: 'Расход',
  transfer: 'Перевод',
  opening: 'Начальный остаток',
  reversal: 'Отмена',
  debt: 'Долг',
};
export const sources = z.enum(['manual', 'shopping', 'recurring', 'debt', 'goal']);
export const journalFilters = z
  .object({
    q: z.string().trim().max(100).optional(),
    source: sources.optional(),
    origin: z.uuid().optional(),
    account: z.uuid().optional(),
    type: z.enum(['income', 'expense', 'transfer', 'opening', 'reversal', 'debt']).optional(),
    category: z
      .string()
      .regex(/^(?:[a-z_]{1,32}|[0-9a-f-]{36})$/)
      .optional(),
    author: z.uuid().optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
  })
  .refine((p) => !p.from || !p.to || p.from <= p.to);
export type JournalFilters = z.infer<typeof journalFilters>;
export function readFilters(params: Record<string, string | undefined>) {
  return journalFilters.safeParse(
    Object.fromEntries(Object.entries(params).filter(([, value]) => value !== '')),
  );
}
