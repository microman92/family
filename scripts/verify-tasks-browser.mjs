import { dbContainer } from './local-target.mjs';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import AxeBuilder from '@axe-core/playwright';

export async function verifyTasks({
  browser,
  page,
  origin,
  client,
  admin,
  ownerId,
  familyId,
  checked,
  invitedUserIds,
}) {
  const email = 'task-child-' + randomBytes(12).toString('hex') + '@example.test';
  const password = randomBytes(24).toString('hex');
  const child = checked(
    await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { name: 'Лёша', display_name: 'Лёша' },
    }),
    'Child',
  ).user.id;
  invitedUserIds.push(child);
  for (const id of [child, ownerId, familyId]) assert.match(id, /^[0-9a-f-]{36}$/);
  execFileSync(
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
      '-v',
      'ON_ERROR_STOP=1',
    ],
    {
      input: `
 insert into public.family_members(family_id,user_id,role)
 select id,'${child}','child' from public.families where id='${familyId}' and created_by='${ownerId}';
 update public.profiles set display_name='Лёша' where user_id='${child}';
 `,
    },
  );
  const product = checked(
    await client
      .from('shopping_items')
      .insert({ title: 'Грунт', visibility: 'family', family_id: familyId })
      .select('id')
      .single(),
    'Shopping item',
  );
  const btn = (name, p = page) => p.getByRole('button', { name, exact: true });
  const taskName = 'Полить цветы';
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tashkent' }).format(new Date());
  const call = async (locator, p = page) => {
    const sent = p.waitForResponse(
      (r) => r.url().endsWith('/api/v1/tasks') && r.request().method() !== 'GET',
    );
    await locator.click();
    const r = await sent;
    assert.equal(r.status(), 200, await r.text());
    await p.locator('[aria-busy=false]').first().waitFor();
    return (await r.json()).id;
  };
  page.setDefaultTimeout(11000);
  await page.setViewportSize({ width: 320, height: 820 });
  await page.goto(origin + '/tasks?scope=private');
  const title = page.getByLabel('Название задачи', { exact: true });
  await title.fill('Личная задача');
  await call(btn('Добавить'));
  await btn('Личная задача').waitFor();
  await page.getByRole('link', { name: 'Семейные', exact: true }).click();
  await page.waitForURL(/scope=family/);
  await title.fill('Без исполнителя');
  await call(btn('Добавить'));
  await btn('Без исполнителя').waitFor();
  await title.fill(taskName);
  await btn('Подробности').click();
  await page.getByLabel('Срок', { exact: true }).fill(today);
  await page.getByRole('combobox', { name: 'Повтор', exact: true }).selectOption('weekly');
  await page.getByRole('checkbox', { name: 'Лёша' }).check();
  await page.getByRole('combobox', { name: 'Связанная покупка' }).selectOption(product.id);
  await btn('Добавить пункт').click();
  await page.getByLabel('Пункт 1', { exact: true }).fill('Полить');
  await btn('Добавить пункт').click();
  await page.getByLabel('Пункт 2', { exact: true }).fill('Набрать воду');
  await btn('Пункт 2 выше').click();
  assert.equal(await page.getByLabel('Пункт 1', { exact: true }).inputValue(), 'Набрать воду');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  const audit = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
    .analyze();
  assert.deepEqual(
    audit.violations.map((v) => [v.id, v.nodes[0]?.target]),
    [],
  );
  const task = await call(btn('Добавить задачу'));
  const card = page.locator('#record-' + task);
  await card.getByRole('button', { name: taskName, exact: true }).click();
  await card.getByRole('link', { name: 'Грунт' }).waitFor();
  const matches = async () =>
    checked(
      await client.from('tasks').select('id,due_on,state').eq('title', taskName).order('due_on'),
      'Tasks',
    );
  const rows = await matches();
  assert.ok(rows.length >= 2);
  assert.equal(rows.length, new Set(rows.map((t) => t.due_on)).size);
  const calendar = await page.request.get(
    origin + '/api/v1/calendar/events?date=' + today + '&kind=task',
  );
  assert.equal((await calendar.json()).items.filter((x) => x.key === task).length, 1);
  const kid = await browser.newPage({ viewport: { width: 375, height: 815 } });
  kid.setDefaultTimeout(10000);
  await kid.goto(origin + '/login');
  await kid.getByLabel('Электронная почта или логин').fill(email);
  await kid.getByLabel('Пароль', { exact: true }).fill(password);
  await btn('Войти', kid).click();
  await kid.waitForURL('**/dashboard');
  await kid.goto(origin + '/tasks');
  const childCard = kid.locator('#record-' + task);
  await childCard.getByRole('button', { name: taskName, exact: true }).click();
  assert.equal(await btn('Без исполнителя', kid).count(), 0);
  assert.equal(await btn('Личная задача', kid).count(), 0);
  assert.equal(await btn('Изменить', kid).count(), 0);
  assert.equal(await kid.getByText('Грунт', { exact: true }).count(), 0);
  await call(kid.getByRole('checkbox', { name: 'Набрать воду' }), kid);
  await call(btn('Выполнить', kid), kid);
  const after = await matches();
  assert.equal(after[0].state, 'done');
  assert.equal(after[1].state, 'todo');
  await btn('Выполнено', kid).click();
  await childCard.getByRole('button', { name: taskName, exact: true }).click();
  await call(btn('Отменить выполнение', kid), kid);
  assert.equal((await matches())[0].state, 'todo');
  await kid.close();
  console.log(
    'PASS: task quick add, privacy, 320px, checklist order, child login, shopping, calendar, completion and undo',
  );
}
