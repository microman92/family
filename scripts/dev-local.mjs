import { randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';

// Resolve only the local Supabase stack. Never fall back to the cloud .env on failure.
if (!process.env.npm_execpath) throw new Error('Run npm run dev:local');
const status = spawnSync(
  process.execPath,
  [
    process.env.npm_execpath,
    'exec',
    '--yes',
    '--package=supabase@2.122.0',
    '--',
    'supabase',
    'status',
    '-o',
    'env',
    '--agent=no',
  ],
  { encoding: 'utf8' },
);
const local = Object.fromEntries(
  Array.from(
    status.stdout?.matchAll(/^(API_URL|ANON_KEY|SERVICE_ROLE_KEY)="([^"]+)"\r?$/gm) ?? [],
    (m) => [m[1], m[2]],
  ),
);
if (
  status.status !== 0 ||
  local.API_URL !== 'http://127.0.0.1:54321' ||
  !local.ANON_KEY ||
  !local.SERVICE_ROLE_KEY
) {
  console.error(
    'Локальная Supabase Family не запущена. Откройте Docker Desktop и выполните npx --yes supabase@2.122.0 start.',
  );
  process.exit(1);
}
const reminderKey = randomBytes(32).toString('hex');
const app = spawn(
  process.execPath,
  ['node_modules/next/dist/bin/next', 'dev', '--hostname', '127.0.0.1', '--port', '3000'],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      NEXT_PUBLIC_APP_URL: 'http://127.0.0.1:3000',
      NEXT_PUBLIC_SUPABASE_URL: local.API_URL,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: local.ANON_KEY,
      SUPABASE_SECRET_KEY: local.SERVICE_ROLE_KEY,
      TELEGRAM_REMINDER_SECRET: reminderKey,
      TELEGRAM_BOT_TOKEN: '',
      TELEGRAM_BOT_USERNAME: '',
      TELEGRAM_WEBHOOK_SECRET: '',
      TELEGRAM_OIDC_CLIENT_ID: '',
      TELEGRAM_OIDC_CLIENT_SECRET: '',
    },
  },
);
// This ephemeral key works only in the child process using the local Supabase stack.
async function tick() {
  if (app.exitCode !== null) return;
  try {
    const result = await fetch('http://127.0.0.1:3000/api/cron/telegram-reminders', {
      method: 'POST',
      redirect: 'error',
      headers: { authorization: 'Bearer ' + reminderKey },
      signal: AbortSignal.timeout(20000),
    });
    if (!result.ok) throw new Error();
  } catch {
    if (app.exitCode === null)
      console.warn('Локальный планировщик недоступен. Следующая проверка через минуту.');
  }
}
const initial = setTimeout(tick, 10000);
const timer = setInterval(tick, 60000);
app.on('exit', (code) => {
  clearTimeout(initial);
  clearInterval(timer);
  process.exitCode = code ?? 1;
});
