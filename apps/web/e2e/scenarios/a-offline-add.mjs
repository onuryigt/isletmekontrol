/**
 * (a) Çevrimdışı ürün ekleme → bağlantı gelince sunucuda tam bir kez.
 * Kesikken "Kuyrukta" rozeti ve "Kuyrukta N işlem" sayacı görünür; eşitleme
 * sonrası kalkar. Kesikken birkaç saniye beklenir (yeniden denemeler olur):
 * dönüşte yine de kopya kalem/işlem yazılmamalı.
 */
import assert from 'node:assert/strict';

import { duplicateOpIds, events, itemTotals, ticketsOfTerminal } from '../lib/db.mjs';
import { addItem, expectQueued, assertTotals, expectTotals, goQuickSale, noPendingLines, sel, shownQty, sleep, TEXT, until, visible, waitBackOnline, waitConn, ONLINE_AFTER_OUTAGE_MS, waitOfflineReady, waitQueueDrained } from '../lib/pos.mjs';

export default {
  name: 'a',
  title: 'Çevrimdışı ürün ekle → bağlan → sunucuda tam bir kez; "Kuyrukta" rozeti',
  timeoutMs: 150_000,
  async run(t) {
    const { page, context, terminal } = await t.pairedDevice('A', 'waiter');
    await goQuickSale(page);
    await addItem(page, 'Çay');
    await until(() => noPendingLines(page), { message: 'çevrimiçi Çay gönderilmedi' });
    const [T] = await until(async () => {
      const r = await ticketsOfTerminal(terminal.id);
      return r.length ? r : null;
    }, { message: 'sunucuda adisyon yok' });
    t.log(`çevrimiçi adisyon #${T.number}: Çay 1`);
    await waitConn(page, TEXT.online, 10_000);

    await waitOfflineReady(page, { requireIdb: false });
    await context.setOffline(true);
    await waitConn(page, TEXT.offline, 6_000);
    t.log('çevrimdışı');

    await addItem(page, 'Kahve', 2);
    await addItem(page, 'Simit');
    await expectQueued(page, '');
    assert.equal(await shownQty(page, 'Kahve'), 2, 'ekranda Kahve 2 adet');
    assert.equal(await shownQty(page, 'Simit'), 1, 'ekranda Simit 1 adet');
    t.log(`kuyrukta: ${await sel.queuedCounter(page).first().innerText({ timeout: 1_000 }).catch(() => '-')}`);

    await sleep(4_000); // kesikken yeniden denemeler
    assertTotals(await itemTotals(T.id), { Çay: 1 }, 'kesikken sunucu değişmemeli');

    await context.setOffline(false);
    await waitBackOnline(page);
    await waitQueueDrained(page, 30_000);
    t.log('kuyruk boşaldı');

    await expectTotals(() => itemTotals(T.id), { Çay: 1, Kahve: 2, Simit: 1 }, 'eşitleme sonrası sunucu');
    assert.equal((await ticketsOfTerminal(terminal.id)).length, 1, 'yeni adisyon açılmamalı');
    assert.deepEqual(await duplicateOpIds(T.id), [], 'aynı clientOpId iki kez yazılmamalı');
    const ev = await events(T.id);
    const offline = ev.filter((e) => e.offline === true);
    assert.ok(offline.length >= 2, `çevrimdışı işaretli olay olmalı (bulunan ${offline.length})`);
    t.log(`sunucu: Çay 1, Kahve 2, Simit 1; çevrimdışı olay ${offline.length}`);
    await waitConn(page, TEXT.online, ONLINE_AFTER_OUTAGE_MS);
  },
};
