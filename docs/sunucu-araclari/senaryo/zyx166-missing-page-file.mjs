/** Yeni sürümden sonra eski dosya kalkınca açık sekme: panel bir kez yenilenir, menü durur; kasa kendiliğinden yenilenmez. */
import { sleep, pair, enterPin, openTable, addItem } from '../lib/pos.mjs';
import { seed, PASSWORD } from '../lib/seed.mjs';
export default { name: 'zyx166', title: 'İnmeyen sayfa dosyası', timeoutMs: 280_000, async run(t) {
  const O = process.env.OUT; const s = await seed();
  const { page: p, context } = await t.newDevice('P', { contextOptions: { viewport: { width: 1366, height: 768 } } }); p.setDefaultTimeout(9000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message.slice(0, 160)));
  let yukle = 0; p.on('framenavigated', (f) => { if (f === p.mainFrame()) yukle += 0; }); p.on('request', (r) => { if (r.isNavigationRequest() && r.frame() === p.mainFrame()) yukle++; });
  await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(s.owner.email); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap', exact: true }).click(); await p.waitForURL(/panel/); await sleep(3500);
  await p.getByRole('button', { name: 'Sonra' }).first().click({ timeout: 1500 }).catch(() => {});
  const git = (yol) => p.evaluate((y) => { history.pushState({ key: 'zz' + y, idx: 9 }, '', y); dispatchEvent(new PopStateEvent('popstate', { state: { key: 'zz' + y, idx: 9 } })); }, yol);
  const bak = async (ad, ms = 5000) => { await sleep(ms); const x = (await p.locator('body').innerText()).replace(/\s+/g, ' '); t.log(`${ad}: ${new URL(p.url()).pathname} yükleme=${yukle} açılamadı=${/Sayfa açılamadı/.test(x)} menü=${await p.locator('nav,aside').count()} uzunluk=${x.length} h1=${JSON.stringify(await p.locator('h1').allInnerTexts())}`); await p.screenshot({ path: `${O}-zyx166-${ad}.png` }); };
  let kapa = true; const dusen = new Set(); let ilk = new Set(await p.evaluate(() => performance.getEntriesByType('resource').map((r) => new URL(r.name).pathname)));
  await context.route('**/assets/*.js', (r) => { const y = new URL(r.request().url()).pathname; if (kapa && !ilk.has(y)) { dusen.add(y); return r.fulfill({ status: 404, body: 'yok' }); } return r.continue(); });
  yukle = 0; await git('/panel/stok/urunler'); await bak('1-kalkmis'); t.log('düşen ' + dusen.size);
  await git('/panel'); await bak('2-geri', 2500);
  kapa = true; await git('/panel/roller'); await bak('3-ikinci');
  kapa = false; await p.getByRole('button', { name: 'Sayfayı yenile' }).click().catch((e) => t.log('düğme yok')); await bak('4-dugme');
  // internet yokken yeni sayfa
  yukle = 0; await context.setOffline(true); await git('/panel/finans/raporlar'); await bak('5-internetsiz'); await context.setOffline(false); await git('/panel'); await bak('6-dondu', 2500);
  await git('/panel/finans/raporlar'); await bak('7-yeniden');
  // asistan parçası ilk dokunuş
  await git('/panel'); await sleep(1500); const as = p.getByRole('button', { name: /asistan/i }).first(); t.log('asistan düğmesi ' + await as.count()); await as.click().catch((e) => t.log(e.message.slice(0, 80))); await sleep(2500); t.log('asistan açıldı ' + await p.getByRole('dialog').count() + ' ' + await p.locator('textarea:visible').count()); await p.screenshot({ path: `${O}-zyx166-8-asistan.png` });
  await context.unroute('**/assets/*.js');
  // kasa
  const { page: k, context: kc } = await t.newDevice('K', { contextOptions: { viewport: { width: 1366, height: 768 } } }); k.setDefaultTimeout(6000); await pair(k, s.terminals[0].code).catch(() => {}); await enterPin(k, s.staff.waiter.name ?? 'Ali Garson', s.staff.waiter.pin); await sleep(1500); await openTable(k, 'Masa 1'); await addItem(k, 'Çay'); await sleep(500);
  const var2 = new Set(await k.evaluate(() => performance.getEntriesByType('resource').map((r) => new URL(r.name).pathname))); let kd = 0, ky = 0; k.on('request', (r) => { if (r.isNavigationRequest() && r.frame() === k.mainFrame()) ky++; });
  await kc.route('**/assets/*.js', (r) => { if (var2.has(new URL(r.request().url()).pathname)) return r.continue(); kd++; return r.fulfill({ status: 404, body: 'yok' }); });
  const parca = await k.evaluate(async () => { const c = await caches.keys(); let n = 0; for (const x of c) n += (await (await caches.open(x)).keys()).filter((q) => q.url.includes('/assets/')).length; return [c, n]; }).catch((e) => String(e)); t.log('kasa önbellek ' + JSON.stringify(parca));
  await k.keyboard.press('F6').catch(() => {}); await sleep(1500); await k.keyboard.press('Escape'); await sleep(400);
  for (const ad of [/Ödeme/]) { await k.locator('button:visible', { hasText: ad }).last().click().catch((e) => t.log('ödeme ' + e.message.slice(0, 60))); await sleep(2500); }
  t.log(`kasa: yeniden yükleme=${ky} düşen=${kd} açılamadı=${/Sayfa açılamadı|sorun oluştu/.test(await k.locator('body').innerText())} metin=${(await k.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 260)}`); await k.screenshot({ path: `${O}-zyx166-9-kasa.png` });
} };
