import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import AxeBuilder from '@axe-core/playwright';
import { cleanTestLedger } from './verify-purchase-browser.mjs';

export async function verifyAnalytics({ client, page, origin, ownerId, familyId, email, checked }) {
  const happened_at = new Date().toISOString();
  const meta = {
    v: 'family',
    fam: familyId,
    account_ref: 'cash',
    destination: null,
    happened_at,
    comment_body: null,
  };
  const post = (op, amount_uzs, category_ref) =>
    client.rpc('post_manual_operation', {
      ...meta,
      op,
      request_key: randomUUID(),
      amount_uzs,
      category_ref,
      label: 'Только в журнале',
    });
  page.setDefaultTimeout(12000);
  try {
    checked(await post('income', '100000', 'salary'), 'Income');
    const expense = checked(await post('expense', '3000', 'food'), 'Expense');
    checked(
      await client.rpc('adjust_finance', {
        ...meta,
        account_ref: null,
        target: expense,
        mode: 'refund',
        reason_text: 'Возврат',
        request_key: randomUUID(),
        amount_uzs: '1000',
        category_ref: null,
        label: null,
      }),
      'Refund',
    );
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
        .select('id,version')
        .single(),
      'Plan',
    );
    checked(
      await client.rpc('post_purchase_operation', {
        target_visibility: 'family',
        target_family: familyId,
        operation: 'purchase',
        request_key: randomUUID(),
        happened_at,
        item_id: product.id,
        expected_version: product.version,
        quantity: '0.5',
        amount_uzs: '10000',
      }),
      'Purchase',
    );
    const ledger = checked(
      await client
        .from('ledger_postings')
        .select('amount_signed,finance_accounts!inner(kind)')
        .eq('finance_accounts.family_id', familyId),
      'Ledger',
    );
    const sum = (kind) =>
      ledger
        .filter((r) => r.finance_accounts.kind === kind)
        .reduce((n, r) => n + BigInt(r.amount_signed), 0n);
    assert.deepEqual([sum('income'), sum('expense'), sum('asset')], [-100000n, 12000n, 88000n]);
    const get = async (query) => {
      const response = await page.request.get(origin + '/api/v1/analytics?' + query);
      assert.equal(response.status(), 200, await response.text());
      return response.json();
    };
    const result = await get('scope=family');
    assert.deepEqual(
      [result.income, result.expense, result.cash_flow, result.balance],
      ['100000', '12000', '88000', '88000'],
    );
    assert.deepEqual([result.shopping.plan, result.shopping.actual], ['5000', '10000']);
    assert.equal(
      result.categories.reduce((n, c) => n + BigInt(c.value), 0n),
      sum('expense'),
    );
    assert.equal((await get('scope=private')).count, 0);
    assert.equal(
      (
        await get(
          'scope=family&period=week&author=' +
            ownerId +
            '&category=food&account=' +
            result.assets[0].id,
        )
      ).expense,
      '12000',
    );
    const invalid = await page.request.get(
      origin + '/api/v1/analytics?period=custom&from=2026-01-02&to=2026-01-01',
    );
    assert.equal(invalid.status(), 400);
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto(origin + '/dashboard');
    const money = page.getByRole('region', { name: 'Сводка финансов' });
    await money.getByText('12 000 сум', { exact: true }).first().waitFor();
    assert.equal(await page.getByText('Только в журнале').count(), 0);
    await page.getByText('Обновлён финансовый журнал').first().waitFor();
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
    );
    await money.getByRole('link', { name: /Расходы за месяц/ }).click();
    await page.locator('main dl').getByText('12 000 сум').waitFor();
    await page.locator('main summary').click();
    const amounts = (text) => text.replace(/[^\d-]/g, '');
    const region = page.getByRole('region', { name: 'Суммы по месяцам' });
    assert.equal(await region.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true);
    assert.ok(await region.getByText('Доходы', { exact: true }).last().isVisible());
    const row = await page.locator('main tfoot td').allTextContents();
    assert.deepEqual(row.map(amounts), ['100000', '12000', '88000']);
    assert.deepEqual(
      (await page.locator('main tbody td').allTextContents()).map(amounts),
      row.map(amounts),
    );
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
    );
    const audit = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
      .analyze();
    assert.deepEqual(
      audit.violations.map((v) => [v.id, v.nodes[0]?.target]),
      [],
    );
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator('select[name=period]').selectOption('custom');
    await page.locator('input[name=from]').fill(result.today);
    await page.locator('input[name=to]').fill(result.today);
    await page.locator('select[name=category]').selectOption('food');
    await page.getByRole('button', { name: 'Применить' }).click();
    await page.waitForURL(/period=custom/);
    const href = await page.getByRole('link', { name: 'Скачать CSV' }).getAttribute('href');
    assert.match(href, /category=food/);
    const csv = await page.request.get(origin + href);
    assert.ok(csv.ok());
    const entries = (await csv.text())
      .trim()
      .split(/\r?\n/)
      .slice(1)
      .map((line) => line.split(',').slice(-3).map(BigInt));
    assert.equal(entries.length, 3);
    assert.equal(
      entries.reduce((n, e) => n + e[1], 0n),
      sum('expense'),
    );
    assert.equal(
      entries.reduce((n, e) => n + e[2], 0n),
      -sum('expense'),
    );
    await page.goto(origin + '/dashboard?scope=private');
    assert.equal(await page.getByText('12 000 сум').count(), 0);
    await page.getByText('Мои деньги', { exact: true }).first().waitFor();
    console.log(
      'PASS: ledger, dashboard, scoped analytics, forecasts, filters, chart table, CSV and axe',
    );
  } finally {
    cleanTestLedger(ownerId, familyId, email);
  }
}
