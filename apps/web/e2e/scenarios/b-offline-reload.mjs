/**
 * (b) Kesikken sayfa yenileme → satış ekranı çevrimdışı kipte açılır
 * (hata ekranı yok, "Eşlemeyi kaldır" kullanılamaz), katalog görünür, ürün
 * eklenir (yeni hızlı satış adisyonu, geçici numara); bağlantı gelince
 * sunucuda tek adisyon, tek kalem, gerçek numara.
 */
import assert from 'node:assert/strict';

import { duplicateOpIds, itemTotals, ticketsOfTerminal } from '../lib/db.mjs';
import { addItem, expectQueued, enterPin, expectTotals, goQuickSale, sel, sleep, TEXT, until, visible, waitBackOnline, waitConn, ONLINE_AFTER_OUTAGE_MS, waitOfflineReady, waitQueueDrained } from '../lib/pos.mjs';

async function assertNoErrorScreen(page, when) {
  assert.equal(await sel.errorScreen(page).count(), 0, `${when}: "${TEXT.openFailed}" hata ekranı görünmemeli`);
  assert.equal(await page.getByText(TEXT.openFailed).count(), 0, `${when}: "${TEXT.openFailed}" metni görünmemeli`);
}

export default {
  name: 'b',
  title: 'Kesikken yenile → çevrimdışı kipte açılış, katalog, ürün ekle → bağlanınca tek kez',
  timeoutMs: 150_000,
  async run(t) {
    const { page, context, terminal, staff } = await t.pairedDevice('B', 'waiter');
    await goQuickSale(page);
    await waitOfflineReady(page);
    t.log('hizmet çalışanı ve IndexedDB hazır');

    await context.setOffline(true);
    await page.reload();
    t.log('kesikken yenilendi');
    // Satış ekranı (oturum sekmede duruyor) ya da PIN ekranı — ama hata ekranı değil.
    await until(async () => (await sel.lockButton(page).count()) || (await sel.pinPad(page).count()) || (await page.getByText(TEXT.whoSells).count()) || (await sel.errorScreen(page).count()), {
      timeoutMs: 20_000,
      message: 'kesik yenilemeden sonra ekran açılmadı',
    });
    await assertNoErrorScreen(page, 'açılış');
    if (!(await sel.lockButton(page).count())) {
      t.log('PIN ekranı geldi; çevrimdışı PIN ile giriliyor');
      await enterPin(page, staff.name, staff.pin);
    }
    await waitConn(page, TEXT.offline, 6_000);
    const unpair = sel.unpair(page);
    if (await unpair.count()) assert.ok(await unpair.first().isDisabled(), `"${TEXT.unpair}" kesikken kapalı olmalı`);

    await goQuickSale(page);
    await visible(sel.product(page, 'Çay'), 5_000, 'katalogda Çay');
    await addItem(page, 'Su');
    await expectQueued(page, '');
    const tempTitle = await sel.ticketTitle(page).innerText();
    t.log(`çevrimdışı başlık: "${tempTitle}"`);
    await assertNoErrorScreen(page, 'ürün ekleme');
    await sleep(2_000);
    assert.equal((await ticketsOfTerminal(terminal.id)).length, 0, 'kesikken sunucuda adisyon olmamalı');

    await context.setOffline(false);
    await waitBackOnline(page);
    await waitQueueDrained(page, 30_000);
    const tickets = await until(async () => {
      const r = await ticketsOfTerminal(terminal.id);
      return r.length ? r : null;
    }, { message: 'eşitleme sonrası sunucuda adisyon yok' });
    assert.equal(tickets.length, 1, `tek adisyon açılmalı (bulunan ${tickets.length})`);
    await expectTotals(() => itemTotals(tickets[0].id), { Su: 1 }, 'eşitleme sonrası sunucu');
    assert.deepEqual(await duplicateOpIds(tickets[0].id), []);
    await until(async () => new RegExp(`#${tickets[0].number}\\b`).test(await sel.ticketTitle(page).innerText()), {
      message: `başlık gerçek numaraya (#${tickets[0].number}) dönmedi`,
    });
    t.log(`sunucu #${tickets[0].number}: Su 1`);
    await waitConn(page, TEXT.online, ONLINE_AFTER_OUTAGE_MS);
  },
};
