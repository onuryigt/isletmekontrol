/** Kesintide paket satılmaz, paket çıkarılınca nakit satış sürer (#623). */
import { TEXT, deviceToken, enterPin, goQuickSale, pair, addItem, sel, sleep, waitConn, waitOfflineReady } from '../lib/pos.mjs';
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { sql } from '../lib/db.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zyx116', title: 'Kesintide paket', timeoutMs: 200_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { businessId, branchId, accountId } = s.owner; const id = (n) => s.items[n].id ?? s.items[n]; const m = await addMudur(api, branchId); await sql('UPDATE pos_terminals SET revoked_at=now() WHERE id=$1', [s.terminals[1].id]).catch(() => {});
  await api.put('/pos/settings', { businessId, offline: { enabled: true, maxMinutes: 240, allowCash: true } }); await api.put('/modules/LOYALTY', { enabled: true }); await api.post('/pos/packages', { businessId, menuItemId: id('Tost'), itemIds: [id('Kahve')], categoryIds: [], quantity: 3, dailyLimit: null, validDays: null }); await api.post('/pos/menu/publish', { businessId });
  const { page: a, context } = await t.newDevice('Kasa', { contextOptions: { viewport: { width: 1366, height: 768 } } }); a.setDefaultTimeout(8000);
  await pair(a, s.terminals[0].code); const dv = await deviceToken(a); const k = terminalApi(dv, await terminalApi(dv).login(m, '8642')); await k.ensureDrawer(); await enterPin(a, 'Mine Müdür', '8642'); await sleep(2500);
  const met = async (l) => t.log(l + ' | ' + (await a.getByRole('dialog').count() ? (await a.getByRole('dialog').last().innerText()).replace(/\s+/g, ' ').slice(0, 260) : 'pencere yok') + ' | uyarı ' + JSON.stringify((await a.locator('[role=alert]:visible').allInnerTexts()).map((x) => x.slice(0, 140))) + ' | nakit açık ' + await a.locator('button:visible', { hasText: /^Nakit/ }).first().isEnabled().catch(() => '?') + ' ' + /Paket satışı için bağlantı/.test(await a.locator('body').innerText()));
  await goQuickSale(a); await waitOfflineReady(a, { requireIdb: false }).catch((e) => t.log(e.message)); await context.setOffline(true); await waitConn(a, TEXT.offline, 40_000).catch((e) => t.log(e.message));
  await addItem(a, 'Tost'); await addItem(a, 'Çay'); await sleep(1200); await met('paketli sepet'); await a.locator('button:visible', { hasText: /^Nakit/ }).first().click({ timeout: 2000 }).catch(() => {}); await sleep(700); await met('nakit basınca'); await a.screenshot({ path: `${process.env.OUT}-zyx116.png` });
  await a.locator('li[data-line]', { hasText: 'Tost' }).locator('button').first().click(); await sleep(400); await a.locator('button:visible', { hasText: /^Çıkar$/ }).first().click(); await sleep(900); await met('paket çıkınca'); await a.locator('button:visible', { hasText: /^Nakit/ }).first().click(); await sleep(900); await met('nakit'); await a.locator('button[aria-keyshortcuts="Enter"]:visible').last().dblclick(); await sleep(1500); await context.setOffline(false); await sleep(12000);
  t.log(JSON.stringify(await sql('SELECT amount, status FROM pos_ticket_payments WHERE account_id=$1', [accountId])) + JSON.stringify(await sql('SELECT count(*)::int n FROM pos_package_grants WHERE account_id=$1', [accountId])));
} };
