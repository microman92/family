import 'server-only';
import { createClient } from '@supabase/supabase-js';
import sharp from 'sharp';
import { bucket, fileLimit } from '@/server/modules/notes/domain/notes';

function admin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL,
    key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error('Storage configuration missing');
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
export function files(name: string = bucket) {
  return admin().storage.from(name);
}
export async function cleanNotes() {
  const client = admin();
  const { data, error } = await client.rpc('note_cleanup', { removed: [] });
  if (error) throw new Error('Cleanup queue unavailable');
  if (!data?.length) return;
  const deleted = await client.storage.from(bucket).remove(data);
  if (deleted.error) throw new Error('Storage cleanup failed');
  const ack = await client.rpc('note_cleanup', { removed: data });
  if (ack.error) throw new Error('Cleanup acknowledgement failed');
}

export async function normalize(file: File) {
  if (!file.size || file.size > fileLimit) return null;
  const base =
    file.name
      .replace(/\.[^.]+$/, '')
      .replace(/[^\p{L}\p{N} _-]/gu, '')
      .trim()
      .slice(0, 100) || 'file';
  const input = Buffer.from(await file.arrayBuffer());
  try {
    if (file.type === 'text/plain' && /\.txt$/i.test(file.name)) {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(input);
      if (!text.trim() || text.includes('\0')) return null;
      return { bytes: input, name: base + '.txt', contentType: 'text/plain' };
    }
    if (!['image/jpeg', 'image/webp', 'image/png'].includes(file.type)) return null;
    const image = sharp(input, { limitInputPixels: 16000000, failOn: 'warning' });
    const { format } = await image.metadata();
    if (file.type !== 'image/' + format) return null;
    const bytes = await image
      .rotate()
      .resize({ width: 1920, height: 1920, fit: 'inside', withoutEnlargement: true })
      .webp()
      .toBuffer();
    return bytes.length <= fileLimit
      ? { bytes, name: base + '.webp', contentType: 'image/webp' }
      : null;
  } catch {
    return null;
  }
}

export async function cleanRecords(b: 'shopping-photos' | 'record-documents') {
  const client = admin();
  const { data, error } = await client.rpc('cleanup_records', { b, removed: [] });
  if (error) throw error;
  if (!data?.length) return;
  const deleted = await client.storage.from(b).remove(data);
  if (deleted.error) throw deleted.error;
  const ack = await client.rpc('cleanup_records', { b, removed: data });
  if (ack.error) throw ack.error;
}
