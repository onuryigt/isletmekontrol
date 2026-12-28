/**
 * Tablodan iki hücre kopyalanıp para kutusuna yapıştırılır: "1⏎200" tek tutara
 * dönüşmez, önceki bahşişle ödeme alınmaz. Düzeltilince ödeme bir kez yazılır.
 */
import assert from 'node:assert/strict';

import { payments, sql } from '../lib/db.mjs';
import { tableWithItem } from '../lib/flows.mjs';
import { sel, sleep, until, visible } from '../lib/pos.mjs';

const TWO_CELLS = '1\n200';

/** Panoya dış programdaki gibi çok satırlı metin koyar. */
const copy = (page, text) =>
  page.evaluate((value) => {
    document.addEventListener('copy', (e) => { e.preventDefault(); e.clipboardData.setData('text/plain', value); }, { once: true, capture: true });
    document.execCommand('copy');
  }, text);

export default {
  name: 'y',
  title: 'Para kutusuna iki hücre yapıştırmak yanlış bahşiş ya da ödeme yazmaz',
  timeoutMs: 120_000,
  async run(t) {
    const lead = await t.apiTerminal('Y-kasa', 'lead');
    await lead.api.ensureDrawer();
    const [table] = await t.newTables(1, 'Y');
    const { page, T } = await tableWithItem(t, 'A', 'lead', table, 'Çay');
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    const paste = async (field, text) => {
      await field.click();
      await copy(page, text);
      await field.focus();
      await page.keyboard.press('Control+A');
      await page.keyboard.press('Control+V');
    };

    await page.locator('button', { hasText: /^Ödeme al/ }).first().click();
    const tip = page.getByRole('textbox', { name: 'Serbest bahşiş' });
    await visible(tip, 10_000);
    const cash = page.locator('button', { hasText: /^Nakit/ }).last();
    await paste(tip, '5');
    await visible(page.getByText(/Bahşiş · ₺5,00/), 5_000);
    await paste(tip, TWO_CELLS);
    await until(async () => (await tip.inputValue()) === '' && !(await cash.isEnabled()), { message: 'iki hücre reddedilmeli, ödeme kapanmalı' });
    await page.keyboard.press('F8');
    await sleep(800);
    assert.equal((await payments(T.id)).length, 0);
    t.log('bahşişte iki hücre reddedildi, eski 5 TL ile ödeme alınmadı');

    await paste(tip, '3');
    await visible(page.getByText(/Bahşiş · ₺3,00/), 5_000);
    await cash.click();
    const dialog = sel.cashDialog(page);
    await visible(dialog, 5_000);
    const tendered = dialog.getByLabel('Alınan nakit').first();
    await paste(tendered, TWO_CELLS);
    await page.keyboard.press('Enter');
    await sleep(800);
    assert.equal((await payments(T.id)).length, 0, 'iki hücreyle nakit alınmamalı');
    await paste(tendered, '50\r\n');
    await until(async () => (await tendered.inputValue()).startsWith('50'), { message: 'tek hücre kabul edilmeli' });
    await dialog.getByRole('button', { name: /^Ödemeyi al/ }).click();
    await until(async () => (await payments(T.id)).length === 1, { message: 'ödeme yazılmalı' });
    const rows = await sql('SELECT amount, tip FROM pos_ticket_payments WHERE ticket_id = $1', [T.id]);
    assert.deepEqual(rows.map((r) => [r.amount, r.tip]), [[2000, 300]]);
    t.log('düzeltilince ₺20 + ₺3 bahşiş tek kayıt oldu');
  },
};
