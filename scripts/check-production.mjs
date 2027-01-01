// A public, unauthenticated probe. Never submit an authorized cron or Telegram update.
import { setTimeout as wait } from 'node:timers/promises';
const site = 'https://family-nine-hazel.vercel.app';
const checks = [
  ['/login', 200],
  ['/manifest.webmanifest', 200],
  ['/offline.html', 200],
  ['/dashboard', 307],
  ['/api/cron/recurring', 401],
  ['/api/cron/telegram-reminders', 401, 'POST'],
  ['/api/telegram/webhook', 401, 'POST'],
];
async function check([path, status, method = 'GET']) {
  const res = await fetch(site + path, {
    method,
    redirect: 'manual',
    signal: AbortSignal.timeout(10000),
  });
  if (res.status !== status) throw new Error('HTTP ' + res.status);
  if (status === 307 && new URL(res.headers.get('location'), site).href !== site + '/login')
    throw new Error('redirect');
  if (path === '/manifest.webmanifest' && (await res.json()).display !== 'standalone')
    throw new Error('manifest');
  if (path === '/login' && !(await res.text()).includes('Войти через Google'))
    throw new Error('login');
  if (!res.bodyUsed) await res.body?.cancel();
}
await Promise.all(
  checks.map(async (args) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await check(args);
        return;
      } catch {
        if (!attempt) {
          await wait(3000);
          continue;
        }
        console.error('family.failure area=availability path=' + args[0] + ' expected=' + args[1]);
        process.exitCode = 1;
      }
    }
  }),
);
if (!process.exitCode)
  console.log('PASS: public pages, PWA, login redirect and protected handlers');
