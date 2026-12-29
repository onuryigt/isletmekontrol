import { sql } from '../lib/db.mjs';
import { ownerApi } from '../lib/http.mjs';
import { enterPin, pair, sleep } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zyx13', title: 'Bütün adreslere tek teslimat ücreti, mahalleli bölgeyle birlikte; müşteri kartı ayrıntıları', timeoutMs: 280_000, async run(t) {
  const s = await seed(); const { owner, staff, terminals: [terminal] } = s; const api = ownerApi(owner); const B = owner.branchId; const adm = '/pos/delivery/' + B;
  await api.put('/modules/CHANNELS', { enabled: true });
  const { page: p } = await t.newDevice('Panel'); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); const pic = (n, x = p) => x.screenshot({ path: `${process.env.OUT}-zyx13-${n}.png` });
  await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(owner.email); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await p.waitForURL(/\/panel/); await sleep(1000);
  const q = `?isletme=${owner.businessId}&sube=${B}`; const git = async (yol) => { await p.goto(yol + q); await sleep(1500); await p.getByRole('button', { name: 'Sonra', exact: true }).first().click({ timeout: 1500 }).catch(() => {}); };
  await git('/panel/satis-ekrani/paket/bolgeler');
  const ekle = async (ad, hepsi, ucret, cift) => { await p.getByRole('button', { name: 'Bölge ekle' }).click(); const d = p.getByRole('dialog'); await d.getByLabel('Bölge adı').fill(ad);
    if (hepsi) await d.getByLabel('Geçerli olduğu adresler').selectOption('all'); else await d.getByLabel(/Mahalleler/).fill('Muradiye'); await d.getByLabel(/Teslimat ücreti/).fill(ucret); await d.getByLabel(/KDV/).last().selectOption({ index: 2 }).catch(() => {}); await pic('form-' + ad);
    const k = d.getByRole('button', { name: 'Kaydet' }); await (cift ? k.dblclick() : k.click()); await sleep(1500); const u = await d.getByRole('alert').allInnerTexts().catch(() => []); if (await d.count()) await d.getByRole('button', { name: 'Vazgeç' }).click(); await sleep(400); return u; };
  t.log('tek ücret ' + JSON.stringify(await ekle('Her yer', true, '30', true))); t.log('ikinci tek ücret ' + JSON.stringify(await ekle('Her yer 2', true, '40')));
  const zs = async () => (await api.get(adm + '/zones')).zones.map((z) => [z.name, z.everywhere, z.neighborhoods.join(), z.fee, z.taxRateBp, z.active]);
  t.log('bölgeler ' + JSON.stringify(await zs())); await pic('liste');
  const { page: a } = await t.newDevice('A'); a.on('pageerror', (e) => t.log('KASA HATASI ' + e.message)); await pair(a, terminal.code); await enterPin(a, staff.lead.name, staff.lead.pin);
  const siparis = async (ad, tel, adres, mah) => {
    await a.goto('/satis/paket'); await sleep(2000); if (await a.getByText('Kim satış yapıyor?').count()) await enterPin(a, staff.lead.name, staff.lead.pin); await sleep(800);
    await a.getByRole('button', { name: /telefon siparişi|Sipariş al/i }).first().click(); await sleep(900); await a.getByRole('searchbox', { name: 'Müşteri ara' }).fill(tel); await sleep(900);
    await a.getByRole('button', { name: /Yeni müşteri|Müşteri ekle|Yeni/ }).first().click(); await sleep(500); const al = (n) => a.getByRole('textbox', { name: n, exact: true }).first(); await al('Ad').fill(ad); await al('Adres').fill(adres); await sleep(400);
    const m = a.getByLabel('Mahalle'); const var_ = await m.count(); if (mah && var_) await m.selectOption(mah); await a.getByRole('button', { name: 'Kaydet' }).click(); await sleep(1300); await a.getByRole('button', { name: 'Bu adrese gönder' }).first().click(); await sleep(1500);
    await a.getByRole('button', { name: /Tost/ }).first().click(); await sleep(700); const form = a.locator('main, body').last(); const uyari = await form.getByRole('alert').allInnerTexts(); const g = a.locator('.order-entry__submit');
    const metin = `${await g.innerText()} ${await g.isEnabled()}`; await pic('siparis-' + ad, a); if (await g.isEnabled()) { await g.dblclick(); await sleep(2500); } t.log(`${ad} · mahalle kutusu ${var_} · ${metin} · uyarı ${JSON.stringify(uyari)}`); };
  await siparis('Bir', '05551112201', '5515 Sokak No 19');
  t.log('mahalleli ' + JSON.stringify(await ekle('Uzak', false, '60')));
  await siparis('İki', '05551112202', 'Muradiye Mah. 5 Sokak No 1'); await siparis('Üç', '05551112203', 'Güzelyurt Mah. 5 Sokak'); await siparis('Dört', '05551112204', 'Muradiye 5 Sokak No 3'); await siparis('Beş', '05551112205', 'Muradiye Caddesi No 3', 'Muradiye');
  t.log('siparişler ' + JSON.stringify((await sql('SELECT d.zone_name, d.delivery_fee, t.total FROM pos_deliveries d JOIN pos_tickets t ON t.id = d.ticket_id WHERE d.account_id = $1 ORDER BY d.created_at', [owner.accountId])).map((x) => Object.values(x).join('/'))));
  // müşteri kartı
  await git('/panel/satis-ekrani/paket/adresler'); await p.waitForTimeout(800); await pic('adresler'); t.log('adres sayfası ' + (await p.locator('main').first().innerText()).replace(/\s+/g, ' ').slice(0, 500));
  const kart = async (ad) => { const b = p.getByRole('button', { name: new RegExp(ad + '.*kart|Müşteri kartı|Kartı aç|Kart') }); t.log('kart düğmeleri ' + (await b.count())); await p.getByRole('searchbox').first().fill(ad); await sleep(900); await b.first().click(); await sleep(1200); };
  await kart('Bir').catch((e) => t.log('kart ' + e.message.slice(0, 200))); const d = p.getByRole('dialog'); if (!(await d.count())) return; await d.getByRole('button', { name: 'Düzenle' }).first().click(); await sleep(500);
  await d.getByLabel('Müşteri kodu').fill('vip 1'); await d.getByRole('button', { name: 'Ek alan ekle' }).click(); await d.getByLabel('Alanın adı').fill('Araç plakası'); await d.getByRole('button', { name: 'Kaydet' }).click(); await sleep(700); await pic('kart-hata'); t.log('hatalar ' + (await d.innerText()).match(/Yalnız İngilizce[^\n]*|Alanın adını ve[^\n]*/g));
  await d.getByLabel('Müşteri kodu').fill('vip-1'); await d.getByLabel('Değeri').fill('45 ABC 1'); await d.getByLabel('Müşterinin e-postası').fill('Bir@Ornek.com'); await d.getByLabel(/^Cinsiyet/).click(); await p.getByRole('option', { name: 'Kadın' }).click(); await d.getByRole('button', { name: 'Kaydet' }).dblclick(); await sleep(1800); await pic('kart');
  t.log('kart ' + (await d.innerText()).replace(/\s+/g, ' ').slice(0, 600)); await p.setViewportSize({ width: 390, height: 844 }); await sleep(500); await pic('kart-telefon'); t.log('taşma ' + await p.evaluate(() => document.documentElement.scrollWidth - innerWidth));
} };
