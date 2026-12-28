import { ownerApi } from '../lib/http.mjs';
import { sleep } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zu', title: 'Sadakat programında damga kazandıran ürün seçimi', timeoutMs: 120_000, async run(t) {
  const { owner } = await seed(); const api = ownerApi(owner); await api.put('/modules/LOYALTY', { enabled: true });
  const { page: p } = await t.newDevice('Panel'); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); const pic = (n) => p.screenshot({ path: `${process.env.OUT}-zu-${n}.png`, fullPage: true });
  await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(owner.email); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await p.waitForURL(/\/panel/); await sleep(1000);
  await p.goto(`/panel/sadakat/program?isletme=${owner.businessId}`); await sleep(2000); await p.getByRole('button', { name: 'Sonra', exact: true }).first().click({ timeout: 1500 }).catch(() => {});
  const kart = p.locator('[data-tour="c-sadakat-urunler"]'); const kaydet = p.getByRole('button', { name: 'Programı kaydet' }); t.log('düğme ' + (await p.locator('main').last().getByRole('button').allInnerTexts()).join(' | '));
  const urun = async () => JSON.stringify((await api.get('/loyalty/program?businessId=' + owner.businessId)).products); let n = 0; p.on('request', (r) => { if (r.method() === 'PUT' && /loyalty\/program/.test(r.url())) { n++; t.log('gövde ' + (r.postData() ?? '').slice(0, 600)); } });
  await kart.getByRole('radio', { name: /Damga kazandıran.*Yalnız/ }).click(); await kaydet.click(); await sleep(1200); t.log('boş seçim ' + n + ' ' + JSON.stringify(await p.getByRole('alert').allInnerTexts()));
  await kart.getByRole('combobox').first().click(); t.log('seçenek ' + (await p.getByRole('option').allInnerTexts()).join(' | ')); await p.getByRole('option', { name: 'Kahve' }).click(); await p.keyboard.press('Escape'); await kaydet.dblclick(); await sleep(2000); await pic('kayit'); t.log('kayıt ' + n + ' ' + await urun());
  await p.reload(); await sleep(2500); await p.getByLabel('Ödül için damga').fill('5'); await kaydet.click(); await sleep(1500); t.log('başka alan değişince ' + await urun());
  await kart.getByRole('radio', { name: /Damga kazandıran.*Bütün/ }).click(); await kaydet.click(); await sleep(1500); t.log('bütün ürünler ' + await urun());
  await p.setViewportSize({ width: 390, height: 844 }); await sleep(500); t.log('taşma ' + await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)); await pic('telefon');
} };
