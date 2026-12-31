import { type AttentionInput, attentionOf } from './recurring-attention';

const today = '2026-12-31';
const c = (over: Partial<AttentionInput>): AttentionInput => ({ amount: 1000, amountType: 'VARIABLE', schedule: 'MONTHLY', endDate: null, paid: [], ...over });
const paid = (...a: number[]) => a.map((amount, i) => ({ day: `2026-${String(12 - a.length + 1 + i).padStart(2, '0')}-05`, amount, planned: 1000 }));

describe('gözden geçirilecek sabit maliyet', () => {
  it('sabit tutarda son ödeme, değişken tutarda son üç ödemenin ortalaması tanımla kıyaslanır', () => {
    expect(attentionOf(c({ amountType: 'FIXED', paid: paid(1000, 1250) }), today)).toEqual({ drift: { planned: 1000, actual: 1250, payments: 1 }, rise: null, ending: null });
    expect(attentionOf(c({ amountType: 'FIXED', paid: paid(1250, 1010) }), today)).toBeNull();
    // Tutar son ödemeden sonra elle değiştirilmiş: eski ödeme uyarı üretmez.
    expect(attentionOf(c({ amount: 1400, amountType: 'FIXED', paid: paid(1250) }), today)).toBeNull();
    expect(attentionOf(c({ paid: paid(1200, 1300, 1400) }), today)?.drift).toEqual({ planned: 1000, actual: 1300, payments: 3 });
    expect(attentionOf(c({ paid: paid(3000, 3000) }), today)).toBeNull();
    // Bitmiş giderin tutarı düzeltilecek bir şey değildir; yalnız bittiği söylenir.
    expect(attentionOf(c({ endDate: '2026-12-01', paid: paid(3000, 3000, 9000, 9000) }), '2026-12-31')).toEqual({ drift: null, rise: null, ending: { day: '2026-12-01', daysLeft: -30 } });
    // Tutar 1000'den 2000'e düzeltildi: eski ödemeler doğru tutarı geri düşürtmez, üç yeni ödeme beklenir.
    const fixed = (...a: number[]) => [...paid(1000, 1000, 2000), ...a.map((amount, i) => ({ day: `2026-12-${10 + i}`, amount, planned: 2000 }))];
    expect(attentionOf(c({ amount: 2000, paid: fixed(2000) }), today)?.drift ?? null).toBeNull();
    expect(attentionOf(c({ amount: 2000, paid: fixed(2600, 2600) }), today)?.drift ?? null).toBeNull();
    expect(attentionOf(c({ amount: 2000, paid: fixed(2600, 2600, 2600) }), today)?.drift).toEqual({ planned: 2000, actual: 2600, payments: 3 });
    expect(attentionOf(c({ paid: paid(1050, 1000, 1100) }), today)).toBeNull();
  });
  it('son ödeme öncekilerden yüksekse söylenir; geçen yılki aynı dönem yanında verilir', () => {
    const rows = [{ day: '2025-12-08', amount: 1500, planned: 1000 }, ...paid(1000, 950, 1050, 1200)];
    expect(attentionOf(c({ paid: rows }), today)?.rise).toEqual({ day: '2026-12-05', amount: 1200, average: 1000, pct: 20, yearAgo: 1500 });
    expect(attentionOf(c({ paid: paid(1000, 1000, 1000, 1100) }), today)).toBeNull();
  });
  it('bitişi yaklaşan ve yeni geçen tanım söylenir; takvimsiz ve uzak olan söylenmez', () => {
    expect(attentionOf(c({ endDate: '2027-02-01' }), today)?.ending).toEqual({ day: '2027-02-01', daysLeft: 32 });
    expect(attentionOf(c({ endDate: '2026-12-21' }), today)?.ending?.daysLeft).toBe(-10);
    expect(attentionOf(c({ endDate: '2027-06-01' }), today)).toBeNull();
    expect(attentionOf(c({ endDate: '2027-02-01', schedule: 'NONE' }), today)).toBeNull();
  });
});
