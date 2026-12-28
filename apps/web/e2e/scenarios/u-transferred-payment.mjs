/**
 * Garson hesabın yarısını nakit alır, sunucu kaydeder ama yanıt kaybolur. Aynı anda
 * masa başka görevliye devredilir ve garson artık adisyonu göremez. Kuyruk kesin
 * kanıtla boşalır: ikinci ödeme yazılmaz, adisyon garsonun ekranına geri gelmez.
 */
import assert from 'node:assert/strict';

import { payments, sql, ticketFull, ticketsOfTerminal } from '../lib/db.mjs';
import { call, terminalApi } from '../lib/http.mjs';
import { addItem, enterPin, noPendingLines, openTable, pair, sel, sleep, TEXT, until, visible, waitConn, waitOfflineReady } from '../lib/pos.mjs';
import { newTerminal, seed } from '../lib/seed.mjs';

export default {
  name: 'u',
  title: 'Yanıtı kaybolan ödeme sırasında masa devredilir: kuyruk boşalır, tek ödeme kalır, adisyon geri gelmez',
  timeoutMs: 150_000,
  async run(t) {
    const { owner, staff, terminals: [till, second] } = await seed();
    await sql(`DELETE FROM role_permissions WHERE permission = 'POS_VIEW_ALL_TICKETS' AND role_id IN (SELECT id FROM roles WHERE account_id = $1 AND name = 'Personel')`, [owner.accountId]);
    const { deviceToken } = await call('POST', '/pos/terminal/pair', { body: { code: second.code }, expect: 200 });
    const session = await terminalApi(deviceToken).login(staff.lead.membershipId, staff.lead.pin);
    const lead = terminalApi(deviceToken, session);
    await lead.ensureDrawer();

    const { page, context } = await t.newDevice('Garson');
    await pair(page, till.code);
    await enterPin(page, staff.waiter.name, staff.waiter.pin);
    await openTable(page, 'Masa 1');
    await addItem(page, 'Çay');
    await addItem(page, 'Tost');
    await until(() => noPendingLines(page), { message: 'kalemler gönderilmedi' });
    const [T] = await ticketsOfTerminal(till.id);

    let lost = 0;
    await page.route('**/api/pos/**', async (route) => {
      const req = route.request();
      if (lost || req.method() !== 'POST' || !/"type":"PAY"/.test(req.postData() ?? '')) return route.continue();
      lost++;
      const reply = await route.fetch();
      assert.ok(reply.ok(), `ödeme reddedildi: ${reply.status()} ${await reply.text()}`);
      // Yanıt yoldayken masa başkasına geçer.
      await sql('UPDATE pos_tickets SET waiter_membership_id = $2, version = version + 1 WHERE id = $1', [T.id, staff.lead.membershipId]);
      return route.abort('connectionreset');
    });

    // Bağlantı yokken hesabın yarısı nakit alınır: ödeme kuyruğa girer, adisyon açık kalır.
    await waitOfflineReady(page, { requireIdb: false });
    await context.setOffline(true);
    await waitConn(page, TEXT.offline, 10_000);
    await page.locator('button', { hasText: /^Böl$/ }).click();
    await page.getByRole('button', { name: '2 kişi' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Böl', exact: true }).click();
    await page.getByRole('dialog').locator('button', { hasText: /^Nakit/ }).click();
    await visible(sel.payQueued(page), 5_000, 'nakit penceresi');
    await sel.payQueued(page).click();
    await sleep(2_000);
    assert.equal((await payments(T.id)).length, 0);
    t.log('kesikte hesabın yarısı ₺55 nakit alındı, kuyrukta');

    await context.setOffline(false);
    await until(() => lost, { timeoutMs: 40_000, message: 'ödeme gönderilmedi' });
    t.log('sunucu ödemeyi yazdı, yanıt kayboldu, masa devredildi');
    const stored = () => page.evaluate((id) => new Promise((ok, no) => {
      const open = indexedDB.open('ik-pos');
      open.onerror = () => no(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction(['outbox', 'snapshots']);
        const queue = tx.objectStore('outbox').getAll();
        const tickets = tx.objectStore('snapshots').get('tickets');
        const floor = tx.objectStore('snapshots').get('floor');
        tx.oncomplete = () => {
          open.result.close();
          ok({ queue: queue.result.length, ticket: JSON.stringify(tickets.result ?? null).includes(id), floor: JSON.stringify(floor.result ?? null) });
        };
      };
    }), T.id);
    await until(async () => (await stored()).queue === 0, { timeoutMs: 20_000, message: 'kuyruk boşalmadı' });
    // Adisyondan çıkışın geç yanıtı da adisyonu geri yazmamalı.
    await sleep(6_000);
    const left = await stored();
    assert.equal(left.ticket, false, 'devredilen adisyonun içeriği cihazda kalmamalı');
    const table = JSON.parse(left.floor);
    const rows = [];
    JSON.stringify(table, (_, v) => { if (v?.id === T.id) rows.push(v); return v; });
    for (const r of rows) assert.ok(r.hidden === true && r.total === 0, 'salon planında tutar görünmemeli');
    const pays = await payments(T.id);
    assert.equal(pays.length, 1, `tek ödeme olmalı (${pays.length})`);
    assert.equal(pays[0].amount, 5_500);
    assert.equal((await ticketFull(T.id)).status, 'OPEN');
    t.log('kuyruk boş, tek ₺55 ödeme, adisyon garsonun cihazında yok');
  },
};
