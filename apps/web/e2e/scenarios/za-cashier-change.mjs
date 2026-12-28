/**
 * Nakit alınırken bağlantı kopar, satış kasada kapanır. Kasayı başka görevli devralır,
 * sonra bağlantı döner: ödeme bir kez, onu alan görevlinin adına ve ödendiği anla yazılır.
 */
import assert from 'node:assert/strict';

import { sql } from '../lib/db.mjs';
import { addItem, enterPin, lockScreen, noPendingLines, openTable, pair, sel, until, visible } from '../lib/pos.mjs';
import { seed } from '../lib/seed.mjs';

export default {
  name: 'za',
  title: 'Kuyrukta nakit varken kasiyer değişir: ödeme tek kalır, alan görevlinin adına yazılır',
  timeoutMs: 120_000,
  async run(t) {
    const { owner, staff, terminals: [terminal] } = await seed();
    const { page } = await t.newDevice('Kasa');
    page.on('dialog', (d) => d.accept());
    await pair(page, terminal.code);
    await enterPin(page, staff.lead.name, staff.lead.pin);
    await page.getByRole('button', { name: 'Diğer işlemler' }).click();
    await page.getByRole('menuitem', { name: 'Kasa ve vardiya' }).click();
    const drawer = page.getByRole('dialog').last();
    await drawer.getByRole('textbox', { name: /Açılış tutarı/ }).fill('0');
    await drawer.getByRole('button', { name: 'Kasayı aç' }).click();
    await visible(page.getByText('Kasa açıldı. Nakit ödeme alabilirsiniz.'), 10_000);
    await drawer.getByRole('button', { name: 'Kapat', exact: true }).click();
    await openTable(page, 'Masa 1');
    await addItem(page, 'Çay', 2);
    await until(() => noPendingLines(page));

    const payments = () => sql(
      `SELECT p.amount, p.status, p.taken_by_membership_id AS by, p.offline, p.client_at, p.client_op_id
       FROM pos_ticket_payments p JOIN pos_tickets t ON t.id = p.ticket_id WHERE t.branch_id = $1`, [owner.branchId]);
    let down = false;
    const sent = [];
    await page.route('**/api/pos/**', async (route) => {
      const request = route.request();
      const body = request.method() === 'POST' ? request.postDataJSON() : null;
      if (body?.type === 'PAY') {
        if (!sent.length) down = true;
        sent.push(body.clientOpId);
      }
      if (down && /\/(tickets|payments)/.test(request.url())) return route.abort('connectionreset');
      return route.continue();
    });

    await sel.payCash(page).click();
    await sel.cashDialog(page).getByRole('button', { name: /^Ödemeyi al/ }).click();
    await visible(sel.paidDialog(page).getByText(/Kapandı \(kuyrukta\)/), 30_000, 'satış kasada kapandı');
    const paidBefore = Date.now();
    assert.deepEqual(await payments(), []);
    await sel.paidDialog(page).getByRole('button', { name: /^Yeni satış/ }).click();
    await lockScreen(page);
    await enterPin(page, staff.waiter.name, staff.waiter.pin);
    assert.deepEqual(await payments(), []);
    t.log('nakit kuyrukta, kasada artık Ali var');

    down = false;
    await until(async () => (await payments()).length > 0, { timeoutMs: 40_000, message: 'kuyruktaki nakit sunucuya gitmedi' });
    // Yeniden açılan masa boş olmalı, ödenen hesap geri gelmemeli.
    await visible(page.getByText('Açık adisyon yok.'), 10_000);
    await visible(sel.table(page, 'Masa 1').first().getByText(/Boş/), 10_000);
    await page.waitForLoadState('networkidle', { timeout: 3_000 }).catch(() => {});
    await openTable(page, 'Masa 1');
    await visible(page.getByText('Adisyon boş'), 10_000);
    const rows = await payments();
    assert.equal(rows.length, 1);
    const [pay] = rows;
    assert.equal(Number(pay.amount), 4_000);
    assert.equal(pay.status, 'SUCCESS');
    assert.equal(pay.by, staff.lead.membershipId, 'ödeme onu alan görevlinin adına yazılmalı');
    assert.equal(pay.offline, true);
    assert.ok(new Date(pay.client_at).getTime() <= paidBefore, 'ödeme anı bağlantının döndüğü an olmamalı');
    assert.deepEqual([...new Set(sent)], [pay.client_op_id], 'bütün denemeler aynı kimliği taşımalı');
    const [ticket] = await sql('SELECT status, closed_by_name FROM pos_tickets WHERE branch_id = $1 AND number = 1', [owner.branchId]);
    assert.deepEqual({ ...ticket }, { status: 'PAID', closed_by_name: staff.lead.name });
    t.log(`${sent.length} denemede tek ödeme, Selin adına`);
  },
};
