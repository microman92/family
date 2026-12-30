import assert from 'node:assert/strict';

export async function verifyCalendar({ page, origin, client, ownerId, checked, audit, button }) {
  await page.setViewportSize({ width: 320, height: 820 });
  await page.goto(origin + '/calendar?date=2027-02-28');
  await button('Показать').waitFor();
  await audit();
  await page.goto(origin + '/family');
  const profile = page.getByRole('link', { name: 'День рождения', exact: true });
  await profile.click();
  const field = page.getByLabel('Имя', { exact: true });
  await field.fill('Анна');
  await page.getByRole('combobox', { name: 'Месяц', exact: true }).selectOption('02');
  await page.getByLabel('День', { exact: true }).fill('29');
  await page.getByText('В невисокосный год отметим 28 февраля.').waitFor();
  assert.equal(await page.locator('fieldset input[type=checkbox]:checked').count(), 3);
  await audit();
  const save = async (label = 'Сохранить событие') => {
    const request = page.waitForResponse(
      (r) => r.url().endsWith('/api/v1/calendar/events') && r.request().method() === 'POST',
    );
    await button(label).click();
    const res = await request;
    assert.equal(res.status(), 200, await res.text());
    await button('Показать').waitFor();
  };
  await save();
  await page.goto(origin + '/family');
  await page.getByRole('link', { name: 'День рождения · 29.02' }).click();
  assert.equal(await field.inputValue(), 'Анна');
  await field.fill('Анна Петрова');
  await save();
  const rows = checked(
    await client
      .from('calendar_events')
      .select('id,start_day,year_known')
      .eq('created_by', ownerId),
    'Calendar',
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].start_day, '2000-02-29');
  assert.equal(rows[0].year_known, false);
  const link = (name) => page.getByRole('link', { name, exact: true });
  await page.goto(origin + '/calendar?date=2027-02-28&view=week');
  await link('Анна Петрова').waitFor();
  await link('Личное').click();
  await page.waitForURL(/scope=private/);
  assert.equal(await link('Анна Петрова').count(), 0);
  await link('Добавить событие').click();
  await page.getByLabel('Название события').fill('Личный план');
  await page.getByRole('combobox', { name: 'Повтор', exact: true }).selectOption('WEEKLY');
  await page.getByLabel('Связанная задача').selectOption('new');
  await page.getByLabel('Название задачи').fill('Позвонить');
  await page.getByLabel('Связанная заметка').selectOption('new');
  await page.getByLabel('Заголовок заметки').fill('Телефон');
  await save();
  await link('Список').click();
  await page.waitForURL(/view=list/);
  assert.equal(await link('Позвонить').count(), 1);
  const data = await page.request.get(
    origin + '/api/v1/calendar/events?date=2027-02-28&scope=family',
  );
  assert.deepEqual(
    (await data.json()).items.map((x) => x.title),
    ['Анна Петрова'],
  );
  await link('Личный план').first().click();
  await link('Открыть заметку').waitFor();
  await button('Пропустить эту дату').click();
  await save('Подтвердить');
  assert.equal(await link('Личный план').count(), 0);
  await page.goto(origin + '/calendar?date=2027-03-07&scope=private&view=week');
  await link('Личный план').click();
  await button('Удалить событие').click();
  await save('Подтвердить');
  assert.equal(await link('Личный план').count(), 0);
  console.log(
    'PASS: calendar month/week/list, 320px, axe, birthday/profile, visibility, linked task, note, skip and delete',
  );
}
