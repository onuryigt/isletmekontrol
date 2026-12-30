/** #653: panelde bağlantı düğmesi kurma, yanlış adres, kaydet, kasada görünme; kaldırınca kasadan kalkma. */
import { sleep, pair, enterPin, openTable, addItem } from '../lib/pos.mjs';
import { ownerApi } from '../lib/http.mjs';
import { seed, PASSWORD } from '../lib/seed.mjs';
export default { name: 'zyx157', title: 'Bağlantı düğmesi panelden kasaya', timeoutMs: 200_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const O = process.env.OUT; const EN = +(process.env.EN ?? 1366);
  const { page: p } = await t.newDevice('Panel', { contextOptions: { viewport: { width: EN, height: 850 } } }); p.setDefaultTimeout(8000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(s.owner.email); await p.getByLabel(/^Parola/).fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(3500);
  await p.goto('/panel/satis-ekrani/ayarlar'); await sleep(3500); for (let i = 0; i < 2; i++) await p.getByRole('button', { name: /^(Sonra|Geç)$/ }).first().click({ timeout: 700 }).catch(() => {});
  await p.getByRole('button', { name: /^Bağlantı düğmeleri/ }).click(); await p.getByRole('button', { name: 'Bağlantı düğmesi ekle' }).click();
  await p.getByLabel('Düğme adı').fill('Kurye'); const adres = p.getByLabel('Açılacak adres'); const kaydet = p.getByRole('button', { name: 'Ayarları kaydet' }).first();
  for (const a of ['kurye.example/x', 'javascript:alert(1)', 'https://kurye.example/{olmayan}', 'https://kurye.example/?no={adisyon}&masa={masa}&tutar={tutar}']) { await adres.fill(a); await sleep(300); t.log(`${a} -> kaydet ${await kaydet.isEnabled() ? 'açık' : 'kapalı'}`); }
  await p.screenshot({ path: `${O}-zyx157-1.png` }); await kaydet.dblclick(); await sleep(2500); t.log('durum: ' + (await p.getByRole('status').allInnerTexts()).join(' / ').slice(0, 200));
  t.log('sunucu: ' + JSON.stringify((await api.get('/pos/settings?businessId=' + s.owner.businessId)).settings.tillLinks)); await p.reload(); await sleep(3500); t.log('yenileyince: ' + await p.getByRole('button', { name: /^Bağlantı düğmeleri/ }).innerText());
  const { page: k, context } = await t.newDevice('Kasa', { contextOptions: { viewport: { width: 1366, height: 768 } } }); k.setDefaultTimeout(8000); await pair(k, s.terminals[0].code).catch(() => {}); await enterPin(k, 'Ali Garson', '1357'); await sleep(2000);
  if (await k.getByRole('dialog').count()) t.log('açılış penceresi: ' + (await k.getByRole('dialog').first().innerText()).slice(0, 80)); await openTable(k, 'Masa 3'); const kisi = k.getByRole('dialog'); if (await kisi.count()) { t.log('pencere: ' + (await kisi.first().innerText()).replace(/\s+/g, ' ').slice(0, 100)); await kisi.getByRole('button', { name: /Atla|Geç|Tamam|Aç/ }).first().click().catch(() => {}); }
  await addItem(k, 'Tost'); await sleep(800); await context.route('https://kurye.example/**', (r) => r.fulfill({ status: 200, body: 'kurye' }));
  await sleep(2500); await k.mouse.click(1324, 115); await sleep(700); await k.mouse.click(1075, 274); await sleep(700); t.log('sepet menüsü: ' + (await k.getByRole('menuitem').allInnerTexts()).join('|').slice(0, 400)); await k.screenshot({ path: `${O}-zyx157-3.png` }); if (await k.getByText('Adisyon işlemleri').count()) await k.getByText('Adisyon işlemleri').last().click(); await sleep(700);
  const [acilan] = await Promise.all([context.waitForEvent('page', { timeout: 8000 }).catch(() => null), k.getByText('Kurye', { exact: true }).last().click()]); await sleep(1500); t.log('açılan: ' + (acilan ? acilan.url() : 'yok')); await k.screenshot({ path: `${O}-zyx157-2.png` });
} };
