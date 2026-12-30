/** #654: formdan arka plan fatura okuma. Deneme okuyucusu (fake) gerekir. */
import { sleep } from '../lib/pos.mjs';
import { ownerApi } from '../lib/http.mjs';
import { seed, PASSWORD } from '../lib/seed.mjs';
import { sql } from '../lib/db.mjs';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
export default { name: 'zyx155', title: 'Formdan arka plan fatura okuma', timeoutMs: 280_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const O = process.env.OUT; const Y = process.env.YALNIZ;
  for (const m of ['FINANCE', 'STOCK']) await api.put('/modules/' + m, { enabled: true }).catch((e) => t.log(e.message.slice(0, 100)));
  await api.post('/finance/parties', { businessId: s.owner.businessId, name: 'Hal Ticaret', isSupplier: true });
  const { page: p, context } = await t.newDevice('Panel', { contextOptions: { viewport: { width: 1366, height: 900 } } }); p.setDefaultTimeout(8000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  const sonra = async (q = p) => { for (let i = 0; i < 2; i++) await q.getByRole('button', { name: /^(Sonra|Geç)$/ }).first().click({ timeout: 700 }).catch(() => {}); };
  await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(s.owner.email); await p.getByLabel(/^Parola/).fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(3500); await sonra();
  const yeni = '/panel/finans/faturalar/yeni?tur=alis';
  const kalem = (q = p) => q.getByRole('textbox', { name: /Ürün ya da hizmet/ }).or(q.getByRole('combobox', { name: /Ürün ya da hizmet/ })).evaluateAll((l) => l.map((x) => x.value));
  const oku = async (q = p, ad = 'telefon.png') => { await q.getByLabel('Okunacak fatura dosyası').setInputFiles({ name: ad, mimeType: 'image/png', buffer: PNG }); await sleep(300); const b = q.getByRole('group', { name: 'Okunacak belge' }).getByRole('button', { name: /^Oku|^Belgeyi oku/ }); if (await b.count()) await b.first().click().catch(() => {}); };
  const bildirim = () => sql(`select title||' | '||link from notifications where account_id='${s.owner.accountId}' and kind='FINANCE_INVOICE_BATCH_READ' order by created_at`);
  const okuma = () => sql(`select file_name||' '||status||' '||coalesce(invoice_id::text,'-') from invoice_read_items where account_id='${s.owner.accountId}' order by created_at`);
  if (!Y || Y === 'taslak') {
    // Belge arkada okunur; kişi o sırada başka bir faturayı elle yazıyordur, bildirime basar.
    await p.goto(yeni); await sleep(2500); await sonra(); await context.route('**/items/*/form', (r) => r.fulfill({ status: 503, json: {} })); await oku(); await sleep(900); await p.goto('/panel/finans/faturalar'); await context.unroute('**/items/*/form'); await sleep(10500);
    t.log('bildirim: ' + JSON.stringify(await bildirim()));
    await p.goto(yeni); await sleep(2500);
    t.log('bekleyenler: ' + (await p.getByRole('group', { name: 'Kaydedilmemiş okumalar' }).innerText().catch(() => 'yok')).replace(/\s+/g, ' '));
    const alan = p.getByRole('group', { name: '1. kalem' }); if (!(await alan.count())) await p.getByRole('button', { name: /Kalem ekle|Satır ekle/ }).first().click();
    await alan.getByLabel(/Ürün ya da hizmet/).fill('Elle yazdığım kıyma'); await alan.getByLabel(/^Birim fiyat/).fill('450'); await p.getByLabel('Belge no').fill('ELLE-1'); await sleep(900);
    const id = (await sql(`select id from invoice_read_items where account_id='${s.owner.accountId}'`))[0]; const kimlik = id.id ?? id;
    await p.goto(yeni + '&okunan=' + kimlik).catch(() => {}); await sleep(3500); await p.screenshot({ path: `${O}-zyx155-1.png` });
    t.log('uyarı: ' + (await p.getByRole('alert').allInnerTexts()).join(' / ').replace(/\s+/g, ' ').slice(0, 400)); t.log('kalemler önce: ' + JSON.stringify(await kalem()));
    const sakli = () => p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('ik.invoiceDraft')).map((k) => JSON.parse(localStorage[k]).d.lines.map((l) => l.productName).join('+')).join(' ; ')); t.log('geri yüklemeden önce saklanan: ' + await sakli());
    await p.getByRole('button', { name: 'Geri yükle' }).click(); await sleep(150); t.log('geri yükle hemen: ' + JSON.stringify(await kalem())); await sleep(4000);
    t.log('geri yükle sonra: ' + JSON.stringify(await kalem()) + ' belge no=' + await p.getByLabel('Belge no').inputValue()); await p.screenshot({ path: `${O}-zyx155-2.png` });
    t.log('saklanan: ' + await p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('ik.invoiceDraft')).map((k) => JSON.parse(localStorage[k]).d.lines.map((l) => l.productName).join('+')).join(' ; ')));
  }
  if (!Y || Y === 'taslak') {
    const d = () => p.getByRole('dialog', { name: 'Okunan belge forma alınsın mı?' });
    await p.getByRole('button', { name: /^Forma al/ }).first().dblclick(); await sleep(900); t.log('pencere: ' + (await d().innerText().catch(() => 'YOK')).replace(/\s+/g, ' ')); await p.screenshot({ path: `${O}-zyx155-3.png` });
    await d().getByRole('button', { name: 'Vazgeç' }).click(); await sleep(600); t.log('vazgeçince: ' + JSON.stringify(await kalem()));
    await p.getByRole('button', { name: /^Forma al/ }).first().click(); await sleep(700); await d().getByRole('button', { name: 'Forma al' }).click(); await sleep(4000); t.log('onaylayınca: ' + JSON.stringify(await kalem()));
  }
  if (Y === 'yazarken') {
    // Okuma sürerken kişi aynı forma elle yazar; sonuç gelince ne olur?
    await p.goto(yeni); await sleep(2500); await sonra(); await context.route('**/items/*/form', async (r) => { await sleep(5000); await r.continue(); }); oku().catch(() => {}); await sleep(1500);
    const alan = p.getByRole('group', { name: '1. kalem' }); if (!(await alan.count())) await p.getByRole('button', { name: /Kalem ekle|Satır ekle/ }).first().click({ timeout: 2000 }).catch((e) => t.log('kalem eklenemedi'));
    await alan.getByLabel(/Ürün ya da hizmet/).fill('Beklerken yazdım', { timeout: 2000 }).catch((e) => t.log('yazılamadı: ' + e.message.slice(0, 120))); await p.screenshot({ path: `${O}-zyx155-4.png` }); t.log('beklerken: ' + JSON.stringify(await kalem())); await sleep(9000); t.log('okuma bitince: ' + JSON.stringify(await kalem()) + ' ' + (await p.getByRole('alert').allInnerTexts()).join(' / ').replace(/\s+/g, ' ').slice(0, 400));
  }
  if (!Y || Y === 'kaydet') {
    await p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('ik.invoiceDraft')).forEach((k) => localStorage.removeItem(k)));
    await p.goto('about:blank'); await p.goto(yeni); await sleep(2500); await oku(p, 'iki.png'); await sleep(5000); t.log('kaydet öncesi: ' + JSON.stringify(await kalem()));
    // İkinci sekme aynı belgeyi açar, ikisi de kaydeder.
    const rows = await sql(`select id from invoice_read_items where account_id='${s.owner.accountId}' and file_name='iki.png'`); const id = rows[0].id ?? rows[0];
    const p2 = await context.newPage(); p2.setDefaultTimeout(8000); await p2.goto(yeni + '&okunan=' + id); await sleep(5000); await sonra(p2);
    if (await p2.getByRole('button', { name: 'Sil', exact: true }).count()) await p2.getByRole('button', { name: 'Sil', exact: true }).first().click(); await sleep(4000);
    t.log('2. sekme: ' + JSON.stringify(await kalem(p2)) + ' ' + (await p2.getByRole('alert').allInnerTexts()).join(' / ').replace(/\s+/g, ' ').slice(0, 300));
    for (const [n, q] of [[1, p], [2, p2]]) {
      const c = q.getByRole('combobox', { name: /^Tedarikçi/ }).first(); t.log('kutu: ' + await c.evaluate((e) => e.outerHTML.slice(0, 200))); await c.click(); await c.fill('Hal').catch(async () => t.log('seçenekler: ' + (await q.getByRole('option').allInnerTexts()).join('|'))); await sleep(1200); await q.getByRole('option', { name: /Hal Ticaret/ }).first().click(); await sleep(400);
      await q.getByRole('button', { name: /^(Taslak kaydet|Kaydet|Taslak olarak kaydet|Belgeyi kaydet)/ }).first().dblclick(); await sleep(4000);
      t.log(n + '. kayıt: ' + q.url().split('4922')[1] + ' ' + (await q.getByRole('alert').allInnerTexts()).join(' / ').replace(/\s+/g, ' ').slice(0, 300)); await q.screenshot({ path: `${O}-zyx155-kayit${n}.png` });
    }
    t.log('faturalar: ' + JSON.stringify(await sql(`select document_no||' '||status||' '||grand_total from ledger_invoices where account_id='${s.owner.accountId}'`)));
    t.log('okumalar: ' + JSON.stringify(await okuma())); t.log('bildirim: ' + JSON.stringify(await bildirim()));
  }
} };
