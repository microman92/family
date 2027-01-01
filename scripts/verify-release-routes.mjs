import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { expect } from '@playwright/test';
import { dbContainer, staging } from './local-target.mjs';

const routes = readdirSync('app/(app)', { recursive: true })
  .map((name) => name.replaceAll('\\', '/'))
  .filter((name) => name.endsWith('/page.tsx'))
  .map((name) => '/' + name.slice(0, -9))
  .sort();

export async function checkRoutes(session, origin, role) {
  if (!staging) return;
  assert.equal(new URL(origin).hostname, '127.0.0.1');
  assert.ok(routes.includes('/dashboard') && routes.includes('/finance/transactions'));
  const page = await session.context().newPage();
  try {
    for (const path of routes) {
      let target = path;
      if (role === 'guest') target = '/login';
      else if (role !== 'admin' && path === '/demo') target = '/settings';
      else if (role === 'child' && (path.startsWith('/finance') || path === '/analytics'))
        target = '/dashboard';
      const response = await page.goto(origin + path);
      assert.ok(response?.ok(), role + ' ' + path);
      await expect(page).toHaveURL((url) => url.pathname === target);
      if (role === 'guest') continue;
      const main = page.locator('main').first();
      await expect(main).toBeVisible();
      await expect(main).not.toContainText(
        /Не удалось загрузить|Произошла ошибка|Application error/,
      );
      if (role === 'child' && ['/calendar', '/notes'].includes(path))
        await expect(main).toContainText('Для вашей роли');
      if (role === 'child' && path === '/shopping')
        await expect(main).toContainText('Личный список');
    }
    console.log('PASS: ' + role + ' ' + routes.length + ' protected routes');
  } finally {
    await page.close();
  }
}

export async function checkInbox(page, origin, owner, family) {
  if (!staging) return;
  for (const id of [owner, family]) assert.match(id, /^[a-f0-9-]{36}$/i);
  const sql = (input) =>
    execFileSync(
      'docker',
      ['exec', '-i', dbContainer, 'psql', '-XqAt', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'],
      { input, stdio: ['pipe', 'pipe', 'pipe'] },
    );
  sql(`begin;
    set local request.jwt.claim.sub='${owner}';
    select public.notification_center('{"family":"${family}","scope":"private","action":"rules","rules":{"event":["due"],"task":["due"],"bill":["due"],"debt":["due"]}}');
    update private.reminder_rules set changed_at=now()-interval '2 days' where user_id='${owner}';
    update public.family_members set created_at=now()-interval '2 days' where user_id='${owner}';
    insert into public.calendar_events(owner_user_id,created_by,title,event_kind,start_day,local_time,timezone,updated_at)
    values('${owner}','${owner}','Family inbox drill','meeting',(now() at time zone 'UTC')::date,(now() at time zone 'UTC')::time,'UTC',now()-interval '1 hour');
    select public.reminder_worker('{"action":"tick"}');
    select public.reminder_worker('{"action":"tick"}');
    commit;`);
  try {
    await page.goto(origin + '/notifications?scope=private');
    await expect(page.getByText('Family inbox drill', { exact: true })).toHaveCount(1);
    console.log('PASS: two worker ticks, one visible in-app reminder');
  } finally {
    sql(
      `delete from public.calendar_events where owner_user_id='${owner}' and title='Family inbox drill'`,
    );
  }
}
