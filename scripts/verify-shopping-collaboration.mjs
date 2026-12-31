import { dbContainer } from './local-target.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import AxeBuilder from '@axe-core/playwright';

export async function verifyShoppingCollaboration({
  browser,
  owner,
  admin,
  client,
  familyId,
  invitedUserIds,
  origin,
  checked,
  failures,
}) {
  const email = `family-shopping-${randomUUID()}@example.test`;
  const password = randomUUID();
  const { user } = checked(
    await admin.auth.admin.createUser({ email, password, email_confirm: true }),
    'Create shopping member',
  );
  invitedUserIds.push(user.id);
  for (const id of [familyId, user.id]) assert.match(id, /^[0-9a-f-]{36}$/i);
  execFileSync('docker', [
    'exec',
    dbContainer,
    'psql',
    '-U',
    'postgres',
    '-d',
    'postgres',
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    `insert into public.family_members (family_id,user_id,role) values ('${familyId}','${user.id}','member')`,
  ]);
  const me = checked(await client.auth.getUser(), 'Check shopping owner').user;
  checked(
    await client.from('shopping_items').insert([
      { title: 'Садовые перчатки', visibility: 'family', family_id: familyId },
      { title: 'Сюрприз для семьи', visibility: 'private', owner_user_id: me.id },
    ]),
    'Prepare shopping records',
  );

  const member = await browser.newPage();
  member.on('pageerror', (error) => failures.push(error.message));
  const button = (page, name) => page.getByRole('button', { name, exact: true });
  const row = (page, name) =>
    page.locator('li').filter({ has: page.getByText(name, { exact: true }) });
  async function openCategories() {
    const summary = owner.getByText('Свои категории', { exact: true });
    if (!(await summary.evaluate((el) => el.parentElement.open))) await summary.click();
  }
  try {
    await member.goto(origin + '/login');
    await member.getByLabel('Электронная почта или логин').fill(email);
    await member.getByLabel('Пароль', { exact: true }).fill(password);
    await button(member, 'Войти').click();
    await member.waitForURL('**/dashboard');
    await member.goto(origin + '/shopping?scope=private');
    await member.getByRole('heading', { name: 'Личный список' }).waitFor();
    assert.equal(await member.getByText('Сюрприз для семьи', { exact: true }).count(), 0);
    await owner.goto(origin + '/shopping?scope=private');
    await owner.getByText('Сюрприз для семьи', { exact: true }).waitFor();

    await owner.goto(origin + '/shopping?scope=family');
    await openCategories();
    const create = owner.locator('form').filter({ has: button(owner, 'Добавить категорию') });
    await create.getByLabel('Название категории').fill('Сад');
    await create.getByLabel('Значок').selectOption('home');
    await button(create, 'Добавить категорию').click();
    await button(owner, 'Сад').waitFor();
    await openCategories();
    const category = owner
      .locator('form')
      .filter({ has: owner.locator('input[name="name"][value="Сад"]') });
    await category.getByLabel('Название категории').fill('Для дачи');
    await category.getByLabel('Значок').selectOption('goal');
    await category.locator('input[type=color]').fill('#31584a');
    await button(category, 'Сохранить').click();
    await button(owner, 'Для дачи').waitFor();
    const savedCategory = checked(
      await client
        .from('shopping_categories')
        .select('id,icon,color')
        .eq('name', 'Для дачи')
        .single(),
      'Saved category',
    );
    assert.equal(savedCategory.icon, 'goal');
    assert.equal(savedCategory.color, '#31584a');

    await member.goto(origin + '/shopping?scope=family');
    await owner.setViewportSize({ width: 320, height: 800 });
    const draft = row(owner, 'Садовые перчатки');
    const other = row(member, 'Садовые перчатки');
    await draft.getByText('Редактировать', { exact: true }).click();
    await draft.locator('input[name=title]').fill('Перчатки для роз');
    await draft.locator('select[name=category]').selectOption({ label: 'Для дачи' });
    await other.getByText('Редактировать', { exact: true }).click();
    await other.locator('input[name=title]').fill('Перчатки для сада');
    await button(other, 'Сохранить').click();
    await member.getByText('Перчатки для сада', { exact: true }).waitFor();
    const response = owner.waitForResponse(
      (r) => r.url().endsWith('/api/shopping/item') && r.request().method() === 'POST',
    );
    await button(draft, 'Сохранить').click();
    assert.equal((await response).status(), 409);
    await draft.getByRole('alert').waitFor();
    assert.equal(await draft.locator('input[name=title]').inputValue(), 'Перчатки для роз');
    assert.equal(
      await owner.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
    );
    const audit = await new AxeBuilder({ page: owner })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
      .analyze();
    assert.deepEqual(
      audit.violations.map((v) => v.id),
      [],
    );
    await button(draft, 'Сохранить копию').focus();
    const copyRequest = owner.waitForRequest(
      (req) => req.url().endsWith('/api/shopping/item') && req.method() === 'POST',
    );
    await owner.keyboard.press('Enter');
    await owner.getByText('Перчатки для роз', { exact: true }).waitFor();
    await owner.getByText('Перчатки для сада', { exact: true }).waitFor();
    // Replay the same multipart payload in the signed-in tab so the browser sends its Origin.
    const submitted = await copyRequest;
    const retryStatus = await owner.evaluate(
      async ({ contentType, body }) => {
        const result = await fetch('/api/shopping/item', {
          method: 'POST',
          headers: { 'Content-Type': contentType, Accept: 'application/json' },
          body,
          redirect: 'error',
        });
        return result.status;
      },
      { contentType: await submitted.headerValue('content-type'), body: submitted.postData() },
    );
    assert.equal(retryStatus, 200);
    await member.reload();
    await member.getByText('Перчатки для роз', { exact: true }).waitFor();
    const copies = checked(
      await client.from('shopping_items').select('id,category_id').eq('title', 'Перчатки для роз'),
      'Copy count',
    );
    assert.equal(copies.length, 1);
    assert.equal(copies[0].category_id, savedCategory.id);

    await openCategories();
    const archive = owner
      .locator('form')
      .filter({ has: owner.locator(`input[value="${savedCategory.id}"]`) })
      .filter({ has: button(owner, 'В архив') });
    await button(archive, 'В архив').click();
    await button(owner, 'Для дачи').waitFor({ state: 'detached' });
    await row(owner, 'Перчатки для роз')
      .locator('small')
      .filter({ hasText: 'Для дачи (в архиве)' })
      .waitFor();
    await openCategories();
    await owner.getByText('Архив категорий (1)', { exact: true }).click();
    await button(owner, 'Восстановить категорию «Для дачи»').click();
    await button(owner, 'Для дачи').waitFor();
    assert.equal(await owner.getByText(/Для дачи .*в архиве/).count(), 0);
    const restored = checked(
      await client
        .from('shopping_categories')
        .select('id,archived_at')
        .eq('name', 'Для дачи')
        .single(),
      'Restored category',
    );
    assert.equal(restored.id, savedCategory.id);
    assert.equal(restored.archived_at, null);
    console.log(
      'PASS: two users, private list, HTTP 409, keyboard copy, 320px, axe, category archive and restore.',
    );
  } finally {
    await member.close();
  }
}
