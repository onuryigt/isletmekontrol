/**
 * Garson adisyondayken masa başka görevliye devredilir, garson bunu görmeden "Sipariş gönder"e basar.
 * Ürün hesaba ve mutfağa bir kez girer, ekran adisyonu bırakır, adisyon garsonun cihazında kalmaz.
 */
import assert from 'node:assert/strict';

import { sql, ticketsOfTerminal } from '../lib/db.mjs';
import { addItem, enterPin, noPendingLines, openTable, pair, sleep, until } from '../lib/pos.mjs';
import { seed } from '../lib/seed.mjs';

export default {
  name: 'v',
  title: 'Sipariş gönderilirken masa başkasına geçmiş: ürün bir kez girer, ekran adisyonu bırakır',
  timeoutMs: 90_000,
  async run(t) {
    const { owner, staff, terminals: [till] } = await seed();
    await sql(`DELETE FROM role_permissions WHERE permission = 'POS_VIEW_ALL_TICKETS' AND role_id IN (SELECT id FROM roles WHERE account_id = $1 AND name = 'Personel')`, [owner.accountId]);
    const { page } = await t.newDevice('Garson');
    await pair(page, till.code);
    await enterPin(page, staff.waiter.name, staff.waiter.pin);
    await openTable(page, 'Masa 1');
    await addItem(page, 'Çay');
    await until(() => noPendingLines(page), { message: 'kalem gönderilmedi' });
    const [T] = await ticketsOfTerminal(till.id);
    await page.route('**/unlock', async (route) => {
      await sql('UPDATE pos_tickets SET waiter_membership_id = $2, version = version + 1 WHERE id = $1', [T.id, staff.lead.membershipId]);
      return route.continue();
    });
    const reply = page.waitForResponse((r) => r.url().endsWith('/unlock'), { timeout: 15_000 });
    await page.locator('button', { hasText: /^Gönder/ }).click();
    const body = await (await reply).json();
    t.log(`sunucu yanıtı: gizli ${body.hidden === true}, bırakıldı ${body.released}`);
    await until(() => page.getByText(/başka bir görevliye geçti/).isVisible(), { timeoutMs: 6_000, message: 'devir uyarısı görünmedi' });
    await sleep(2_000);
    const lines = await sql('SELECT count(*)::int n, count(sent_at)::int sent FROM pos_ticket_lines WHERE ticket_id = $1 AND removed_at IS NULL', [T.id]);
    assert.deepEqual(lines[0], { n: 1, sent: 1 }, 'ürün bir kez kayda geçmeli');
    const kept = await page.evaluate((id) => new Promise((ok, no) => {
      const open = indexedDB.open('ik-pos');
      open.onerror = () => no(open.error);
      open.onsuccess = () => {
        const get = open.result.transaction('snapshots').objectStore('snapshots').get('tickets');
        get.onsuccess = () => { open.result.close(); ok(JSON.stringify(get.result ?? null).includes(id)); };
      };
    }), T.id);
    assert.equal(kept, false, 'devredilen adisyon cihazda kalmamalı');
  },
};
