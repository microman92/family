import assert from 'node:assert/strict';
import AxeBuilder from '@axe-core/playwright';
import sharp from 'sharp';

export async function verifyMobile({ page, origin, client, ownerId, familyId, checked }) {
  page.setDefaultTimeout(10000);
  const button = (name) => page.getByRole('button', { name, exact: true });
  async function audit(label) {
    for (const width of [320, 375, 768, 1440]) {
      await page.setViewportSize({ width, height: 850 });
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        label + ' overflow ' + width,
      );
      if (width === 320 || width === 1440) {
        const { violations } = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
          .analyze();
        assert.deepEqual(
          violations.map((v) => [v.id, v.nodes[0].target, v.nodes[0].failureSummary]),
          [],
          label +
            ' axe ' +
            width +
            JSON.stringify(
              violations.map((v) => [v.id, v.nodes[0].target, v.nodes[0].failureSummary]),
            ).slice(0, 550),
        );
      }
    }
  }
  const product = { preset_id: 'food', planned_qty: 2, unit: 'кг' };
  checked(
    await client.from('shopping_items').insert([
      { ...product, title: 'Семейные яблоки', family_id: familyId, visibility: 'family' },
      { ...product, title: 'Личные груши', owner_user_id: ownerId, visibility: 'private' },
    ]),
    'Seed two scopes',
  );
  await page.goto(origin + '/settings');
  await page.getByLabel('Личный часовой пояс').selectOption('UTC');
  await button('Сохранить часовой пояс').click();
  await page.getByText('Часовой пояс сохранён.').waitFor();
  const res = await page.request.get(origin + '/api/v1/export/personal');
  assert.equal(res.status(), 200);
  assert.match(res.headers()['cache-control'], /no-store/);
  const json = await res.json();
  assert.equal(json.profile.timezone, 'UTC');
  assert.deepEqual(
    json.records.shopping_items.map((item) => item.title),
    ['Личные груши'],
  );
  await audit('settings');
  await page.getByRole('link', { name: 'Попробовать демоверсию' }).click();
  await button('Запустить демо').click();
  await page.getByText('Список покупок · 36').waitFor();
  const balance = page.getByRole('status').filter({ hasText: 'Карта' });
  const before = await balance.textContent();
  await button('Купить остаток · Груши').click();
  assert.notEqual(await balance.textContent(), before);
  await audit('demo');
  await button('Финансы').click();
  await page.getByText('Груши × 2').waitFor();
  await button('Очистить демо').click();
  await button('Запустить демо').click();
  assert.equal(await balance.textContent(), before);
  assert.equal(
    checked(await client.from('shopping_items').select('id'), 'Verify isolation').length,
    2,
  );
  console.log(
    'PASS: timezone, private export, deterministic demo, cleanup and responsive settings',
  );
  await page.goto(origin + '/shopping?scope=family');
  const record = page.locator('li[id^=purchase-]').filter({ hasText: 'Семейные яблоки' });

  const [read] = await Promise.all([
    page.waitForResponse(
      (r) => r.url().includes('upload-intent?') && r.request().method() === 'GET',
    ),
    record.getByRole('button', { name: 'Фото покупки' }).press('Enter'),
  ]);
  assert.equal(read.status(), 200);
  const photo = await sharp({
    create: { width: 80, height: 80, channels: 3, background: '#7d2944' },
  })
    .png()
    .toBuffer();
  const input = record.locator('input[type=file]');
  await input.setInputFiles({
    name: 'image.png',
    mimeType: 'image/png',
    buffer: Buffer.from('not a photo'),
  });
  await record.getByText(/Проверьте содержимое/).waitFor();
  await input.setInputFiles({ name: 'image.png', mimeType: 'image/png', buffer: photo });
  const link = record.getByRole('link', { name: /image.webp/ });
  await link.waitFor();
  const url = origin + (await link.getAttribute('href'));
  const signed = await page.request.get(url, { maxRedirects: 0 });
  assert.equal(signed.status(), 302);
  assert.equal(new URL(signed.headers().location).origin, process.env.API_URL);
  const img = record.getByAltText('Предпросмотр image.webp');
  await img.scrollIntoViewIfNeeded();
  await img.evaluate((el) => el.decode());
  await audit('photo');
  page.once('dialog', (d) => d.accept());
  await record.getByRole('button', { name: 'Удалить файл' }).click();
  await link.waitFor({ state: 'detached' });
  assert.equal((await page.request.get(url)).status(), 403);
  console.log(
    'PASS: upload, MIME validation, signed preview, deletion and 320/375/768/1440 px with axe',
  );
  await page.goto(origin + '/finance');
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  const paths = await page.evaluate(async () => {
    const cache = await caches.open('family-static-v1');
    return (await cache.keys()).map((req) => new URL(req.url).pathname).sort();
  });
  assert.deepEqual(paths, [
    '/family-180.png',
    '/family-192.png',
    '/family-512.png',
    '/family-maskable.png',
    '/manifest.webmanifest',
    '/offline.html',
  ]);
  const manifest = await page.request.get(origin + '/manifest.webmanifest');
  assert.equal((await manifest.json()).display, 'standalone');
  const session = await page.context().newCDPSession(page);
  const { installabilityErrors } = await session.send('Page.getInstallabilityErrors');
  await session.detach();
  assert.deepEqual(installabilityErrors, []);
  console.log('PASS: Chromium installability checks');
  await page.context().setOffline(true);
  try {
    await page.getByText(/Нет сети. Только просмотр/).waitFor();
    assert.equal(
      await page.evaluate(() => {
        const form = document.createElement('form');
        document.body.append(form);
        const event = new Event('submit', { cancelable: true, bubbles: true });
        form.dispatchEvent(event);
        form.remove();
        return event.defaultPrevented;
      }),
      true,
    );
    await page.goto(origin + '/dashboard?offline-test=1');
    await page.getByRole('heading', { name: 'Нет подключения' }).waitFor();
  } finally {
    await page.context().setOffline(false);
  }
  console.log('PASS: manifest, worker cache allow-list, offline read-only and navigation fallback');
}
