/** Fatura okuma kartı (#647): model listesi ve kredi yazısı taşıyor mu? Durum yanıtı sahtedir. */
import { sleep } from '../lib/pos.mjs';
import { ownerApi } from '../lib/http.mjs';
import { seed, PASSWORD } from '../lib/seed.mjs';
export default { name: 'zyx146', title: 'Fatura okuma kartı', timeoutMs: 170_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const O = process.env.OUT; for (const m of ['FINANCE', 'AI', 'STOCK']) await api.put('/modules/' + m, { enabled: true }).catch((e) => t.log(e.message.slice(0, 100)));
  for (const EN of [1366, 390]) {
    const { page: p, context } = await t.newDevice('Panel' + EN, { contextOptions: { viewport: { width: EN, height: 850 } } }); p.setDefaultTimeout(8000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
    await context.route('**/finance/invoice-reader*', (r) => r.fulfill({ json: { enabled: true, reason: null, ownKey: false, balance: 498, models: [{ key: 'm-1', label: 'Hızlı model', credits: 36 }, { key: 'm-2', label: 'Ayrıntılı uzun adlı model', credits: 108 }] } }));
    await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(s.owner.email); await p.getByLabel(/^Parola/).fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(3500);
    await p.goto('/panel/finans/faturalar/yeni'); await sleep(3500); for (let i = 0; i < 2; i++) await p.getByRole('button', { name: /^(Sonra|Geç)$/ }).first().click({ timeout: 900 }).catch(() => {});
    await p.getByLabel('Okunacak fatura dosyası').setInputFiles({ name: 'fatura.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') }); await sleep(1200);
    const c = p.getByRole('group', { name: 'Okunacak belge' }); await c.scrollIntoViewIfNeeded(); t.log(EN + ' kart: ' + (await c.innerText()).replace(/\s+/g, ' ')); await c.getByRole('combobox').click(); await sleep(500); await p.screenshot({ path: `${O}-zyx146-liste-${EN}.png` });
    await p.getByRole('option', { name: /Ayrıntılı/ }).click(); await sleep(500); const b = c.getByRole('combobox'); t.log(EN + ' seçili: ' + await b.innerText() + ' kesik=' + await b.evaluate((e) => e.scrollWidth > e.clientWidth) + ' sayfa taşması=' + await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)); await p.screenshot({ path: `${O}-zyx146-secili-${EN}.png` });
  }
} };
