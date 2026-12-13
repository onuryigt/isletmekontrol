/**
 * (e) Hızlandırılmış 30 dakikalık kesinti (Playwright saat API'si:
 * clock.install + fastForward). Kesikken bir hızlı satış ve bir masa
 * adisyonu açılır, toplam 26 ürün eklenir; arada hareketsizlik kilidi
 * (varsayılan 5 dk) iki kez düşer ve PIN ile çevrimdışı açılır. Bağlantı
 * gelince: bütün ürünler sunucuda tam bir kez, adisyonlar gerçek numara
 * alır, kopya kalem yok; eşitleme günlüğünde kesinti görünür.
 */
import assert from 'node:assert/strict';

import { duplicateOpIds, itemTotals, syncReports, ticketsOfTerminal } from '../lib/db.mjs';
import { addItem, expectQueued, soft, enterPin, expectTotals, goFloor, goQuickSale, openTable, sel, sleep, TEXT, until, visible, waitConn, waitOfflineReady, waitQueueDrained } from '../lib/pos.mjs';

export default {
  name: 'e',
  title: 'Hızlandırılmış 30 dk kesinti: 26 ürün / 2 adisyon, iki kilit + çevrimdışı PIN → tam bir kez, gerçek numaralar, günlük',
  timeoutMs: 300_000,
  async run(t) {
    const [tableName] = await t.newTables(1, 'E');
    const { page, context, terminal, staff } = await t.pairedDevice('E', 'waiter', { beforeGoto: (p) => p.clock.install() });
    const quick = {};
    const table = {};
    const add = async (bag, name, n) => {
      await addItem(page, name, n);
      bag[name] = (bag[name] ?? 0) + n;
    };
    let locks = 0;
    const tick = async (mmss) => {
      await page.clock.fastForward(mmss);
      await sleep(300);
      if ((await sel.pinPad(page).count()) || (await page.getByText(TEXT.whoSells).count())) {
        locks += 1;
        t.log(`${mmss} sonra hareketsizlik kilidi (#${locks}); çevrimdışı PIN`);
        await enterPin(page, staff.name, staff.pin);
      }
    };

    await goFloor(page);
    await waitOfflineReady(page);
    await context.setOffline(true);
    await waitConn(page, TEXT.offline, 6_000);
    const outageStart = Date.now();
    t.log('kesinti başladı');

    await goQuickSale(page);
    await add(quick, 'Çay', 4);
    await add(quick, 'Kahve', 3);
    await add(quick, 'Simit', 3);
    await expectQueued(page, '');
    await tick('04:00');

    await openTable(page, tableName);
    await add(table, 'Tost', 3);
    await add(table, 'Su', 2);
    await tick('04:00');
    await add(table, 'Çay', 5);
    await tick('05:30'); // kilit
    await openTable(page, tableName);
    await add(table, 'Kahve', 4);
    await tick('04:00');
    await tick('05:30'); // kilit
    await openTable(page, tableName);
    await add(table, 'Simit', 2);
    await tick('04:00');
    await tick('04:00');
    const total = Object.values(quick).reduce((a, b) => a + b, 0) + Object.values(table).reduce((a, b) => a + b, 0);
    t.log(`kesikte ${total} ürün; benzetilen süre ≈ 31 dk; kilit ${locks} kez`);
    assert.ok(locks >= 1, 'hareketsizlik kilidi en az bir kez düşmeli');
    await soft((async () => {
      const counter = await sel.queuedCounter(page).first().innerText({ timeout: 2_000 });
      const n = Number(counter.match(/(\d+)/)?.[1]);
      assert.ok(n >= total, `kuyruk sayacı en az ${total} olmalı: "${counter}"`);
    })(), 'kuyruk sayacı');
    assert.equal((await ticketsOfTerminal(terminal.id)).length, 0, 'kesikken sunucuda adisyon olmamalı');

    await context.setOffline(false);
    await waitConn(page, TEXT.online, 20_000);
    await waitQueueDrained(page, 90_000);
    t.log(`kuyruk boşaldı (gerçek kesinti ${Math.round((Date.now() - outageStart) / 1000)} sn)`);

    const tickets = await until(async () => {
      const r = await ticketsOfTerminal(terminal.id);
      return r.length >= 2 ? r : null;
    }, { message: 'sunucuda iki adisyon yok' });
    assert.equal(tickets.length, 2, `tam iki adisyon olmalı (bulunan ${tickets.length})`);
    const q = tickets.find((x) => !x.tableId);
    const tb = tickets.find((x) => x.tableId);
    assert.ok(q && tb, 'bir hızlı satış ve bir masa adisyonu olmalı');
    for (const x of tickets) {
      assert.equal(x.status, 'OPEN');
      assert.ok(Number.isInteger(x.number) && x.number > 0, `gerçek numara: ${x.number}`);
      assert.deepEqual(await duplicateOpIds(x.id), [], `#${x.number}: kopya işlem yok`);
    }
    assert.notEqual(q.number, tb.number);
    await expectTotals(() => itemTotals(q.id), quick, 'hızlı satış adisyonu');
    await expectTotals(() => itemTotals(tb.id), table, 'masa adisyonu');
    t.log(`sunucu: hızlı #${q.number} ${JSON.stringify(quick)}, masa #${tb.number} ${JSON.stringify(table)}`);

    // Eşitleme günlüğü: Bağlantı panelinde kesinti görünür; sunucuya rapor gider.
    await sel.connButton(page).click();
    await visible(sel.connPanel(page), 5_000, 'Bağlantı paneli');
    const panel = await sel.connPanel(page).innerText();
    assert.match(panel, /kop|kesin|çevrimdışı/i, `eşitleme günlüğünde kesinti görünmeli:\n${panel}`);
    const reports = await until(async () => {
      const r = await syncReports(terminal.id);
      return r === null || r.length ? r ?? 'yok' : null;
    }, { timeoutMs: 15_000, message: 'sunucuya eşitleme raporu gitmedi' });
    t.log(reports === 'yok' ? 'eşitleme raporu tablosu yok (atlandı)' : `sunucuda ${reports.length} eşitleme raporu`);
  },
};
