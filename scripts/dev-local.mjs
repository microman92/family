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
      TELEGRAM_BOT_TOKEN: '',
      TELEGRAM_BOT_USERNAME: '',
      TELEGRAM_WEBHOOK_SECRET: '',
      TELEGRAM_OIDC_CLIENT_ID: '',
      TELEGRAM_OIDC_CLIENT_SECRET: '',
    },
  },
);
app.on('exit', (code) => (process.exitCode = code ?? 1));
