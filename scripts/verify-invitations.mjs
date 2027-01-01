import { checkRoutes } from './verify-release-routes.mjs';
import { dbContainer } from './local-target.mjs';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import jsQR from 'jsqr';

const button = (page, name) => page.getByRole('button', { name, exact: true });
const heading = (page, name) => page.getByRole('heading', { name, exact: true });
const numericId = () => randomBytes(5).readUIntBE(0, 5) + 1;

async function scanInvitation(page) {
  const image = page.getByAltText('QR-код приглашения');
  const { rgba, width, height } = await image.evaluate(async (img) => {
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const context = canvas.getContext('2d');
    context.drawImage(img, 0, 0);
    return {
      rgba: Array.from(context.getImageData(0, 0, canvas.width, canvas.height).data),
      width: canvas.width,
      height: canvas.height,
    };
  });
  return jsQR(Uint8ClampedArray.from(rgba), width, height)?.data;
}

export async function verifyInvitations({
  browser,
  owner,
  client,
  ownerId,
  admin,
  origin,
  server,
  env,
  familyId,
  invitationUrl,
  invitedUserIds,
}) {
  assert(['localhost', '127.0.0.1'].includes(new URL(env.NEXT_PUBLIC_SUPABASE_URL).hostname));
  const messages = [];
  const onMessage = (payload) => {
    if (payload.testTelegramMessage) messages.push(payload.testTelegramMessage);
  };
  server.on('message', onMessage);
  const password = randomBytes(24).toString('base64url');
  const memberChat = numericId(),
    childChat = numericId();
  async function makeUser(name) {
    const email = 'invite-' + randomBytes(12).toString('hex') + '@example.test';
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { name },
    });
    assert.ifError(error);
    invitedUserIds.push(data.user.id);
    return { id: data.user.id, email };
  }
  async function webhook(url, chat, update = numericId()) {
    const target = new URL(url);
    assert.equal(target.origin, 'https://t.me');
    assert.equal(target.pathname, '/' + env.TELEGRAM_BOT_USERNAME);
    const payload = target.searchParams.get('start');
    assert.match(payload, /^(invite|link)_[a-zA-Z0-9_-]{32}$/);
    const response = await fetch(origin + '/api/telegram/webhook', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-telegram-bot-api-secret-token': env.TELEGRAM_WEBHOOK_SECRET,
      },
      body: JSON.stringify({
        update_id: update,
        message: {
          text: '/start ' + payload,
          from: { id: chat },
          chat: { id: chat, type: 'private' },
        },
      }),
    });
    assert.equal(response.status, 200);
    await expect.poll(() => messages.length).toBe(1);
    const message = messages.shift();
    assert.equal(String(message.chat_id), String(chat));
    return message;
  }
  function openLink(message) {
    const url = new URL(message.reply_markup.inline_keyboard[0][0].url);
    assert.equal(url.origin, env.NEXT_PUBLIC_APP_URL);
    assert.match(url.pathname, /^\/invite\/[A-Za-z0-9_-]{32}$/);
    return origin + url.pathname;
  }
  async function login(page, user, invite) {
    await page.waitForURL('**/login?next=*');
    assert.equal(new URL(page.url()).searchParams.get('next'), new URL(invite).pathname);
    await page.getByLabel('Электронная почта или логин').fill(user.email);
    await page.getByLabel('Пароль', { exact: true }).fill(password);
    await button(page, 'Войти').click();
    await page.waitForURL(invite);
  }
  async function verifyChat(page, chat) {
    await button(page, 'Подключить Telegram').click();
    const link = await page
      .getByRole('link', { name: 'Открыть бота в Telegram' })
      .getAttribute('href');
    const message = await webhook(link, chat);
    const code = message.text.match(/[0-9]{8}/)?.[0];
    assert(code);
    await page.getByLabel('Код из Telegram').fill(code);
    await button(page, 'Подтвердить код').click();
  }
  async function create(role) {
    await owner.goto(origin + '/family');
    await owner.locator('#family-invite select').selectOption(role);
    await button(owner, 'Создать приглашение').click();
    const link = await owner.getByLabel('Ссылка на бота', { exact: true }).inputValue();
    assert.equal(await scanInvitation(owner), link);
    return link;
  }
  async function recipients(author = ownerId) {
    const { data, error } = await admin.rpc('shopping_notification_recipients', {
      target_family: familyId,
      author,
    });
    assert.ifError(error);
    return data;
  }
  async function checkRole(user, expected) {
    const { data, error } = await client
      .from('family_members')
      .select('role')
      .eq('family_id', familyId)
      .eq('user_id', user.id)
      .eq('status', 'active');
    assert.ifError(error);
    assert.deepEqual(data, expected ? [{ role: expected }] : []);
  }
  const recipientContext = await browser.newContext({
    viewport: { width: 320, height: 795 },
    isMobile: true,
    hasTouch: true,
  });
  const recipient = await recipientContext.newPage();
  recipient.setDefaultTimeout(12000);
  try {
    const adult = await makeUser('Тестовый взрослый');
    const child = await makeUser('Тестовый ребёнок');
    assert.equal(await scanInvitation(owner), invitationUrl);
    const updateId = numericId();
    const invite = openLink(await webhook(invitationUrl, memberChat, updateId));
    assert.equal(openLink(await webhook(invitationUrl, memberChat, updateId)), invite);
    await owner.goto(invite);
    await expect(heading(owner, 'Вы уже состоите в семье')).toBeVisible();
    await button(owner, 'Вернуться в свою семью').click();
    await owner.waitForURL('**/dashboard');
    await recipient.goto(invite);
    await login(recipient, child, invite);
    await verifyChat(recipient, childChat);
    await expect(recipient.getByText(/Приглашение открыли в другом Telegram/)).toBeVisible();
    await expect(button(recipient, 'Принять приглашение')).toHaveCount(0);
    await checkRole(child, null);
    await button(recipient, 'Сменить аккаунт').click();
    await login(recipient, adult, invite);
    await verifyChat(recipient, memberChat);
    await expect(heading(recipient, 'Вступить в семью?')).toBeVisible();
    await expect(recipient.getByText(/Роль: участник/)).toBeVisible();
    assert.equal(
      await recipient.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
      false,
    );
    await checkRole(adult, null);
    await button(recipient, 'Принять приглашение').click();
    await recipient.waitForURL('**/dashboard');
    await checkRole(adult, 'member');
    await checkRoutes(recipient, origin, 'member');
    assert.deepEqual(await recipients(), []);
    await recipient.goto(origin + '/settings');
    await button(recipient, 'Включить уведомления').click();
    await expect(button(recipient, 'Выключить уведомления')).toBeVisible();
    assert.deepEqual(await recipients(), [{ chat_id: String(memberChat) }]);
    assert.deepEqual(await recipients(adult.id), []);
    assert.deepEqual(await recipients(child.id), []);
    const denied = await client.rpc('shopping_notification_recipients', {
      target_family: familyId,
      author: ownerId,
    });
    assert(denied.error);
    await owner.goto(origin + '/shopping?scope=family');
    await button(owner, 'Продукты').click();
    const form = owner.getByRole('region', { name: 'Новая позиция' });
    await form.getByLabel('Название покупки').fill('Тестовая покупка');
    await form.getByLabel('Количество', { exact: true }).fill('1');
    await button(form, 'Добавить ещё').click();
    await expect.poll(() => messages.length, { timeout: 10000 }).toBe(1);
    assert.deepEqual(messages.shift(), {
      chat_id: String(memberChat),
      text: 'В общий список Family добавили покупку.',
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: 'Открыть уведомления',
              url: env.NEXT_PUBLIC_APP_URL + '/notifications?scope=family',
            },
          ],
        ],
      },
    });
    console.log(
      'PASS: verified opted-in adult received one generic notification, private recipients not exposed.',
    );
    await recipient.goto(invite);
    await expect(heading(recipient, 'Ссылка недействительна')).toBeVisible();
    assert(!(await webhook(invitationUrl, memberChat)).reply_markup);
    await recipient.goto(origin + '/family');
    await button(recipient, 'Покинуть семью').click();
    await button(recipient, 'Подтвердить').click();
    await recipient.waitForURL('**/onboarding');
    await checkRole(adult, null);
    assert.deepEqual(await recipients(), []);
    console.log(
      'PASS: decoded QR, private chat, account switch, explicit acceptance, replay, voluntary exit.',
    );

    const revoked = await create('member');
    const revokedUrl = openLink(await webhook(revoked, memberChat));
    await recipient.goto(revokedUrl);
    await expect(button(recipient, 'Принять приглашение')).toBeVisible();
    await button(owner, 'Отозвать').click();
    await expect(owner.getByText('Отозвано', { exact: true })).toBeVisible();
    await expect(owner.getByAltText('QR-код приглашения')).toHaveCount(0);
    await button(recipient, 'Принять приглашение').click();
    await expect(recipient.locator('main').getByRole('alert')).toContainText(
      'Приглашение недоступно',
    );
    await checkRole(adult, null);
    await recipient.reload();
    await expect(heading(recipient, 'Ссылка недействительна')).toBeVisible();
    await button(recipient, 'Продолжить без приглашения').click();
    await recipient.waitForURL('**/onboarding');
    const expired = await create('member');
    const expiredUrl = openLink(await webhook(expired, memberChat));
    // Test clock adjustment only for this run's local fixture. No service-role UPDATE grant.
    assert.match(familyId, /^[a-f0-9-]{36}$/);
    assert.match(ownerId, /^[a-f0-9-]{36}$/);
    const changed = execFileSync(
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
        '-At',
        '-c',
        "update public.family_invites set expires_at=now()-interval '1 minute' where family_id='" +
          familyId +
          "' and created_by='" +
          ownerId +
          "' and accepted_at is null and revoked_at is null",
      ],
      { encoding: 'utf8' },
    );
    assert.match(changed, /UPDATE 1\s*$/);
    await owner.reload();
    await expect(owner.getByText('Срок истёк')).toBeVisible();
    await expect(button(owner, 'Отозвать')).toHaveCount(0);
    await recipient.goto(expiredUrl);
    await expect(heading(recipient, 'Ссылка недействительна')).toBeVisible();
    assert(!(await webhook(expired, memberChat)).reply_markup);
    console.log(
      'PASS: revoke during review, stale QR removal, expiry and exit from invalid links.',
    );

    const childUrl = openLink(await webhook(await create('child'), childChat));
    await recipient.goto(childUrl);
    await button(recipient, 'Сменить аккаунт').click();
    await login(recipient, child, childUrl);
    await expect(recipient.getByText(/Роль: ребёнок/)).toBeVisible();
    await button(recipient, 'Принять приглашение').click();
    await recipient.waitForURL('**/dashboard');
    await checkRole(child, 'child');
    await checkRoutes(recipient, origin, 'child');
    await recipient.goto(origin + '/settings');
    await button(recipient, 'Включить уведомления').click();
    await expect(button(recipient, 'Выключить уведомления')).toBeVisible();
    assert.deepEqual(await recipients(), []);
    await recipient.goto(origin + '/finance');
    await recipient.waitForURL('**/dashboard');
    await recipient.goto(origin + '/family');
    await expect(button(recipient, 'Создать приглашение')).toHaveCount(0);
    await owner.reload();
    await owner.getByLabel('Имя ребёнка').fill('Без входа');
    await button(owner, 'Добавить профиль').click();
    await expect(owner.locator('li').filter({ hasText: 'Без входа' })).toBeVisible();
    const childRow = owner.locator('li').filter({ hasText: 'Тестовый ребёнок' });
    await button(childRow, 'Исключить').click();
    await button(childRow, 'Подтвердить').click();
    await expect(childRow).toHaveCount(0);
    await recipient.reload();
    await recipient.waitForURL('**/onboarding');
    await checkRole(child, null);
    await button(owner, 'Покинуть семью').click();
    await button(owner, 'Подтвердить').click();
    await expect(owner.locator('main').getByRole('alert')).toContainText('Последний администратор');
    console.log(
      'PASS: child role, restricted finance, child without login, removal and last admin.',
    );
  } finally {
    server.off('message', onMessage);
    await recipientContext.close();
  }
}
