import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { sql } from '../lib/db.mjs';
import { ownerApi } from '../lib/http.mjs';
import { addItem, enterPin, goFloor, openTable, noPendingLines, pair, sleep, TEXT, until, visible, waitBackOnline, waitConn, waitOfflineReady } from '../lib/pos.mjs';
import { seed } from '../lib/seed.mjs';
export default {
  name: 'zf', title: 'Salonda rezervasyon: yaklaşan, geciken, dolu masa, iptal, kesinti', timeoutMs: 280_000,
  async run(t) {
    const s = await seed(); const { owner, staff, terminals: [terminal] } = s; const api = ownerApi(owner); await api.put('/modules/RESERVATION', { enabled: true });
    const tables = await sql('SELECT id, name FROM pos_tables WHERE account_id = $1 ORDER BY sort_order, name', [owner.accountId]); t.log('masalar ' + tables.map((x) => x.name).join(','));
    const at = (min) => { const p = Object.fromEntries(new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul', dateStyle: 'short', timeStyle: 'short' }).formatToParts(new Date(Date.now() + min * 60_000)).map((x) => [x.type, x.value])); return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` }; };
    const book = (i, min, name, partySize) => api.post(`/pos/reservations/${owner.branchId}`, { clientRequestId: randomUUID(), name, partySize, ...at(min), tableIds: [tables[i].id] });
    const near = await book(0, 45, 'Gizli Ad', 4); await book(2, 240, 'Uzak', 2); const late = await book(1, 10, 'Geciken', 3);
    await sql(`UPDATE pos_reservations SET starts_at = starts_at - interval '32 minutes', ends_at = ends_at - interval '32 minutes' WHERE id = $1`, [late.id]);
    const { page, context } = await t.newDevice('Garson'); const shot = (n) => page.screenshot({ path: `${process.env.OUT}-zf-${n}.png` });
    await pair(page, terminal.code); await enterPin(page, staff.waiter.name, staff.waiter.pin); await goFloor(page);
    const labels = async () => (await page.locator('button[aria-label]').evaluateAll((b) => b.map((x) => x.getAttribute('aria-label')))).filter((x) => /ezervasyon|^M/.test(x)).slice(0, 8);
    await visible(page.getByText(/Rezervasyon · /).first(), 10_000); await sleep(800); t.log('ilk ' + JSON.stringify(await labels())); await shot('bir');
    assert.equal(await page.getByText(/Gizli Ad|Geciken/).count(), 0, 'misafir adı kartta görünmemeli');
    await page.getByRole('button', { name: 'Görünüm' }).click(); await page.getByRole('group', { name: 'Masa düzeni' }).getByRole('button').nth(1).click(); await sleep(700); await page.getByRole('button', { name: 'Görünüm' }).click(); await sleep(500); await shot('plan');
    await openTable(page, tables[0].name); await addItem(page, 'Çay'); await until(() => noPendingLines(page)); await page.getByRole('button', { name: 'Masalar', exact: true }).first().click(); await page.getByRole('button', { name: 'Onayla ve çık' }).click({ timeout: 5000 }).catch(() => {}); await goFloor(page); await sleep(1200); t.log('dolu masa ' + JSON.stringify(await labels())); await shot('dolu');
    await waitOfflineReady(page, { requireIdb: false }); await context.setOffline(true); await waitConn(page, TEXT.offline, 8000); await sleep(1000); t.log('kesinti ' + JSON.stringify(await labels())); await shot('kesinti');
    await api.post(`/pos/reservations/${owner.branchId}/${late.id}/cancel`, { clientRequestId: randomUUID(), version: late.version });
    await context.setOffline(false); await waitBackOnline(page); await sleep(3000); t.log('dönüş, geciken iptal ' + JSON.stringify(await labels()));
    await waitConn(page, TEXT.online, 40_000); await api.post(`/pos/reservations/${owner.branchId}/${near.id}/cancel`, { clientRequestId: randomUUID(), version: near.version });
    const a = Date.now(); await until(async () => !(await page.getByText(/Rezervasyon · /).count()), { timeoutMs: 40_000, message: 'iptal salona düşmedi' }); t.log(`iptal ${Date.now() - a} ms sonra salondan kalktı`);
    await page.setViewportSize({ width: 390, height: 844 }); await book(0, 60, 'Uzun', 12); await visible(page.getByText(/Rezervasyon · /).first(), 40_000); await shot('telefon');
  },
};
