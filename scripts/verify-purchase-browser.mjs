import { dbContainer } from './local-target.mjs';
import { verifyCalendar } from './verify-calendar-browser.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';

// Only the owner created by this local run may own the disposable ledger.
export function cleanTestLedger(ownerId, familyId, email) {
  for (const id of [ownerId, familyId]) assert.match(id, /^[a-f0-9-]{36}$/);
  assert.match(email, /^family-responsive-[a-f0-9]{24}@example\.test$/);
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
      '-q',
      '-v',
      'ON_ERROR_STOP=1',
    ],
    {
      input: `
    begin;
    do $$ begin
      if not exists(select 1 from auth.users u join public.families f on f.created_by=u.id
        where u.id='${ownerId}' and u.email='${email}' and f.id='${familyId}')
        or exists(select 1 from public.family_members where family_id='${familyId}' and user_id<>'${ownerId}')
        then raise exception 'Unexpected fixture owner'; end if;
    end $$;
    create temporary table disposable_tx on commit drop as
      select id from public.finance_transactions where family_id='${familyId}' and actor_user_id='${ownerId}';
    -- Keep append-only rules in place for every other session. Delete only this test ledger.
    delete from public.calendar_events where family_id='${familyId}' or owner_user_id='${ownerId}';
    delete from private.task_series where family_id='${familyId}' or owner_user_id='${ownerId}';
    delete from public.tasks where family_id='${familyId}' or owner_user_id='${ownerId}';
    delete from public.notes where family_id='${familyId}' or owner_user_id='${ownerId}';
    set local session_replication_role=replica;
    create temporary table test_bills on commit drop as select id from public.recurring_bills where family_id='${familyId}';
    create temporary table test_dates on commit drop as select id from public.bill_occurrences where bill_id in (select id from test_bills);
    delete from public.bill_events where occurrence_id in (select id from test_dates);
    delete from public.bill_reminders where occurrence_id in (select id from test_dates);
    delete from public.bill_occurrences where id in (select id from test_dates);
    delete from private.bill_jobs where bill_id in (select id from test_bills);
    delete from public.recurring_bills where id in (select id from test_bills);
    delete from public.saving_goals where family_id='${familyId}';
    delete from public.debt_payment_allocations where financial_tx_id in (select id from disposable_tx);
    delete from public.debt_schedule where debt_id in (select id from public.debts where family_id='${familyId}');
    delete from public.debts where family_id='${familyId}';
    delete from public.budget_changes where budget_id in (select id from public.budgets where family_id='${familyId}');
    delete from public.budgets where family_id='${familyId}';
    delete from public.finance_origins where transaction_id in (select id from disposable_tx);
    delete from public.finance_comments where transaction_id in (select id from disposable_tx);
    delete from private.purchase_commands where transaction_id in (select id from disposable_tx);
    delete from public.purchase_events where financial_tx_id in (select id from disposable_tx);
    delete from public.financial_audit where transaction_id in (select id from disposable_tx);
    delete from public.ledger_postings where transaction_id in (select id from disposable_tx);
    delete from public.finance_transactions where id in (select id from disposable_tx);
    set local session_replication_role=origin;
    delete from public.finance_categories where family_id='${familyId}';
    delete from public.finance_accounts where family_id='${familyId}';
    commit;
  `,
    },
  );
}

export async function verifyPurchaseBrowser({
  page,
  origin,
  client,
  ownerId,
  email,
  familyId,
  checked,
  cronSecret,
  reminderSecret,
}) {
  const button = (name) => page.getByRole('button', { name, exact: true });
  const amount = page.locator('input[name=amount]');
  const waitText = (value) => page.getByText(value, { exact: true }).first().waitFor();
  const shopping = origin + '/shopping?scope=family';
  const finance = origin + '/finance?scope=family';
  const noOverflow = async () =>
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
    );
  const audit = async () => {
    await noOverflow();
    const result = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
      .analyze();
    assert.deepEqual(
      result.violations.map((v) => [v.id, v.nodes[0]?.target]),
      [],
    );
  };
  const checkBalance = async (cash, expense, debt) => {
    const rows = checked(
      await client.from('finance_balances').select('subtype,balance').eq('family_id', familyId),
      'Balances',
    );
    for (const [type, value] of Object.entries({ cash, expense_nominal: expense, payable: debt })) {
      assert.equal(rows.find((r) => r.subtype === type)?.balance, String(value), type);
    }
  };
  page.setDefaultTimeout(9000);
  try {
    if (process.argv.includes('--calendar-only')) {
      await verifyCalendar({ page, origin, client, ownerId, checked, audit, button });
      return;
    }
    if (process.argv.includes('--bills-only')) {
      await page.setViewportSize({ width: 320, height: 810 });
      await page.goto(finance);
      await button('Начальный остаток').click();
      await amount.fill('100000');
      await button('Подтвердить').click();
      await button('Записать расход').waitFor();
      const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tashkent' }).format(
        new Date(),
      );
      const queued = checked(
        await client.rpc('record_bill', {
          v: 'family',
          scope_id: familyId,
          req: randomUUID(),
          body: {
            action: 'create',
            title: 'Проверка очереди',
            amount: '30000',
            account: 'cash',
            category: 'utilities',
            responsible: ownerId,
            start: day,
            end: day,
            rule: 'FREQ=DAILY',
            reminder: null,
          },
        }),
        'Queue recurring',
      );
      const cron = origin + '/api/cron/recurring';
      assert.equal((await page.request.get(cron)).status(), 401);
      const runs = await Promise.all(
        [1, 2].map(() =>
          page.request.get(cron, { headers: { authorization: 'Bearer ' + cronSecret } }),
        ),
      );
      for (const run of runs) assert.equal(run.status(), 200, await run.text());
      const dates = checked(
        await client.from('bill_agenda').select('id').eq('bill_id', queued),
        'Duplicate check',
      );
      assert.equal(dates.length, 1);
      await page.goto(origin + '/finance/recurring?scope=family');
      await button('Новый платёж').click();
      await page.getByLabel('Название платежа').fill('Домашний интернет');
      await amount.fill('20000');
      await page.locator('input[name=start]').fill(day);
      await page.locator('input[name=end]').fill(day);
      await audit();
      const save = page.waitForResponse(
        (r) => r.request().method() === 'POST' && r.url().endsWith('/api/v1/finance/recurring'),
      );
      await button('Сохранить шаблон').click();
      const res = await save;
      assert.equal(res.status(), 200, await res.text());
      assert.equal((await res.json()).delayed, false);
      await waitText('Домашний интернет');
      await checkBalance(100000, 0, 0);
      await page.goto(origin + '/calendar');
      await page.getByRole('link', { name: 'Домашний интернет', exact: true }).waitFor();
      const dispatchUrl = origin + '/api/cron/telegram-reminders';
      assert.equal((await page.request.post(dispatchUrl)).status(), 401);
      const attempts = await Promise.all(
        [1, 2].map(() =>
          page.request.post(dispatchUrl, {
            headers: { authorization: 'Bearer ' + reminderSecret },
          }),
        ),
      );
      for (const r of attempts) assert.equal(r.status(), 200, await r.text());
      await page.goto(origin + '/notifications');
      const link = page.getByRole('link', { name: 'Домашний интернет', exact: true });
      await link.waitFor();
      assert.equal(await link.count(), 1);
      await audit();
      const row = page.getByRole('article').filter({ has: link });
      await row.getByRole('button', { name: /Прочитано/ }).click();
      await row.getByText('Прочитано', { exact: true }).filter({ visible: true }).waitFor();
      await row.locator('small').waitFor();
      await page.reload();
      await row.locator('small').waitFor();
      await link.click();
      await button('Оплачено').click();
      await page.getByLabel('Фактическая сумма, сум').fill('18000');
      await audit();
      const response = page.waitForResponse(
        (r) => r.request().method() === 'POST' && r.url().endsWith('/pay'),
      );
      await button('Подтвердить оплату').click();
      const first = await response;
      assert.equal(first.status(), 200, await first.text());
      const replay = await page.request.post(first.url(), {
        headers: { origin },
        data: first.request().postDataJSON(),
      });
      assert.equal(replay.status(), 200, await replay.text());
      assert.deepEqual(await replay.json(), await first.json());
      await checkBalance(82000, 18000, 0);
      const report = checked(
        await client.rpc('finance_report', {
          scope_name: 'family',
          scope_id: familyId,
          filters: { source: 'recurring' },
          page_start: 0,
          page_size: 5,
        }),
        'Recurring',
      );
      assert.equal(report.count, 1);
      assert.equal(report.expense, '18000');
      await page.goto(origin + '/notifications');
      assert.equal(await link.count(), 0);
      await page.getByLabel('Тип уведомлений').selectOption('bill');
      await page.waitForURL(/kind=bill/);
      await button('Прочитать все').click();
      await page.getByText('Непрочитанных в этом разделе — 0').waitFor();
      await page.getByText('Когда напоминать').click();
      await page.getByRole('group', { name: 'Задачи', exact: true }).getByLabel('За час').check();
      await button('Сохранить сроки').click();
      await page.getByText('Настройки сохранены.').waitFor();
      await page.reload();
      await page.getByText('Когда напоминать').click();
      assert.equal(
        await page
          .getByRole('group', { name: 'Задачи', exact: true })
          .getByLabel('За час')
          .isChecked(),
        true,
      );
      await page.goto(origin + '/finance/recurring?scope=family&view=paid');
      await waitText('Домашний интернет');
      await page.getByRole('link', { name: 'В журнале', exact: true }).click();
      await page.getByRole('link', { name: 'К платежу', exact: true }).waitFor();
      console.log(
        'PASS: two cron runs, one due date, calendar, reminder, repeated payment and journal, 320px and axe',
      );
      return;
    }
    if (process.argv.includes('--goals-only')) {
      await page.setViewportSize({ width: 320, height: 810 });
      await page.goto(finance);
      await button('Начальный остаток').click();
      await amount.fill('300000');
      await button('Подтвердить').click();
      await button('Записать расход').waitFor();
      await page.getByRole('link', { name: 'Накопления', exact: true }).first().click();
      await button('Новая цель').click();
      await page.getByLabel('Название цели').fill('Путешествие');
      await page.getByLabel('Сумма цели, сум').fill('250000');
      await page.getByLabel('Желаемая дата').fill('2030-06-30');
      await page.getByLabel('Значок').selectOption('trip');
      await audit();
      const saveGoal = async (label) => {
        const sent = page.waitForResponse(
          (r) => r.request().method() === 'POST' && r.url().includes('/api/v1/finance/goals'),
        );
        await button(label).click();
        const response = await sent;
        assert.equal(response.status(), 200, await response.text());
      };
      await saveGoal('Создать цель');
      await button('Пополнить').click();
      await page.getByLabel('Сумма перевода, сум').fill('200000');
      await saveGoal('Перевести в цель');
      await waitText('80%');
      await checkBalance(100000, 0, 0);
      await audit();
      const report = checked(
        await client.rpc('finance_report', {
          scope_name: 'family',
          scope_id: familyId,
          filters: { source: 'goal' },
          page_start: 0,
          page_size: 5,
        }),
        'Goal report',
      );
      assert.equal(report.count, 1);
      assert.equal(report.entries[0].amount, '200000');
      for (const key of ['income', 'expense', 'cash_flow']) assert.equal(report[key], '0');
      await page.getByRole('link', { name: 'Переводы цели' }).click();
      await waitText('Пополнение цели · Путешествие');
      await page.getByRole('link', { name: 'К цели', exact: true }).click();
      await button('Снять').click();
      await page.getByLabel('Сумма перевода, сум').fill('50000');
      await saveGoal('Подтвердить снятие');
      await waitText('60%');
      await checkBalance(150000, 0, 0);
      await button('Изменить').click();
      await page.getByLabel('Сумма цели, сум').fill('120000');
      await saveGoal('Сохранить изменения');
      await waitText('125%');
      await page.goto(origin + '/dashboard');
      await page.getByRole('region', { name: 'Семейные накопления' }).getByText('125%').waitFor();
      await page.getByRole('link', { name: 'Все цели' }).click();
      await button('Завершить').click();
      await saveGoal('Завершить цель');
      await page.getByText(/Цель завершена/).waitFor();
      await page.getByRole('link', { name: 'Личное', exact: true }).click();
      await page.getByRole('heading', { name: 'Мои цели' }).waitFor();
      assert.equal(await page.getByRole('progressbar').count(), 0);
      await noOverflow();
      console.log(
        'PASS: 200000 saved without expenses, withdrawal, overfunding, edit, history, dashboard and private isolation at 320px.',
      );
      return;
    }
    if (process.argv.includes('--debts-only')) {
      const url = origin + '/finance/debts?scope=family';
      await page.setViewportSize({ width: 320, height: 810 });
      await page.goto(url);
      await button('Новый договор').click();
      await page.getByLabel('Кому должны').fill('Тестовый кредит');
      await page.getByLabel('Первый взнос').fill('2030-01-31');
      await page.getByLabel('Число ежемесячных взносов').fill('3');
      const setParts = async (principal, interest, fee) => {
        for (const [name, value] of Object.entries({ principal, interest, fee }))
          await page.locator('input[name=' + name + ']').fill(String(value));
      };
      const submitDebt = async (label) => {
        const pending = page.waitForResponse(
          (r) => r.request().method() === 'POST' && r.url().includes('/api/v1/finance/debts'),
        );
        await button(label).click();
        const result = await pending;
        assert.equal(result.status(), 200, await result.text());
      };
      await setParts(60000, 6000, 900);
      await audit();
      await submitDebt('Сохранить договор');
      await button('Внести платёж').waitFor();
      await checkBalance(60000, 0, 0);
      await page.goto(finance);
      await button('Записать расход').click();
      await page.locator('input[name=description]').fill('Покупка на заёмные деньги');
      await page.locator('select[name=category]').selectOption('food');
      await amount.fill('10000');
      await button('Подтвердить').click();
      await waitText('Покупка на заёмные деньги');
      await checkBalance(50000, 10000, 0);
      await page.getByRole('link', { name: 'Долги и кредиты' }).click();
      await button('Внести платёж').click();
      await setParts(10000, 2000, 300);
      await submitDebt('Подтвердить платёж');
      await waitText('История платежей · 1');
      await checkBalance(37700, 12300, 0);
      await page.getByText('График · 3', { exact: true }).click();
      await page.getByText(/Частично оплачено/).waitFor();
      await audit();
      const book = async () =>
        await (await page.request.get(origin + '/api/v1/finance/debts?scope=family')).json();
      const partial = await book();
      assert.equal(partial.debts[0].balance, '50000');
      assert.equal(new Set(partial.events.map((e) => e.source_id)).size, 3);
      await page.goto(origin + '/calendar?date=2030-01-31&view=list');
      const dates = page.getByRole('region', { name: 'Расписание' });
      await dates.getByRole('link', { name: 'Тестовый кредит' }).first().waitFor();
      assert.equal(await dates.getByRole('link', { name: 'Тестовый кредит' }).count(), 1);
      for (const month of ['02', '03']) {
        const view = await page.request.get(
          origin + '/api/v1/calendar/events?kind=debt&date=2030-' + month + '-01',
        );
        assert.equal(
          (await view.json()).items.filter((i) => i.title === 'Тестовый кредит').length,
          1,
        );
      }
      await dates.getByRole('link', { name: 'Тестовый кредит' }).first().click();
      await button('Внести платёж').waitFor();
      await page.goto(origin + '/finance/transactions?scope=family&source=debt');
      await page.getByText('Взнос · Тестовый кредит', { exact: true }).waitFor();
      await noOverflow();
      await page.goto(origin + '/finance/debts?scope=private');
      await button('Новый договор').waitFor();
      assert.equal(await page.getByText('Тестовый кредит', { exact: true }).count(), 0);
      console.log(
        'PASS: loan, spending, principal, interest, fee, calendar, journal, mobile and privacy.',
      );
      return;
    }
    const product = checked(
      await client
        .from('shopping_items')
        .insert({
          family_id: familyId,
          visibility: 'family',
          title: 'Яблоки',
          preset_id: 'food',
          planned_qty: 2,
          unit: 'кг',
          planned_unit_price: 10000,
        })
        .select('id')
        .single(),
      'Create test plan',
    );
    await page.setViewportSize({ width: 320, height: 810 });
    await page.goto(finance);
    await button('Начальный остаток').click();
    await amount.fill('100000');
    await audit();
    await button('Подтвердить').click();
    await button('Записать расход').waitFor();
    await checkBalance(100000, 0, 0);
    await page.goto(shopping);
    await button('Куплено').click();
    await page.locator('input[name=quantity]').fill('0.75');
    await amount.fill('120000');
    await button('Записать покупку').click();
    await page.getByText(/Недостаточно денег/).waitFor();
    await checkBalance(100000, 0, 0);
    await amount.fill('15000');
    await audit();
    await button('Записать покупку').click();
    await waitText('Куплено 0.75 из 2 кг · Осталось 1.25 кг');
    await checkBalance(85000, 15000, 0);
    await page.goto(finance);
    await button('Исправить').click();
    await page.locator('input[name=quantity]').fill('1');
    await amount.fill('20000');
    await button('Подтвердить').click();
    await page.locator('small').filter({ hasText: 'Исправление' }).first().waitFor();
    await checkBalance(80000, 20000, 0);
    await page.goto(shopping);
    await button('Куплено').click();
    await page.locator('select[name=payment]').selectOption('payable');
    await amount.fill('12000');
    await button('Записать покупку').click();
    await waitText('Куплено полностью');
    await checkBalance(80000, 32000, 12000);
    await page.goto(finance);
    await button('Погасить долг').click();
    await button('Подтвердить оплату').click();
    await page.locator('small').filter({ hasText: 'Долг погашен' }).first().waitFor();
    await checkBalance(68000, 32000, 0);
    await audit();
    await page
      .locator('li')
      .filter({ hasText: 'Долг погашен ·' })
      .getByRole('button', { name: 'Вернуть покупку' })
      .click();
    await button('Подтвердить возврат').click();
    await page.locator('small').filter({ hasText: 'Отмена покупки' }).nth(1).waitFor();
    await checkBalance(80000, 20000, 0);
    await page.goto(finance.replace('family', 'private'));
    await button('Начальный остаток').waitFor();
    assert.equal(await page.getByText('Яблоки', { exact: true }).count(), 0);
    await page.setViewportSize({ width: 1366, height: 860 });
    await page.goto(finance);
    await button('Записать расход').click();
    await page.locator('input[name=description]').fill('Такси');
    await page.locator('select[name=category]').selectOption('transport');
    await amount.fill('5000');
    await button('Подтвердить').click();
    await waitText('Такси');
    await checkBalance(75000, 25000, 0);
    await page.getByRole('link', { name: 'Все операции' }).click();
    await page.getByRole('heading', { name: 'Журнал' }).waitFor();
    await audit();
    // Real parallel requests, first with the same key and then with competing versions.
    const buy = (key, version, time) =>
      client.rpc('post_purchase_operation', {
        target_visibility: 'family',
        target_family: familyId,
        operation: 'purchase',
        request_key: key,
        happened_at: time,
        item_id: product.id,
        expected_version: version,
        quantity: '0.5',
        amount_uzs: '10000',
      });
    const row = checked(
      await client.from('shopping_items').select('version').eq('id', product.id).single(),
      'Product version',
    );
    const req = randomUUID(),
      time = new Date().toISOString();
    const duplicate = await Promise.all([buy(req, row.version, time), buy(req, row.version, time)]);
    assert.equal(checked(duplicate[0], 'Purchase'), checked(duplicate[1], 'Concurrent replay'));
    const competing = await Promise.all([
      buy(randomUUID(), row.version + 1, time),
      buy(randomUUID(), row.version + 1, time),
    ]);
    assert.equal(competing.filter((r) => !r.error).length, 1);
    assert.equal(competing.find((r) => r.error)?.error.message, 'Item changed');
    await checkBalance(55000, 45000, 0);
    await page.goto(finance);
    await button('Добавить счёт').click();
    await page.getByLabel('Название счёта').fill('Тестовая карта');
    await button('Сохранить').click();
    await waitText('Тестовая карта');
    await button('В архив «Тестовая карта»').click();
    await button('Подтвердить архивирование').click();
    await button('Восстановить «Тестовая карта»').click();
    await button('Сохранить').click();
    await button('Перевести').waitFor();
    await button('Новая категория').click();
    await page.getByLabel('Тип категории').selectOption('income');
    await page.getByLabel('Название категории').fill('Премия');
    await button('Сохранить').click();
    await waitText('Категория добавлена.');
    await button('Записать доход').click();
    await page.getByLabel('Источник дохода').fill('За декабрь');
    await page.locator('select[name=category]').selectOption({ label: 'Премия' });
    await amount.fill('20000');
    await button('Подтвердить').click();
    await waitText('За декабрь');
    await checkBalance(75000, 45000, 0);
    await page.setViewportSize({ width: 320, height: 810 });
    await button('Перевести').click();
    await amount.fill('30000');
    await page.getByLabel('Комментарий', { exact: true }).fill('Аванс на ремонт');
    await audit();
    await button('Подтвердить').click();
    await waitText('Перевод выполнен.');
    await checkBalance(45000, 45000, 0);
    const balances = checked(
      await client.from('finance_balances').select('subtype,balance').eq('family_id', familyId),
      'Transfer balances',
    );
    assert.equal(balances.find((r) => r.subtype === 'card').balance, '30000');
    assert.equal(balances.find((r) => r.subtype === 'income_nominal').balance, '20000');
    await page.getByRole('link', { name: 'История счёта «Тестовая карта»' }).click();
    await waitText('Перевод между счетами');
    await page.getByLabel('Тип операции').selectOption('transfer');
    await page.getByLabel('Поиск', { exact: true }).fill('ремонт');
    await button('Применить').click();
    await page.waitForURL((url) => url.searchParams.get('q') === 'ремонт');
    await waitText('Перевод между счетами');
    await page.getByText('Подробности', { exact: true }).click();
    await button('Добавить комментарий').click();
    await page.getByLabel('Комментарий', { exact: true }).fill('Получено');
    await button('Сохранить').click();
    const comment = page.locator('details p').filter({ hasText: 'Получено' });
    await comment.waitFor({ state: 'attached' });
    await page.reload();
    const details = page.locator('details').filter({ hasText: 'Получено' });
    if (!(await details.evaluate((node) => node.open))) await details.locator('summary').click();
    await comment.waitFor();
    assert.equal(await comment.count(), 1);
    await audit();
    await page.goto(origin + '/finance/transactions?scope=family&category=transport');
    const taxi = page.locator('li').filter({ hasText: 'Такси' });
    await taxi.locator('summary').click();
    await taxi.getByRole('button', { name: 'Изменить', exact: true }).click();
    await page.getByLabel('Причина изменения').fill('Уточнение стоимости');
    await page.locator('input[name=description]').fill('Поездка');
    await amount.fill('6000');
    await button('Сохранить исправление').click();
    await waitText('Поездка');
    await checkBalance(44000, 46000, 0);
    const ride = page.locator('li').filter({ hasText: 'Поездка' });
    await ride.locator('summary').click();
    await button('Вернуть деньги').click();
    await amount.fill('1000');
    await page.getByLabel('Причина изменения').fill('Частичный возврат');
    await audit();
    await button('Подтвердить возврат').click();
    await page.locator('small').filter({ hasText: 'Возврат ·' }).first().waitFor();
    await checkBalance(45000, 45000, 0);
    const report = page.getByRole('region', { name: 'Итоги по фильтрам' });
    assert.match(await report.innerText(), /5\s000 сум/);
    const csvURL = await report.getByRole('link', { name: 'Скачать CSV' }).getAttribute('href');
    const csv = await page.request.get(new URL(csvURL, origin).href);
    assert.equal(csv.status(), 200);
    const content = await csv.text();
    assert.ok(
      content.includes('Частичный возврат') &&
        content.includes('Уточнение стоимости') &&
        !content.includes('Яблоки'),
    );
    assert.equal(content.trim().split('\r\n').length, 5);
    assert.equal(
      (await page.request.get(origin + '/api/v1/export?scope=family&to=bad')).status(),
      400,
    );
    const privateCSV = await page.request.get(origin + '/api/v1/export?scope=private');
    assert.equal(privateCSV.status(), 200);
    assert.ok(!(await privateCSV.text()).includes('Поездка'));
    await noOverflow();
    console.log('PASS: edit, partial refund, report and scoped CSV at 320px.');
    const budgets = origin + '/finance/budgets?scope=family';
    await page.goto(budgets);
    await button('Задать лимит · Общий лимит').click();
    const saveLimit = async (value) => {
      await page.getByLabel('Лимит на месяц, сум').fill(value);
      const saved = page.waitForResponse(
        (r) => r.url().includes('/api/v1/finance/budgets') && r.request().method() === 'PUT',
      );
      await button('Сохранить лимит').click();
      const res = await saved;
      assert.equal(res.status(), 200, await res.text());
    };
    await saveLimit('55000');
    const total = page.getByRole('region', { name: 'Общий лимит' });
    await total.getByRole('progressbar').waitFor();
    await button('Добавить категорию · Лимиты по категориям').click();
    await page.getByLabel('Категория расхода').selectOption('food');
    await saveLimit('50000');
    const food = page.getByRole('region', { name: 'Продукты', exact: true });
    await food.getByText('80%', { exact: true }).waitFor();
    await audit();
    await page.goto(finance);
    await button('Записать расход').click();
    await page.locator('input[name=description]').fill('Обед');
    await page.locator('select[name=category]').selectOption('food');
    await amount.fill('10000');
    await button('Подтвердить').click();
    await waitText('Обед');
    await page
      .getByRole('region', { name: 'Семейный бюджет' })
      .getByText('100%', { exact: true })
      .waitFor();
    await page.goto(budgets);
    await food.getByText('100%', { exact: true }).waitFor();
    await total.getByText('100%', { exact: true }).waitFor();
    await button('Изменить лимит · Продукты').click();
    await saveLimit('40000');
    await food.getByText(/Перерасход 10\s000 сум/).waitFor();
    await page.getByText('История лимитов · 3', { exact: true }).click();
    await audit();
    await page.goto(finance);
    await button('Записать расход').click();
    await page.locator('input[name=description]').fill('Хлеб');
    await page.locator('select[name=category]').selectOption('food');
    await amount.fill('1000');
    await button('Подтвердить').click();
    await waitText('Хлеб');
    await page.goto(origin + '/dashboard');
    await page
      .getByRole('region', { name: 'Семейный бюджет' })
      .getByText(/Перерасход 1\s000 сум/)
      .waitFor();
    await noOverflow();
    const result = await page.request.get(origin + '/api/v1/finance/budgets?scope=family');
    assert.equal(result.status(), 200);
    const budget = await result.json();
    assert.equal(budget.overall.actual, '56000');
    assert.equal(budget.categories.find((c) => c.category === 'food').actual, '51000');
    await page.goto(budgets);
    await page.getByRole('link', { name: 'Личное', exact: true }).click();
    await button('Задать лимит · Общий лимит').waitFor();
    assert.equal(await page.getByRole('progressbar').count(), 0);
    console.log(
      'PASS: food purchase + manual expense, 80/100/over, history, widgets, private budget and unrestricted spending.',
    );

    await page.goto(origin + '/finance/transactions?scope=private');
    assert.equal(await page.getByText('Перевод между счетами', { exact: true }).count(), 0);
    console.log(
      'PASS: card, archive, income category, transfer, comments, history and mobile filters.',
    );
    console.log(
      'PASS: partial, correction, payable, settlement, return, manual expense, private isolation, concurrent checkout, axe and 320px.',
    );
  } finally {
    await page.goto('about:blank');
    cleanTestLedger(ownerId, familyId, email);
  }
}
