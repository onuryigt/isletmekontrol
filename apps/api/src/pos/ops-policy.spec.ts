import { ACTION_PERMISSION, decide, defaultReasonOptions, MOVE_UNDO_MS, UNDO_OF, UNDO_REMOVE_MS, undoExpired } from './ops-policy';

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

  it('iadede kural onaycıyı da bağlar (ayar açıkken); öteki işlemler ve rol limiti bağlamaz', () => {
    const base = { hasPermission: true, isApprover: true, limit: null, rule: { enabled: true, threshold: 50_000 } };
    expect(decide({ ...base, action: 'REFUND', amount: 93_500, bindsApprover: true }).reasons).toEqual(['RULE']);
    expect(decide({ ...base, action: 'REFUND', amount: 49_999, bindsApprover: true }).required).toBe(false);
    expect(decide({ ...base, action: 'REFUND', amount: 93_500, bindsApprover: true, rule: { enabled: false, threshold: 0 } }).required).toBe(false);
    expect(decide({ ...base, action: 'REFUND', amount: 93_500 }).required).toBe(false);
    expect(decide({ ...base, action: 'DISCOUNT', amount: 93_500, bindsApprover: true }).required).toBe(false);
  });

  it('iade eşiği aynı satışın bugünkü iadeleriyle birlikte tartılır', () => {
    const base = { action: 'REFUND' as const, hasPermission: true, isApprover: false, limit: null, rule: { enabled: true, threshold: 50_000 } };
    expect(decide({ ...base, amount: 20_000, refundedToday: 29_999 }).required).toBe(false);
    const d = decide({ ...base, amount: 20_000, refundedToday: 30_000 });
    expect(d.reasons).toEqual(['RULE']);
    expect(d.details.join(' ')).toContain('500,00 ₺');
  });

  it('alınmış ödemeyi silmek iade sınırına uyar: onaycıyı da bağlar, iadelerle toplanır, bir kez sorulur', () => {
    const rule = { enabled: true, threshold: 50_000 };
    const base = { action: 'PAYMENT_DELETE' as const, hasPermission: true, isApprover: true, limit: null, rule: null, payoutRule: rule };
    expect(decide({ ...base, amount: 50_000 })).toEqual({ required: true, reasons: ['RULE'], details: [expect.stringContaining('500,00 ₺ ve üstü')] });
    expect(decide({ ...base, amount: 49_999 }).required).toBe(false);
    expect(decide({ ...base, amount: 20_000, refundedToday: 10_000, voidedToday: 20_000 }).details.join(' ')).toContain('toplamı 500,00 ₺ oluyor');
    expect(decide({ ...base, amount: 93_500, payoutRule: { enabled: false, threshold: 0 } }).required).toBe(false);
    expect(decide({ ...base, amount: 93_500, payoutRule: null }).required).toBe(false);
    // Bahşiş ödemeyle birlikte geri verilir.
    expect(decide({ ...base, amount: 30_000, tip: 20_000 })).toMatchObject({ reasons: ['RULE'], details: [expect.any(String), 'Ödemeyle birlikte 200,00 ₺ bahşiş de geri verilir.'] });
    expect(decide({ ...base, amount: 30_000, tip: 19_999 }).required).toBe(false);
    // Kasiyerde ödeme silmenin kendi kuralı da açıksa yine tek sebep.
    expect(decide({ ...base, amount: 93_500, isApprover: false, rule }).reasons).toEqual(['RULE']);
    expect(decide({ ...base, action: 'REFUND', payoutRule: null, bindsApprover: true, rule, amount: 20_000, voidedToday: 30_000 }).reasons).toEqual(['RULE']);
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

describe('POS-4b: fiyat artırma yetkisi ve geri alma süresi', () => {
  it('fiyat artırma ayrı yetki ister; kural ve limit uygulanmaz', () => {
    expect(ACTION_PERMISSION.PRICE_INCREASE).toBe('POS_PRICE_INCREASE');
    expect(ACTION_PERMISSION.PRICE_DROP).toBe('POS_PRICE_OVERRIDE');
    // Kardo eşlemesi: adisyon iptali kalem iptalinden ayrı yetki.
    expect(ACTION_PERMISSION.LINE_VOID).toBe('POS_VOID');
    expect(ACTION_PERMISSION.TICKET_CANCEL).toBe('POS_TICKET_CANCEL');
    expect(decide({ action: 'PRICE_INCREASE', amount: 0, hasPermission: false, isApprover: false, limit: null, rule: null }).reasons).toEqual(['PERMISSION']);
    expect(decide({ action: 'PRICE_INCREASE', amount: 0, hasPermission: true, isApprover: false, limit: null, rule: { enabled: true, threshold: 0 } }).required).toBe(false);
  });

  it('geri alma süresi: kalem çıkarma 15 sn, taşıma 30 dk', () => {
    const at = new Date('2026-12-01T10:00:00Z');
    expect(undoExpired(at, new Date(at.getTime() + 14_000), UNDO_REMOVE_MS)).toBe(false);
    expect(undoExpired(at, new Date(at.getTime() + 15_001), UNDO_REMOVE_MS)).toBe(true);
    expect(undoExpired(at, new Date(at.getTime() + 29 * 60_000), MOVE_UNDO_MS)).toBe(false);
    expect(undoExpired(at, new Date(at.getTime() + 31 * 60_000), MOVE_UNDO_MS)).toBe(true);
    expect(UNDO_OF).toMatchObject({ REMOVE_LINE: 'UNDO_REMOVE', VOID_LINE: 'UNDO_REMOVE', WASTE_LINE: 'UNDO_REMOVE', MOVE_LINES: 'UNDO_MOVE', MOVE_TABLE: 'UNDO_MOVE' });
  });
});
