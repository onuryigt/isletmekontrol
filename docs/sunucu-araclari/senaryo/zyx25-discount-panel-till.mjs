/** Panelden kategori oranlı ve şubeli indirim türü tanımla, kasada uygula; öteki şubenin türü kasada görünmesin. */
import { sql } from '../lib/db.mjs';
import { ownerApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { addItem, enterPin, goQuickSale, noPendingLines, pair, sleep, until } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zyx25', title: 'Panelden kategori indirimi, kasada uygulama', timeoutMs: 280_000, async run(t) {
  const s = await seed(); const { businessId, branchId, accountId } = s.owner; const api = ownerApi(s.owner); await addMudur(api, branchId);
  await sql("UPDATE accounts SET business_model='FRANCHISE' WHERE id=$1", [accountId]).catch((e) => t.log(e.message)); const b2 = await api.post('/branches', { businessId, name: 'Moda' }).catch((e) => t.log('şube ' + e.message.slice(0, 160)));
  const { page: p } = await t.newDevice('panel'); p.setDefaultTimeout(12000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); const gonder = []; p.on('request', (r) => { if (/ops\/discounts/.test(r.url()) && r.method() !== 'GET') gonder.push(r.method() + ' ' + r.postData()); }); p.on('response', (r) => { if (r.status() >= 400 && /ops/.test(r.url())) r.text().then((x) => t.log('RET ' + r.status() + ' ' + x.slice(0, 200))); });
  await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(s.owner.email); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(3500); await p.keyboard.press('Escape');
  await p.goto(`/panel/satis-ekrani/islem-kurallari?sekme=indirimler&isletme=${businessId}&sube=${branchId}`); await sleep(3500); const so = p.getByRole('button', { name: 'Sonra', exact: true }); if (await so.count()) await so.first().click().catch(() => {}); t.log('adres ' + p.url().split('4922')[1]);
  const kur = async (ad, sube, oran) => { await p.getByRole('button', { name: /İndirim türü ekle|Yeni indirim|İndirim ekle/ }).first().click(); const d = p.getByRole('dialog').last(); await d.getByRole('textbox', { name: /^(İndirimin adı|Ad)/ }).first().fill(ad); await d.getByRole('textbox', { name: /^Oran/ }).fill('0');
    await d.getByRole('button', { name: 'Kategori oranı ekle' }).click(); await d.getByRole('combobox', { name: /^Kategori/ }).first().click(); await p.getByRole('option', { name: /İçecekler/ }).first().click(); await d.getByRole('textbox', { name: 'Kategori oranı' }).fill(oran);
    if (sube) { await d.getByRole('combobox', { name: 'Geçerli şubeler' }).click(); await p.getByRole('option', { name: sube }).click(); await d.getByRole('textbox', { name: /^(İndirimin adı|Ad)/ }).first().click(); }
    await p.screenshot({ path: `${process.env.OUT}-zyx25-form.png` }); await d.getByRole('button', { name: /^(Kaydet|Ekle)$/ }).last().dblclick(); await sleep(1800); if (await p.getByRole('dialog').count()) t.log('pencere açık kaldı: ' + (await d.innerText()).replace(/\s+/g, ' ').slice(0, 500)); };
  await kur('İçecek yarı', 'Merkez', '50'); await kur('Moda özel', 'Moda', '20'); t.log(JSON.stringify(gonder)); t.log('liste ' + (await p.getByRole('table').first().innerText()).replace(/\s+/g, ' ').slice(0, 400)); await p.screenshot({ path: `${process.env.OUT}-zyx25-liste.png` });
  const { page: a } = await t.newDevice('A'); a.setDefaultTimeout(12000); a.on('response', (r) => { if (r.status() >= 400) r.text().then((x) => t.log('KASA RET ' + r.status() + ' ' + x.slice(0, 200))).catch(() => {}); });
  await a.goto('/kasa'); await pair(a, s.terminals[0].code).catch(() => {}); await enterPin(a, 'Mine Müdür', '8642'); await goQuickSale(a); await addItem(a, 'Kahve'); await addItem(a, 'Tost'); await until(() => noPendingLines(a), { message: 'gitmedi' });
  await a.keyboard.press('F6'); await sleep(700); await a.getByRole('menuitem', { name: /Adisyon indirimi/ }).click(); await sleep(900); const d = a.getByRole('dialog').last(); const tab = d.getByRole('tab', { name: 'Tanımlı' }); if (await tab.count()) await tab.click(); await sleep(400);
  t.log('kasada türler: ' + (await d.innerText()).replace(/\s+/g, ' ').slice(0, 500)); await d.getByText('İçecek yarı').first().click(); await sleep(500); t.log('seçilince ' + (await d.innerText()).replace(/\s+/g, ' ').slice(-260)); await a.screenshot({ path: `${process.env.OUT}-zyx25-kasa.png` });
  await d.getByRole('button', { name: /^İndirim uygula/ }).dblclick(); await sleep(2000); t.log(JSON.stringify(await sql('SELECT total, discount_total FROM pos_tickets WHERE branch_id=$1', [branchId])) + ' (beklenen 12000, 3000)');
  t.log(JSON.stringify(await sql('SELECT name, value, type FROM pos_discounts WHERE business_id=$1', [businessId])));
} };
