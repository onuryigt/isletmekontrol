/** Yeni alış faturası formu: dövizli e-Fatura ve tablo; kur, yanlış kur, çevirmeden, vazgeç, çift basış, TL belge, kayıt toplamı. */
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


export default { name: 'zyx100', title: 'Faturadan tedarikçi ve stok kartı', timeoutMs: 240_000, async run(t) {
  const s = await seed(); const { businessId, branchId } = s.owner; const api = ownerApi(s.owner); await api.put('/modules/FINANCE', { enabled: true }); await api.put('/modules/STOCK', { enabled: true }); await api.post('/stock/categories', { businessId, name: 'Gıda' }); const O = process.env.OUT;
  const { page: p } = await t.newDevice('panel'); p.setDefaultTimeout(12000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); const cevir = []; p.on('response', async (r) => { if (r.request().method() === 'POST' && /finance/.test(r.url())) { if (/convert/.test(r.url())) cevir.push(r.status()); if (r.status() >= 400) t.log('RET ' + r.status() + ' ' + (await r.text()).slice(0, 180)); } });
  await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(s.owner.email); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(3500); await p.keyboard.press('Escape');
  const ac = async () => { await p.goto(`/panel/finans/faturalar/yeni?tur=alis&isletme=${businessId}&sube=${branchId}`); await sleep(3000); const so = p.getByRole('button', { name: 'Sonra', exact: true }); if (await so.count()) await so.first().click().catch(() => {}); };
  const g = p.getByRole('group', { name: 'Belgeden doldur' }); const no = () => p.getByLabel(/^Belge no/).first().inputValue(); const kayit = () => p.getByRole('button', { name: 'Taslak kaydet' }).first();
  const yaz = async (e) => t.log(e + ': ' + (await g.innerText()).replace(/\s+/g, ' ').slice(0, 420) + ` | no "${await no()}" kaydet ${await kayit().isEnabled()}`);
  const xmlYukle = async (o) => { await p.locator('input[aria-label="e-Fatura XML dosyası"]').setInputFiles({ name: 'f.xml', mimeType: 'text/xml', buffer: xml(o) }); await sleep(2000); }; 
  await ac(); await xmlYukle({ no: 'TRY2027000000009', currency: 'TRY', price: 10 }); await yaz('okundu'); await p.screenshot({ path: `${O}-zyx100-okundu.png`, fullPage: true });
  await p.getByRole('button', { name: /tedarikçi kartı aç/ }).click(); await sleep(1500); const D = () => p.getByRole('dialog').last(); t.log('tedarikçi ' + (await D().innerText()).replace(/\s+/g, ' ').slice(0, 120) + ' ad ' + await D().getByLabel(/Firma adı/).inputValue() + ' vkn ' + await D().getByLabel('VKN ya da TCKN').inputValue());
  await D().getByRole('button', { name: 'Kaydet' }).dblclick(); await sleep(2000); t.log('kart sayısı ' + JSON.stringify(await sql('SELECT name, tax_id FROM ledger_parties WHERE business_id=$1', [businessId]).catch((e) => e.message)) + ' alan ' + await p.getByRole('combobox', { name: /^Tedarikçi/ }).first().inputValue());
  const depoSec = p.getByRole('combobox', { name: /depo/i }).first(); t.log('depo alanı ' + await depoSec.count()); if (await depoSec.count()) { await depoSec.click(); await sleep(400); t.log('depolar ' + await p.getByRole('option').allInnerTexts()); await p.getByRole('option').last().click(); await sleep(1200); }
  const sk = p.getByRole('button', { name: /için stok kartı aç/ }); t.log('stok düğmesi ' + await sk.count()); await sk.first().click(); await sleep(2000); t.log('stok penceresi ' + (await D().innerText()).replace(/\s+/g, ' ').slice(0, 260) + ' ad ' + await D().getByLabel(/Ürün adı|^Ad/).first().inputValue().catch(() => '?')); await p.screenshot({ path: `${O}-zyx100-stok.png` });
  for (const re of [/Kategori/, /birim/i]) { const c = D().getByRole('combobox', { name: re }).first(); if (await c.count() && /Seç|^\s*​?\s*$/.test(await c.innerText().catch(() => ''))) { await c.click(); await sleep(400); await p.getByRole('option').last().click(); await sleep(300); } }
  await D().getByRole('button', { name: /^(Kaydet|Ekle)/ }).last().click(); await sleep(2500); t.log('pencere kaldı ' + await p.getByRole('dialog').count() + ' ' + (await p.getByRole('dialog').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').slice(-300)));
  t.log('stok kartı ' + JSON.stringify(await sql('SELECT name FROM stock_products WHERE business_id=$1', [businessId])) + ' alan ' + await p.getByLabel('1. kalemin stok kartı').first().inputValue() + ' birim ' + await p.getByLabel('Stok birimi').first().innerText().catch(() => '?')); await p.screenshot({ path: `${O}-zyx100-son.png`, fullPage: true });
  await kayit().click(); await sleep(3000); t.log('adres ' + p.url().split('/panel')[1].slice(0, 50)); const li = await sql('SELECT l.product_name, l.stock_product_id IS NOT NULL AS bagli, l.stock_unit_id IS NOT NULL AS birim FROM ledger_invoice_lines l JOIN finance_invoices i ON i.id=l.invoice_id WHERE i.business_id=$1', [businessId]).catch((e) => e.message); t.log('kayıt ' + JSON.stringify(li));
} };
