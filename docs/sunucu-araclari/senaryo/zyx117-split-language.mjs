/** Kaç kişiye bölünsün: kısayol, pay dökümü, iki pay nakit; kasa dili sunucu hatasına da yansır (#626, #627). */
import { deviceToken, enterPin, goQuickSale, pair, addItem, sleep } from '../lib/pos.mjs';
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { sql } from '../lib/db.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zyx117', title: 'Böl ve kasa dili', timeoutMs: 200_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { businessId, branchId, accountId } = s.owner; const m = await addMudur(api, branchId); await sql('UPDATE pos_terminals SET revoked_at=now() WHERE id=$1', [s.terminals[1].id]).catch(() => {});
  const { page: a } = await t.newDevice('Kasa', { contextOptions: { viewport: { width: 1366, height: 768 } } }); a.setDefaultTimeout(8000);
  await pair(a, s.terminals[0].code); const dv = await deviceToken(a); const k = terminalApi(dv, await terminalApi(dv).login(m, '8642')); await k.ensureDrawer(); await enterPin(a, 'Mine Müdür', '8642'); await sleep(2500);
  const met = async (l) => t.log(l + ' | ' + (await a.getByRole('dialog').count() ? (await a.getByRole('dialog').last().innerText()).replace(/\s+/g, ' ').slice(0, 240) : 'pencere yok'));
  const odemeler = async () => t.log(JSON.stringify(await sql('SELECT p.amount, p.status, k.status AS adisyon FROM pos_ticket_payments p JOIN pos_tickets k ON k.id=p.ticket_id WHERE p.account_id=$1 ORDER BY p.created_at', [accountId])));
  await goQuickSale(a); await addItem(a, 'Çay'); await addItem(a, 'Su'); await addItem(a, 'Tost'); await sleep(1000); // ₺120 / 7
  await a.locator('button:visible', { hasText: /^Böl$/ }).first().click(); await sleep(600);
  const bol = () => a.getByRole('dialog').filter({ hasText: 'Kaç kişiye' });
  for (const n of [2, 3, 4]) { await bol().getByRole('button', { name: `${n} kişi`, exact: true }).click(); t.log(n + ' → ' + await bol().getByRole('status').innerText()); }
  await bol().getByLabel('Kişi sayısı').fill('7'); t.log('7 → ' + await bol().getByRole('status').innerText()); await a.screenshot({ path: `${process.env.OUT}-zyx117.png` });
  await bol().getByRole('button', { name: '2 kişi', exact: true }).click(); await bol().getByRole('button', { name: 'Böl', exact: true }).dblclick(); await sleep(1500); await met('bölündü');
  for (const pay of [1, 2]) {
    await a.getByRole('button', { name: /^Nakit ile öde/ }).last().click(); await sleep(700); await met('pay ' + pay); await a.locator('button[aria-keyshortcuts="Enter"]:visible').last().dblclick(); await sleep(1800); await odemeler();
  }
  await met('bitti');
  // Dil: gövdesi Türkçe olan sunucu hatası seçilen dilde mi?
  const istek = []; a.on('response', async (r) => { if (r.request().method() === 'POST' && /\/pos\//.test(r.url())) istek.push([r.status(), r.request().headers()['accept-language'], (await r.text().catch(() => '')).slice(0, 160)]); });
  for (const l of ['ru', 'en', 'nl', 'tr']) {
    await a.evaluate((x) => { for (const key of Object.keys(localStorage)) if (key.startsWith('ik.pos.language')) localStorage.setItem(key, x); localStorage.setItem('ik.pos.language', x); }, l);
    await a.reload(); await sleep(3500); await a.getByText('Mine Müdür').first().click({ timeout: 3000 }).catch(() => {}); await sleep(600); await a.keyboard.type('1111'); await sleep(1800); t.log(l + ' ' + JSON.stringify(istek.splice(0)) + ' ekran ' + JSON.stringify((await a.locator('[role=alert]:visible').allInnerTexts()).map((x) => x.slice(0, 120))));
  }
  await a.screenshot({ path: `${process.env.OUT}-zyx117b.png` });
} };
