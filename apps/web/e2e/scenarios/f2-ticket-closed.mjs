/**
 * (f2) A kesikken masa adisyonuna Tost ×2 ekler; bu arada B (çevrimiçi)
 * adisyonu nakit öder ve kapatır. A bağlanınca "Adisyon başka cihazda
 * kapandı" çakışması; "Kuyruktaki ürünleri yeni adisyona aktar" seçilir.
 * Sunucu: eski adisyon değişmeden kapalı, yeni adisyonda Tost 2 (tam bir kez).
 */
import assert from 'node:assert/strict';

import { duplicateOpIds, expireLock, itemTotals, ticket, ticketsOfTerminal } from '../lib/db.mjs';
import { chooseConflict, expectConflict, tableWithItem } from '../lib/flows.mjs';
import { addItem, expectQueued, expectTotals, sel, TEXT, until, visible, waitBackOnline, waitConn, ONLINE_AFTER_OUTAGE_MS, waitOfflineReady, waitQueueDrained } from '../lib/pos.mjs';

export default {
  name: 'f2',
  title: 'Çakışma: adisyon başka cihazda kapandı → "Kuyruktaki ürünleri yeni adisyona aktar"',
  timeoutMs: 180_000,
  async run(t) {
    const [tableName] = await t.newTables(1, 'F');
    const A = await tableWithItem(t, 'A', 'waiter', tableName, 'Çay');
    await waitOfflineReady(A.page, { requireIdb: false });
    await A.context.setOffline(true);
    await waitConn(A.page, TEXT.offline, 6_000);
    await addItem(A.page, 'Tost', 2);
    await expectQueued(A.page, 'A: ');
    t.log('A kesikte: Tost +2');

    await expireLock(A.T.id);
    const B = await t.apiTerminal('B', 'lead');
    const cash = (await t.owner.get(`/pos/payment-methods?businessId=${t.seed.owner.businessId}`)).methods.find((m) => m.kind === 'CASH');
    await B.api.ensureDrawer();
    await B.api.cmd(A.T.id, { type: 'PAY', paymentMethodId: cash.id });
    assert.equal((await ticket(A.T.id)).status, 'PAID');
    t.log(`B #${A.T.number} adisyonunu nakit kapattı`);

    await A.context.setOffline(false);
    await waitBackOnline(A.page);
    const text = await expectConflict(A.page, TEXT.conflictClosed);
    t.log(`çakışma: ${text.replace(/\s+/g, ' ').slice(0, 160)}`);
    await visible(sel.conflictAction(A.page, TEXT.discard), 3_000, `"${TEXT.discard}" seçeneği`);
    await chooseConflict(A.page, TEXT.moveToNew);
    await waitQueueDrained(A.page, 30_000);

    assert.equal((await ticket(A.T.id)).status, 'PAID', 'kapalı adisyon kapalı kalmalı');
    await expectTotals(() => itemTotals(A.T.id), { Çay: 1 }, 'kapalı adisyona dokunulmamalı');
    const other = await until(async () => {
      const r = (await ticketsOfTerminal(A.terminal.id)).filter((x) => x.id !== A.T.id);
      return r.length && (await itemTotals(r[0].id)).Tost === 2 ? r : null;
    }, { timeoutMs: 30_000, message: 'yeni adisyon (Tost 2) sunucuya gelmedi' });
    assert.equal(other.length, 1, `tek yeni adisyon (bulunan ${other.length})`);
    assert.equal(other[0].status, 'OPEN');
    await expectTotals(() => itemTotals(other[0].id), { Tost: 2 }, 'yeni adisyon');
    assert.deepEqual(await duplicateOpIds(other[0].id), []);
    t.log(`yeni adisyon #${other[0].number}: Tost 2`);
  },
};
