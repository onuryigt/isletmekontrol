import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { sql } from '../lib/db.mjs';
import { ownerApi } from '../lib/http.mjs';
import { addItem, enterPin, goFloor, openTable, noPendingLines, pair, sel, sleep, until, visible } from '../lib/pos.mjs';
import { newTerminal, seed } from '../lib/seed.mjs';
export default {
  name: 'zj', title: 'Rezervasyonu masaya oturtma: yeni adisyon, kayıp yanıt, dolu masa, iki cihaz, gizli adisyon', timeoutMs: 280_000,
  async run(t) {
    const s = await seed(); const { owner, staff, terminals: [terminal] } = s; const api = ownerApi(owner); const second = await newTerminal(owner, 'İkinci');
    const tables = await sql('SELECT id, name FROM pos_tables WHERE account_id = $1 ORDER BY sort_order, name', [owner.accountId]);
    const at = (min) => { const p = Object.fromEntries(new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul', dateStyle: 'short', timeStyle: 'short' }).formatToParts(new Date(Date.now() + min * 60_000)).map((x) => [x.type, x.value])); return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` }; };
    const book = (i, name, partySize = 4) => api.post(`/pos/reservations/${owner.branchId}`, { clientRequestId: randomUUID(), name, partySize, ...at(10), tableIds: [tables[i].id] });
    const state = async (r) => (await sql('SELECT status, ticket_id FROM pos_reservations WHERE id = $1', [r.id]))[0];
    const tickets = (i) => sql('SELECT id, number, customer_name AS c, guest_count AS g, status FROM pos_tickets WHERE table_id = $1 ORDER BY number', [tables[i].id]);
    // Sunucu yetki alanını henüz göndermiyor; yanıtına eklenir.
    const allow = (page) => page.route(/\/pos\/terminal\/settings/, async (route) => { const r = await route.fetch(); const j = await r.json().catch(() => null); if (!j?.can) return route.fulfill({ response: r }); return route.fulfill({ response: r, json: { ...j, can: { ...j.can, reservation: true } } }); });
    const { page } = await t.newDevice('A'); const { page: other } = await t.newDevice('B'); await allow(page); await allow(other);
    const shot = (n, p = page) => p.screenshot({ path: `${process.env.OUT}-zj-${n}.png` });
    const seatOf = (p, i) => p.getByRole('button', { name: `${tables[i].name} · Misafiri oturt` }); const dlg = (p) => p.getByRole('dialog', { name: 'Rezervasyon' });
    const back = async (p) => { await p.getByRole('button', { name: 'Masalar', exact: true }).first().click(); await p.getByRole('button', { name: 'Onayla ve çık' }).click({ timeout: 1500 }).catch(() => {}); await goFloor(p); };
    const R = [await book(0, 'Bir', 3), await book(1, 'Kayıp'), await book(2, 'Dolu'), await book(3, 'İkili'), await book(4, 'Gizli')];
    await pair(page, terminal.code); await enterPin(page, staff.lead.name, staff.lead.pin); await goFloor(page);
    await visible(seatOf(page, 0), 10_000); await shot('salon'); await seatOf(page, 0).click(); await visible(dlg(page).getByText(/Bir · 3 kişi/), 8000); await shot('pencere');
    await dlg(page).getByRole('button', { name: 'Misafiri oturt' }).dblclick(); await visible(sel.products(page), 15_000); t.log('1 yeni ' + JSON.stringify([await tickets(0), (await state(R[0])).status])); await shot('adisyon'); await back(page);
    let lost = 0; const ids = []; const drop = async (route) => { ids.push(route.request().postDataJSON().clientRequestId); if (!lost++) { await route.fetch(); return route.abort(); } return route.continue(); };
    await page.route('**/seat', drop); await seatOf(page, 1).click(); await dlg(page).getByRole('button', { name: 'Misafiri oturt' }).click(); const again = dlg(page).getByRole('button', { name: 'Tekrar dene' });
    if (await again.isVisible({ timeout: 100 }).catch(() => false) || await again.waitFor({ timeout: 8000 }).then(() => true, () => false)) { await shot('kayip'); await again.click(); } await visible(sel.products(page), 15_000); await page.unroute('**/seat', drop);
    t.log(`2 kayıp yanıt, istek ${ids.length}, aynı kimlik ${new Set(ids).size === 1} ` + JSON.stringify([await tickets(1), (await state(R[1])).status])); await back(page);
    await openTable(page, tables[2].name); await addItem(page, 'Çay'); await until(() => noPendingLines(page)); await back(page);
    await seatOf(page, 2).click(); await dlg(page).getByRole('button', { name: 'Misafiri oturt' }).click(); await visible(dlg(page).getByText('Bu masada açık adisyon var.'), 8000); await shot('dolu'); t.log('dolu seçenekler ' + JSON.stringify(await dlg(page).getByRole('button').allInnerTexts()));
    await dlg(page).getByRole('button', { name: /Adisyona bağla/ }).first().click(); await visible(sel.products(page), 15_000); t.log('3 bağlandı ' + JSON.stringify([await tickets(2), (await state(R[2])).status])); await back(page);
    await pair(other, second.code); await enterPin(other, staff.lead.name, staff.lead.pin); await goFloor(other); await sleep(800);
    if (!(await seatOf(page, 3).isVisible())) { await enterPin(page, staff.lead.name, staff.lead.pin).catch(() => {}); await goFloor(page); }
    await seatOf(page, 3).click(); await seatOf(other, 3).click(); const go = (p) => dlg(p).getByRole('button', { name: 'Misafiri oturt' }); await visible(go(page), 8000); await visible(go(other), 8000);
    await Promise.all([go(page).click(), go(other).click()]); await sleep(3500); t.log('4 iki cihaz ' + JSON.stringify([await tickets(3), (await state(R[3])).status])); await shot('ikiA'); await shot('ikiB', other);
    for (const p of [page, other]) t.log('  uyarı ' + JSON.stringify(await dlg(p).getByRole('alert').allInnerTexts()));
    assert.equal((await tickets(3)).length, 1);
    // Garsonun masası, başkasının adisyonunu göremeyen sorumlu.
    for (const p of [page, other]) if (await dlg(p).count()) await dlg(p).getByRole('button', { name: 'Kapat' }).click();
    await other.getByRole('button', { name: /kilitle/i }).first().click().catch(() => {}); await sleep(800); await enterPin(other, staff.waiter.name, staff.waiter.pin); await openTable(other, tables[4].name); await addItem(other, 'Tost'); await until(() => noPendingLines(other)); await back(other);
    await api.put(`/members/${staff.lead.membershipId ?? staff.lead.id}/permission-overrides/POS_VIEW_ALL_TICKETS`, { effect: 'REVOKE', note: 'deneme' });
    await page.reload(); await sleep(1500); await enterPin(page, staff.lead.name, staff.lead.pin).catch(() => {}); await goFloor(page); await visible(seatOf(page, 4), 10_000); await seatOf(page, 4).click(); await go(page).click(); await sleep(2500); await shot('gizli');
    t.log('5 gizli ' + JSON.stringify([await dlg(page).allInnerTexts(), (await state(R[4])).status]));
    const sep = dlg(page).getByRole('button', { name: 'Ayrı adisyon aç' }); if (await sep.count()) { await sep.click(); await sleep(2500); t.log('  ayrı ' + JSON.stringify([await tickets(4), (await state(R[4])).status])); }
  },
};
