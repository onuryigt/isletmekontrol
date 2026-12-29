/** Dövizli belge: toplu okumada tek onay ve hepsini onayla, gelen e-Fatura listesinden aktarma. */
import { randomUUID } from 'node:crypto';
import { sql } from '../lib/db.mjs';
import { ownerApi } from '../lib/http.mjs';
import { sleep } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
const day = () => new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
const xml = (o) => {
  const net = o.price * 2;
  const tax = net * 0.2;
  const m = (tag, n) => `<cbc:${tag} currencyID="${o.currency}">${n.toFixed(2)}</cbc:${tag}>`;
  return Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:ProfileID>TEMELFATURA</cbc:ProfileID><cbc:ID>${o.no}</cbc:ID><cbc:UUID>${randomUUID()}</cbc:UUID><cbc:IssueDate>${day()}</cbc:IssueDate>
  <cbc:InvoiceTypeCode>SATIS</cbc:InvoiceTypeCode><cbc:DocumentCurrencyCode>${o.currency}</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="VKN">1234567890</cbc:ID></cac:PartyIdentification><cac:PartyName><cbc:Name>Dış Satıcı</cbc:Name></cac:PartyName></cac:Party></cac:AccountingSupplierParty>
  ${o.rate ? `<cac:PricingExchangeRate><cbc:SourceCurrencyCode>${o.currency}</cbc:SourceCurrencyCode><cbc:TargetCurrencyCode>TRY</cbc:TargetCurrencyCode><cbc:CalculationRate>${o.rate}</cbc:CalculationRate></cac:PricingExchangeRate>` : ''}
  <cac:TaxTotal>${m('TaxAmount', tax)}</cac:TaxTotal>
  <cac:LegalMonetaryTotal>${m('LineExtensionAmount', net)}${m('TaxInclusiveAmount', net + tax)}${m('PayableAmount', net + tax)}</cac:LegalMonetaryTotal>
  <cac:InvoiceLine><cbc:ID>1</cbc:ID><cbc:InvoicedQuantity unitCode="C62">2</cbc:InvoicedQuantity>${m('LineExtensionAmount', net)}
    <cac:TaxTotal>${m('TaxAmount', tax)}<cac:TaxSubtotal>${m('TaxAmount', tax)}<cbc:Percent>20</cbc:Percent></cac:TaxSubtotal></cac:TaxTotal>
    <cac:Item><cbc:Name>Kahve makinesi filtresi</cbc:Name></cac:Item><cac:Price>${m('PriceAmount', o.price)}</cac:Price></cac:InvoiceLine>
</Invoice>`);
};


const csv = (no, birim, fiyat) => Buffer.from(`Fatura No;${no}\nTarih;${day()}\nTedarikçi;Dış Satıcı\nÜrün;Miktar;Birim;Birim Fiyat (${birim});KDV\nFiltre;2;Adet;${fiyat};20\n`);
export default { name: 'zyx41', title: 'Dövizli belge toplu okuma ve gelen e-Fatura', timeoutMs: 260_000, async run(t) {
  const s = await seed(); const { businessId, branchId } = s.owner; const api = ownerApi(s.owner); await api.put('/modules/FINANCE', { enabled: true }); await api.post('/finance/parties', { businessId, name: 'Dış Satıcı', isSupplier: true, taxId: '1234567890' });
  const { page: p } = await t.newDevice('panel', { contextOptions: { viewport: { width: 1366, height: 900 } } }); p.setDefaultTimeout(12000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); const istek = [];
  p.on('response', async (r) => { if (r.request().method() === 'POST' && /confirm|\/convert/.test(r.url())) istek.push(r.status() + ' ' + (r.request().postData() ?? '').match(/"(exchangeRate|acknowledgeCurrency)":[^,}]+/)?.[0]); });
  const yazi = async (l) => (await l.innerText()).replace(/\s+/g, ' '); const kayit = async (e) => t.log(e + ' ' + JSON.stringify(await sql('SELECT document_no, grand_total, status FROM ledger_invoices WHERE business_id=$1 ORDER BY created_at', [businessId])) + ' istek ' + istek.splice(0).join(' ; '));
  const sonra = async () => { const b = p.getByRole('button', { name: 'Sonra', exact: true }); if (await b.count()) await b.first().click().catch(() => {}); };
  await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(s.owner.email); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(3500); await p.keyboard.press('Escape');
  await p.goto(`/panel/finans/toplu-fatura-okuma?isletme=${businessId}&sube=${branchId}`); await sleep(2500); await sonra();
  await p.locator('input[type=file]').first().setInputFiles([['T-USD', 'USD', 10], ['T-TRY', 'TRY', 10], ['T-EUR', 'EUR', 5]].map(([n, b, f]) => ({ name: n + '.csv', mimeType: 'text/csv', buffer: csv(n, b, f) }))); await sleep(3500); t.log('liste ' + (await yazi(p.locator('main'))).slice(-620)); await p.screenshot({ path: `${process.env.OUT}-zyx41-a.png` });
  await p.getByRole('button', { name: /Uygun olanları onayla/ }).first().click(); await sleep(800); let d = p.getByRole('dialog').last(); t.log('hepsi penceresi ' + (await yazi(d)).slice(0, 400)); await d.getByRole('button', { name: /onayla/i }).last().dblclick(); await sleep(3000); t.log('hepsi sonucu ' + (await yazi(p.getByRole('dialog').last())).slice(0, 600)); await p.screenshot({ path: `${process.env.OUT}-zyx41-b.png` }); await kayit('hepsini onayla (yalnız TL: 2400)'); await p.keyboard.press('Escape'); await sleep(800);
  await p.getByRole('button', { name: /Eşleşmeleri onayla/ }).first().click(); await sleep(1800); d = p.getByRole('dialog').last(); t.log('tek belge ' + (await yazi(d)).slice(0, 900)); const onay = d.getByRole('button', { name: /Onayla|Taslak fatura/ }).last(); t.log('seçmeden onay açık ' + await onay.isEnabled());
  await d.getByRole('radio', { name: 'Kurla çevir' }).click(); await d.getByLabel('Döviz kuru').fill('0'); t.log('kur 0 onay açık ' + await onay.isEnabled()); await d.getByLabel('Döviz kuru').fill('40,5'); await p.screenshot({ path: `${process.env.OUT}-zyx41-c.png` }); await onay.dblclick(); await sleep(3000); await kayit('tek onay 40,5 (beklenen +97200)');
  t.log('sıradaki ' + (await p.getByRole('dialog').count() ? (await yazi(p.getByRole('dialog').last())).slice(0, 700) + ' | kur alanı "' + await p.getByLabel('Döviz kuru').inputValue().catch(() => '-') + '" seçili ' + await p.getByRole('radio', { name: 'Kurla çevir' }).isChecked().catch(() => '-') : 'pencere yok'));
  await p.goto(`/panel/finans/e-belge?isletme=${businessId}&sube=${branchId}`); await sleep(2500); await sonra(); await p.locator('input[type=file]').first().setInputFiles({ name: 'g.xml', mimeType: 'text/xml', buffer: xml({ no: 'EUR2027000000009', currency: 'EUR', rate: '45.25', price: 10 }) }); await sleep(2500);
  if (!(await p.getByRole('dialog').count())) { t.log('gelen liste ' + (await yazi(p.locator('main'))).slice(-260)); await p.getByRole('button', { name: /EUR2027000000009 e-Faturasını aç/ }).first().click(); await sleep(1500); } d = p.getByRole('dialog').last(); const ak = d.getByRole('button', { name: /aktar/i }).first(); await ak.click(); await sleep(1000); t.log('gelen belge ' + (await yazi(d)).slice(0, 1100)); const ac = d.getByRole('button', { name: 'Taslak faturayı aç' }); t.log('seçmeden açık ' + await ac.isEnabled()); if (!(await d.getByRole('radio', { name: 'Kurla çevir' }).count())) { await ac.click(); await sleep(1500); t.log('ilk basıştan sonra ' + (await yazi(d)).slice(-620)); } await d.getByRole('radio', { name: 'Kurla çevir' }).click(); t.log('önerilen kur ' + await d.getByLabel('Döviz kuru').inputValue()); await p.screenshot({ path: `${process.env.OUT}-zyx41-d.png` }); await ac.dblclick(); await sleep(3000); await kayit('gelen e-Fatura (beklenen +108600)');
} };
