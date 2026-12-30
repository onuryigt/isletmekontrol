/** #658: müşteri uygulaması Ayarlar sekmesi, başka yöneticinin satış ekranı ayarını geri almamalı. EN=genişlik */
import { sleep } from '../lib/pos.mjs';
import { ownerApi } from '../lib/http.mjs';
import { seed, PASSWORD } from '../lib/seed.mjs';
export default { name: 'zyx163', title: 'Uygulama ayarı başka ayarı geri almasın', timeoutMs: 200_000, async run(t) {
  const EN = Number(process.env.EN ?? 1366), O = process.env.OUT; const s = await seed(); const api = ownerApi(s.owner); const B = s.owner.businessId; await api.put('/modules/LOYALTY', { enabled: true }).catch((e) => t.log(e.message.slice(0, 100)));
  const oku = async () => (await api.get('/pos/settings?businessId=' + B)).settings; const yaz = async (x) => api.put('/pos/settings', { businessId: B, settings: { ...(await oku()), ...x } });
  await yaz({ autoLockSec: 60 }).catch((e) => t.log('yaz ' + e.message.slice(0, 200))); t.log('başta ' + JSON.stringify(await oku()));
  const { page: p } = await t.newDevice('P' + EN, { contextOptions: { viewport: { width: EN, height: 850 } } }); p.setDefaultTimeout(8000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); p.on('response', (r) => { if (r.status() >= 400 && /\/api\//.test(r.url())) t.log(`yanıt ${r.status()} ${r.url().split('/api')[1].slice(0, 100)}`); });
  await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(s.owner.email); await p.getByLabel(/^Parola/).fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(3500);
  await p.goto('/panel/sadakat/mobil-uygulama'); await sleep(3500); for (let i = 0; i < 2; i++) await p.getByRole('button', { name: /^(Sonra|Geç)$/ }).first().click({ timeout: 700 }).catch(() => {});
  await p.getByRole('tab', { name: 'Ayarlar', exact: true }).click(); await sleep(2500); const m = p.locator('main').last(); t.log('sekme: ' + (await m.innerText()).replace(/\s+/g, ' ').slice(0, 900)); await p.screenshot({ path: `${O}-zyx163-${EN}.png`, fullPage: true }); t.log('taşma ' + await p.evaluate(() => document.documentElement.scrollWidth - innerWidth));
  await yaz({ autoLockSec: 600 }); t.log('öteki yönetici sonrası ' + JSON.stringify(await oku()));
  await m.locator('input[type=checkbox]:not([disabled])').first().click(); await sleep(500); await m.getByRole('button', { name: 'Kaydet', exact: true }).first().click(); await sleep(2000); const son = await oku(); t.log('kayıttan sonra ' + JSON.stringify(son)); t.log(son.autoLockSec === 600 ? 'TAMAM ayar kaldı' : '!! AYAR GERİ DÖNDÜ');
} };
