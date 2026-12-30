import { ODDITY_SIGNALS, oddityReasons, oddityScore } from './receipt-oddity';

const facts = { discountPct: 0, usualDiscountPct: 0, treatPct: 0, voids: 0, reopens: 0, paymentVoids: 0, total: 0, usualTotal: 0, hour: 12, openHours: 0 };

describe('adisyonun sıra dışılık puanı', () => {
  it('işaretlerin puanı toplanır, 100ü geçmez', () => {
    expect(oddityScore([])).toBe(0);
    expect(oddityScore(['REOPEN'])).toBe(ODDITY_SIGNALS.REOPEN);
    expect(oddityScore(['REOPEN', 'VOIDS'])).toBe(ODDITY_SIGNALS.REOPEN + ODDITY_SIGNALS.VOIDS);
    expect(oddityScore(Object.keys(ODDITY_SIGNALS) as (keyof typeof ODDITY_SIGNALS)[])).toBe(100);
  });
  it('her işaretin nedeni sayısıyla yazılır, puanı büyük olan önce gelir', () => {
    const r = oddityReasons(['VOIDS', 'REOPEN', 'DISCOUNT'], { ...facts, voids: 4, reopens: 1, discountPct: 45, usualDiscountPct: 10 });
    expect(r.map((x) => x.points)).toEqual([...r.map((x) => x.points)].sort((a, b) => b - a));
    expect(r.find((x) => x.code === 'VOIDS')?.text).toBe('Adisyondan 4 kalem silinmiş.');
    expect(r.find((x) => x.code === 'DISCOUNT')?.text).toBe('İndirim %45; şubede fişlerin %95\'inde en çok %10.');
  });
});
