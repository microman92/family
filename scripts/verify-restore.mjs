// Keep every dump in memory. Only empty, disposable local staging is accepted as a source.
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { dbContainer, staging } from './local-target.mjs';
if (!staging) throw new Error('The restore drill requires FAMILY_STAGE18=1');
const run = (command, args, input) =>
  execFileSync('docker', ['exec', '-i', dbContainer, command, '-U', 'supabase_admin', ...args], {
    input,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
const sql = (db, text) =>
  run('psql', ['-X', '-Atq', '-v', 'ON_ERROR_STOP=1', '-d', db], text).toString().trim();
const seed = readFileSync(new URL('./benchmark-journal.sql', import.meta.url), 'utf8').split(
  'set constraints all immediate;',
)[0];
const catalog = readFileSync(new URL('./verify-catalog.sql', import.meta.url), 'utf8');
const prefix = 'drill_' + randomBytes(8).toString('hex');
const source = prefix + '_fixture',
  copy = prefix + '_restored';
const created = [];
const query = `select count(*),sum(abs(amount_signed)::numeric),count(distinct transaction_id),
md5(string_agg(id::text||account_id::text||transaction_id::text||amount_signed::text,',' order by id))
from public.ledger_postings;`;
function clone(db, name) {
  const dump = run('pg_dump', ['-Fc', '--no-publications', '--no-subscriptions', '-d', db]);
  run('createdb', ['-T', 'template0', name]);
  created.push(name);
  run('pg_restore', ['--exit-on-error', '-d', name], dump);
}
try {
  assert.equal(
    sql(
      'postgres',
      'select (select count(*) from auth.users)+(select count(*) from storage.objects)+(select count(*) from public.families);',
    ),
    '0',
  );
  clone('postgres', source);
  sql(source, seed + '\ncommit;');
  const before = sql(source, query);
  assert.match(before, /^6000\|6000000\|3000\|/);
  clone(source, copy);
  assert.equal(sql(copy, query), before);
  assert.match(sql(copy, catalog), /PASS:/);
  assert.equal(
    sql(copy, 'set role authenticated; select count(*) from public.finance_transactions;'),
    '0',
  );
  assert.equal(
    sql(
      copy,
      'select count(*) from (select transaction_id from public.ledger_postings group by 1 having sum(amount_signed)<>0) drift;',
    ),
    '0',
  );
  console.log(
    'PASS: pg_dump and pg_restore, 3000 fixture transactions, 6000 postings, checksum, grants, RLS',
  );
} catch (e) {
  console.error(
    e.stderr
      ?.toString()
      .split('\n')
      .filter((line) => line.includes('ERROR:'))
      .slice(0, 2)
      .join('\n') || 'Restore check failed: ' + e.code,
  );
  process.exitCode = 1;
} finally {
  for (const name of created.reverse()) run('dropdb', [name]);
}
