/** Masada ödeme penceresini açıp vazgeçmek hesabı "istendi" göstermez; önceden istenmiş hesap korunur. */
import assert from 'node:assert/strict';

import { sql, ticketsOfTerminal } from '../lib/db.mjs';
import { addItem, noPendingLines, openTable, sleep, until } from '../lib/pos.mjs';

export default {
  name: 'x',
  title: 'Ödeme penceresinden vazgeçmek sahte hesap isteği bırakmaz',
  timeoutMs: 90_000,
  async run(t) {
    const { page, terminal } = await t.pairedDevice('X', 'lead');
    const [table] = await t.newTables(1, 'Vazgeç');
    await page.reload();
    await openTable(page, table.name ?? table);
    await addItem(page, 'Kahve');
    await until(() => noPendingLines(page), { message: 'kalem gönderilmedi' });
    await sleep(800);
    const [T] = await ticketsOfTerminal(terminal.id);
    const st = async () => (await sql('SELECT paying_at IS NOT NULL p, bill_requested_at IS NOT NULL b, status FROM pos_tickets WHERE id = $1', [T.id]))[0];
    for (const once of [false, true]) {
      if (once) await sql('UPDATE pos_tickets SET bill_requested_at = now(), version = version + 1 WHERE id = $1', [T.id]);
      if (once) { await page.reload(); await sleep(2_000); }
      await page.locator('button', { hasText: /^Ödeme al/ }).first().click();
      await until(async () => (await st()).p, { message: 'ödeme aşaması yazılmadı' });
      await sleep(800);
      await page.keyboard.press('Escape');
      await until(async () => !(await st()).p, { message: 'vazgeçince ödeme aşaması silinmedi' });
      await sleep(1_000);
      const s = await st(); t.log(`önceden istenmiş ${once}: ${JSON.stringify(s)}`);
      assert.deepEqual(s, { p: false, b: once, status: 'OPEN' });
    }
  },
};
