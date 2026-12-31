import 'server-only';
import { z } from 'zod';
import { requireCurrentFamilyCapability } from '@/server/access/index.server';
import type { Journal, NoteSummary, Note, Query, Scope } from '@/server/modules/notes/domain/notes';

type Ctx = Awaited<ReturnType<typeof requireCurrentFamilyCapability>>;
const fields = 'id,title,body_markdown,pinned,folder,updated_at,archived,version,note_tags(tag)';
export function area(ctx: Ctx, scope: Scope) {
  return {
    family: ctx.familyId,
    user: ctx.user.id,
    scope,
    col: scope === 'private' ? 'owner_user_id' : 'family_id',
    id: scope === 'private' ? ctx.user.id : ctx.familyId,
  };
}
export async function journal(ctx: Ctx, scope: Scope, item?: string): Promise<Journal> {
  const { id, col, family, user } = area(ctx, scope);
  const empty = { scope, family, user, events: [], tasks: [], note: null };
  if (!item || !z.uuid().safeParse(item).success) return empty;
  const { data: note, error } = await ctx.client
    .from('notes')
    .select(
      'id,title,body_markdown,pinned,folder,updated_at,archived,version,created_by,note_tags(tag),note_tasks(task_id),note_attachments(id,filename,mime,bytes),note_activity(version,action,at)',
    )
    .eq(col, id)
    .eq('id', item)
    .maybeSingle();
  if (error) throw new Error('Note unavailable');
  if (!note) return empty;
  const [tasks, events] = await Promise.all([
    ctx.client
      .from('tasks')
      .select('id,title,due_on,archived')
      .eq(col, id)
      .order('due_on')
      .order('id'),
    ctx.client
      .from('calendar_events')
      .select('id,title,note_id,start_day')
      .eq(col, id)
      .order('start_day')
      .order('id'),
  ]);
  if (tasks.error || events.error) throw new Error('Related items unavailable');
  const tasksList = tasks.data
    .filter((t) => !t.archived || note.note_tasks.some((l) => l.task_id === t.id))
    .map((t) => ({
      id: t.id,
      title: t.title + (t.due_on ? ' · ' + t.due_on.split('-').reverse().join('.') : ''),
    }));
  return {
    scope,
    family,
    user,
    tasks: tasksList,
    events: events.data.filter((e) => !e.note_id || e.note_id === item),
    note: note as Note,
  };
}
export async function search(ctx: Ctx, scope: Scope, q: Query) {
  const { id, col } = area(ctx, scope);
  const archive = q.archive === '1';
  const page = Math.max(1, Math.min(10000, Number.parseInt(q.page || '1', 10) || 1));
  const args = {
    fam: ctx.familyId,
    personal: scope === 'private',
    archived_only: archive,
    exact_tag: q.tag || null,
    term: (q.q ?? '').trim().slice(0, 150),
  };
  let query = ctx.client.rpc('find_notes', args).select(fields);
  if (q.folder) query = query.eq('folder', q.folder);
  const [list, nav] = await Promise.all([
    query
      .order('pinned', { ascending: false })
      .order('updated_at', { ascending: false })
      .order('id')
      .range((page - 1) * 24, page * 24),
    ctx.client.from('notes').select('folder,note_tags(tag)').eq(col, id).eq('archived', archive),
  ]);
  if (list.error || nav.error) throw new Error('Note list unavailable');
  const rows = list.data as unknown as NoteSummary[];
  return {
    rows: rows.slice(0, 24),
    more: rows.length > 24,
    page,
    folders: [...new Set(nav.data.map((n) => n.folder).filter(Boolean))].sort(),
    tags: [...new Set(nav.data.flatMap((n) => n.note_tags.map((t) => t.tag)))].sort(),
  };
}
