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


export default { name: 'zyx30', title: 'Dövizli belgeden tek fatura', timeoutMs: 240_000, async run(t) {
  const s = await seed(); const { businessId, branchId } = s.owner; const api = ownerApi(s.owner); await api.put('/modules/FINANCE', { enabled: true }); await api.post('/finance/parties', { businessId, name: 'Dış Satıcı', isSupplier: true, taxId: '1234567890' });
  const { page: p } = await t.newDevice('panel'); p.setDefaultTimeout(12000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); const cevir = []; p.on('response', async (r) => { if (r.request().method() === 'POST' && /finance/.test(r.url())) { if (/convert/.test(r.url())) cevir.push(r.status()); if (r.status() >= 400) t.log('RET ' + r.status() + ' ' + (await r.text()).slice(0, 180)); } });
  await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(s.owner.email); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(3500); await p.keyboard.press('Escape');
  const ac = async () => { await p.goto(`/panel/finans/faturalar/yeni?tur=alis&isletme=${businessId}&sube=${branchId}`); await sleep(3000); const so = p.getByRole('button', { name: 'Sonra', exact: true }); if (await so.count()) await so.first().click().catch(() => {}); };
  const g = p.getByRole('group', { name: 'Belgeden doldur' }); const no = () => p.getByLabel(/^Belge no/).first().inputValue(); const kayit = () => p.getByRole('button', { name: 'Taslak kaydet' }).first();
  const yaz = async (e) => t.log(e + ': ' + (await g.innerText()).replace(/\s+/g, ' ').slice(0, 420) + ` | no "${await no()}" kaydet ${await kayit().isEnabled()}`);
  const xmlYukle = async (o) => { await p.locator('input[aria-label="e-Fatura XML dosyası"]').setInputFiles({ name: 'f.xml', mimeType: 'text/xml', buffer: xml(o) }); await sleep(2000); }; const oku = async (metin) => { await p.locator('input[aria-label="Okunacak fatura dosyası"]').setInputFiles({ name: 'f.csv', mimeType: 'text/csv', buffer: Buffer.from(metin) }); await sleep(2000); };
  const kaydet = async (e) => { await kayit().dblclick(); await sleep(2500); t.log(e + ' ' + JSON.stringify(await sql('SELECT document_no, grand_total, status FROM ledger_invoices WHERE business_id=$1 ORDER BY created_at', [businessId])) + ' çevirme istekleri ' + cevir); };
  await ac(); await xmlYukle({ no: 'USD2027000000001', currency: 'USD', rate: '40.5', price: 10 }); await yaz('USD e-Fatura'); await p.screenshot({ path: `${process.env.OUT}-zyx30.png`, fullPage: true });
  await g.getByRole('radio', { name: 'Kurla çevir' }).click(); await g.getByLabel('Döviz kuru').fill('0'); t.log('kur 0 uygula ' + await g.getByRole('button', { name: 'Uygula' }).isEnabled()); await g.getByLabel('Döviz kuru').fill('41,25'); await g.getByRole('button', { name: 'Uygula' }).dblclick(); await sleep(2000); await yaz('41,25 ile'); await kaydet('kayıt (beklenen 99000)');
  await ac(); await xmlYukle({ no: 'USD2027000000002', currency: 'USD', price: 10 }); await yaz('kursuz e-Fatura'); await g.getByRole('button', { name: 'Vazgeç' }).click(); await yaz('vazgeçince'); await xmlYukle({ no: 'USD2027000000002', currency: 'USD', price: 10 }); await yaz('aynı dosya ikinci kez'); if (await g.getByRole('radio', { name: 'Çevirmeden taslağa aktar' }).count()) { await g.getByRole('radio', { name: 'Çevirmeden taslağa aktar' }).click(); await g.getByRole('button', { name: 'Uygula' }).click(); await sleep(1500); await yaz('çevirmeden'); await kaydet('kayıt (beklenen 2400)'); }
  await ac(); await oku('Ürün;Miktar;Birim;Birim Fiyat (USD);KDV\nFiltre;3;Adet;0,333;20\n'); await yaz('USD tablo'); if (await g.getByRole('radio').count()) { await g.getByRole('radio', { name: 'Kurla çevir' }).click(); await g.getByLabel('Döviz kuru').fill('40,123456'); await g.getByRole('button', { name: 'Uygula' }).click(); await sleep(2000); await yaz('tablo çevrildi'); }
  await ac(); await xmlYukle({ no: 'TRY2027000000003', currency: 'TRY', price: 10 }); await yaz('TL e-Fatura');
} };
