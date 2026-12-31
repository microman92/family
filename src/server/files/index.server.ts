import { reportFailure } from '@/server/monitoring';
import 'server-only';
import { z } from 'zod';
import { AccessDeniedError, requireCurrentFamilyCapability } from '@/server/access/index.server';
import { upload as noteUpload, download as noteDownload } from '@/server/notes/index.server';
import { files, normalize, cleanRecords } from '@/server/notes/storage';
import { fileLimit } from '@/server/modules/notes/domain/notes';
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const reply = (error: string, status = 400) => Response.json({ error }, { status, headers });
const kind = z.enum(['shopping', 'task', 'transaction']);
const record = z.object({
  kind,
  scope: z.enum(['family', 'private']),
  family: z.uuid(),
  id: z.uuid(),
  version: z.coerce.number().int().positive(),
});
type Target = z.infer<typeof record>;
const buckets = {
  shopping: 'shopping-photos',
  task: 'record-documents',
  transaction: 'record-documents',
} as const;

async function authorize(t: Target) {
  const ctx = await requireCurrentFamilyCapability(
    t.kind === 'shopping' ? 'shopping.write' : t.kind === 'task' ? 'tasks.write' : 'finance.write',
  );
  if (ctx.role === 'child' || ctx.familyId !== t.family) throw new AccessDeniedError();
  const table = { shopping: 'shopping_items', task: 'tasks', transaction: 'finance_transactions' }[
    t.kind
  ];
  let q = ctx.client
    .from(table)
    .select(t.kind === 'transaction' ? 'id' : 'id,version')
    .eq('id', t.id);
  q = t.scope === 'private' ? q.eq('owner_user_id', ctx.user.id) : q.eq('family_id', t.family);
  if (t.kind === 'shopping') q = q.is('deleted_at', null);
  const { data, error } = await q.maybeSingle();
  if (error || !data) throw new AccessDeniedError();
  const row = data as unknown as { version?: number };
  return { client: ctx.client, revision: row.version ?? 1 };
}
function failed(e: unknown) {
  return e instanceof AccessDeniedError
    ? reply('Запись недоступна.', 403)
    : reply('Не удалось обработать файл. Повторите попытку.', 503);
}
export async function read(request: Request) {
  const params = new URL(request.url).searchParams;
  if (!params.has('kind')) return noteDownload(request);
  try {
    const file = params.get('file');
    if (file) {
      const k = kind.parse(params.get('kind'));
      const ctx = await requireCurrentFamilyCapability('notes.read');
      const { data } = await ctx.client
        .from('record_files')
        .select('id,filename,mime,shopping_id,transaction_id,task_id')
        .eq('id', z.uuid().parse(file))
        .maybeSingle();
      const parent = data?.[(k + '_id') as 'shopping_id' | 'transaction_id' | 'task_id'];
      if (!data || !parent) throw new AccessDeniedError();
      const preview = params.has('preview') && data.mime === 'image/webp';
      const link = await files(buckets[k]).createSignedUrl(
        parent + '/' + data.id,
        60,
        preview ? {} : { download: data.filename },
      );
      if (!link.data) return reply('Файл недоступен.', 404);
      return new Response(null, {
        status: 302,
        headers: { ...headers, Location: link.data.signedUrl, 'Referrer-Policy': 'no-referrer' },
      });
    }
    const info = record.safeParse(Object.fromEntries(params));
    if (!info.success) return reply('Проверьте запись.');
    const t = info.data;
    const { client } = await authorize(t);
    const { data, error } = await client
      .from('record_files')
      .select('id,filename,mime,bytes')
      .eq(t.kind + '_id', t.id)
      .order('created_at');
    if (error) throw error;
    return Response.json(data, { headers });
  } catch (e) {
    return failed(e);
  }
}

export async function change(request: Request) {
  if (request.method === 'POST' && !new URL(request.url).searchParams.has('kind'))
    return noteUpload(request);
  try {
    const origin = request.headers.get('origin');
    if (!origin || !URL.canParse(origin) || new URL(origin).host !== request.headers.get('host'))
      throw new AccessDeniedError();
    const length = Number(request.headers.get('content-length'));
    if (!Number.isSafeInteger(length) || length <= 0 || length > fileLimit + 16384)
      return reply('Допустимый размер — до 3 МБ.', 413);
    const detach = request.method === 'DELETE';
    const input = detach ? await request.json() : Object.fromEntries(await request.formData());
    const parsed = record.safeParse(input);
    if (!parsed.success) return reply('Проверьте запись.');
    const t = parsed.data;
    const { client, revision } = await authorize(t);
    if (revision !== t.version) return reply('Запись изменилась. Обновите страницу.', 409);
    const bucket = buckets[t.kind];
    const storage = files(bucket);
    const key = detach ? z.uuid().parse(input.file) : crypto.randomUUID();
    const path = t.id + '/' + key;
    let name;
    if (!detach) {
      const file = input.file instanceof File ? await normalize(input.file) : null;
      if (!file || (t.kind === 'shopping' && file.contentType !== 'image/webp'))
        return reply('Проверьте содержимое, формат и размер файла.');
      const uploaded = await storage.upload(path, file.bytes, {
        upsert: false,
        contentType: file.contentType,
      });
      if (uploaded.error) throw uploaded.error;
      name = file.name;
    }
    const { error } = await client.rpc('record_file', {
      body: { ...t, file: key, name, action: detach ? 'detach' : 'attach' },
    });
    if (error) {
      if (!detach && error.code) await storage.remove([path]);
      if (error.code === '42501') throw new AccessDeniedError();
      if (error.code === 'PT409') return reply('Запись изменилась. Обновите страницу.', 409);
      return reply('Не удалось сохранить изменения. Допустимо до восьми файлов.');
    }
    if (detach) await cleanRecords(bucket).catch(() => reportFailure('storage.cleanup'));
    return Response.json({ ok: true }, { headers });
  } catch (e) {
    return failed(e);
  }
}
