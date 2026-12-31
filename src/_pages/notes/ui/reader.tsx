'use client';
import Link from 'next/link';
import { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Archive, Pin, ShoppingBasket, Paperclip } from 'lucide-react';
import { Button } from '@/shared/ui';
import { fileLimit, type Journal } from '@/server/modules/notes/domain/notes';
import { Body, Editor, type Seed, type Fields } from './editor';
import { Related } from './related';
import s from './notes.module.scss';

const actions: Record<string, string> = {
  create: 'Создана',
  edit: 'Изменён текст или оформление',
  pin: 'Изменено закрепление',
  archive: 'Перенесена в архив',
  restore: 'Восстановлена',
  share: 'Открыта для семьи',
  personal: 'Стала личной',
  task: 'Создана задача',
  shopping: 'Добавлена покупка',
  linkTask: 'Добавлена связь с задачей',
  unlinkTask: 'Удалена связь с задачей',
  linkEvent: 'Добавлена связь с событием',
  unlinkEvent: 'Удалена связь с событием',
  attach: 'Добавлен файл',
  detach: 'Удалён файл',
};
const endpoint = '/api/v1/files/upload-intent';
export function Reader({ data, template }: { data: Journal; template?: Seed }) {
  const { scope, family, note: n } = data;
  const base = '/notes?scope=' + scope;
  const router = useRouter();
  const [edit, setEdit] = useState(!n);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [selection, setSelection] = useState('');
  const [conflict, setConflict] = useState(false);
  const [busy, start] = useTransition();
  const requestId = useRef('');
  const article = useRef<HTMLElement>(null);

  function send(action: string, values: Record<string, unknown> = {}, file?: File) {
    if (busy) return;
    setNotice('');
    setError('');
    start(async () => {
      try {
        const target = n ? { id: n.id, version: n.version } : { requestId: requestId.current };
        const body = { family, scope, ...target, ...values };
        const form = new FormData();
        if (file) {
          for (const [k, v] of Object.entries(body)) form.append(k, String(v));
          form.append('file', file);
        }
        const response = await fetch(
          file ? endpoint : '/api/v1/notes',
          file
            ? { method: 'POST', body: form }
            : {
                method: n ? 'PATCH' : 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ...body, action }),
              },
        );
        const result = await response.json();
        if (!response.ok) {
          setError(result.error || 'Не удалось сохранить изменения.');
          if (response.status === 409) {
            setConflict(edit);
            router.refresh();
          }
          return;
        }
        setSelection('');
        setConfirm(false);
        setConflict(false);
        if (action === 'create' || action === 'share' || action === 'personal') {
          const next = action === 'share' ? 'family' : action === 'personal' ? 'private' : scope;
          router.replace('/notes?scope=' + next + '&item=' + result.id);
          return;
        }
        setEdit(false);
        setNotice(
          action === 'shopping'
            ? 'Добавлено в покупки.'
            : action === 'task'
              ? 'Задача создана.'
              : 'Изменения сохранены.',
        );
        router.refresh();
      } catch {
        setError('Не получен ответ. Проверьте соединение и обновите список.');
      }
    });
  }
  function save(fields: Fields, version?: number) {
    if (!n) requestId.current ||= crypto.randomUUID();
    send(n ? 'edit' : 'create', n ? { ...fields, version } : fields);
  }
  function toggle(line: number) {
    if (!n || busy) return;
    const lines = n.body_markdown.split('\n');
    const before = lines[line - 1];
    if (!before) return;
    const after = before.replace(
      /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])\]/,
      (_, lead, mark) => lead + (mark === ' ' ? 'x' : ' ') + ']',
    );
    if (before === after) return;
    lines[line - 1] = after;
    save(
      {
        title: n.title,
        folder: n.folder,
        tags: n.note_tags.map((t) => t.tag),
        text: lines.join('\n'),
      },
      n.version,
    );
  }
  function select() {
    const range = window.getSelection();
    if (
      !range?.rangeCount ||
      !article.current?.contains(range.getRangeAt(0).commonAncestorContainer)
    )
      return;
    setSelection(range.toString().trim());
  }
  const status = (
    <div aria-live="polite">
      {error ? (
        <p role="alert" className={s.notice}>
          {error}
        </p>
      ) : busy ? (
        'Сохраняем…'
      ) : (
        notice
      )}
    </div>
  );
  if (edit || !n)
    return (
      <>
        {status}
        <Editor
          note={n}
          template={template}
          busy={busy}
          conflict={conflict}
          save={save}
          cancel={() => {
            if (!n) router.replace(base);
            else {
              setEdit(false);
              setConflict(false);
              setError('');
            }
          }}
        />
      </>
    );
  const valid =
    selection.length > 0 && selection.length <= 200 && n.body_markdown.includes(selection);
  return (
    <>
      {status}
      <div className={s.layout}>
        <section className={s.panel}>
          <div className={s.bar}>
            <span>
              {[
                n.archived ? 'Архив' : '',
                n.pinned ? 'Закреплено' : '',
                n.folder,
                ...n.note_tags.map((t) => '#' + t.tag),
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
            <div className={s.row}>
              {!n.archived && (
                <>
                  <Button
                    disabled={busy}
                    onClick={() => {
                      setEdit(true);
                      setNotice('');
                      setError('');
                    }}
                  >
                    Изменить
                  </Button>
                  <Button variant="outline" disabled={busy} onClick={() => send('pin')}>
                    <Pin />
                    {n.pinned ? 'Открепить' : 'Закрепить'}
                  </Button>
                </>
              )}
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => send(n.archived ? 'restore' : 'archive')}
              >
                <Archive />
                {n.archived ? 'Восстановить' : 'В архив'}
              </Button>
            </div>
          </div>
          <h1>{n.title}</h1>
          <article ref={article} onPointerUp={select} onKeyUp={select} onTouchEnd={select}>
            <Body text={n.body_markdown} toggle={n.archived ? undefined : toggle} />
          </article>
          {!n.archived && n.body_markdown && (
            <div className={s.notice}>
              <p>
                {selection
                  ? valid
                    ? 'Выбрано «' + selection + '»'
                    : 'Выделите до 200 символов без разметки.'
                  : 'Выделите в тексте название одной покупки.'}
              </p>
              <div className={s.row}>
                <Button
                  variant="outline"
                  disabled={busy || !valid}
                  onClick={() => send('shopping', { selection })}
                >
                  <ShoppingBasket />
                  Добавить в покупки
                </Button>
                <Link className={s.textLink} href={'/shopping?scope=' + scope}>
                  К покупкам
                </Link>
              </div>
            </div>
          )}
          <h2>Вложения · {n.note_attachments.length}/8</h2>
          {n.note_attachments.map((a) => (
            <div className={s.bar} key={a.id}>
              <a className={s.textLink} href={endpoint + '?file=' + a.id}>
                <Paperclip size={16} aria-hidden />
                {a.filename} · {Math.ceil(a.bytes / 1024)} КБ
              </a>
              <Button
                disabled={busy}
                variant="ghost"
                onClick={() => {
                  if (window.confirm('Удалить файл «' + a.filename + '»?'))
                    send('detach', { linked: a.id });
                }}
              >
                Удалить файл
              </Button>
            </div>
          ))}
          {!n.archived && n.note_attachments.length < 8 && (
            <label>
              Прикрепить файл
              <input
                disabled={busy}
                type="file"
                accept="image/jpeg,image/webp,image/png,text/plain"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  if (file.size > fileLimit) {
                    setError('Максимальный размер файла — 3 МБ.');
                    return;
                  }
                  send('attach', {}, file);
                }}
              />
              <small>
                JPEG, PNG, WebP до 16 Мп или TXT. До 3 МБ. Изображения сохраняются в WebP.
              </small>
            </label>
          )}
        </section>
        <aside className={s.panel} aria-label="Связи и доступ">
          <Related data={data} note={n} busy={busy} send={send} />
          {!n.archived && n.created_by === data.user && (
            <>
              <h2>Доступ</h2>
              {confirm ? (
                <div className={s.notice}>
                  <p>
                    {scope === 'private'
                      ? 'Семья увидит текст, теги, вложения и историю действий. Открыть доступ?'
                      : 'Остальные участники потеряют доступ к заметке и вложениям.'}
                  </p>
                  <div className={s.row}>
                    <Button
                      disabled={busy}
                      onClick={() =>
                        send(scope === 'private' ? 'share' : 'personal', { confirmed: true })
                      }
                    >
                      Подтвердить
                    </Button>
                    <Button variant="ghost" onClick={() => setConfirm(false)}>
                      Отмена
                    </Button>
                  </div>
                </div>
              ) : (
                <Button variant="outline" disabled={busy} onClick={() => setConfirm(true)}>
                  {scope === 'private' ? 'Сделать общей' : 'Сделать личной'}
                </Button>
              )}
            </>
          )}
          <details>
            <summary>История · версия {n.version}</summary>
            {[...n.note_activity]
              .sort((a, b) => b.version - a.version)
              .map((a) => (
                <p key={a.version}>
                  {a.version}. {actions[a.action] ?? 'Изменение'} ·{' '}
                  <time dateTime={a.at}>
                    {new Date(a.at).toLocaleDateString('ru-RU', { timeZone: 'UTC' })}
                  </time>
                </p>
              ))}
          </details>
        </aside>
      </div>
    </>
  );
}
