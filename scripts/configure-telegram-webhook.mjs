import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const {
  NEXT_PUBLIC_APP_URL: appUrl,
  TELEGRAM_BOT_TOKEN: token,
  TELEGRAM_WEBHOOK_SECRET: secret,
  TELEGRAM_BOT_USERNAME: username,
} = process.env;
const commands = JSON.parse(
  readFileSync(new URL('../src/server/telegram/commands.json', import.meta.url), 'utf8'),
).map(({ command, description }) => ({ command, description }));
const allowed_updates = ['message', 'callback_query'];
async function api(method, body = {}) {
  const res = await fetch('https://api.telegram.org/bot' + token + '/' + method, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(12000),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) throw new Error(method + ' ' + res.status);
  return data.result;
}
let step = 'настройки';
try {
  assert.ok(token && username && secret && /^[A-Za-z0-9_-]{1,256}$/.test(secret));
  const url = new URL('/api/telegram/webhook', appUrl);
  assert.ok(
    url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !['localhost', '127.0.0.1'].includes(url.hostname),
  );
  const me = await api('getMe');
  assert.equal(me.username.toLowerCase(), username.replace(/^@/, '').toLowerCase());
  const prior = await api('getWebhookInfo');
  assert.ok(!prior.url || prior.url === url.href, 'Webhook belongs to another deployment');
  const scopes = [{ type: 'default' }, { type: 'all_private_chats' }];
  if (!process.argv.includes('--verify')) {
    step = 'webhook';
    await api('setWebhook', {
      url: url.href,
      secret_token: secret,
      allowed_updates,
      drop_pending_updates: false,
    });
    step = 'команды';
    for (const scope of scopes) await api('setMyCommands', { commands, scope });
    step = 'кнопка меню';
    await api('setChatMenuButton', { menu_button: { type: 'commands' } });
  }
  step = 'проверка настроек';
  const current = await api('getWebhookInfo');
  assert.equal(current.url, url.href);
  assert.deepEqual(current.allowed_updates?.slice().sort(), allowed_updates.slice().sort());
  for (const scope of scopes) assert.deepEqual(await api('getMyCommands', { scope }), commands);
  assert.equal((await api('getChatMenuButton')).type, 'commands');
  console.log(
    'OK @' + me.username,
    url.origin,
    current.allowed_updates,
    commands.length + ' commands',
    current.pending_update_count + ' pending',
  );
} catch {
  console.error(
    'Не удалось настроить Telegram. Этап «' +
      step +
      '». Проверьте доступность API, имя бота, адрес и секрет webhook.',
  );
  process.exitCode = 1;
}
