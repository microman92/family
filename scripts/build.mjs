import { spawnSync } from 'node:child_process';
import { verifyBrowserSecrets } from './verify-browser-secrets.mjs';

// Keep the GitHub check in the same build entry point as the deployment.
const env = { ...process.env };
if (env.GITHUB_ACTIONS === 'true') env.CRON_SECRET ||= 'family-ci-static-secret-canary';
const result = spawnSync(
  process.execPath,
  ['node_modules/next/dist/bin/next', 'build', ...process.argv.slice(2)],
  { env, stdio: 'inherit' },
);
if (result.status !== 0) process.exit(result.status ?? 1);
if (env.GITHUB_ACTIONS === 'true' || env.VERCEL_ENV === 'production')
  verifyBrowserSecrets('.next/static', env);
