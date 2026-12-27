/**
 * (r) Kasa girişten sonra yalnız masa planında dururken internet kesilir.
 * Başka kasanın açtığı dolu masa kesintide de açılır ve hesabı alınır; bağlantı
 * gelince tek ödeme vardır. İki durum: az adisyon ve 100'den çok açık adisyon
 * (sunucu listeyi yüzer yüzer verir, aranan hesap en eskisidir).
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { duplicateOpIds, itemTotals, payments, ticketFull } from '../lib/db.mjs';
import { openTicketOn } from '../lib/flows.mjs';
import { addItem, expectTotals, goFloor, openTable, sel, sleep, TEXT, until, visible, waitBackOnline, waitConn, waitOfflineReady, waitQueueDrained } from '../lib/pos.mjs';

const TOTAL = 27_000;

async function outage(t, label, table) {
  const T = await openTicketOn(t, table);
  const { page, context } = await t.pairedDevice(label, 'lead');
  await goFloor(page);
  await waitOfflineReady(page);
  await sleep(6_000); // kesinti kopyasının yazılması için; satış ekranı bilerek hiç açılmaz
  await context.setOffline(true);
  await waitConn(page, TEXT.offline, 8_000);

  await openTable(page, table);
  await visible(sel.payCash(page), 10_000, `kesintide ${table} hesabı`);
  await sel.payCash(page).click();
  await visible(sel.cashDialog(page).getByText('270,00').first(), 5_000, 'nakit penceresinde ₺270');
  await until(async () => (await sel.tenderButtons(page).count()) > 0, { message: 'hazır tutar düğmesi yok' });
  await sel.tenderButtons(page).first().click();
  await sel.payQueued(page).click();
  await visible(sel.paidDialog(page).getByText(TEXT.queuedClose), 10_000, '"Kapandı (kuyrukta)"');
  assert.equal((await payments(T.id)).length, 0, 'kesikken sunucuda ödeme olmamalı');
  t.log(`${label}: kesintide ${table} (#${T.number}) açıldı, ₺270 nakit alındı`);

  await sel.paidDialog(page).getByRole('button', { name: TEXT.newSale }).click();
  await context.setOffline(false);
  await waitBackOnline(page);
  await waitQueueDrained(page, 30_000);
  await until(async () => (await ticketFull(T.id)).status === 'PAID', { timeoutMs: 20_000, message: 'hesap sunucuda kapanmadı' });
  const pays = await payments(T.id);
  assert.equal(pays.length, 1, `tek ödeme olmalı (bulunan ${pays.length})`);
  assert.equal(pays[0].amount, TOTAL);
  assert.equal(pays[0].offline, true, 'ödeme çevrimdışı işaretli');
  await expectTotals(() => itemTotals(T.id), { Tost: 3 }, 'eşitleme sonrası kalemler');
  assert.deepEqual(await duplicateOpIds(T.id), []);
  t.log(`${label}: bağlantı gelince tek ödeme, hesap kapalı`);
}

export default {
  name: 'r',
  title: 'Yalnız masalarda duran kasa: kesintide başka kasanın dolu masası ve 100+ adisyonun en eskisi açılır, tek ödeme alınır',
  timeoutMs: 240_000,
  async run(t) {
    const B = await t.apiTerminal('B', 'lead');
    await B.api.ensureDrawer();
    const [near, oldest] = await t.newTables(2, 'KES');
    for (const [i, table] of [oldest, near].entries()) {
      const A = await t.pairedDevice(`A${i + 1}`, 'lead');
      await openTable(A.page, table);
      await addItem(A.page, 'Tost', 3);
      const T = await openTicketOn(t, table);
      await expectTotals(() => itemTotals(T.id), { Tost: 3 }, `${table}: ürünler sunucuda`);
      await A.context.close();
    }

    await outage(t, 'C', near);
    for (let i = 0; i < 104; i++) await B.api.post('/pos/tickets', { id: randomUUID(), clientOpId: randomUUID() });
    const T = await openTicketOn(t, oldest);
    assert.ok(!(await B.api.get('/pos/tickets?view=OPEN')).some((x) => x.id === T.id), 'en eski hesap ilk sayfada olmamalı');
    await outage(t, 'D', oldest);
  },
};
