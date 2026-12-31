import 'server-only';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { AccessDeniedError, requireCurrentFamilyCapability } from '@/server/access/index.server';
import { fileLimit } from '@/server/modules/notes/domain/notes';
import { area, journal, search } from './data';
import { files, normalize, cleanNotes } from './storage';

const scope = z.enum(['family', 'private']);
const base = z.strictObject({ scope, family: z.uuid() });
const current = base.extend({ id: z.uuid(), version: z.number().int().positive() });
const title = z.string().trim().min(1).max(100);
const fields = {
  title,
  text: z.string().max(30000),
  folder: z.string().trim().max(60),
  tags: z.array(z.string().trim().min(1).max(32)).max(12),
};
const create = base.extend({ ...fields, action: z.literal('create'), requestId: z.uuid() });
const change = z.discriminatedUnion('action', [
  current.extend({ ...fields, action: z.literal('edit') }),
  current.extend({ action: z.enum(['pin', 'archive', 'restore']) }),
  current.extend({ action: z.enum(['personal', 'share']), confirmed: z.literal(true) }),
  current.extend({ action: z.literal('task'), title, due: z.iso.date().nullable() }),
  current.extend({ action: z.literal('shopping'), selection: z.string().trim().min(1).max(200) }),
  current.extend({
    action: z.enum(['linkTask', 'unlinkTask', 'linkEvent', 'unlinkEvent', 'detach']),
    linked: z.uuid(),
  }),
]);
const headers = { 'Cache-Control': 'private, no-store' };
function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers });
}
function fail(e: unknown) {
  return e instanceof AccessDeniedError
    ? reply({ error: 'Заметка недоступна.' }, 403)
    : reply({ error: 'Не удалось подтвердить действие. Проверьте заметку.' }, 503);
}
function checkOrigin(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin || !URL.canParse(origin) || new URL(origin).host !== request.headers.get('host'))
    throw new AccessDeniedError();
}
function result(data: unknown, error: { code: string; message: string } | null) {
  if (error?.code === '42501') return fail(new AccessDeniedError());
  if (error?.code === 'PT409')
    return reply({ error: 'Заметка изменилась. Проверьте новую версию.' }, 409);
  if (error?.message === 'Unlink first')
    return reply({ error: 'Сначала отвяжите задачи и события.' }, 400);
  if (error || !data) return reply({ error: 'Проверьте поля и связанные записи.' }, 400);
  for (const path of ['/notes', '/tasks', '/calendar', '/shopping', '/dashboard'])
    revalidatePath(path);
  return reply({ id: data });
}
export async function read(request: Request) {
  try {
    const ctx = await requireCurrentFamilyCapability('notes.read');
    const q = Object.fromEntries(new URL(request.url).searchParams);
    const v = scope.safeParse(q.scope ?? 'family');
    if (!v.success) return reply({ error: 'Выберите пространство.' }, 400);
    if (!q.item) return reply(await search(ctx, v.data, q));
    const detail = await journal(ctx, v.data, q.item);
    return detail.note ? reply(detail) : reply({ error: 'Заметка недоступна.' }, 404);
  } catch (e) {
    return fail(e);
  }
}
export async function write(request: Request) {
  try {
    checkOrigin(request);
    const ctx = await requireCurrentFamilyCapability('notes.write');
    const parsed = (request.method === 'POST' ? create : change).safeParse(
      await request.json().catch(() => null),
    );
    if (!parsed.success)
      return reply(
        {
          error:
            'Проверьте название, дату и теги. Можно добавить до 12 тегов длиной до 32 символов.',
        },
        400,
      );
    const body = parsed.data;
    if (ctx.familyId !== body.family) throw new AccessDeniedError();
    const { data, error } = await ctx.client.rpc('note_command', { body });
    if (!error && body.action === 'detach') await cleanNotes().catch(() => undefined); // Cron retries queued deletions.
    return result(data, error);
  } catch (e) {
    return fail(e);
  }
}

export async function upload(request: Request) {
  try {
    checkOrigin(request);
    const ctx = await requireCurrentFamilyCapability('notes.write');
    const length = Number(request.headers.get('content-length'));
    if (!Number.isSafeInteger(length) || length <= 0 || length > fileLimit + 16384)
      return reply({ error: 'Размер файла не должен превышать 3 МБ.' }, 413);
    const form = await request.formData().catch(() => null);
    const meta = current
      .extend({ version: z.coerce.number().int().positive(), file: z.instanceof(File) })
      .safeParse(form && Object.fromEntries(form));
    if (!meta.success) return reply({ error: 'Выберите файл.' }, 400);
    const { file, ...body } = meta.data;
    const { family, id, col } = area(ctx, body.scope);
    if (body.family !== family) throw new AccessDeniedError();
    const { data: note, error: fetchError } = await ctx.client
      .from('notes')
      .select('id,version,note_attachments(id)')
      .eq(col, id)
      .eq('id', body.id)
      .eq('archived', false)
      .maybeSingle();
    if (fetchError || !note) throw new AccessDeniedError();
    if (note.version !== body.version)
      return reply({ error: 'Заметка изменилась. Повторите загрузку.' }, 409);
    if (note.note_attachments.length >= 8)
      return reply({ error: 'В заметке уже восемь вложений.' }, 400);
    const normalized = await normalize(file);
    if (!normalized)
      return reply(
        { error: 'Подойдёт TXT в UTF-8 или изображение JPEG, PNG, WebP до 16 Мп и 3 МБ.' },
        400,
      );
    const key = crypto.randomUUID(),
      path = body.id + '/' + key;
    const storage = files();
    const sent = await storage.upload(path, normalized.bytes, {
      contentType: normalized.contentType,
      upsert: false,
    });
    if (sent.error) throw sent.error;
    const { data, error } = await ctx.client.rpc('note_command', {
      body: { ...body, action: 'attach', file: key, name: normalized.name },
    });
    // On an ambiguous network failure let the scheduled orphan check decide.
    if (error?.code) await storage.remove([path]);
    return result(data, error);
  } catch (e) {
    return fail(e);
  }
}

export async function download(request: Request) {
  try {
    const ctx = await requireCurrentFamilyCapability('notes.read');
    const id = z.uuid().safeParse(new URL(request.url).searchParams.get('file'));
    if (!id.success) throw new AccessDeniedError();
    const { data, error } = await ctx.client
      .from('note_attachments')
      .select('id,note_id,filename,mime')
      .eq('id', id.data)
      .maybeSingle();
    if (error || !data) throw new AccessDeniedError();
    const link = await files().createSignedUrl(
      data.note_id + '/' + data.id,
      60,
      new URL(request.url).searchParams.has('preview') && data.mime === 'image/webp'
        ? {}
        : {
            download: data.filename,
          },
    );
    if (!link.data) throw new Error('File unavailable');
    return new Response(null, {
      status: 302,
      headers: { ...headers, Location: link.data.signedUrl, 'Referrer-Policy': 'no-referrer' },
    });
  } catch (e) {
    return fail(e);
  }
}
