'use client';
import { useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Button } from '@/shared/ui';
import type { Note, templates } from '@/server/modules/notes/domain/notes';
import s from './notes.module.scss';

export type Seed = (typeof templates)[keyof typeof templates];
export type Fields = { title: string; text: string; folder: string; tags: string[] };
export function Body({ text, toggle }: { text: string; toggle?: (line: number) => void }) {
  const lines = text.split('\n');
  return (
    <div className={s.body}>
      <Markdown
        skipHtml
        remarkPlugins={[remarkGfm]}
        components={{
          img: ({ alt }) => <span>{alt}</span>,
          a: ({ href, children }) =>
            href?.startsWith('https://') ? (
              <a target="_blank" rel="noopener noreferrer nofollow" href={href}>
                {children}
              </a>
            ) : (
              <span>{children}</span>
            ),
          input: () => null,
          li: ({ node, children, className }) => {
            const line = node?.position?.start.line;
            const checked = line && /^\s*(?:[-*+]|\d+[.)])\s+\[[xX]\]/.test(lines[line - 1] ?? '');
            return (
              <li>
                {className?.includes('task-list-item') && (
                  <input
                    type="checkbox"
                    checked={!!checked}
                    aria-label={'Пункт списка ' + line}
                    disabled={!toggle || !line}
                    onChange={() => line && toggle?.(line)}
                  />
                )}
                {children}
              </li>
            );
          },
          h1: ({ children }) => <h2>{children}</h2>,
          h2: ({ children }) => <h2>{children}</h2>,
          h3: ({ children }) => <h2>{children}</h2>,
          h4: ({ children }) => <h2>{children}</h2>,
          h5: ({ children }) => <h2>{children}</h2>,
          h6: ({ children }) => <h2>{children}</h2>,
        }}
      >
        {text}
      </Markdown>
    </div>
  );
}

export function Editor({
  note,
  template,
  busy,
  conflict,
  save,
  cancel,
}: {
  note: Note | null;
  template?: Seed;
  busy: boolean;
  conflict: boolean;
  save: (fields: Fields, version?: number) => void;
  cancel: () => void;
}) {
  const [original] = useState(note);
  const [text, setText] = useState(original?.body_markdown ?? template?.text ?? '');
  const [preview, setPreview] = useState(false);

  const changed = conflict || original?.version !== note?.version;
  function insert(el: HTMLTextAreaElement | null | undefined, prefix: string) {
    if (!el) return;
    const at = el.selectionStart;
    const value = (at && text[at - 1] !== '\n' ? '\n' : '') + prefix;
    if (value.length + text.length > 30000) return;
    setText(text.slice(0, at) + value + text.slice(at));
    el.focus();
    requestAnimationFrame(() => el.setSelectionRange(at + value.length, at + value.length));
  }
  return (
    <form
      className={s.panel}
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        if (!changed)
          save(
            {
              title: String(form.get('title')),
              folder: String(form.get('folder')),
              tags: String(form.get('tags'))
                .split(',')
                .map((t) => t.trim())
                .filter(Boolean),
              text,
            },
            original?.version,
          );
      }}
    >
      <h1>{original ? 'Редактирование' : (template?.label ?? 'Новая заметка')}</h1>
      <label>
        Название
        <input name="title" required maxLength={100} defaultValue={original?.title} />
      </label>
      <div className={s.row}>
        <Button type="button" variant="outline" onClick={() => setPreview(!preview)}>
          {preview ? 'Вернуться к тексту' : 'Предпросмотр'}
        </Button>
        {!preview &&
          [
            ['Заголовок', '## '],
            ['Список', '- '],
            ['Чек-лист', '- [ ] '],
          ].map(([label, prefix]) => (
            <Button
              key={label}
              type="button"
              variant="ghost"
              onClick={(e) => insert(e.currentTarget.form?.querySelector('textarea'), prefix!)}
            >
              {label}
            </Button>
          ))}
      </div>
      {preview ? (
        <Body text={text || 'Пока нет текста.'} />
      ) : (
        <label>
          Текст заметки
          <textarea
            rows={10}
            name="body"
            maxLength={30000}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Можно использовать Markdown"
          />
        </label>
      )}
      <div className={s.grid}>
        <label>
          Папка
          <input name="folder" maxLength={60} defaultValue={original?.folder ?? template?.folder} />
        </label>
        <label>
          Теги через запятую
          <input
            name="tags"
            placeholder="ужин, выходные"
            defaultValue={original?.note_tags.map((t) => t.tag).join(', ')}
          />
        </label>
      </div>
      {changed && note && (
        <section className={s.notice}>
          <h2>Версия на сервере · {note.version}</h2>
          <p>
            Черновик выше сохранён на экране. Скопируйте нужные правки перед тем, как открыть новую
            версию.
          </p>
          <strong>{note.title}</strong>
          <p>
            {note.folder} {note.note_tags.map((t) => '#' + t.tag).join(' ')}
          </p>
          <Body text={note.body_markdown} />
        </section>
      )}
      <div className={s.row}>
        <Button type="submit" disabled={busy || changed}>
          Сохранить
        </Button>
        <Button type="button" disabled={busy} variant="outline" onClick={cancel}>
          {changed ? 'Отбросить черновик и открыть новую версию' : 'Отмена'}
        </Button>
      </div>
    </form>
  );
}
