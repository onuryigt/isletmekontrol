import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { sql } from '../lib/db.mjs';
import { ownerApi } from '../lib/http.mjs';
import { addItem, enterPin, goFloor, openTable, noPendingLines, pair, sel, sleep, until, visible } from '../lib/pos.mjs';
import { newTerminal, seed } from '../lib/seed.mjs';
export default {
  name: 'zl', title: 'Rezervasyon penceresi açıkken değişiklik ve geç yanıt', timeoutMs: 280_000,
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
    const shot = (n, p = page) => p.screenshot({ path: `${process.env.OUT}-zl-${n}.png` });
    const seatOf = (p, i) => p.getByRole('button', { name: `${tables[i].name} · Misafiri oturt` }); const dlg = (p) => p.getByRole('dialog', { name: 'Rezervasyon' });
    const back = async (p) => { await p.getByRole('button', { name: 'Masalar', exact: true }).first().click(); await p.getByRole('button', { name: 'Onayla ve çık' }).click({ timeout: 1500 }).catch(() => {}); await goFloor(p); };
    const R = [await book(0, 'Bir', 3), await book(1, 'Kayıp'), await book(2, 'Dolu'), await book(3, 'İkili'), await book(4, 'Gizli')];
    await pair(page, terminal.code); await enterPin(page, staff.lead.name, staff.lead.pin); await goFloor(page);
    await visible(seatOf(page, 0), 10_000);
    const go = dlg(page).getByRole('button', { name: 'Misafiri oturt' });
    const say = async (n) => t.log(n + ' ' + JSON.stringify([await dlg(page).allInnerTexts(), await dlg(page).getByRole('button').allInnerTexts()]));
    // Pencere açıkken başka yerden iptal.
    await seatOf(page, 0).click(); await visible(go, 8000); await api.post(`/pos/reservations/${owner.branchId}/${R[0].id}/cancel`, { clientRequestId: randomUUID(), version: R[0].version });
    await until(async () => (await go.count()) === 0, 8000).catch(() => {}); await say('iptal'); await shot('iptal'); await dlg(page).getByRole('button', { name: 'Kapat' }).click();
    // Yanıt geç koptuğunda (salon bildirimi önce gelir).
    const late = async (route) => { await route.fetch(); await sleep(3000); return route.abort(); };
    await page.route('**/seat', late); await seatOf(page, 1).click(); await go.click(); await sleep(1500); await say('arada'); await sleep(4000); await say('kopuş'); await shot('kopus'); await page.unroute('**/seat', late);
    t.log('kayıt ' + JSON.stringify([await tickets(1), (await state(R[1])).status])); if (await dlg(page).count()) await dlg(page).getByRole('button', { name: 'Kapat' }).click(); await sleep(800); await shot('sonra');
    t.log('masa ' + JSON.stringify(await page.locator('button[aria-label^="Masa 2"]').evaluateAll((e) => e.map((x) => x.getAttribute('aria-label')))));
    // Yanıt geç ama sağlam gelirse doğru adisyon açılır.
    const slow = async (route) => { const r = await route.fetch(); await sleep(3000); return route.fulfill({ response: r }); };
    await page.route('**/seat', slow); await seatOf(page, 2).click(); await go.click(); await visible(sel.products(page), 12_000); t.log('geç yanıt adisyonu açtı ' + JSON.stringify(await tickets(2)));
  },
};
