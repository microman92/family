import { checkRoutes, checkInbox } from './verify-release-routes.mjs';
import { verifyBrowserSecrets } from './verify-browser-secrets.mjs';
import { dbContainer, staging } from './local-target.mjs';
import { verifyMobile } from './verify-mobile-browser.mjs';
import { verifyAnalytics } from './verify-analytics-browser.mjs';
import { verifyNotes } from './verify-notes-browser.mjs';
import { verifyTasks } from './verify-tasks-browser.mjs';
import { verifyPurchaseBrowser } from './verify-purchase-browser.mjs';
import { verifyShoppingCollaboration } from './verify-shopping-collaboration.mjs';
import { verifyInvitations } from './verify-invitations.mjs';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { createClient } from '@supabase/supabase-js';

const api = process.env.API_URL;
if (!api || !['localhost', '127.0.0.1'].includes(new URL(api).hostname))
  throw new Error('Responsive checks require local Supabase.');
if (!process.env.ANON_KEY || !process.env.SERVICE_ROLE_KEY)
  throw new Error('Missing local Supabase credentials.');

const origin = 'http://127.0.0.1:3110';
const output = 'test-results/responsive';
mkdirSync(output, { recursive: true });
const env = {
  ...process.env,
  FAMILY_AUTH_E2E_BUILD: '1',
  GEMINI_API_KEY: '',
  OPENAI_API_KEY: '',
  PUSH_STORAGE_KEY: randomBytes(32).toString('base64url'),
  VAPID_PUBLIC_KEY: '',
  VAPID_PRIVATE_KEY: '', // Never send real browser pushes from E2E.
  CRON_SECRET: randomBytes(32).toString('hex'),
  TELEGRAM_REMINDER_SECRET: randomBytes(32).toString('hex'),
  NEXT_PUBLIC_SUPABASE_URL: api,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.ANON_KEY,
  // Only the transport to Telegram is replaced. Auth, webhook and database run locally.
  NEXT_PUBLIC_APP_URL: 'https://family-responsive.example.test',
  SUPABASE_SECRET_KEY: process.env.SERVICE_ROLE_KEY,
  TELEGRAM_BOT_USERNAME: 'family_ui_fixture_bot',
  TELEGRAM_BOT_TOKEN: 'local-ui-fixture',
  TELEGRAM_WEBHOOK_SECRET: 'local-ui-fixture',
  TELEGRAM_OIDC_CLIENT_ID: 'local-ui-fixture',
  TELEGRAM_OIDC_CLIENT_SECRET: 'local-ui-fixture',
};
const reuse = process.argv.includes('--stage-built');
if (reuse && !staging) throw new Error('Build reuse is restricted to the isolated stage');
if (!reuse) {
  const generated = ['next-env.d.ts', 'tsconfig.json'].map((path) => [path, readFileSync(path)]);
  const build = spawnSync(process.execPath, ['node_modules/next/dist/bin/next', 'build'], {
    env,
    stdio: 'inherit',
  });
  for (const [path, contents] of generated) writeFileSync(path, contents);
  if (build.status !== 0) throw new Error('Responsive test build failed');
  verifyBrowserSecrets('.next-e2e-auth/static', env);
}
if (process.argv.includes('--release')) {
  if (!staging) throw new Error('Use the isolated local stage for release checks');
  for (const args of [
    ['--finance-only'],
    ['--finance-only', '--bills-only'],
    ['--finance-only', '--goals-only'],
    ['--finance-only', '--debts-only'],
    ['--finance-only', '--calendar-only'],
    ['--notes-only'],
    ['--tasks-only'],
    ['--analytics-only'],
    ['--mobile-only'],
    ['--shopping-only'],
    [],
  ]) {
    const check = spawnSync(process.execPath, [process.argv[1], '--stage-built', ...args], {
      stdio: 'inherit',
      env: process.env,
    });
    if (check.status !== 0) process.exit(check.status ?? 1);
  }
  process.exit(0);
}
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(api, process.env.SERVICE_ROLE_KEY, options);
const client = createClient(api, process.env.ANON_KEY, options);
const email = `family-responsive-${randomBytes(12).toString('hex')}@example.test`;
const password = randomBytes(24).toString('base64url');
const displayName = 'Александра-Екатерина '.repeat(5).slice(0, 100);
const title = 'ОченьДлинноеНазваниеБезПробелов'.repeat(7).slice(0, 200);
const failures = [];
const invitedUserIds = [];
let ownerId;
let browser;
let server;

function checked(result, label) {
  if (result.error) throw new Error(`${label}: ${result.error.message}`);
  return result.data;
}

async function verifyBrowser() {
  const created = checked(
    await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { display_name: displayName },
    }),
    'Create local user',
  );
  ownerId = created.user.id;
  checked(await client.auth.signInWithPassword({ email, password }), 'Local sign in');
  checked(
    await client.from('profiles').update({ display_name: displayName }).eq('user_id', ownerId),
    'Set name',
  );
  server = spawn(
    process.execPath,
    [
      '--import',
      './scripts/telegram-local-transport.mjs',
      'node_modules/next/dist/bin/next',
      'start',
      '--hostname',
      '127.0.0.1',
      '--port',
      '3110',
    ],
    { env, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] },
  );
  let ready = false;
  for (let i = 0; i < 60; i++) {
    if (server.exitCode !== null) throw new Error('Responsive server failed to start');
    try {
      if ((await fetch(`${origin}/login`, { signal: AbortSignal.timeout(2000) })).ok) {
        ready = true;
        break;
      }
    } catch {
      /* server is starting */
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  if (!ready) throw new Error('Responsive server timed out');
  const launch = process.platform === 'win32' ? { channel: 'chrome' } : {};
  const contextOptions = { permissions: ['clipboard-read', 'clipboard-write'] };
  // Installability checks require a regular profile. Playwright disposes this temporary profile.
  const mobile = process.argv.includes('--mobile-only');
  browser = mobile
    ? await chromium.launchPersistentContext('', { ...launch, ...contextOptions })
    : await chromium.launch(launch);
  const context = mobile ? browser : await browser.newContext(contextOptions);
  const page = await context.newPage();
  page.on('pageerror', (error) => failures.push(error.message));
  const garden = page.waitForResponse(`${origin}/garden.webp`);
  await page.goto(`${origin}/login`);
  if (!(await garden).ok() || !(await garden).headers()['content-type']?.startsWith('image/webp'))
    throw new Error('Login illustration unavailable to guests');
  await page.getByRole('button', { name: 'Войти через Google' }).click();
  await page.getByRole('alert').filter({ hasText: 'Вход через Google пока не включён' }).waitFor();
  const pause = page.getByRole('button', { name: 'Остановить анимацию фотографий' });
  const play = page.getByRole('button', { name: 'Включить анимацию фотографий' });
  const scene = page.locator('[data-paused] > [aria-hidden="true"]');
  const sceneStates = () =>
    scene.evaluate((node) => node.getAnimations({ subtree: true }).map((a) => a.playState));
  await pause.click();
  await play.waitFor();
  const stopped = await sceneStates();
  if (!stopped.length || stopped.some((state) => state !== 'paused'))
    throw new Error('Garden animation did not pause');
  async function enterAccount() {
    await page.getByLabel('Электронная почта или логин').fill(email);
    await page.getByLabel('Пароль', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Войти', exact: true }).click();
    await page.waitForURL('**/onboarding');
    await page.getByText(email, { exact: true }).waitFor();
  }
  if (process.argv.includes('--stage-built') && process.argv.length === 3)
    await checkRoutes(page, origin, 'guest');
  await enterAccount();
  if (await page.getByRole('link', { name: 'Вход', exact: true }).count())
    throw new Error('Onboarding must not link back to login while signed in');
  const create = page.getByRole('button', { name: 'Создать семью', exact: true });
  const familyName = page.getByLabel('Название семьи');
  for (const value of ['', '   ']) {
    await familyName.fill(value);
    await create.click();
    await page.getByRole('alert').filter({ hasText: 'Введите название семьи.' }).waitFor();
    if (!(await familyName.evaluate((field) => field === document.activeElement)))
      throw new Error('Missing family name should focus the input');
  }
  await page.getByRole('button', { name: 'Сменить аккаунт' }).click();
  await page.waitForURL('**/login');
  await page.goto(origin + '/dashboard');
  await page.waitForURL('**/login');
  await page.setViewportSize({ width: 320, height: 800 });
  await enterAccount();
  if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1))
    throw new Error('Account label overflows on mobile');
  await familyName.fill('СемьяБезПробелов'.repeat(6));
  await create.click();
  await page.waitForURL('**/dashboard');
  const { family_id: familyId } = checked(
    await client
      .from('family_members')
      .select('family_id')
      .eq('user_id', ownerId)
      .eq('status', 'active')
      .single(),
    'Verify family created through onboarding',
  );
  console.log('PASS: onboarding validation, account switch, sign-in and family creation.');
  if (process.argv.includes('--mobile-only')) {
    await verifyMobile({ page, origin, client, ownerId, familyId, checked });
    return;
  }
  if (process.argv.includes('--analytics-only')) {
    await verifyAnalytics({ page, origin, client, ownerId, familyId, email, checked });
    return;
  }
  if (process.argv.includes('--notes-only')) {
    await verifyNotes({ page, origin, client, familyId, checked });
    return;
  }
  if (process.argv.includes('--tasks-only')) {
    await verifyTasks({
      browser,
      page,
      origin,
      client,
      admin,
      ownerId,
      familyId,
      checked,
      invitedUserIds,
    });
    return;
  }
  if (process.argv.includes('--finance-only')) {
    await verifyPurchaseBrowser({
      page,
      origin,
      client,
      ownerId,
      email,
      familyId,
      checked,
      cronSecret: env.CRON_SECRET,
      reminderSecret: env.TELEGRAM_REMINDER_SECRET,
    });
    return;
  }
  checked(
    await client.from('shopping_items').insert({
      visibility: 'family',
      family_id: familyId,
      title,
      planned_qty: '999999999.999',
      unit: 'большая упаковка',
      planned_unit_price: '999999999999',
      priority: 'urgent',
      big_purchase: true,
      location: 'market',
      due_date: '2027-12-31',
    }),
    'Create long shopping item',
  );
  checked(
    await client.from('shopping_categories').insert({
      visibility: 'family',
      family_id: familyId,
      name: 'ДлиннаяКатегория'.repeat(5),
      icon: 'home',
      color: '#7d2944',
    }),
    'Create long category',
  );
  await play.waitFor();
  if ((await sceneStates()).some((state) => state !== 'paused'))
    throw new Error('Scene pause was lost on navigation');
  await play.click();
  await pause.waitFor();
  if (!(await sceneStates()).includes('running'))
    throw new Error('Breakfast animation did not resume');

  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${origin}/shopping?scope=family&location=online`);
  if (await page.locator('select[name="location"]').count())
    throw new Error('Place selector is still visible');
  const categoryRail = page.getByRole('region', { name: 'Категории покупок', exact: true });
  await page.getByRole('button', { name: 'Следующие категории' }).click();
  await page.waitForFunction(() => {
    const rail = document.querySelector('[aria-label="Категории покупок"]');
    return rail && rail.scrollWidth > rail.clientWidth && rail.scrollLeft > 0;
  });
  if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1))
    throw new Error('Category rail overflows the page');
  await categoryRail.screenshot({ path: `${output}/category-rail-mobile.png` });
  await categoryRail.getByRole('button').last().focus();
  await page.keyboard.press('Enter');
  await page.getByLabel('Название покупки').waitFor();
  await page.getByRole('button', { name: 'Сменить категорию' }).click();
  await page.getByRole('button', { name: 'Продукты', exact: true }).click();
  const stepper = page.getByRole('region', { name: 'Новая позиция' });
  await stepper.getByLabel('Название покупки').fill('Картошка');
  if ((await stepper.getByLabel('Единица', { exact: true }).inputValue()) !== 'кг')
    throw new Error('Potatoes did not suggest kg');
  await stepper.getByLabel('Количество', { exact: true }).fill('2.5');
  await stepper.getByLabel('Цена за единицу, сум', { exact: false }).fill('12345');
  await stepper.getByRole('button', { name: 'Сменить категорию', exact: true }).click();
  await page.getByRole('button', { name: 'Продукты', exact: true }).click();
  if (
    (await stepper.getByLabel('Количество', { exact: true }).inputValue()) !== '2.5' ||
    (await stepper.getByLabel('Цена за единицу, сум', { exact: false }).inputValue()) !== '12345'
  )
    throw new Error('Category navigation lost draft fields');
  await stepper.getByLabel('Цена за единицу, сум', { exact: false }).fill('');
  const createRequest = page.waitForRequest(
    (request) => request.method() === 'POST' && Boolean(request.headers()['next-action']),
  );
  await stepper.getByRole('button', { name: 'Добавить ещё', exact: true }).click();
  const firstRequest = await createRequest;
  await stepper.getByRole('status').waitFor();
  if ((await stepper.getByLabel('Название покупки').inputValue()) !== '')
    throw new Error('Next position was not cleared');
  await stepper.getByRole('heading', { name: 'Продукты', exact: true }).waitFor();
  const replay = await context.request.fetch(firstRequest);
  if (!replay.ok()) throw new Error('Repeated position request failed');
  await stepper.getByLabel('Название покупки').fill('Молоко');
  if ((await stepper.getByLabel('Единица', { exact: true }).inputValue()) !== 'л')
    throw new Error('Next position did not reset the unit');
  await stepper.getByLabel('Название покупки').fill('Подсолнечное масло');
  if ((await stepper.getByLabel('Единица', { exact: true }).inputValue()) !== 'л')
    throw new Error('Sunflower oil did not suggest litres');
  await stepper.getByLabel('Название покупки').fill('Яйца');
  if ((await stepper.getByLabel('Единица', { exact: true }).inputValue()) !== 'шт')
    throw new Error('Eggs did not suggest pieces');
  await stepper.getByLabel('Единица', { exact: true }).fill('упак');
  await stepper.getByLabel('Название покупки').fill('Молоко пастеризованное');
  if ((await stepper.getByLabel('Единица', { exact: true }).inputValue()) !== 'упак')
    throw new Error('Manual unit was overwritten');
  await stepper.getByRole('button', { name: 'Добавить и завершить', exact: true }).click();
  await page.getByRole('button', { name: 'Продукты', exact: true }).waitFor();
  const positions = checked(
    await client
      .from('shopping_items')
      .select('id,title,preset_id,planned_unit_price,planned_qty,unit')
      .in('title', ['Картошка', 'Молоко пастеризованное']),
    'Read saved positions',
  );
  if (
    positions.length !== 2 ||
    positions.some((item) => item.preset_id !== 'food' || item.planned_unit_price !== null)
  )
    throw new Error('Category, optional price or idempotency failed');
  const potato = positions.find((item) => item.title === 'Картошка');
  const potatoRow = page.locator('li').filter({ has: page.getByText('Картошка', { exact: true }) });
  await potatoRow.getByText('Редактировать', { exact: true }).click();
  await potatoRow.getByLabel('Цена за единицу, сум', { exact: true }).fill('12000');
  const priceResponse = page.waitForResponse(
    (response) =>
      response.url().includes('/api/shopping/item') && response.request().method() === 'POST',
  );
  await potatoRow.getByRole('button', { name: 'Сохранить', exact: true }).click();
  if (!(await priceResponse).ok()) throw new Error('Later price update failed');
  const priced = checked(
    await client
      .from('shopping_items')
      .select('planned_unit_price,unit')
      .eq('id', potato.id)
      .single(),
    'Read updated price',
  );
  if (String(priced.planned_unit_price) !== '12000' || priced.unit !== 'кг')
    throw new Error('Price could not be added later');
  await page.getByRole('button', { name: 'Гигиена', exact: true }).click();
  await stepper.getByLabel('Название покупки').fill('Мыло');
  const hygieneCreate = page.waitForRequest(
    (request) => request.method() === 'POST' && Boolean(request.headers()['next-action']),
  );
  await stepper.getByRole('button', { name: 'Добавить и завершить', exact: true }).click();
  const hygieneCreateRequest = await hygieneCreate;
  await page.getByRole('button', { name: 'Гигиена', exact: true }).waitFor();
  const hygiene = checked(
    await client.from('shopping_items').select('preset_id').eq('title', 'Мыло').single(),
    'Read hygiene position',
  );
  if (hygiene.preset_id !== 'hygiene') throw new Error('Category did not change');
  await page.getByRole('button', { name: 'Продукты', exact: true }).click();
  await stepper.getByLabel('Количество', { exact: true }).fill('3');
  await stepper.getByRole('button', { name: 'Готово', exact: true }).click();
  await page.getByRole('button', { name: 'Продукты', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Продукты', exact: true }).click();
  if ((await stepper.getByLabel('Количество', { exact: true }).inputValue()) !== '1')
    throw new Error('Finished draft did not reset quantity');
  await stepper.getByRole('button', { name: 'Готово', exact: true }).click();
  console.log(
    'PASS: category stepper, add-more, optional price, units, repeat request and later price edit.',
  );

  const soap = page.locator('li').filter({ has: page.getByText('Мыло', { exact: true }) });
  await soap.getByRole('button', { name: 'Удалить позицию «Мыло»', exact: true }).click();
  await soap.getByRole('button', { name: 'Отмена', exact: true }).click();
  if (!(await soap.isVisible())) throw new Error('Cancel removed the shopping item');
  await soap.getByRole('button', { name: 'Удалить позицию «Мыло»', exact: true }).click();
  const deleteCapture = page.waitForRequest(
    (request) => request.method() === 'POST' && Boolean(request.headers()['next-action']),
  );
  await soap.getByRole('button', { name: 'Удалить позицию', exact: true }).click();
  const deleteRequest = await deleteCapture;
  await soap.waitFor({ state: 'detached' });
  const deletedSoap = checked(
    await client.from('shopping_items').select('deleted_at,version').eq('title', 'Мыло').single(),
    'Read deleted item',
  );
  if (!deletedSoap.deleted_at) throw new Error('Item deletion was not stored');
  if (!(await context.request.fetch(deleteRequest)).ok())
    throw new Error('Repeated deletion failed');
  if (!(await context.request.fetch(hygieneCreateRequest)).ok())
    throw new Error('Repeated creation failed');
  await page.reload();
  if (await page.getByText('Мыло', { exact: true }).count())
    throw new Error('A repeated request restored a deleted item');
  const afterRetry = checked(
    await client.from('shopping_items').select('deleted_at,version').eq('title', 'Мыло').single(),
    'Read deletion after retries',
  );
  if (!afterRetry.deleted_at || afterRetry.version !== deletedSoap.version)
    throw new Error('Retry mutated deleted item');

  checked(
    await client
      .from('shopping_items')
      .update({ title: 'Картошка обновлена', version: 3 })
      .eq('id', potato.id),
    'Concurrent shopping update',
  );
  await potatoRow.getByRole('button', { name: 'Удалить позицию «Картошка»', exact: true }).click();
  await potatoRow.getByRole('button', { name: 'Удалить позицию', exact: true }).click();
  await potatoRow.getByRole('alert').filter({ hasText: 'Позиция изменилась' }).waitFor();
  const retained = checked(
    await client.from('shopping_items').select('deleted_at').eq('id', potato.id).single(),
    'Read concurrent item',
  );
  if (retained.deleted_at) throw new Error('Stale deletion removed an edited item');
  await page.goto(`${origin}/shopping?scope=private`);
  await page.getByRole('button', { name: 'Продукты', exact: true }).click();
  await stepper.getByLabel('Название покупки').fill('Личная позиция для удаления');
  await stepper.getByRole('button', { name: 'Добавить и завершить', exact: true }).click();
  const privateItem = page
    .locator('li')
    .filter({ has: page.getByText('Личная позиция для удаления', { exact: true }) });
  await privateItem.waitFor();
  const dashboard = await context.newPage();
  await dashboard.goto(origin + '/dashboard');
  await dashboard.getByText('Молоко пастеризованное', { exact: true }).waitFor();
  if (await dashboard.getByText('Личная позиция для удаления', { exact: true }).count())
    throw new Error('Private shopping item visible in family preview');
  await dashboard.getByRole('link', { name: 'Добавить покупку', exact: true }).click();
  await dashboard.waitForURL('**/shopping#shopping-add');
  await dashboard.getByRole('region', { name: 'Новая позиция' }).waitFor();
  await dashboard.close();
  await privateItem
    .getByRole('button', { name: 'Удалить позицию «Личная позиция для удаления»', exact: true })
    .click();
  await privateItem.getByRole('button', { name: 'Удалить позицию', exact: true }).click();
  await privateItem.waitFor({ state: 'detached' });
  const privateDeleted = checked(
    await client
      .from('shopping_items')
      .select('deleted_at')
      .eq('title', 'Личная позиция для удаления')
      .single(),
    'Read private deletion',
  );
  if (!privateDeleted.deleted_at) throw new Error('Private deletion failed');
  console.log('PASS: shopping delete, cancel, private scope, stale version and retries.');

  await page.goto(`${origin}/shopping?scope=family`);
  const sorting = page.getByRole('navigation', { name: 'Сортировка покупок' });
  const filters = page.getByRole('navigation', { name: 'Фильтры покупок' });
  await filters.getByRole('link', { name: 'Срочные', exact: true }).click();
  await page.waitForURL('**/shopping?scope=family&urgent=1');
  await filters.getByRole('link', { name: 'Крупные', exact: true }).click();
  await page.waitForURL('**/shopping?scope=family&urgent=1&big=1');
  await sorting.getByRole('link', { name: 'Ближайший срок' }).click();
  await page.waitForURL('**/shopping?scope=family&urgent=1&big=1&sort=due');
  if (
    (await page
      .locator('li')
      .filter({ has: page.getByText(title, { exact: true }) })
      .count()) !== 1
  )
    throw new Error('Combined filters lost the urgent big item');
  if (await page.getByText('Молоко пастеризованное', { exact: true }).count())
    throw new Error('Filters did not exclude a normal item');
  await filters.getByRole('link', { name: 'Сбросить фильтры' }).click();
  await page.waitForURL('**/shopping?scope=family&sort=due');
  const rows = page
    .locator('ul')
    .filter({ has: page.getByText(title, { exact: true }) })
    .locator(':scope > li');
  await rows.first().getByText(title, { exact: true }).waitFor();
  await page.getByText('Молоко пастеризованное', { exact: true }).waitFor();
  await sorting.getByRole('link', { name: 'Новые сначала' }).click();
  await page.waitForURL('**/shopping?scope=family');
  if (await rows.first().getByText(title, { exact: true }).count())
    throw new Error('Newest sorting did not reorder the list');
  const metadataFirst = await rows.first().evaluate((row) => {
    const metadata = row.querySelector('small');
    const edit = row.querySelector('details');
    return Boolean(
      metadata && edit && metadata.compareDocumentPosition(edit) & Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });
  if (!metadataFirst) throw new Error('Item metadata is still below editing');
  await page.screenshot({ path: `${output}/shopping-filters-mobile.png`, fullPage: true });
  await page.getByRole('link', { name: 'Личное', exact: true }).click();
  await page.waitForURL('**/shopping?scope=private');
  await filters.getByRole('link', { name: 'Срочные', exact: true }).click();
  await page.waitForURL('**/shopping?scope=private&urgent=1');
  await page.getByText('По выбранным фильтрам покупок нет.', { exact: false }).waitFor();
  await page.getByRole('link', { name: 'Общее', exact: true }).click();
  await page.waitForURL('**/shopping?scope=family&urgent=1');
  console.log(
    'PASS: category horizontal scroll and keyboard, immediate filters, ordering and item hierarchy.',
  );

  if (process.argv.includes('--shopping-only')) {
    await verifyShoppingCollaboration({
      browser,
      owner: page,
      admin,
      client,
      familyId,
      invitedUserIds,
      origin,
      checked,
      failures,
    });
    return;
  }

  const routes = [
    '/dashboard',
    '/family',
    '/shopping',
    '/settings',
    '/finance',
    '/finance/transactions',
    '/finance/budgets',
    '/finance/debts',
    '/finance/goals',
    '/finance/recurring',
    '/calendar',
    '/tasks',
    '/notes',
    '/analytics',
    '/notifications',
  ];
  for (const theme of ['light', 'dark']) {
    await page.evaluate((value) => localStorage.setItem('theme', value), theme);
    await page.emulateMedia({ colorScheme: theme });
    for (const width of [320, 375, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const route of routes) {
        await page.goto(`${origin}${route}`);
        await page.getByRole('heading', { level: 1 }).waitFor();
        if (route === '/family') {
          await page
            .locator('summary')
            .filter({ hasText: /Изменить титул|Права доступа/ })
            .evaluateAll((nodes) => {
              for (const node of nodes) node.parentElement.open = true;
            });
        }
        if (route === '/shopping') {
          const rail = page.getByRole('region', { name: 'Категории покупок', exact: true });
          const cards = await rail
            .getByRole('button')
            .evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().height));
          if (cards.some((height) => height > 129))
            failures.push(`${theme} ${width}: category card stretched`);
          if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1))
            failures.push(`${theme} ${width}: category rail overflows the page`);
          if ([375, 1440].includes(width)) {
            await page.evaluate(() => window.scrollTo(0, 0));
            await page.screenshot({
              path: `${output}/shopping-categories-${theme}-${width}.png`,
              fullPage: true,
            });
          }
          if ([320, 1440].includes(width)) {
            const categoriesAxe = await new AxeBuilder({ page })
              .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
              .analyze();
            if (categoriesAxe.violations.length)
              failures.push(
                `${theme} ${width}: category axe ${categoriesAxe.violations.map((violation) => violation.id).join(', ')}`,
              );
          }
          await page.getByRole('button', { name: 'Продукты', exact: true }).click();
          await page.locator('details').evaluateAll((nodes) => {
            for (const node of nodes) node.open = true;
          });
          await page
            .getByRole('button', { name: 'Удалить позицию «Картошка обновлена»', exact: true })
            .click();
        }
        const overflow = await page.evaluate(() =>
          [...document.querySelectorAll('main *')]
            .filter((element) => {
              const box = element.getBoundingClientRect();
              return box.width > 0 && (box.right > innerWidth + 1 || box.left < -1);
            })
            .slice(0, 8)
            .map((element) => `${element.tagName}.${element.className}`),
        );
        if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1))
          failures.push(`${theme} ${width}px ${route}: document overflow`);
        if (overflow.length) failures.push(`${theme} ${width}px ${route}: ${overflow.join(', ')}`);
        if (
          ['/dashboard', '/family', '/shopping', '/settings'].includes(route) &&
          [320, 1440].includes(width)
        ) {
          await page.evaluate(() => window.scrollTo(0, 0));
          await page.screenshot({
            path: `${output}/${theme}-${width}-${route.slice(1)}.png`,
            fullPage: true,
          });
          const axe = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
            .analyze();
          for (const violation of axe.violations)
            failures.push(`${theme} ${width}px ${route}: axe ${violation.id}`);
        }
      }
    }
  }
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto(`${origin}/dashboard`);
  await page.getByRole('button', { name: 'Ещё', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Семья', exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Меню пользователя' }).click();
  await page.getByRole('menuitem', { name: 'Настройки', exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await page.goto(`${origin}/family`);
  await page.getByRole('button', { name: 'Создать приглашение', exact: true }).click();
  await page.getByLabel('Ссылка на бота', { exact: true }).waitFor();
  const invitationUrl = await page.getByLabel('Ссылка на бота', { exact: true }).inputValue();
  await page.getByRole('button', { name: 'Скопировать ссылку', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'Ссылка скопирована.' }).waitFor();
  if ((await page.evaluate(() => navigator.clipboard.readText())) !== invitationUrl)
    failures.push('Invitation clipboard contents differ from the displayed link');
  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => {
      throw new Error('Clipboard denied for fixture');
    };
  });
  await page.getByRole('button', { name: 'Скопировать ссылку', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'Скопируйте её вручную' }).waitFor();
  const selection = await page
    .getByLabel('Ссылка на бота', { exact: true })
    .evaluate((input) => input.selectionEnd - input.selectionStart);
  if (selection !== invitationUrl.length)
    failures.push('Clipboard fallback did not select the full link');

  await checkRoutes(page, origin, 'admin');
  await verifyInvitations({
    browser,
    owner: page,
    client,
    ownerId,
    admin,
    origin,
    server,
    env,
    familyId,
    invitationUrl,
    invitedUserIds,
  });
  await checkInbox(page, origin, ownerId, familyId);
  const touchContext = await browser.newContext({
    storageState: await context.storageState(),
    isMobile: true,
    hasTouch: true,
    viewport: { width: 375, height: 812 },
  });
  const touchPage = await touchContext.newPage();
  for (const route of ['/family', '/shopping', '/settings']) {
    await touchPage.goto(`${origin}${route}`);
    if (route === '/shopping')
      await touchPage.getByRole('button', { name: 'Продукты', exact: true }).click();
    await touchPage.locator('details').evaluateAll((nodes) => {
      for (const node of nodes) node.open = true;
    });
    const smallInputs = await touchPage
      .locator(
        'main input:not([type="hidden"]):not([type="checkbox"]):not([type="file"]):not([type="color"]), main select',
      )
      .evaluateAll(
        (nodes) =>
          nodes.filter(
            (node) =>
              node.getBoundingClientRect().width > 0 &&
              parseFloat(getComputedStyle(node).fontSize) < 16,
          ).length,
      );
    if (smallInputs) failures.push(`Touch ${route}: ${smallInputs} fields below 16px`);
  }
  // Simulate the private bot challenge in local Postgres. No requests to Telegram.
  const press = async (name) => touchPage.getByRole('button', { name, exact: true }).click();
  await press('Подключить Google');
  await touchPage
    .getByRole('alert')
    .filter({ hasText: 'Вход через Google пока не включён' })
    .waitFor();
  await press('Подключить Telegram');
  const href = await touchPage
    .getByRole('link', { name: 'Открыть бота в Telegram' })
    .getAttribute('href');
  const match = /^https:\/\/t\.me\/family_ui_fixture_bot\?start=link_([a-zA-Z0-9_-]{32})$/.exec(
    href,
  );
  if (!match) throw Error('Invalid bot URL');
  await press('Создать новую ссылку');
  await touchPage.getByRole('alert').filter({ hasText: 'Ссылка уже создана' }).waitFor();
  if (
    (await touchPage
      .getByRole('link', { name: 'Открыть бота в Telegram' })
      .getAttribute('href')) !== href
  )
    throw Error('Bot URL was lost during cooldown');
  const digest = createHash('sha256').update(match[1]).digest('hex');
  const proof = createHmac('sha256', env.TELEGRAM_BOT_TOKEN)
    .update('family-chat-proof:' + digest + ':01234567')
    .digest('hex');
  if (
    !checked(
      await admin.rpc('claim_bot_link', {
        digest,
        chat: String(randomBytes(5).readUIntBE(0, 5) + 1),
        proof,
      }),
      'Claim test link',
    )
  )
    throw Error('Bot claim failed');
  await touchPage.getByLabel('Код из Telegram').fill('00000000');
  await press('Подтвердить код');
  await touchPage.getByRole('alert').filter({ hasText: 'Неверный код' }).waitFor();
  await touchPage.getByLabel('Код из Telegram').fill('01234567');
  await press('Подтвердить код');
  await press('Включить уведомления');
  await press('Выключить уведомления');
  await touchPage.getByRole('button', { name: 'Включить уведомления' }).waitFor();
  await press('Отключить Telegram');
  await touchPage.getByRole('button', { name: 'Подключить Telegram' }).waitFor();
  console.log(
    'PASS: Google unavailable fallback, bot deep link, invalid/valid code, opt-in and disconnect.',
  );
  await touchContext.close();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${origin}/dashboard`);
  if ((await sceneStates()).length || (await pause.isVisible()) || (await play.isVisible()))
    failures.push('Scene still animates with reduced motion');
  const card = page.getByRole('link', { name: 'Открыть список', exact: true });
  await card.hover();
  const arrowTransform = await card
    .locator('svg')
    .last()
    .evaluate((element) => getComputedStyle(element).transform);
  if (arrowTransform !== 'none') failures.push('Reduced motion still moves a dashboard arrow');
  await page.getByRole('link', { name: 'Покупки', exact: true }).first().focus();
  await page.keyboard.press('Enter');
  await page.waitForURL('**/shopping');
  writeFileSync(
    `${output}/results.json`,
    JSON.stringify(
      { failures, widths: [320, 375, 768, 1024, 1440], routes, themes: ['light', 'dark'] },
      null,
      2,
    ),
  );
}

try {
  await verifyBrowser();
  if (failures.length)
    throw new Error(`Responsive audit found ${failures.length} issues:\n${failures.join('\n')}`);
  if (
    !process.argv.includes('--mobile-only') &&
    !process.argv.includes('--analytics-only') &&
    !process.argv.includes('--notes-only') &&
    !process.argv.includes('--tasks-only') &&
    !process.argv.includes('--shopping-only') &&
    !process.argv.includes('--finance-only')
  ) {
    console.log(
      'PASS: 150 authenticated route/theme/width checks, long data, axe, menus and keyboard.',
    );
  }
} finally {
  if (browser) await browser.close();
  if (server?.pid) {
    if (process.platform === 'win32')
      spawnSync('taskkill', ['/pid', String(server.pid), '/t', '/f'], { stdio: 'ignore' });
    else server.kill();
  }
  if (ownerId) {
    if (!/^[0-9a-f-]{36}$/i.test(ownerId)) throw new Error('Unexpected fixture user ID');
    const deletion = spawnSync(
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
        '-c',
        `begin;
          delete from private.task_series where owner_user_id='${ownerId}'::uuid;
          delete from public.notes where owner_user_id='${ownerId}'::uuid;
          delete from public.tasks where owner_user_id='${ownerId}'::uuid;
          delete from public.families where created_by='${ownerId}'::uuid;
          commit;`,
      ],
      { stdio: 'ignore' },
    );
    if (deletion.status !== 0) throw new Error('Failed to clean local responsive family');
    for (const id of invitedUserIds)
      checked(await admin.auth.admin.deleteUser(id), 'Clean local invited user');
    checked(await admin.auth.admin.deleteUser(ownerId), 'Clean local responsive user');
  }
}
