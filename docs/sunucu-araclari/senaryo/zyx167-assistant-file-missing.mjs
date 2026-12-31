/** Telefonda asistanın dosyası inmezse: pencere kapatılabiliyor mu, arkadaki yazı duruyor mu? */
import { sleep } from '../lib/pos.mjs';
import { ownerApi } from '../lib/http.mjs';
import { seed, PASSWORD } from '../lib/seed.mjs';
export default { name: 'zyx167', title: 'Asistan dosyası inmezse', timeoutMs: 150_000, async run(t) {
  const O = process.env.OUT; const s = await seed(); await ownerApi(s.owner).put('/modules/AI', { enabled: true }).catch((e) => t.log(e.message.slice(0, 120)));
  const { page: p, context } = await t.newDevice('T', { contextOptions: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } }); p.setDefaultTimeout(8000);
  await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(s.owner.email); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap', exact: true }).click(); await p.waitForURL(/panel/); await sleep(3000);
  await p.goto('/panel/ayarlar'); await sleep(3500); for (const x of ['Sonra', 'Kapat']) await p.getByRole('button', { name: x }).first().click({ timeout: 1200 }).catch(() => {});
  const ilk = new Set(await p.evaluate(() => performance.getEntriesByType('resource').map((r) => new URL(r.name).pathname))); const dusen = [];
  await context.route('**/assets/*.js', (r) => { const y = new URL(r.request().url()).pathname; if (ilk.has(y)) return r.continue(); dusen.push(y.slice(8, 40)); return r.fulfill({ status: 404, body: 'yok' }); });
  const b = p.locator('button[aria-label*="sistan"]:visible,button:visible:has-text("Asistan")'); t.log('düğme ' + JSON.stringify(await b.evaluateAll((x) => x.map((e) => e.getAttribute('aria-label') ?? e.innerText)))); await b.first().click(); await sleep(3000);
  const c = p.locator('.MuiDrawer-paper:visible').last(); t.log('düşen ' + JSON.stringify(dusen) + ' kutu ' + JSON.stringify(await c.boundingBox()) + ' yazı ' + (await c.innerText()).replace(/\s+/g, ' ') + ' düğmeler ' + JSON.stringify(await c.locator('button').evaluateAll((x) => x.map((e) => e.getAttribute('aria-label') ?? e.innerText)))); await p.screenshot({ path: `${O}-zyx167.png` });
} };
