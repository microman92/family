import assert from 'node:assert/strict';
import AxeBuilder from '@axe-core/playwright';
import sharp from 'sharp';

export async function verifyNotes({ page, origin, client, familyId, checked }) {
  page.setDefaultTimeout(12000);
  const btn = (name) => page.getByRole('button', { name, exact: true });
  const label = (name) => page.getByLabel(name, { exact: true });
  const base = origin + '/notes?scope=private';
  const api = origin + '/api/v1/notes';
  async function change(click, status = 200, endpoint = api) {
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url() === endpoint && r.request().method() !== 'GET'),
      click(),
    ]);
    const body = await response.json();
    assert.equal(response.status(), status, JSON.stringify(body));
    if (status === 200)
      await page.getByText('Сохраняем…', { exact: true }).waitFor({ state: 'hidden' });
    return body.id;
  }
  await page.setViewportSize({ width: 320, height: 760 });
  await page.goto(base);
  await page.getByRole('link', { name: 'Рецепт', exact: true }).click();
  await label('Название').fill('Суп на ужин');
  assert.match(
    await page.getByRole('textbox', { name: 'Текст заметки' }).inputValue(),
    /Ингредиенты/,
  );
  await page
    .getByRole('textbox', { name: 'Текст заметки' })
    .fill(
      '## Ужин\n\n- [ ] Специи\n\n**Морковь**\n\n<script>alert(1)</script>\n\n[ссылка](javascript:alert(1))',
    );
  await label('Теги через запятую').fill('Ужин, суп');
  await btn('Предпросмотр').click();
  await page.getByText('Морковь', { exact: true }).waitFor();
  assert.equal(
    await page
      .locator('main script:not([src]),main a[href^="javascript:"]')
      .filter({ hasText: /alert|ссылка/ })
      .count(),
    0,
  );
  const id = await change(() => btn('Сохранить').click());
  await page.waitForURL(base + '&item=' + id);
  const article = page.getByRole('article');
  await article.waitFor();
  assert.equal(await article.locator('script,a').count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  const audit = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
    .analyze();
  assert.deepEqual(
    audit.violations.map((v) => [v.id, v.nodes[0]?.target]),
    [],
  );
  await btn('Изменить').click();
  await page.getByRole('textbox', { name: 'Текст заметки' }).fill('Черновик');
  checked(
    await client.rpc('note_command', {
      body: { family: familyId, scope: 'private', id, version: 1, action: 'pin' },
    }),
    'Concurrent note',
  );
  await change(() => btn('Сохранить').click(), 409);
  await page.getByText('Версия на сервере · 2').waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'Текст заметки' }).inputValue(), 'Черновик');
  await btn('Отбросить черновик и открыть новую версию').click();
  await change(() => article.getByRole('checkbox').click());
  await article.locator('input:checked').waitFor();
  await article.locator('strong').evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
    el.dispatchEvent(new Event('pointerup', { bubbles: true }));
  });
  await change(() => btn('Добавить в покупки').click());
  await page.getByText('Добавлено в покупки.').waitFor();
  await page.getByText('Создать задачу из заметки', { exact: true }).click();
  await change(() => btn('Создать задачу').click());
  const task = page.getByRole('link', { name: 'Суп на ужин', exact: true });
  await task.waitFor();
  const taskURL = await task.getAttribute('href');
  const endpoint = origin + '/api/v1/files/upload-intent';
  const upload = (file, status = 200) =>
    change(() => page.locator('input[type=file]').setInputFiles(file), status, endpoint);
  await upload({ name: 'bad.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('<svg/>') }, 400);
  await upload({ name: 'list.txt', mimeType: 'text/plain', buffer: Buffer.from('Carrot') });
  const file = page.getByRole('link', { name: /list.txt/ });
  await file.waitFor();
  const path = await file.getAttribute('href');
  const signed = await page.request.get(origin + path, { maxRedirects: 0 });
  assert.equal(signed.status(), 302);
  const fileURL = new URL(signed.headers().location);
  assert.equal(fileURL.origin, process.env.API_URL);
  const download = await page.request.get(fileURL.href);
  assert.equal(await download.text(), 'Carrot');
  async function remove() {
    page.once('dialog', (d) => d.accept());
    await change(() => btn('Удалить файл').click());
    await btn('Удалить файл').waitFor({ state: 'hidden' });
  }
  await remove();
  assert.equal((await page.request.get(origin + path)).status(), 403);
  await upload({
    name: 'photo.png',
    mimeType: 'image/png',
    buffer: await sharp({ create: { width: 12, height: 12, channels: 3, background: 'white' } })
      .png()
      .toBuffer(),
  });
  await page.getByRole('link', { name: /photo.webp/ }).waitFor();
  await remove();
  await page.goto(origin + taskURL);
  await page.getByRole('link', { name: /Заметка «Суп на ужин»/ }).waitFor();
  await page.goto(base + '&tag=ужин&q=Морковь');
  await page.getByRole('link', { name: /Суп на ужин/ }).click();
  await change(() => btn('В архив').click());
  await btn('Восстановить').waitFor();
  console.log(
    'PASS: private notes, safe Markdown, conflict, shopping, task links, files, search, archive, axe and 320px',
  );
}
