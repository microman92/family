import Link from 'next/link';
import { Pin, Plus, NotebookPen, Search, BookOpen, Lightbulb, ClipboardList } from 'lucide-react';
import { PageHeading, Button } from '@/shared/ui';
import { AccessDeniedError, requireCurrentFamilyCapability } from '@/server/access/index.server';
import { type Query, templates } from '@/server/modules/notes/domain/notes';
import { journal, search } from '@/server/notes/data';
import { Reader } from './reader';
import s from './notes.module.scss';

const icons = { recipe: BookOpen, guide: ClipboardList, ideas: Lightbulb };
export async function NotesPage({ query: q }: { query: Query }) {
  const scope = q.scope === 'private' ? 'private' : 'family';
  const base = '/notes?scope=' + scope;
  const label = scope === 'private' ? 'Личное' : 'Семья';
  let ctx;
  try {
    ctx = await requireCurrentFamilyCapability('notes.read');
  } catch (e) {
    if (e instanceof AccessDeniedError)
      return <PageHeading title="Заметки" description="Для вашей роли раздел недоступен." />;
    throw e;
  }
  const archive = q.archive === '1';
  if (q.item || q.create) {
    const data = await journal(ctx, scope, q.item);
    const template = Object.entries(templates).find(([id]) => id === q.create)?.[1];
    return (
      <div className={s.root}>
        <div className={s.row}>
          <Link className={s.textLink} href={base + (data.note?.archived ? '&archive=1' : '')}>
            ← Все заметки
          </Link>
          <span>{label}</span>
        </div>
        {q.item && !data.note ? (
          <PageHeading
            title="Заметка недоступна"
            description="Проверьте ссылку и выбранное пространство."
          />
        ) : (
          <Reader key={scope + (data.note?.id ?? q.create)} data={data} template={template} />
        )}
      </div>
    );
  }
  const { rows, tags, folders, page, more } = await search(ctx, scope, q);
  function href(values: Query) {
    const params = new URLSearchParams({ scope });
    const options = {
      archive: archive ? '1' : '',
      q: q.q,
      tag: q.tag,
      folder: q.folder,
      ...values,
    };
    for (const [k, v] of Object.entries(options)) if (v) params.set(k, v);
    return '/notes?' + params.toString();
  }
  const filtered = q.tag || q.q || q.folder;
  return (
    <div className={s.root}>
      <PageHeading
        title="Заметки"
        description={
          scope === 'family'
            ? 'Общие записи для взрослых участников семьи.'
            : 'Эти записи видны только вам.'
        }
      >
        <Button asChild>
          <Link href={base + '&create=blank'}>
            <Plus />
            Новая заметка
          </Link>
        </Button>
      </PageHeading>
      <nav aria-label="Пространство заметок" className={s.tabs}>
        <Link href="/notes?scope=family" aria-current={scope === 'family' ? 'page' : undefined}>
          Семья
        </Link>
        <Link href="/notes?scope=private" aria-current={scope === 'private' ? 'page' : undefined}>
          Личное
        </Link>
      </nav>
      {!archive && !filtered && page === 1 && (
        <div className={s.row}>
          <span>Из шаблона</span>
          {(Object.keys(templates) as (keyof typeof templates)[]).map((k) => {
            const Icon = icons[k];
            return (
              <Button key={k} asChild variant="outline">
                <Link href={base + '&create=' + k}>
                  <Icon />
                  {templates[k].label}
                </Link>
              </Button>
            );
          })}
        </div>
      )}
      <form key={href({})} role="search" className={s.row} action="/notes">
        <input type="hidden" name="scope" value={scope} />
        {archive && <input type="hidden" name="archive" value="1" />}
        <input
          type="search"
          aria-label="Поиск заметок"
          name="q"
          maxLength={150}
          placeholder="Найти по тексту или тегу"
          defaultValue={q.q}
        />
        {folders.length > 0 && (
          <select aria-label="Папка" name="folder" defaultValue={q.folder}>
            <option value="">Все папки</option>
            {folders.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        )}
        {tags.length > 0 && (
          <select aria-label="Тег" name="tag" defaultValue={q.tag}>
            <option value="">Все теги</option>
            {tags.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        )}
        <Button variant="outline">
          <Search />
          Найти
        </Button>
        {filtered && (
          <Link className={s.textLink} href={base + (archive ? '&archive=1' : '')}>
            Сбросить
          </Link>
        )}
      </form>
      <div className={s.bar}>
        <h2>{archive ? 'Архив' : filtered ? 'Результаты поиска' : 'Все заметки'}</h2>
        <Link className={s.textLink} href={archive ? base : base + '&archive=1'}>
          {archive ? 'К записям' : 'Архив'}
        </Link>
      </div>
      {!rows.length && (
        <div className={s.empty}>
          <NotebookPen aria-hidden />
          <p>
            {filtered || page > 1
              ? 'Нет подходящих заметок.'
              : archive
                ? 'В архиве пока пусто.'
                : 'Создайте первую запись или выберите шаблон выше.'}
          </p>
        </div>
      )}
      <div className={s.grid}>
        {rows.map((n) => (
          <Link key={n.id} href={base + '&item=' + n.id} className={s.entry}>
            <div className={s.row}>
              {n.pinned && (
                <span>
                  <Pin size={16} aria-hidden /> Закреплено
                </span>
              )}
              {n.folder && <span>{n.folder}</span>}
              <time dateTime={n.updated_at}>
                {new Date(n.updated_at).toLocaleDateString('ru-RU')}
              </time>
            </div>
            <h3>{n.title}</h3>
            {n.body_markdown && <p>{n.body_markdown.slice(0, 240).replace(/[#*_]/g, '')}</p>}
            {!!n.note_tags.length && (
              <div className={s.row}>
                {n.note_tags.map(({ tag }) => (
                  <span key={tag}>#{tag}</span>
                ))}
              </div>
            )}
          </Link>
        ))}
      </div>
      <div className={s.row}>
        {page > 1 && (
          <Link className={s.textLink} href={href({ page: String(page - 1) })}>
            Назад
          </Link>
        )}
        {more && (
          <Link className={s.textLink} href={href({ page: String(page + 1) })}>
            Дальше
          </Link>
        )}
      </div>
    </div>
  );
}
