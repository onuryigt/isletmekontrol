/** Kasadan üye kaydı (rıza, çift basış, kaybolan yanıt) ve menü yenilenemezken kart (#623). */
import { deviceToken, enterPin, goQuickSale, pair, addItem, sel, sleep } from '../lib/pos.mjs';
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { sql } from '../lib/db.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zyx115', title: 'Kasadan üye ve kart', timeoutMs: 280_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { businessId, branchId, accountId } = s.owner; const O = process.env.OUT; const id = (n) => s.items[n].id ?? s.items[n]; const m = await addMudur(api, branchId);
  const { page: a, context } = await t.newDevice('Kasa', { contextOptions: { viewport: { width: 1366, height: 768 } } }); a.setDefaultTimeout(8000); a.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  await pair(a, s.terminals[0].code); const dv = await deviceToken(a); const k = terminalApi(dv, await terminalApi(dv).login(m, '8642')); await k.ensureDrawer(); await enterPin(a, 'Mine Müdür', '8642'); await sleep(2500);
  const D = () => a.getByRole('dialog').last(); const met = async (l, n = 420) => t.log(l + ' | ' + (await a.getByRole('dialog').count() ? 'PENCERE ' + (await D().innerText()).replace(/\s+/g, ' ').slice(0, n) : 'pencere yok') + ' | uyarı ' + JSON.stringify((await a.locator('[role=alert]:visible').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').slice(0, 140))));
  const kapat = async () => { if (await a.getByRole('dialog').count()) await a.keyboard.press('Escape'); };
  const foto = (n) => a.screenshot({ path: `${O}-zyx115-${n}.png` }); const kart = () => a.getByRole('button', { name: /^Kredi kartı ile öde/ }).first(); const uye = () => sql('SELECT name, consent_at IS NOT NULL riza, branch_id IS NOT NULL sube FROM loyalty_members WHERE account_id=$1', [accountId]);
  // 1) Paketsiz işletme: menü okunamıyor
  await goQuickSale(a); await addItem(a, 'Çay'); await sleep(1000);
  await context.route(/\/pos\/menu\/terminal/, (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"statusCode":500,"message":"x"}' })); await api.post('/pos/menu/publish', { businessId }).catch((e) => t.log(e.message)); await a.evaluate(() => window.dispatchEvent(new Event('focus'))); await sleep(4000);
  for (const i of [1, 2, 3]) { await kart().click(); await sleep(1500); await met(`menü 500, kart basış ${i}`); if (await a.getByRole('dialog').count()) break; } await foto('menu500'); const alindi = await a.getByText('Ödeme alındı').count(); await kapat(); await sleep(400);
  if (!alindi) { await context.unroute(/\/pos\/menu\/terminal/); await context.route(/\/pos\/menu\/terminal/, async (r) => { await sleep(6000); await r.continue().catch(() => {}); }); await a.evaluate(() => window.dispatchEvent(new Event('focus'))); await sleep(300); await kart().click(); await sleep(900); await met('menü yavaş, kart'); await sleep(6500); await kapat(); await context.unroute(/\/pos\/menu\/terminal/); await sleep(1500);
  await kart().click(); await sleep(1200); await met('menü düzelince kart'); await kapat(); await sleep(500);
  } else await context.unroute(/\/pos\/menu\/terminal/);
  // 2) Paket: kart ve kayıt
  await api.put('/modules/LOYALTY', { enabled: true }); await api.post('/pos/packages', { businessId, menuItemId: id('Tost'), itemIds: [id('Kahve')], categoryIds: [], quantity: 3, dailyLimit: null, validDays: null }); await api.post('/pos/menu/publish', { businessId }); await a.reload(); await sleep(3000); if (await a.getByText('Kim satış yapıyor?').count()) await enterPin(a, 'Mine Müdür', '8642'); await sleep(2500);
  await goQuickSale(a); await addItem(a, 'Tost'); await sleep(1200); await kart().dblclick(); await sleep(1800); await met('paket, kart çift basış'); if (!await a.getByRole('dialog').count()) { await kart().click(); await sleep(1500); } await met('paket, kart'); await foto('kart');
  await D().getByRole('button', { name: 'Yeni üye' }).click(); await sleep(400); await met('yeni üye'); const kay = () => D().getByRole('button', { name: /Kaydet ve ekle/ });
  await D().getByRole('textbox').first().fill('Deniz Deneme'); await D().getByRole('textbox').nth(1).fill('05321110009'); t.log('rızasız düğme açık mı ' + await kay().isEnabled()); await D().getByRole('checkbox').check(); await foto('uye'); await D().getByRole('textbox').nth(1).fill('02121110009'); t.log('numara değişince rıza ' + await D().getByRole('checkbox').isChecked()); await D().getByRole('checkbox').check(); await kay().click(); await sleep(1500); await met('sabit numara');
  await D().getByRole('textbox').nth(1).fill('05321110009'); await D().getByRole('checkbox').check(); let n = 0; await context.route(/terminal\/members/, async (r) => { n++; if (n === 1) { await r.fetch(); return r.abort('connectionreset'); } return r.continue(); }); await kay().dblclick(); await sleep(2500); await met('yanıt kayıp'); t.log('üye ' + JSON.stringify(await uye()) + ' istek ' + n); await foto('kayip'); if (await a.getByRole('dialog').count()) { await kay().dblclick(); await sleep(2500); await met('yeniden'); } t.log('üye ' + JSON.stringify(await uye()) + ' istek ' + n);
  await kart().dblclick(); await sleep(1800); await met('üyeyle kart'); await a.locator('button[aria-keyshortcuts="Enter"]:visible').last().dblclick(); await sleep(2500); await met('kart alındı');
  t.log(JSON.stringify(await sql('SELECT amount, status FROM pos_ticket_payments WHERE account_id=$1', [accountId])) + JSON.stringify(await sql('SELECT quantity FROM pos_package_grants WHERE account_id=$1', [accountId])));
} };
