export type Scope = 'private' | 'family';
export type Target = { id: string; title: string };
export type NoteSummary = Target & {
  folder: string;
  body_markdown: string;
  pinned: boolean;
  version: number;
  archived: boolean;
  updated_at: string;
  note_tags: { tag: string }[];
};
export type Note = NoteSummary & {
  created_by: string;
  note_tasks: { task_id: string }[];
  note_attachments: { id: string; filename: string; mime: string; bytes: number }[];
  note_activity: { version: number; action: string; at: string }[];
};
export type Query = {
  scope?: string;
  item?: string;
  archive?: string;
  q?: string;
  tag?: string;
  folder?: string;
  page?: string;
  create?: string;
};
export const templates = {
  recipe: {
    label: 'Рецепт',
    text: '## Ингредиенты\n\n- [ ] \n- [ ] \n\n## Приготовление\n\n1. \n2. ',
    folder: 'Рецепты',
  },
  guide: {
    label: 'Домашняя инструкция',
    text: '## Что понадобится\n\n- \n\n## Порядок действий\n\n1. \n2. \n\n**Важно** ',
    folder: 'Дом',
  },
  ideas: {
    label: 'Идеи',
    text: '## Идеи\n\n- [ ] \n- [ ] \n\n## Следующий шаг\n\n',
    folder: 'Идеи',
  },
};
export type Journal = {
  scope: Scope;
  family: string;
  user: string;
  tasks: Target[];
  events: (Target & { note_id: string | null; start_day: string })[];
  note: Note | null;
};
export const fileLimit = 3 * 1024 * 1024;
export const bucket = 'note-files';
