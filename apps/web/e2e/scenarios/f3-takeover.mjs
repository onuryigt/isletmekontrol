/**
 * (f3) A (Ali, devralma yetkisi yok) kesikken Kahve ekler; B (Selin,
 * vardiya sorumlusu) adisyonu "Devral" ile alır, Su ekler ve ekranda kalır.
 * A bağlanınca "Adisyonu Selin Sorumlu (… cihazında) düzenliyor" çakışması:
 * Ali için "Devral" yok; "Yeni adisyona aktar" ve "Vazgeç" var. "Vazgeç"
 * seçilir: sunucuda B'nin hali korunur, Kahve hiçbir adisyona yazılmaz ve
 * vazgeçme eşitleme günlüğüne düşer (sessizce kaybolmaz).
 */
import assert from 'node:assert/strict';

import { itemTotals, ticketsOfTerminal } from '../lib/db.mjs';
import { chooseConflict, expectConflict, syncLogText, tableWithItem } from '../lib/flows.mjs';
import { addItem, expectQueued, hidden, expectTotals, noPendingLines, openTable, sel, TEXT, until, visible, waitBackOnline, waitConn, ONLINE_AFTER_OUTAGE_MS, waitOfflineReady, waitQueueDrained } from '../lib/pos.mjs';

export default {
  name: 'f3',
  title: 'Çakışma: adisyonu başka personel devraldı → (Devral yok) "Vazgeç" günlüğe düşer',
  timeoutMs: 180_000,
  async run(t) {
    const [tableName] = await t.newTables(1, 'F');
    const A = await tableWithItem(t, 'A', 'waiter', tableName, 'Çay');
    await waitOfflineReady(A.page, { requireIdb: false });
    await A.context.setOffline(true);
    await waitConn(A.page, TEXT.offline, 6_000);
    await addItem(A.page, 'Kahve');
    await expectQueued(A.page, 'A: ');

    const B = await t.pairedDevice('B', 'lead');
    await openTable(B.page, tableName);
    await visible(sel.leaseTakeover(B.page), 10_000, 'B: kilit bandında "Devral"');
    await sel.leaseTakeover(B.page).click();
    await hidden(sel.leaseTakeover(B.page), 10_000, 'B: devralma sonrası kilit bandı');
    await addItem(B.page, 'Su');
    await until(() => noPendingLines(B.page), { message: 'B: Su gönderilmedi' });
    await expectTotals(() => itemTotals(A.T.id), { Çay: 1, Su: 1 }, 'B devraldı ve Su ekledi');
    t.log('B devraldı, Su ekledi, ekranda kalıyor');

    await A.context.setOffline(false);
    await waitBackOnline(A.page);
    const text = await expectConflict(A.page, TEXT.conflictLocked);
    assert.match(text, new RegExp(t.seed.staff.lead.name), 'açıklamada düzenleyen kişinin adı olmalı');
    t.log(`çakışma: ${text.replace(/\s+/g, ' ').slice(0, 160)}`);
    assert.equal(await sel.conflictAction(A.page, TEXT.takeover).count(), 0, 'yetkisiz personele "Devral" gösterilmemeli');
    await visible(sel.conflictAction(A.page, TEXT.moveToNew), 3_000, '"Yeni adisyona aktar" seçeneği');
    await chooseConflict(A.page, TEXT.discard);
    await waitQueueDrained(A.page, 30_000);

    await expectTotals(() => itemTotals(A.T.id), { Çay: 1, Su: 1 }, 'B\'nin hali korunmalı');
    for (const x of await ticketsOfTerminal(A.terminal.id)) assert.equal((await itemTotals(x.id)).Kahve, undefined, `#${x.number}: vazgeçilen Kahve yazılmamalı`);

    const panel = await syncLogText(A.page);
    assert.match(panel, /vazgeç/i, `vazgeçme eşitleme günlüğünde görünmeli:\n${panel}`);
    t.log('vazgeçme günlükte');
  },
};
