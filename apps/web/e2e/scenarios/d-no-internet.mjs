/**
 * (d) "Wi-Fi var, internet yok": tarayıcı çevrimiçi (navigator.onLine true)
 * ama bütün /api istekleri düşer. Gösterge ≤ 6 sn'de "Çevrimdışı" olmalı
 * (arada "Bağlantı zayıf" olabilir). Kesik kalkınca "Çevrimiçi" ve kuyruk
 * boşalır; sunucuda kalem tam bir kez.
 *
 * Not: page.route yerine context.route — hizmet çalışanından geçen
 * istekleri de keser (sayfa düzeyi kesme onları görmeyebilir).
 */
import assert from 'node:assert/strict';

import { duplicateOpIds, itemTotals, ticketsOfTerminal } from '../lib/db.mjs';
import { addItem, expectQueued, connState, expectTotals, goQuickSale, noPendingLines, sel, sleep, TEXT, until, visible, waitBackOnline, waitConn, ONLINE_AFTER_OUTAGE_MS, waitOfflineReady, waitQueueDrained } from '../lib/pos.mjs';

const API = '**/api/**';

export default {
  name: 'd',
  title: 'Wi-Fi var internet yok (/api düşer) → ≤6 sn "Çevrimdışı"; kalkınca "Çevrimiçi" ve kuyruk boşalır',
  timeoutMs: 150_000,
  async run(t) {
    const { page, context, terminal } = await t.pairedDevice('D', 'waiter');
    await goQuickSale(page);
    await addItem(page, 'Çay');
    await until(() => noPendingLines(page), { message: 'çevrimiçi Çay gönderilmedi' });
    const [T] = await until(async () => {
      const r = await ticketsOfTerminal(terminal.id);
      return r.length ? r : null;
    }, { message: 'sunucuda adisyon yok' });
    await waitOfflineReady(page, { requireIdb: false });
    await waitConn(page, TEXT.online, 10_000);

    await context.route(API, (r) => r.abort('internetdisconnected'));
    const t0 = Date.now();
    const seen = new Set();
    await until(async () => {
      const s = await connState(page);
      if (s) seen.add(s);
      return s === TEXT.offline;
    }, { timeoutMs: 6_000, intervalMs: 100, message: () => `"${TEXT.offline}" 6 sn içinde görünmedi (görülen: ${[...seen].join(' → ') || '-'})` });
    const took = Date.now() - t0;
    t.log(`"Çevrimdışı" ${took} ms'de (görülen: ${[...seen].join(' → ')})`);
    assert.equal(await page.evaluate(() => navigator.onLine), true, 'navigator.onLine true kalmalı (Wi-Fi var)');

    await addItem(page, 'Tost');
    await expectQueued(page, '');
    await sleep(2_000);

    await context.unroute(API);
    const t1 = Date.now();
    await waitBackOnline(page);
    t.log(`"Çevrimdışı"dan çıkış ${Date.now() - t1} ms'de (${await connState(page)})`);
    await waitQueueDrained(page, 30_000);
    await expectTotals(() => itemTotals(T.id), { Çay: 1, Tost: 1 }, 'eşitleme sonrası sunucu');
    assert.deepEqual(await duplicateOpIds(T.id), []);
    await waitConn(page, TEXT.online, ONLINE_AFTER_OUTAGE_MS);
    t.log(`"Çevrimiçi" ${Date.now() - t1} ms'de`);
  },
};
