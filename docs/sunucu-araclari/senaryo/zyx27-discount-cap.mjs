/** Panelden kategori oranlı ve şubeli indirim türü tanımla, kasada uygula; öteki şubenin türü kasada görünmesin. */
import { sql } from '../lib/db.mjs';
import { ownerApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { addItem, enterPin, goQuickSale, noPendingLines, pair, sleep, until } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zyx27', title: 'İndirim üst sınırı kategori oranı eklenince sessizce silinmez', timeoutMs: 280_000, async run(t) {
  const s = await seed(); const { businessId, branchId, accountId } = s.owner; const api = ownerApi(s.owner); await addMudur(api, branchId);
  await sql("UPDATE accounts SET business_model='FRANCHISE' WHERE id=$1", [accountId]).catch((e) => t.log(e.message)); const b2 = await api.post('/branches', { businessId, name: 'Moda' }).catch((e) => t.log('şube ' + e.message.slice(0, 160)));
  const ilk = await api.post('/pos/ops/discounts', { businessId, name: 'Personel', type: 'PERCENT', value: 1000, scope: 'ANY', maxAmount: 5000 }); const oku = async (e) => t.log(e + ' ' + JSON.stringify(await sql('SELECT name, value, max_amount, category_rates FROM pos_discounts WHERE business_id=$1', [businessId])));
  const { page: p } = await t.newDevice('panel'); p.setDefaultTimeout(12000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); const gonder = []; p.on('request', (r) => { if (/ops\/discounts/.test(r.url()) && r.method() !== 'GET') gonder.push(r.method() + ' ' + r.postData()); }); p.on('response', (r) => { if (r.status() >= 400 && /ops/.test(r.url())) r.text().then((x) => t.log('RET ' + r.status() + ' ' + x.slice(0, 200))); });
  await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(s.owner.email); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(3500); await p.keyboard.press('Escape');
  await p.goto(`/panel/satis-ekrani/islem-kurallari?sekme=indirimler&isletme=${businessId}&sube=${branchId}`); await sleep(3500); const so = p.getByRole('button', { name: 'Sonra', exact: true }); if (await so.count()) await so.first().click().catch(() => {}); t.log('adres ' + p.url().split('4922')[1]);

  const d = p.getByRole('dialog').last(); const ac = async () => { await p.getByRole('button', { name: 'Personel indirimini düzenle' }).click(); await sleep(700); }; const yaz = async (e) => t.log(e + ': ' + (await p.getByRole('dialog').count() ? (await d.innerText()).replace(/\s+/g, ' ').slice(0, 620) : '(kapandı)'));
  const ekle = d.getByRole('button', { name: 'Kategori oranı ekle' }); await ac(); t.log('sınır varken ekle açık mı ' + await ekle.isEnabled() + ' · ' + await p.locator('#pos-discount-capped').innerText());
  await d.getByLabel('Üst sınır').fill(''); t.log('sınır silinince ' + await ekle.isEnabled()); await ekle.click(); await d.getByRole('combobox', { name: /^Kategori/ }).first().click(); await p.getByRole('option', { name: /İçecekler/ }).first().click(); await d.getByRole('textbox', { name: 'Kategori oranı' }).fill('30'); await d.getByRole('button', { name: 'Kategori oranını kaldır' }).click(); await d.getByRole('button', { name: 'Vazgeç' }).click(); await sleep(500); await oku('vazgeçince');
  await ac(); await d.getByLabel('Üst sınır').fill(''); await ekle.click(); await d.getByRole('combobox', { name: /^Kategori/ }).first().click(); await p.getByRole('option', { name: /İçecekler/ }).first().click(); await d.getByRole('textbox', { name: 'Kategori oranı' }).fill('30'); await d.getByRole('button', { name: 'Kaydet' }).click(); await sleep(1500); await yaz('kaydet'); await oku('kayıt'); t.log(JSON.stringify(gonder));
} };
