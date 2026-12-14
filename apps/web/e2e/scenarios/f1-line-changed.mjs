/**
 * (f1) İki cihaz, aynı kalem: A kesikken Çay adedini 1→2 yapar ve Simit
 * ekler; bu arada A'nın kirası düşer, B (başka personel, çevrimiçi) aynı
 * adisyonda Çay adedini 1→2 yapar ve çıkar. A bağlanınca: Simit (eklemeli)
 * kendiliğinden gider; Çay için "Kalem başka cihazda değişti" çakışması ve
 * "Benim değişikliğimi uygula" / "Sunucudakini koru" seçenekleri. "Benim
 * değişikliğimi uygula" seçilir: A'nın komutu (mutlak adet 2) güncel halin
 * üzerine yazılır; sunucu tutarlı, Simit tam bir kez.
 */
import assert from 'node:assert/strict';

import { duplicateOpIds, expireLock, itemTotals } from '../lib/db.mjs';
import { chooseConflict, expectConflict, leave, tableWithItem } from '../lib/flows.mjs';
import { addItem, expectQueued, noPendingLines, openTable, sel, TEXT, until, visible, waitConn, waitOfflineReady, waitQueueDrained } from '../lib/pos.mjs';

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
    await addItem(A.page, 'Simit');
    await expectQueued(A.page, 'A: ');
    t.log('A kesikte: Çay 1→2, Simit +1');

    await expireLock(A.T.id); // A'nın kirası kesintide doldu
    const B = await t.pairedDevice('B', 'lead');
    await openTable(B.page, tableName);
    await sel.qtyPlus(B.page, 'Çay').click();
    await until(() => noPendingLines(B.page), { message: 'B: adet gönderilmedi' });
    await until(async () => (await itemTotals(A.T.id)).Çay === 2, { message: 'B: sunucuda Çay 2 olmadı' });
    t.log('B çevrimiçi: Çay 1→2');
    await leave(B, A.T.id);

    await A.context.setOffline(false);
    await waitConn(A.page, TEXT.online, 20_000);
    const text = await expectConflict(A.page, TEXT.conflictLineChanged);
    t.log(`çakışma: ${text.replace(/\s+/g, ' ').slice(0, 160)}`);
    await visible(sel.conflictAction(A.page, TEXT.keepServer), 3_000, `"${TEXT.keepServer}" seçeneği`);
    await chooseConflict(A.page, TEXT.applyMine);
    await waitQueueDrained(A.page, 30_000);
    await until(async () => !(await sel.conflict(A.page).isVisible().catch(() => false)), { message: 'çakışma ekranı kapanmadı' });

    const totals = await itemTotals(A.T.id);
    t.log(`sunucu: ${JSON.stringify(totals)}`);
    assert.equal(totals.Simit, 1, 'Simit (eklemeli) tam bir kez olmalı');
    // sync.ts resolve('apply_mine'): komut aynen (SET_QUANTITY quantity: 2, mutlak) güncel taban ile yeniden gönderilir.
    assert.equal(totals.Çay, 2, `Çay A'nın komutundaki mutlak adet (2) olmalı: ${totals.Çay}`);
    assert.deepEqual(await duplicateOpIds(A.T.id), []);
  },
};
