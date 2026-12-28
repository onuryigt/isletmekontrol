/**
 * Ortak kasa: garson kesintide ürün ekler, adedi ve kişi sayısını değiştirir, kasa kilitlenir.
 * Bağlantı dönünce kasaya başkası girer. Mutfağa gitmeyen sipariş ona sorulur, onaylayınca bir kez gider.
 */
import assert from 'node:assert/strict';

import { sql, ticketsOfTerminal } from '../lib/db.mjs';
import { addItem, enterPin, lockScreen, noPendingLines, openTable, sleep, until, waitOfflineReady, waitQueueDrained } from '../lib/pos.mjs';

export default {
  name: 'w',
  title: 'Ortak kasada mutfağa gitmeyen sipariş, kasaya sonra giren görevliye sorulur',
  timeoutMs: 150_000,
  async run(t) {
    const { page, context, terminal } = await t.pairedDevice('Ortak', 'lead');
    const { waiter, lead } = t.seed.staff;
    const [table] = await t.newTables(1, 'Devir');
    await page.reload();
    await lockScreen(page);
    await enterPin(page, waiter.name, waiter.pin);
    await openTable(page, table.name ?? table);
    await addItem(page, 'Çay');
    await until(() => noPendingLines(page), { message: 'Çay gönderilmedi' });
    await page.locator('button', { hasText: /^Gönder/ }).first().click();
    await sleep(1_500);
    const [T] = await ticketsOfTerminal(terminal.id);
    await openTable(page, table.name ?? table).catch(() => undefined);
    await waitOfflineReady(page, { requireIdb: false });
    await context.setOffline(true);
    await sleep(3_000);
    await addItem(page, 'Kahve', 2);
    await sleep(500);
    await lockScreen(page);
    await context.setOffline(false);
    await sleep(1_500);
    await enterPin(page, lead.name, lead.pin);
    await until(async () => (await sql('SELECT coalesce(sum(quantity),0)::float n FROM pos_ticket_lines WHERE ticket_id = $1 AND removed_at IS NULL', [T.id]))[0].n === 3, { timeoutMs: 40_000, message: 'kuyruk sunucuya gitmedi' });
    const sent = async () => (await sql('SELECT count(*)::int n FROM pos_ticket_lines WHERE ticket_id = $1 AND removed_at IS NULL AND sent_at IS NOT NULL', [T.id]))[0].n;
    await until(() => page.getByText(/mutfağa gönderilmedi/).first().isVisible(), { timeoutMs: 15_000, message: 'yeni görevliye uyarı çıkmadı' });
    t.log('uyarı: ' + (await page.getByText(/mutfağa gönderilmedi/).first().innerText()));
    assert.equal(await sent(), 1, 'onaysız gönderilmemeli');
    await page.locator('.MuiSnackbar-root button').first().click();
    await sleep(700);
    await page.getByRole('button', { name: /Mutfağa gönder/ }).first().click();
    await until(async () => (await sent()) === 2, { message: 'onaydan sonra mutfağa gitmedi' });
    const ev = await sql(`SELECT count(*)::int n FROM pos_ticket_events WHERE ticket_id = $1 AND type LIKE 'SEND%'`, [T.id]);
    t.log('gönderim olayı ' + ev[0].n);
  },
};
