import { dbContainer } from './local-target.mjs';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const fixture = (name) =>
  readFileSync(new URL('./verify-' + name + '.sql', import.meta.url), 'utf8');
// Target only one of the two local Docker stacks. Each group rolls back its own fixtures.
const result = spawnSync(
  'docker',
  [
    'exec',
    '-i',
    dbContainer,
    'psql',
    '-U',
    'postgres',
    '-d',
    'postgres',
    '-q',
    '-v',
    'ON_ERROR_STOP=1',
  ],
  {
    input: [
      fixture('catalog'),
      'begin;',
      fixture('release-family'),
      'rollback;',
      fixture('phase-two'),
      fixture('password-login-security'),
      fixture('shopping-security'),
      'begin;',
      fixture('finance-foundation'),
      fixture('finance-expense'),
      fixture('purchase-ledger'),
      fixture('accounts'),
      fixture('reports'),
      fixture('budgets'),
      fixture('debts'),
      fixture('goals'),
      fixture('recurring'),
      fixture('calendar'),
      fixture('bot-assistant'),
      fixture('household-tasks'),
      fixture('notes'),
      fixture('record-files'),
      fixture('finance-visibility'),
      fixture('notifications'),
      'rollback;',
    ].join('\n'),
    stdio: ['pipe', 'inherit', 'inherit'],
  },
);
if (result.error)
  console.error('Cannot start Docker: ensure Docker Desktop and local Supabase are running.');
process.exit(result.status ?? 1);
