'use client';
import Image from 'next/image';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Paperclip } from 'lucide-react';
import s from './attachments.module.scss';

type Attachment = { id: string; filename: string; mime: string; bytes: number };
type Props = {
  kind: 'shopping' | 'task' | 'transaction' | 'note';
  scope: 'family' | 'private';
  family: string;
  id: string;
  version: number;
  initial?: Attachment[];
  archived?: boolean;
  busy?: boolean;
  onDetach?: (id: string) => void;
};
const endpoint = '/api/v1/files/upload-intent';
const failed = 'Не удалось обработать файл. Проверьте подключение и повторите попытку.';
function upload(url: string, body: FormData, progress: (value: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const req = new XMLHttpRequest();
    req.open('POST', url);
    req.responseType = 'json';
    req.timeout = 60000;
    req.upload.onprogress = (e) => {
      if (e.lengthComputable) progress(Math.round((100 * e.loaded) / e.total));
    };
    req.onload = () =>
      req.status >= 200 && req.status < 300
        ? resolve()
        : reject(new Error(req.response?.error || failed));
    req.onerror = req.ontimeout = req.onabort = () => reject(new Error(failed));
    req.send(body);
  });
}
export function Attachments({
  kind,
  family,
  scope,
  id,
  version,
  initial,
  archived,
  busy,
  onDetach,
}: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Attachment[]>([]);
  const [error, setError] = useState('');
  const [percent, setPercent] = useState<number | null>(null);
  const [pending, start] = useTransition();
  const note = kind === 'note';
  const photos = kind === 'shopping';
  const records = initial ?? items;
  const base = note ? endpoint : endpoint + '?kind=' + kind;
  const target = { family, scope, id, version: String(version), kind };
  const locked = pending || busy;
  function update(action?: File | string) {
    if (locked) return;
    setError('');
    start(async () => {
      try {
        if (typeof action === 'string') {
          const res = await fetch(base, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...target, file: action }),
          });
          if (!res.ok) throw new Error((await res.json()).error || failed);
        } else if (action) {
          if (action.size > 3 * 1024 * 1024 || !action.size)
            throw new Error('Выберите непустой файл до 3 МБ.');
          const body = new FormData();
          for (const [key, value] of Object.entries(target))
            if (!note || key !== 'kind') body.append(key, value);
          body.append('file', action);
          setPercent(0);
          await upload(base, body, setPercent);
        }
        if (note) {
          router.refresh();
          return;
        }
        const res = await fetch(endpoint + '?' + new URLSearchParams(target), {
          cache: 'no-store',
        });
        const result = await res.json();
        if (!res.ok) throw new Error(result.error || failed);
        setItems(result);
      } catch (e) {
        setError(e instanceof Error ? e.message : failed);
      } finally {
        setPercent(null);
      }
    });
  }
  const list = (
    <div className={s.list} aria-busy={locked}>
      {records.map((a) => {
        const url = base + (note ? '?' : '&') + 'file=' + a.id;
        return (
          <div key={a.id} className={s.file}>
            {a.mime === 'image/webp' && (
              <Image
                unoptimized
                alt={'Предпросмотр ' + a.filename}
                width={128}
                height={96}
                src={url + '&preview=1'}
              />
            )}
            <a href={url}>
              <Paperclip size={16} aria-hidden /> {a.filename} · {Math.ceil(a.bytes / 1024)} КБ
            </a>
            {!archived && (
              <button
                type="button"
                disabled={locked}
                onClick={() => {
                  if (window.confirm('Удалить файл «' + a.filename + '»?')) {
                    if (onDetach) onDetach(a.id);
                    else update(a.id);
                  }
                }}
              >
                Удалить файл
              </button>
            )}
          </div>
        );
      })}
      {!archived && records.length < 8 && (
        <label>
          {photos ? 'Добавить фото' : 'Прикрепить файл'} · JPEG, PNG, WebP{!photos && ', TXT'} до 3
          МБ
          <input
            type="file"
            accept={'image/jpeg,image/png,image/webp' + (photos ? '' : ',text/plain')}
            disabled={locked}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) update(file);
            }}
          />
        </label>
      )}
      {percent !== null ? (
        <progress aria-label="Загрузка файла" max={100} value={percent} />
      ) : (
        pending && <span role="status">Обновляем вложения…</span>
      )}
      {error && <span role="alert">{error}</span>}
    </div>
  );
  return note ? (
    <div className={s.wrap}>
      <h2>Вложения · {records.length}/8</h2>
      {list}
    </div>
  ) : (
    <div className={s.wrap}>
      <button
        className={s.toggle}
        type="button"
        aria-expanded={open}
        onClick={() => {
          if (!open) update();
          setOpen(!open);
        }}
      >
        {photos ? 'Фото покупки' : 'Вложения'}
      </button>
      {open && list}
    </div>
  );
}
