import { validateSync } from 'class-validator';
import { kitchenLabel, ReceiptTax, taxParts } from './receipt-integrity';
import { PaymentReportQueryDto } from '../pos/panel-tickets.controller';
import { applyTenantFilter, TenantContextError } from '../db/tenant-filter';
import { pulseCounts } from '../pos/drawer/report';
import { paymentSources } from '../pos/payment-reports.service';
import { loyaltyTotals, reportFile } from '../pos/pos5-reports.service';
import { vatOf } from '../pos/money';

describe('E14 rapor bütünlüğü', () => {
  const receipt: ReceiptTax = {
    k: '2026-01-10', total: 1631, service: 31, sign: 1, tax: 102,
    rates: [{ bp: 0, gross: 500, vat: 0 }, { bp: 1000, gross: 1100, vat: 100 }],
  };
  it('X-L06 e-posta izin sorgusu hesap dışına çıkamaz', () => {
    const ctx = {accountId:'hesap'};
    expect(applyTenantFilter('PosLoyaltyEmailConsent','findMany',{},ctx)).toEqual({where:ctx});
    expect(() => applyTenantFilter('PosLoyaltyEmailConsent','create',{data:{accountId:'başka'}},ctx)).toThrow(TenantContextError);
  });

  it('F·P-01/01,11 masaya bağlı olmayan adisyon, yinelenen masa ve ürün çift sayılmaz', () => {
    expect(pulseCounts([{tableId:'a'},{tableId:null},{tableId:'a'}], [
      {lines:[{status:'NO_RECIPE', key:'a'},{status:'DEDUCTED',key:'b'}]},
      {lines:[{status:'IGNORED',key:'c'},{status:'NO_RECIPE',key:'a'}]},
    ])).toEqual({ openTables:1, untracked:2 });
  });
  it.each([1,-1])('D·S2, X-R01 servis ve sıfır oran dahil matrah ile vergi fişe eşit, işaret %i', sign => {
    const r = taxParts({ ...receipt, sign });
    expect(r.parts[0]).toEqual({ bp: 0, base: sign * 510, tax: 0 });
    expect(r.parts[1].tax).toBe(sign * 102);
    expect(r.parts.reduce((a,p) => a + p.base + p.tax,0)).toBe(sign * receipt.total);
    expect(r.difference).toBe(0);
    expect(r.delta).toBe(0);
  });
  it('D·S2 satır yuvarlaması ve bilinmeyen oran kaybolmaz, kaynak farkı görünür', () => {
    const tax = 2 * vatOf(6,1000);
    const r = taxParts({ ...receipt, service:0, total:50, tax:3, rates:[{ bp:1000, gross:12, vat:tax }, { bp:null, gross:35, vat:0 }] });
    expect(r.parts).toEqual([{ bp:1000, base:10, tax:2 }, { bp:null, base:35, tax:0 }]);
    expect(r.delta).toBe(1);
    expect(r.difference).toBe(3);
  });
  it.each([
    ['kalemsiz fiş', 110, 10, [], true],
    ['oransız kalem', 220, 20, [{ bp: null, gross: 220, vat: 0 }], true],
    ['fiş başlığında indirim', 99, 9, [{ bp: 1000, gross: 110, vat: 10 }], true],
    ['KDV hiç gelmedi', 110, null, [], false],
    ['kasa oransız kalemi vergiye katmamış', 160, 10, [{ bp: 1000, gross: 110, vat: 10 }, { bp: null, gross: 50, vat: 0 }], false],
    ['yalnız yuvarlama farkı', 160_00, 10_02, [{ bp: 1000, gross: 110_00, vat: 10_00 }, { bp: null, gross: 50_00, vat: 0 }], false],
  ])('fişteki KDV oransız tutarın mı: %s', (_, total, tax, rates, own) => {
    for (const sign of [1, -1]) expect(taxParts({ k: 'x', sign, service: 0, total, tax, rates }).fromReceipt).toBe(own);
  });
  it('X-R15/23–25 belirsiz gönderimi taslak veya onay saymaz', () => {
    expect(kitchenLabel(true,null)).toBe('Gönderim bilgisi yok');
    expect(kitchenLabel(true,false)).toBe('Mutfağa gönderilmeden silindi');
    expect(kitchenLabel(true,true)).toBe('Gönderildikten sonra silindi');
    expect(kitchenLabel(false,null)).toBe('Onaylandı');
  });
  it('D·S3/25 XLSX için çevrimdışı ödeme ve kart eşleme süzgeçleri birlikte doğrulanır', () => {
    const query = Object.assign(new PaymentReportQueryDto(), { format: 'xlsx', offline: 'only', match: 'UNMATCHED' });
    expect(validateSync(query, { whitelist: true, forbidNonWhitelisted: true })).toEqual([]);
    const invalid = Object.assign(new PaymentReportQueryDto(), { format: 'docx', offline: 'hatalı', match: 'hatalı' });
    expect(validateSync(invalid).map(e => e.property).sort()).toEqual(['format', 'match', 'offline']);
  });

  it('D·S3/21–24 boş rapor dört kaynak sunar, kayıtlı diğer kaynaklar korunur', () => {
    expect(paymentSources([]).map(s => s.key)).toEqual(['TERMINAL','QR','TSM','MANUAL']);
    expect(paymentSources(['QR','PANEL'])).toHaveLength(5);
  });
  it('D·P13 ve X-L04 sadakat indirimi, iadesi ve fiş toplamı ayrı hesaplanır', () => {
    const rows = [{ amount: 450, discount: 130, refunded:30 }, { amount: 125, discount: 50, refunded:0 }];
    expect(loyaltyTotals(rows)).toEqual({ amount:575, discount:180, refunded:30, netDiscount:150 });
    const data = { rows: rows.map(r => ({ ...r, createdAt: new Date('2026-01-10T11:00:00Z'), customer: 'Deneme', mode: 'Puan', ticketNumber: 7 })) };
    expect(reportFile('loyalty-tickets',data,'csv',{}).body).toContain('Deneme;Puan;1,30;0,30;4,50');
    expect(reportFile('loyalty-tickets',data,'xlsx',{}).filename).toMatch(/xlsx$/);
  });
});
