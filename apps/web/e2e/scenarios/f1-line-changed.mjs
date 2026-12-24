/**
 * (f1) İki cihaz, aynı kalem: A kesikken Çay adedini 1→2→3 yapar (iki
 * SET_QUANTITY) ve Simit ekler; bu arada A'nın kirası düşer, B (başka
 * personel, çevrimiçi) Çay'ı 1→2 yapar ve çıkar. A bağlanınca Simit
 * (eklemeli) kendiliğinden gider; ilk adet komutunun tabanı (1) sunucuda
 * değiştiği için "Kalem başka cihazda değişti" çakışması, seçenekler
 * "Benim değişikliğimi uygula" / "Sunucudakini koru". "Benim değişikliğimi
 * uygula" (sync.ts resolve: komut aynen, güncel tabanla yeniden gönderilir)
 * → sunucuda Çay = A'nın son mutlak adedi 3, Simit 1, kopya yok.
 */
import assert from 'node:assert/strict';

import { duplicateOpIds, expireLock, itemTotals } from '../lib/db.mjs';
import { chooseConflict, expectConflict, leave, tableWithItem } from '../lib/flows.mjs';
import { addItem, expectQueued, noPendingLines, openLine, openTable, sel, TEXT, until, visible, waitBackOnline, waitConn, ONLINE_AFTER_OUTAGE_MS, waitOfflineReady, waitQueueDrained } from '../lib/pos.mjs';

export default {
  name: 'f1',
  title: 'Çakışma: aynı kalem iki cihazda değişti → "Benim değişikliğimi uygula"',
  timeoutMs: 180_000,
  async run(t) {
    const [tableName] = await t.newTables(1, 'F');
    const A = await tableWithItem(t, 'A', 'waiter', tableName, 'Çay');
    await waitOfflineReady(A.page, { requireIdb: false });
    await A.context.setOffline(true);
    await waitConn(A.page, TEXT.offline, 6_000);
    await sel.qtyPlus(A.page, 'Çay').click();
    await sel.qtyPlus(A.page, 'Çay').click();
    await addItem(A.page, 'Simit');
    await expectQueued(A.page, 'A: ');
    t.log('A kesikte: Çay 1→2→3, Simit +1');

    await expireLock(A.T.id); // A'nın kirası kesintide doldu
    const B = await t.pairedDevice('B', 'lead');
    await openTable(B.page, tableName);
    await openLine(B.page, 'Çay');
    await sel.qtyPlus(B.page, 'Çay').click();
    await until(() => noPendingLines(B.page), { message: 'B: adet gönderilmedi' });
    await until(async () => (await itemTotals(A.T.id)).Çay === 2, { message: 'B: sunucuda Çay 2 olmadı' });
    t.log('B çevrimiçi: Çay 1→2');
    await leave(B, A.T.id);

    await A.context.setOffline(false);
    await waitBackOnline(A.page);
    const text = await expectConflict(A.page, TEXT.conflictLineChanged);
    t.log(`çakışma: ${text.replace(/\s+/g, ' ').slice(0, 160)}`);
    await visible(sel.conflictAction(A.page, TEXT.keepServer), 3_000, `"${TEXT.keepServer}" seçeneği`);
    await chooseConflict(A.page, TEXT.applyMine);
    await waitQueueDrained(A.page, 30_000);
    await until(async () => !(await sel.conflict(A.page).isVisible().catch(() => false)), { message: 'çakışma ekranı kapanmadı' });

    const totals = await itemTotals(A.T.id);
    t.log(`sunucu: ${JSON.stringify(totals)}`);
    assert.equal(totals.Simit, 1, 'Simit (eklemeli) tam bir kez olmalı');
    // resolve('apply_mine'): A'nın komutları aynen (mutlak 2, sonra 3) güncel tabanla gider.
    assert.equal(totals.Çay, 3, `Çay A'nın son mutlak adedi (3) olmalı: ${totals.Çay}`);
    assert.deepEqual(await duplicateOpIds(A.T.id), []);
  },
};
