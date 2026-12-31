import { randomBytes } from 'node:crypto';
import { readFileSync, existsSync, appendFileSync } from 'node:fs';
import { generateVAPIDKeys } from 'web-push';

const existing = ['.env', '.env.local']
  .filter(existsSync)
  .map((p) => readFileSync(p, 'utf8'))
  .join('\n');
if (
  /^\s*(VAPID_PUBLIC_KEY|VAPID_PRIVATE_KEY|VAPID_SUBJECT|PUSH_STORAGE_KEY)\s*=\s*\S+/m.test(
    existing,
  )
)
  throw new Error('Ключи уже есть. Сохраните существующую пару VAPID и ключ хранилища.');
const pair = generateVAPIDKeys();
const entries = {
  VAPID_PUBLIC_KEY: pair.publicKey,
  VAPID_PRIVATE_KEY: pair.privateKey,
  VAPID_SUBJECT: 'https://family-nine-hazel.vercel.app',
  PUSH_STORAGE_KEY: randomBytes(32).toString('base64url'),
};
if (!/^TELEGRAM_REMINDER_SECRET=[^\s]+/m.test(existing))
  entries.TELEGRAM_REMINDER_SECRET = randomBytes(32).toString('hex');
appendFileSync(
  '.env.local',
  '\n' +
    Object.entries(entries)
      .map(([k, v]) => k + '=' + v)
      .join('\n') +
    '\n',
  { mode: 0o600 },
);
console.log('Local push configuration saved. No keys printed.');
