import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// The fixed Docker container name prevents accidental execution against the linked cloud project.
const result = spawnSync(
  'docker',
  [
    'exec',
    '-i',
    'supabase_db_family-space',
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
    input: Buffer.concat([
      readFileSync(new URL('./verify-phase-two.sql', import.meta.url)),
      Buffer.from('\n'),
      readFileSync(new URL('./verify-shopping-security.sql', import.meta.url)),
      Buffer.from('\nbegin;\n'),
      readFileSync(new URL('./verify-finance-foundation.sql', import.meta.url)),
      Buffer.from('\n'),
      readFileSync(new URL('./verify-finance-expense.sql', import.meta.url)),
      Buffer.from('\n'),
      readFileSync(new URL('./verify-purchase-ledger.sql', import.meta.url)),
      Buffer.from('\n'),
      readFileSync(new URL('./verify-accounts.sql', import.meta.url)),
      Buffer.from('\n'),
      readFileSync(new URL('./verify-reports.sql', import.meta.url)),
      Buffer.from('\n'),
      readFileSync(new URL('./verify-budgets.sql', import.meta.url)),
      Buffer.from('\n'),
      readFileSync(new URL('./verify-debts.sql', import.meta.url)),
      Buffer.from('\n'),
      readFileSync(new URL('./verify-goals.sql', import.meta.url)),
      Buffer.from('\n'),
      readFileSync(new URL('./verify-recurring.sql', import.meta.url)),
      Buffer.from('\n'),
      readFileSync(new URL('./verify-calendar.sql', import.meta.url)),
      Buffer.from('\n'),
      readFileSync(new URL('./verify-bot-assistant.sql', import.meta.url)),
      Buffer.from('\n'),
      readFileSync(new URL('./verify-household-tasks.sql', import.meta.url)),
      Buffer.from('\n'),
      readFileSync(new URL('./verify-notes.sql', import.meta.url)),
      Buffer.from('\n'),
      readFileSync(new URL('./verify-record-files.sql', import.meta.url)),
      Buffer.from('\n'),
      readFileSync(new URL('./verify-notifications.sql', import.meta.url)),
      Buffer.from('\nrollback;\n'),
    ]),
    stdio: ['pipe', 'inherit', 'inherit'],
  },
);
if (result.error)
  console.error('Cannot start Docker: ensure Docker Desktop and local Supabase are running.');
process.exit(result.status ?? 1);
