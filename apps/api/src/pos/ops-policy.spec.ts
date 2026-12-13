import { decide, defaultReasonOptions } from './ops-policy';

const noLimit = { maxDiscountPercent: null, maxDiscountAmount: null, maxTreatDaily: null, maxVoidCountDaily: null, maxVoidAmountDaily: null, maxPriceDropPercent: null };

describe('POS-4 yetki, rol limiti ve onay kuralı', () => {
  it('yetkisiz işlem onay ister', () => {
    const d = decide({ action: 'TREAT', amount: 5000, hasPermission: false, isApprover: false, limit: null, rule: null });
    expect(d).toMatchObject({ required: true, reasons: ['PERMISSION'] });
  });

  it('garson %10 limitle %15 indirim yapamaz, %10 yapar', () => {
    const limit = { ...noLimit, maxDiscountPercent: 10 };
    expect(decide({ action: 'DISCOUNT', amount: 1500, percent: 15, hasPermission: true, isApprover: false, limit, rule: null }).reasons).toEqual(['LIMIT']);
    expect(decide({ action: 'DISCOUNT', amount: 1000, percent: 10, hasPermission: true, isApprover: false, limit, rule: null }).required).toBe(false);
  });

  it('günlük ikram ve iptal limitleri bugünkü toplamla birlikte tartılır', () => {
    const limit = { ...noLimit, maxTreatDaily: 10_000, maxVoidCountDaily: 3 };
    expect(decide({ action: 'TREAT', amount: 3000, hasPermission: true, isApprover: false, limit, usedToday: { amount: 8000, count: 2 }, rule: null }).required).toBe(true);
    expect(decide({ action: 'TREAT', amount: 2000, hasPermission: true, isApprover: false, limit, usedToday: { amount: 8000, count: 2 }, rule: null }).required).toBe(false);
    expect(decide({ action: 'LINE_VOID', amount: 100, hasPermission: true, isApprover: false, limit, usedToday: { amount: 0, count: 3 }, rule: null }).required).toBe(true);
  });

  it('onay kuralı: eşik eşit ya da büyükse; eşik 0 her zaman; kapalı kural etkisiz', () => {
    const base = { action: 'LINE_VOID' as const, hasPermission: true, isApprover: false, limit: null };
    expect(decide({ ...base, amount: 5000, rule: { enabled: true, threshold: 5000 } }).reasons).toEqual(['RULE']);
    expect(decide({ ...base, amount: 4999, rule: { enabled: true, threshold: 5000 } }).required).toBe(false);
    expect(decide({ ...base, amount: 1, rule: { enabled: true, threshold: 0 } }).required).toBe(true);
    expect(decide({ ...base, amount: 9999, rule: { enabled: false, threshold: 0 } }).required).toBe(false);
  });

  it('onaycı kendi işleminde kural ve limitten muaf; yetki yine gerekir', () => {
    const limit = { ...noLimit, maxDiscountPercent: 5 };
    expect(decide({ action: 'DISCOUNT', amount: 9000, percent: 90, hasPermission: true, isApprover: true, limit, rule: { enabled: true, threshold: 0 } }).required).toBe(false);
    expect(decide({ action: 'DISCOUNT', amount: 9000, percent: 90, hasPermission: false, isApprover: true, limit, rule: null }).reasons).toEqual(['PERMISSION']);
  });

  it('fiyat artışı kurala düşmez (tutar 0), düşüş yüzde limitine tabidir', () => {
    const limit = { ...noLimit, maxPriceDropPercent: 20 };
    expect(decide({ action: 'PRICE_DROP', amount: 0, percent: 0, hasPermission: true, isApprover: false, limit, rule: { enabled: true, threshold: 0 } }).required).toBe(false);
    expect(decide({ action: 'PRICE_DROP', amount: 3000, percent: 30, hasPermission: true, isApprover: false, limit, rule: null }).reasons).toEqual(['LIMIT']);
  });

  it('hazır sebep listesinde "Diğer" açıklama ister', () => {
    const o = defaultReasonOptions('VOID');
    expect(o.find((x) => x.name === 'Diğer')?.needsNote).toBe(true);
    expect(o.filter((x) => x.needsNote)).toHaveLength(1);
  });
});
