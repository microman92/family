import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
const names =
  /^(?:SUPABASE_SECRET_KEY|SUPABASE_SERVICE_ROLE_KEY|SERVICE_ROLE_KEY|CRON_SECRET|PUSH_STORAGE_KEY|VAPID_PRIVATE_KEY|TELEGRAM_BOT_TOKEN|TELEGRAM_WEBHOOK_SECRET|TELEGRAM_REMINDER_SECRET|TELEGRAM_OIDC_CLIENT_SECRET|GEMINI_API_KEY|OPENAI_API_KEY)$/;
export function verifyBrowserSecrets(dir, env) {
  const values = new Set();
  for (const source of [
    env,
    ...['.env', '.env.local', '.env.production', '.env.production.local']
      .filter((p) => existsSync(p))
      .map((p) => parseEnv(readFileSync(p, 'utf8'))),
  ]) {
    for (const [key, value] of Object.entries(source)) {
      if (names.test(key) && value?.length >= 12) values.add(value);
    }
  }
  if (!values.size) throw new Error('Configure at least one private build canary');
  let checked = 0;
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const bytes = readFileSync(join(entry.parentPath, entry.name));
    checked++;
    for (const secret of values) {
      if (bytes.includes(secret))
        throw new Error(
          'Private server value found in browser assets. Block release and rotate exposed credentials.',
        );
    }
  }
  if (!checked) throw new Error('Missing static build artifacts');
  console.log(
    'PASS: no configured secret values found in ' + checked + ' static browser artifacts',
  );
}
if (process.argv.includes('--check-production')) verifyBrowserSecrets('.next/static', process.env);
