export type Scope = 'family' | 'private';
export type Person = { id: string; name: string; profile: boolean };
export const periods = {
  daily: 'Ежедневно',
  weekly: 'Каждую неделю',
  monthly: 'Каждый месяц',
  weekdays: 'По дням недели',
};
export const priorities = { normal: 'Обычный', high: 'Высокий', low: 'Низкий' };
export const states = {
  todo: 'К выполнению',
  in_progress: 'В работе',
  done: 'Выполнено',
  archived: 'Архив',
};
export const views = {
  active: 'Активные',
  mine: 'Мои',
  today: 'Сегодня',
  soon: 'Скоро',
  late: 'Просрочено',
  done: 'Выполнено',
  archived: 'Архив',
};
export const verbs = {
  create: 'Создана',
  edit: 'Изменена',
  check: 'Изменён чек-лист',
  start: 'Взята в работу',
  pause: 'Возвращена в список',
  complete: 'Выполнена',
  undo: 'Выполнение отменено',
  archive: 'В архиве',
  restore: 'Восстановлена',
  stop: 'Повторы остановлены',
};
export type Task = {
  id: string;
  title: string;
  description: string;
  category: string;
  state: keyof typeof states;
  priority: keyof typeof priorities;
  due_on: string | null;
  assigned_to: string | null;
  version: number;
  member_ids: string[];
  profile_ids: string[];
  note_tasks?: { notes: { id: string; title: string } | null }[];
  shopping_id: string | null;
  status: 'open' | 'done';
  series_id: string | null;
  recurrence: keyof typeof periods | null;
  series_stopped: boolean;
  task_checklist_items: { id: string; title: string; sort_order: number; done: boolean }[];
  task_history: {
    action: keyof typeof verbs;
    actor: string;
    recorded_at: string;
    version: number;
  }[];
};
export type Data = {
  scope: Scope;
  family: string;
  user: string;
  child: boolean;
  today: string;
  zone: string;
  people: Person[];
  purchases: { id: string; title: string }[];
  rows: Task[];
};
export function assignees(t: Task) {
  return Array.from(
    new Set([...t.member_ids, ...t.profile_ids, ...(t.assigned_to ? [t.assigned_to] : [])]),
  );
}
export function dateText(d: string) {
  return d.split('-').reverse().join('.');
}
export function matches(t: Task, view: keyof typeof views, user: string, today: string) {
  if (view === 'archived' || view === 'done') return t.state === view;
  if (t.state === 'done' || t.state === 'archived') return false;
  if (view === 'mine') return assignees(t).includes(user);
  if (view === 'today') return t.due_on === today;
  if (view === 'late') return !!t.due_on && t.due_on < today;
  if (view === 'soon')
    return (
      !!t.due_on && t.due_on > today && Date.parse(t.due_on) - Date.parse(today) <= 7 * 86400000
    );
  return true;
}
