/** Faturada tevkifat ekranı: ekrandaki toplam kayıtla aynı mı, düzenleme alanları korur mu (#606). */
import { ownerApi } from '../lib/http.mjs';
import { sleep } from '../lib/pos.mjs';
import { sql } from '../lib/db.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zyx87', title: 'Tevkifatlı fatura formu', timeoutMs: 280_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { businessId, branchId } = s.owner; const O = process.env.OUT; await api.put('/modules/FINANCE', { enabled: true });
  await api.post('/finance/parties', { businessId, name: 'Fabrika AŞ', isCustomer: true, isSupplier: false }).catch((e) => t.log('cari ' + e.message.slice(0, 300)));
  const { page: p } = await t.newDevice('sahip', { contextOptions: { viewport: { width: 1366, height: 900 } } }); p.setDefaultTimeout(12000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); p.on('response', async (r) => { if (r.status() >= 400 && /\/api\//.test(r.url())) t.log(r.status() + ' ' + r.url().split('/api')[1].slice(0, 90) + ' ' + (await r.text().catch(() => '')).slice(0, 200)); });
  await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(s.owner.email); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(3500); await p.keyboard.press('Escape');
  await p.goto(`/panel/finans/faturalar?isletme=${businessId}&sube=${branchId}`); await sleep(2800); const so = p.getByRole('button', { name: 'Sonra', exact: true }); if (await so.count()) await so.first().click().catch(() => {});
  if (process.env.BAK) t.log('düğmeler ' + JSON.stringify(await p.locator('main button, main a').allInnerTexts()).slice(0, 700));
  await p.getByRole('button', { name: /Satış faturası|Fatura ekle|Yeni fatura|Belge ekle/ }).first().click(); await sleep(1500); const mi = p.getByRole('menuitem', { name: /Satış/ }); if (await mi.count()) { await mi.first().click(); await sleep(1500); }
  const d = p.getByRole('dialog').last(); if (process.env.BAK) t.log('form ' + (await d.innerText()).replace(/\s+/g, ' ').slice(0, 900));
  const tur = d.getByRole('combobox', { name: /Belge türü/ }); t.log('tür ' + await tur.innerText()); if (!/Gelir/.test(await tur.innerText())) { await tur.click(); await p.getByRole('option', { name: /Gelir/ }).first().click(); }
  const cari = d.getByRole('combobox', { name: /^(Müşteri|Cari|Alıcı)/ }); await cari.click(); await cari.fill('Fab'); await sleep(900); await p.getByRole('option').first().click(); await d.getByLabel(/Belge no/).fill('TVK-1');
  const k = d.getByRole('group', { name: '1. kalem', exact: true }); if (!await k.count()) await d.getByRole('button', { name: /Kalem ekle/ }).click();
  await k.getByLabel(/Ürün ya da hizmet/).fill('Yemek hizmeti'); await p.keyboard.press('Tab'); await k.getByLabel(/Miktar/).fill('3'); await k.getByLabel(/fiyat/i).first().fill('333,33'); await k.getByRole('combobox', { name: /KDV/ }).click(); t.log('kdv ' + JSON.stringify(await p.getByRole('option').allInnerTexts())); await p.getByRole('option', { name: /20/ }).first().click();
  await k.getByRole('button', { name: /tevkifat/ }).click(); await k.getByLabel('Satır iskontosu').fill('10,01'); const oran = k.getByRole('combobox', { name: /Tevkifat oranı/ });
  await k.getByLabel('1. kalem tevkifat kodu').fill('801'); t.log('801 oranı ' + await oran.innerText()); await k.getByLabel('1. kalem tevkifat kodu').fill('604'); t.log('604 oranı ' + await oran.innerText()); await oran.click(); await p.getByRole('option', { name: '7/10' }).click();
  await d.getByLabel('Fatura iskontosu').fill('5,55'); await sleep(500); const top = () => d.getByRole('region', { name: 'Toplamlar' }).innerText().then((x) => x.replace(/\s+/g, ' ')); t.log('ekran ' + await top()); await p.screenshot({ path: `${O}-zyx87-form.png` });
  const kaydet = d.getByRole('button', { name: /Kaydet|Taslak/ }); t.log('kayıt düğmeleri ' + JSON.stringify(await kaydet.allInnerTexts())); await kaydet.last().click(); await sleep(2500); t.log('sonra ' + (await p.locator('body').innerText()).replace(/\s+/g, ' ').slice(-500));
  const r = await sql('SELECT i.grand_total g, i.vat_total v, i.withheld_vat w, i.status, l.withholding_code c, l.withholding_rate o FROM invoices i JOIN invoice_lines l ON l.invoice_id=i.id WHERE i.account_id=$1', [s.owner.accountId]).catch((e) => [e.message]); t.log('kayıt ' + JSON.stringify(r));
} };
