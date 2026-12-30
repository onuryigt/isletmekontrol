/** Dokunuş ve süre ölçümü: tam nakit, 100 lirayı üçe bölme, hazır not. TUR=20 */
import { deviceToken, goQuickSale, pair, enterPin, addItem, sel, sleep, until } from '../lib/pos.mjs';
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zyx114', title: 'Dokunuş ve süre', timeoutMs: 290_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { businessId, branchId } = s.owner; const O = process.env.OUT; const m = await addMudur(api, branchId);
  const { page: a } = await t.newDevice('Kasa', { contextOptions: { viewport: { width: 1366, height: 768 } } }); a.setDefaultTimeout(8000);
  await pair(a, s.terminals[0].code); await enterPin(a, 'Mine Müdür', '8642'); await sleep(2500);
  const D = () => a.getByRole('dialog').last(); const met = async (l, n = 700) => { const c = await a.getByRole('dialog').count(); t.log(l + ' | ' + (c ? 'PENCERE ' + (await D().innerText()).replace(/\s+/g, ' ').slice(0, n) : 'pencere yok')); };
  const dg = async (l) => t.log(l + ' düğmeler ' + JSON.stringify(await a.locator('button:visible').evaluateAll((x) => x.map((e) => (e.getAttribute('aria-label') || e.textContent).trim().slice(0, 28)))));
  const foto = (n) => a.screenshot({ path: `${O}-zyx114-${n}.png` });
  const k = terminalApi(await deviceToken(a), await terminalApi(await deviceToken(a)).login(m, '8642')); await k.ensureDrawer(); await a.reload(); await sleep(2000); if (await a.getByText('Kim satış yapıyor?').count()) await enterPin(a, 'Mine Müdür', '8642'); await sleep(2500);
  await met('giriş'); await goQuickSale(a); await addItem(a, 'Tost'); await addItem(a, 'Su'); await sleep(900);
  await sel.payCash(a).click(); await sleep(900); await met('nakit'); await dg('nakit'); await foto('nakit'); await a.keyboard.press('Enter'); await sleep(1500); await met('nakit sonrası'); await a.keyboard.press('Enter'); await sleep(900);
  await addItem(a, 'Tost'); await addItem(a, 'Su'); await sleep(900); await a.getByRole('button', { name: 'Ödeme ekranı' }).first().click(); await sleep(900); await a.getByRole('button', { name: '1/3', exact: true }).click(); await sleep(400); await a.getByRole('button', { name: /^Nakit/ }).last().click(); await sleep(1200); await met('1. pay sonrası', 1200); await foto('pay1'); await D().getByRole('button').last().click().catch(() => {}); await sleep(1500); await met('1. pay onay', 1200); await foto('pay1b');
} };
