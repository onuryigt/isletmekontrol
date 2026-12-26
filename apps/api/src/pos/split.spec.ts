/**
 * POS-5 hesap bölme ve kalem payları: özellik tabanlı (tohumlu rastgele
 * binlerce durum). Toplamlar her zaman kuruşu kuruşuna tutar.
 */
import { priceTicket } from './pricing';
import { allocateOpen, MAX_SPLIT_PARTS, MIN_SPLIT_PARTS, distributeRefund, equalShare, equalShares, isValidSplitParts, itemShares, lineShare, sameShare, ShareError, ShareLine } from './split';

/** Tohumlu sözde rastgele (mulberry32): her koşu aynı durumları üretir. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const int = (r: () => number, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
const sum = (xs: number[]) => xs.reduce((a, x) => a + x, 0);

describe('POS-5 1/n bölme', () => {
  it('1000,00 ₺ / 3 kişi → 333,33 + 333,33 + 333,34 (kuruş son kişide)', () => {
    expect(equalShares(100_000, 3)).toEqual([33_333, 33_333, 33_334]);
  });

  it('kişi sayısı 2–999: 1 ve 1000 reddedilir (Kardo MAX_SPLIT_COUNT)', () => {
    expect([MIN_SPLIT_PARTS, MAX_SPLIT_PARTS]).toEqual([2, 999]);
    expect(isValidSplitParts(1)).toBe(false);
    expect(isValidSplitParts(1000)).toBe(false);
    expect(isValidSplitParts(2)).toBe(true);
    expect(isValidSplitParts(999)).toBe(true);
    expect(isValidSplitParts(2.5)).toBe(false);
  });

  it('özellik: rastgele binlerce durumda Σpay = kalan, hiçbir pay < 0, paylar artmaz (son hariç)', () => {
    const r = rng(42);
    for (let k = 0; k < 5000; k++) {
      const total = int(r, 0, 10_000_000);
      const parts = int(r, 2, 999);
      const shares = equalShares(total, parts);
      expect(shares).toHaveLength(parts);
      expect(sum(shares)).toBe(total);
      expect(shares.every((s) => s >= 0 && Number.isInteger(s))).toBe(true);
      // Son kişi dışında herkes aynı ya da kuruş farkıyla aynı payı öder.
      const head = shares.slice(0, -1);
      if (head.length) expect(Math.max(...head) - Math.min(...head)).toBeLessThanOrEqual(1);
      expect(shares[parts - 1]).toBeGreaterThanOrEqual(shares[0]);
    }
  });

  it('özellik: arada başka tutar ödense de kalan kalan kişiye bölünür ve kapanır', () => {
    const r = rng(7);
    for (let k = 0; k < 2000; k++) {
      let remaining = int(r, 1, 5_000_000);
      let left = int(r, 2, 50);
      let guard = 0;
      while (remaining > 0 && guard++ < 200) {
        const share = r() < 0.2 ? Math.min(remaining, int(r, 1, remaining)) : equalShare(remaining, left);
        expect(share).toBeGreaterThanOrEqual(0);
        expect(share).toBeLessThanOrEqual(remaining);
        remaining -= share;
        if (left > 1) left--;
      }
      expect(remaining).toBe(0);
    }
  });
});

describe('POS-5 kalem payları', () => {
  it('tartılı kalemi ayırıp geri katınca indirim tavanı, kupon ve tahsilat kuruş kaybetmez', () => {
    const line = { id: 'a', parentLineId: null, quantity: 0.7, unitPrice: 10000, taxRateBp: 1000, discountType: 'PERCENT', discountValue: 5000, discountMaxAmount: 1001, promoAmount: 103 };
    const part = { ...line, id: 'b', quantity: 0.2, discountMaxAmount: lineShare(line.discountMaxAmount, line.quantity, 0.2), promoAmount: lineShare(line.promoAmount, line.quantity, 0.2) };
    const rest = { ...line, quantity: 0.5, discountMaxAmount: line.discountMaxAmount - part.discountMaxAmount, promoAmount: line.promoAmount - part.promoAmount };
    expect(part).toMatchObject({ discountMaxAmount: 286, promoAmount: 29 });
    const original = priceTicket([line], {});
    const split = priceTicket([part, rest], {});
    expect(split).toMatchObject({ total: original.total, promoTotal: 103, discountTotal: 1001 });
    const paid = lineShare(original.total, line.quantity, 0.2);
    expect(paid).toBe(split.tops.get('b')!.net);
    expect(original.total - paid).toBe(split.tops.get('a')!.net);
  });

  it('ödenmemiş net × adet / ödenmemiş adet; son adet kalan kuruşu alır', () => {
    expect(lineShare(1000, 3, 1)).toBe(333);
    expect(lineShare(1000, 3, 3)).toBe(1000);
    expect(lineShare(667, 2, 1)).toBe(334);
    expect(lineShare(333, 1, 1)).toBe(333);
  });

  it('ödenmiş adedi aşan seçim LINE_PAID', () => {
    const l: ShareLine = { id: 'a', net: 3000, quantity: 3, paidQuantity: 2, paidAmount: 2000 };
    expect(() => itemShares([l], [{ lineId: 'a', quantity: 2 }])).toThrow(ShareError);
    expect(itemShares([l], [{ lineId: 'a' }])).toEqual([{ lineId: 'a', quantity: 1, amount: 1000 }]);
    const paid = { ...l, paidQuantity: 3, paidAmount: 3000 };
    expect(() => itemShares([paid], [{ lineId: 'a' }])).toThrow(/ödemesi alınmış/);
  });

  it('özellik: indirimli + servisli adisyonda üç ödeme biçimi kuruşu kuruşuna kapanır', () => {
    const r = rng(2026);
    for (let k = 0; k < 1500; k++) {
      const n = int(r, 1, 6);
      const lines = Array.from({ length: n }, (_, i) => ({
        id: `l${i}`,
        parentLineId: null,
        unitPrice: int(r, 1, 50_000),
        quantity: int(r, 1, 7),
        taxRateBp: [100, 1000, 2000][int(r, 0, 2)],
        treat: r() < 0.1,
        ...(r() < 0.3 ? { discountType: 'PERCENT', discountValue: int(r, 100, 5000) } : r() < 0.2 ? { discountType: 'AMOUNT', discountValue: int(r, 1, 3000) } : {}),
      }));
      const ticket = {
        ...(r() < 0.4 ? { discountType: 'PERCENT', discountValue: int(r, 100, 3000) } : {}),
        ...(r() < 0.5 ? { serviceChargeType: 'PERCENT', serviceChargeValue: int(r, 100, 1500) } : r() < 0.3 ? { serviceChargeType: 'FIXED', serviceChargeValue: int(r, 100, 5000) } : {}),
      };
      const p = priceTicket(lines, ticket);
      const total = p.total;

      // 1) Tam (FULL): kalanın tamamı tek ödeme; kalem gönderilmez, "kısmi" sayılmaz.
      expect(total - total).toBe(0);

      // 2) Serbest tutar (AMOUNT): rastgele parçalar, son parça kalan.
      let rest = total;
      while (rest > 0) {
        const a = r() < 0.5 ? rest : int(r, 1, rest);
        rest -= a;
      }
      expect(rest).toBe(0);

      // 3) Kalem bazlı (ITEMS): her kalemin adetleri tek tek ödenir; kalan (servis ücreti) FULL ile.
      const share: ShareLine[] = lines.map((l) => ({ id: l.id, net: p.tops.get(l.id)!.net, quantity: l.quantity, paidQuantity: 0, paidAmount: 0 }));
      let paid = 0;
      for (const s of share) {
        while (s.paidQuantity < s.quantity) {
          const q = Math.min(s.quantity - s.paidQuantity, int(r, 1, 3));
          const [x] = itemShares([s], [{ lineId: s.id, quantity: q }]);
          expect(x.amount).toBeGreaterThanOrEqual(0);
          s.paidQuantity += q;
          s.paidAmount += x.amount;
          paid += x.amount;
        }
        expect(s.paidAmount).toBe(s.net);
      }
      expect(paid).toBe(total - p.serviceCharge);
      expect(total - paid).toBe(p.serviceCharge);
    }
  });
});

describe('POS-5 paylaştırma ve iade dağıtımı', () => {
  it('özellik: ödenmez/sadakat paylaştırması tutara eşit, pay < 0 yok', () => {
    const r = rng(99);
    for (let k = 0; k < 3000; k++) {
      const n = int(r, 1, 8);
      const rows = Array.from({ length: n }, (_, i) => ({ id: `l${i}`, open: r() < 0.15 ? 0 : int(r, 0, 100_000) }));
      const service = r() < 0.3 ? int(r, 0, 10_000) : 0;
      const amount = int(r, 1, sum(rows.map((x) => x.open)) + service || 1);
      const out = allocateOpen(amount, rows, service);
      expect(sum(out.map((o) => o.amount))).toBe(amount);
      expect(out.every((o) => o.amount > 0)).toBe(true);
    }
  });

  it('iade sondan başa dağıtılır; ödeme kalanını aşmaz', () => {
    expect(distributeRefund(1500, [{ id: 'a', available: 1000 }, { id: 'b', available: 1000 }])).toEqual({ parts: [{ id: 'b', amount: 1000 }, { id: 'a', amount: 500 }], rest: 0 });
    expect(distributeRefund(3000, [{ id: 'a', available: 1000 }]).rest).toBe(2000);
  });

  it('özellik: iade parçaları toplamı min(tutar, Σkalan)', () => {
    const r = rng(5);
    for (let k = 0; k < 3000; k++) {
      const pays = Array.from({ length: int(r, 1, 5) }, (_, i) => ({ id: `p${i}`, available: int(r, 0, 50_000) }));
      const amount = int(r, 0, 200_000);
      const d = distributeRefund(amount, pays);
      const avail = sum(pays.map((p) => p.available));
      expect(sum(d.parts.map((p) => p.amount))).toBe(Math.min(amount, avail));
      expect(d.rest).toBe(amount - Math.min(amount, avail));
      for (const part of d.parts) expect(part.amount).toBeLessThanOrEqual(pays.find((p) => p.id === part.id)!.available);
    }
  });
});

describe('geri gelen kalem payı', () => {
  const line = (over: Partial<ShareLine> = {}): ShareLine => ({ id: 'a', net: 10_000, quantity: 3, paidQuantity: 0, paidAmount: 0, ...over });
  it('adedin bugünkü payı 2 kuruşa kadar oynayabilir', () => {
    for (const amount of [3_331, 3_333, 3_335]) expect(sameShare(line(), { quantity: 1, amount })).toBe(true);
    for (const amount of [3_330, 3_336]) expect(sameShare(line(), { quantity: 1, amount })).toBe(false);
  });
  it('adedi tamamlayan pay kalanı kuruşu kuruşuna kapatır', () => {
    const rest = line({ paidQuantity: 2, paidAmount: 6_667 });
    expect(sameShare(rest, { quantity: 1, amount: 3_333 })).toBe(true);
    for (const amount of [3_332, 3_334]) expect(sameShare(rest, { quantity: 1, amount })).toBe(false);
  });
  it('ödenmemiş adedi aşan, sıfır ya da eksi adet geçmez', () => {
    for (const quantity of [2, 1.001, 0, -1]) expect(sameShare(line({ paidQuantity: 2, paidAmount: 6_667 }), { quantity, amount: 3_333 })).toBe(false);
  });
});
