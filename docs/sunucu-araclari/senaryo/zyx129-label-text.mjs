/** Barkod etiketinde dört yazının boyutu ayrı seçilir; dosya ve hatırlanan seçim buna göre değişir. */
import { readFileSync } from 'node:fs';
import { ownerApi } from '../lib/http.mjs';
import { sleep } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zyx129', title: 'Etikette dört yazı boyutu', timeoutMs: 200_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { businessId, branchId } = s.owner; const O = process.env.OUT;
  const { page: p } = await t.newDevice('panel', { contextOptions: { viewport: { width: 1366, height: 900 } } }); p.setDefaultTimeout(12000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(s.owner.email); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(3500); await p.keyboard.press('Escape');
  await sleep(2000); await p.goto(`/panel/satis-ekrani/etiketler?isletme=${businessId}&sube=${branchId}`); await sleep(3000);
  const so = p.getByRole('button', { name: 'Sonra', exact: true }); if (await so.count()) await so.first().click();
  const sec = async (ad, deger) => { await p.getByRole('combobox', { name: ad }).click(); await p.getByRole('option', { name: deger, exact: true }).click(); };
  await sec(/^Ölçü/, '60 × 40 mm'); await p.getByRole('checkbox', { name: 'Kahve' }).check();
  const indir = async () => { const [d] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'PDF indir' }).click()]); await sleep(800); return readFileSync(await d.path()); };
  const a = await indir(); await sec(/^Ad boyu/, '%150'); await sec(/^Fiyat boyu/, '%200'); const b = await indir();
  t.log('dosya ' + a.length + ' → ' + b.length + ' farklı ' + !a.equals(b)); const fs = await import('node:fs'); fs.writeFileSync('/tmp/et-a.pdf', a); fs.writeFileSync('/tmp/et-b.pdf', b);
  await p.reload(); await sleep(3000); t.log('hatırlanan: ' + (await p.getByRole('combobox').allInnerTexts()).join(' | ')); await p.screenshot({ path: `${O}-et.png` });
} };
