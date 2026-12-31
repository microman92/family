import 'server-only';
import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'node:crypto';
import { sendNotification } from 'web-push';
import { z } from 'zod';

export const endpoint = z
  .string()
  .max(4096)
  .refine((value) => {
    try {
      const url = new URL(value);
      return (
        url.protocol === 'https:' &&
        !url.port &&
        !url.username &&
        !url.password &&
        !url.hash &&
        /^(?:fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|(?:[a-z0-9-]+\.)*push\.apple\.com|(?:[a-z0-9-]+\.)+notify\.windows\.com)$/.test(
          url.hostname,
        )
      );
    } catch {
      return false;
    }
  });
export const subscription = z.object({
  endpoint,
  keys: z.object({
    p256dh: z.string().regex(/^[a-zA-Z0-9_-]{87}$/),
    auth: z.string().regex(/^[a-zA-Z0-9_-]{22}$/),
  }),
});
export const hashEndpoint = (v: string) => createHash('sha256').update(v).digest('hex');
function key() {
  return Buffer.from(process.env.PUSH_STORAGE_KEY ?? '', 'base64url');
}
export function vapidPublic() {
  const { VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: priv, VAPID_SUBJECT: subject } = process.env;
  return pub && priv && subject && key().length === 32 ? pub : null;
}
export function seal(data: z.infer<typeof subscription>, user: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  cipher.setAAD(Buffer.from(user));
  const bytes = Buffer.concat([cipher.update(JSON.stringify(data)), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), bytes]).toString('base64url');
}
export async function push(address: string, user: string, id: string, personal: boolean) {
  const raw = Buffer.from(address, 'base64url');
  const cipher = createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12));
  cipher.setAAD(Buffer.from(user));
  cipher.setAuthTag(raw.subarray(12, 28));
  const data = subscription.parse(
    JSON.parse(Buffer.concat([cipher.update(raw.subarray(28)), cipher.final()]).toString()),
  );
  await sendNotification(data, JSON.stringify({ id, personal }), {
    TTL: 1800,
    timeout: 6000,
    topic: id.replaceAll('-', ''),
    vapidDetails: {
      subject: process.env.VAPID_SUBJECT!,
      publicKey: process.env.VAPID_PUBLIC_KEY!,
      privateKey: process.env.VAPID_PRIVATE_KEY!,
    },
  });
}
