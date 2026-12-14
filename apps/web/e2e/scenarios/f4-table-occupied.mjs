/**
 * (f4) TABLE_OCCUPIED: A kesikken boş masayı açar, Çay ekler; B (çevrimiçi)
 * aynı masayı açar, Su ekler ve çıkar. A bağlanınca "Masa başka cihazda
 * açıldı (#N)" çakışması; "Masadaki adisyona ekle" seçilir. Sunucu: masada
 * tek açık adisyon, içinde Su 1 + Çay 1.
 */
import assert from 'node:assert/strict';

import { duplicateOpIds, itemTotals, ticketsOfTable } from '../lib/db.mjs';
import { chooseConflict, expectConflict, leave, openTicketOn } from '../lib/flows.mjs';
import { addItem, expectQueued, expectTotals, goFloor, noPendingLines, openTable, sel, TEXT, until, visible, waitBackOnline, waitConn, ONLINE_AFTER_OUTAGE_MS, waitOfflineReady, waitQueueDrained } from '../lib/pos.mjs';

export default {
  name: 'f4',
  title: 'Çakışma: masa başka cihazda açıldı → "Masadaki adisyona ekle"',
  timeoutMs: 180_000,
  async run(t) {
    const [tableName] = await t.newTables(1, 'G');
    const A = await t.pairedDevice('A', 'waiter');
    await goFloor(A.page);
    await waitOfflineReady(A.page);
    await A.context.setOffline(true);
    await waitConn(A.page, TEXT.offline, 6_000);
    await openTable(A.page, tableName);
    await addItem(A.page, 'Çay');
    await expectQueued(A.page, 'A: ');
    t.log(`A kesikte ${tableName} açtı, Çay ekledi`);

    const B = await t.pairedDevice('B', 'lead');
    await openTable(B.page, tableName);
    await addItem(B.page, 'Su');
    await until(() => noPendingLines(B.page), { message: 'B: Su gönderilmedi' });
    const T = await openTicketOn(t, tableName);
    t.log(`B çevrimiçi ${tableName} → #${T.number}: Su`);
    await leave(B, T.id);

    await A.context.setOffline(false);
    await waitBackOnline(A.page);
    const text = await expectConflict(A.page, TEXT.conflictTable);
    assert.match(text, new RegExp(`#${T.number}\\b`), 'açıklamada masadaki adisyonun numarası olmalı');
    t.log(`çakışma: ${text.replace(/\s+/g, ' ').slice(0, 160)}`);
    await chooseConflict(A.page, TEXT.addToTableTicket);
    await waitQueueDrained(A.page, 30_000);

    const open = (await ticketsOfTable(t.seed.owner.branchId, tableName)).filter((x) => x.status === 'OPEN');
    assert.equal(open.length, 1, `masada tek açık adisyon olmalı (bulunan ${open.length})`);
    assert.equal(open[0].id, T.id);
    await expectTotals(() => itemTotals(T.id), { Su: 1, Çay: 1 }, 'masadaki adisyon');
    assert.deepEqual(await duplicateOpIds(T.id), []);
  },
};
