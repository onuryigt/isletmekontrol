/**
 * (s) A kesikken masaya ürün ekler ve sekmesi kapanır (elektrik, yanlış dokunuş).
 * B aynı masayı kendi ekranından açar, yalnız sunucudaki ürünü görür ve nakit
 * alır. A yeniden açılınca kuyruktaki ürünler kaybolmamıştır: "Adisyon başka
 * cihazda kapandı" çakışması çıkar, ürünler tek yeni adisyona aktarılır.
 */
import assert from 'node:assert/strict';

import { duplicateOpIds, expireLock, itemTotals, payments, ticket, ticketFull, ticketsOfTerminal } from '../lib/db.mjs';
import { chooseConflict, expectConflict, tableWithItem } from '../lib/flows.mjs';
import { addItem, enterPin, expectQueued, expectTotals, openTable, sel, sleep, TEXT, until, visible, waitConn, waitOfflineReady, waitQueueDrained } from '../lib/pos.mjs';

/** Cihazda saklanan (sekme kapansa da kalan) kuyruk kaydı sayısı. */
const queued = (page) => page.evaluate(() => new Promise((resolve, reject) => {
  const open = indexedDB.open('ik-pos');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const db = open.result;
    const count = db.transaction('outbox').objectStore('outbox').count();
    count.onsuccess = () => { db.close(); resolve(count.result); };
    count.onerror = () => { db.close(); reject(count.error); };
  };
}));

export default {
  name: 's',
  title: 'Kesintide sekmesi kapanan kasa: öbür kasa hesabı ekrandan alır, dönünce ürünler tek yeni adisyona geçer',
  timeoutMs: 180_000,
  async run(t) {
    const lead = await t.apiTerminal('S-kasa', 'lead');
    await lead.api.ensureDrawer();
    const [tableName] = await t.newTables(1, 'S');
    const A = await tableWithItem(t, 'A', 'waiter', tableName, 'Çay');
    await expectTotals(() => itemTotals(A.T.id), { Çay: 1 }, 'ilk ürün sunucuda');
    await waitOfflineReady(A.page);
    await A.context.setOffline(true);
    await waitConn(A.page, TEXT.offline, 6_000);
    await addItem(A.page, 'Tost', 2);
    await expectQueued(A.page, 'A: ');
    await until(async () => (await queued(A.page)) === 2, { message: 'iki tost cihazda saklanmadı' });
    const url = A.page.url();
    await A.page.close();
    t.log('A kesikte: Tost +2 eklendi, sekme kapandı');

    // Tarayıcının çevrimdışı ayarı sekmeyle kalkar: havadaki son kilit yenilemesi ulaşabilir. Gerçek kesintide ulaşmaz.
    await sleep(1_500);
    await expireLock(A.T.id);
    const B = await t.pairedDevice('B', 'lead');
    await openTable(B.page, tableName);
    await visible(sel.payCash(B.page), 15_000, 'B: masanın hesabı');
    await sel.payCash(B.page).click();
    await visible(sel.cashDialog(B.page).getByText('20,00').first(), 5_000, 'B yalnız sunucudaki ₺20 tutarı görür');
    await sel.tenderButtons(B.page).first().click();
    await sel.cashDialog(B.page).getByRole('button', { name: /^Ödemeyi al/ }).click();
    await until(async () => (await ticket(A.T.id)).status === 'PAID', { message: 'B hesabı kapatamadı' });
    const [pay, ...more] = await payments(A.T.id);
    assert.equal(more.length, 0, 'tek ödeme');
    assert.equal(pay.amount, 2_000);
    t.log(`B: #${A.T.number} ekrandan ₺20 nakit alındı`);

    await A.context.setOffline(false);
    const page = await A.context.newPage();
    await page.goto(url);
    await enterPin(page, A.staff.name, A.staff.pin);
    await expectConflict(page, TEXT.conflictClosed);
    await chooseConflict(page, TEXT.moveToNew);
    await waitQueueDrained(page, 30_000);

    const others = await until(async () => {
      const r = (await ticketsOfTerminal(A.terminal.id)).filter((x) => x.id !== A.T.id);
      return r.length && (await itemTotals(r[0].id)).Tost === 2 ? r : null;
    }, { timeoutMs: 30_000, message: 'yeni adisyon (Tost 2) sunucuya gelmedi' });
    assert.equal(others.length, 1, `tek yeni adisyon (bulunan ${others.length})`);
    assert.equal(others[0].status, 'OPEN');
    await expectTotals(() => itemTotals(others[0].id), { Tost: 2 }, 'yeni adisyon');
    assert.deepEqual(await duplicateOpIds(others[0].id), []);
    await expectTotals(() => itemTotals(A.T.id), { Çay: 1 }, 'ödenmiş hesaba dokunulmaz');
    assert.equal((await ticketFull(A.T.id)).paidTotal, 2_000);
    assert.equal((await payments(A.T.id)).length, 1, 'eski hesapta tek ödeme kalır');
    t.log(`A döndü: iki tost tek yeni adisyonda (#${others[0].number}), eski hesapta tek ödeme`);
  },
};
