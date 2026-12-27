import { computeInvoice } from './ledger';
import { planDifference, planReturn, returnState, ReturnSource, TakenReturn } from './invoice-returns';

/** Hesaplanmış faturadan iade kaynağı. */
function source(lines: Parameters<typeof computeInvoice>[0], header: Parameters<typeof computeInvoice>[1] = {}): ReturnSource {
  const c = computeInvoice(lines, header);
  return {
    shipping: c.shipping,
    shippingVat: c.shippingVat,
    shippingVatRate: header.shippingVatRate ?? 20,
    rounding: c.rounding,
    grandTotal: c.grandTotal,
    lines: c.lines.map((l, i) => ({ ...l, id: `k${i}`, quantity: lines[i].quantity, vatRate: lines[i].vatRate })),
  };
}
const asTaken = (p: ReturnType<typeof planDifference>, status = 'APPROVED'): TakenReturn => ({
  status,
  shipping: p.shipping,
  shippingVat: p.shippingVat,
  rounding: p.rounding,
  grandTotal: p.grandTotal,
  lines: p.lines.map((l) => ({ ...l.amounts, lineId: l.lineId, quantity: l.quantity })),
});

describe('asıl faturadan iade hesabı', () => {
  const inv = source(
    [
      { quantity: 3, unitPrice: 3_333, vatRate: 20, discount: 100 },
      { quantity: 1.5, unitPrice: 777, vatRate: 1, otv: 11 },
      { quantity: 7, unitPrice: 1_199, vatRate: 10, vatIncluded: true },
    ],
    { discount: 501, shipping: 999, rounding: -3 },
  );

  it('tam iade asıl faturanın bütün tutarlarını kuruşu kuruşuna taşır', () => {
    const p = planReturn(inv, returnState(inv, []), 'ALL');
    expect(p).toMatchObject({ grandTotal: inv.grandTotal, shipping: 999, rounding: -3, discount: 501 });
    expect(p.vatBreakdown.reduce((a, b) => a + b.vat, 0)).toBe(p.vatTotal);
    expect(p.vatBreakdown.map((b) => b.rate)).toEqual([20, 10, 1]);
    expect(returnState(inv, [asTaken(p)])).toMatchObject({ remainingTotal: 0, returnedTotal: inv.grandTotal, state: 'FULL' });
  });

  it('parça parça iadelerin toplamı asıl faturayı aşmaz ve tam tutar', () => {
    const taken: TakenReturn[] = [];
    for (let i = 0; i < 7; i++) {
      const s = returnState(inv, taken);
      const lines = [{ lineId: 'k2', quantity: 1 }, ...(i < 3 ? [{ lineId: 'k0', quantity: 1 }, { lineId: 'k1', quantity: 0.5 }] : [])];
      const last = i === 6;
      const p = planReturn(inv, s, lines, last ? 999 : 0);
      expect(p.grandTotal).toBeGreaterThan(0);
      taken.push(asTaken(p, i % 2 ? 'DRAFT' : 'APPROVED'));
    }
    const end = returnState(inv, taken);
    expect(end).toMatchObject({ remainingTotal: 0, state: 'FULL' });
    expect(end.lines.every((l) => l.remainingQuantity === 0 && l.remaining.base === 0 && l.remaining.vat === 0)).toBe(true);
    expect(end.returnedTotal + end.pendingTotal).toBe(inv.grandTotal);
  });

  it('tevkifatlı faturada iade ve fark, ödenecek tutar üzerinden bölünür ve kuruşu kuruşuna tutar', () => {
    const t = source([{ quantity: 3, unitPrice: 3_337, vatRate: 20, withholdingRate: 9 }, { quantity: 1, unitPrice: 999, vatRate: 10 }], { discount: 101 });
    expect(returnState(t, []).remainingTotal).toBe(t.grandTotal);
    const one = asTaken(planReturn(t, returnState(t, []), [{ lineId: 'k0', quantity: 1 }]));
    const diff = planDifference(t, returnState(t, [one]), { lines: [{ lineId: 'k0', amount: 1_001 }] });
    expect(diff.grandTotal).toBe(1_001);
    expect(diff.withheldVat).toBeGreaterThan(0);
    const rest = planDifference(t, returnState(t, [one, { ...asTaken(diff), lines: asTaken(diff).lines.map((l) => ({ ...l, difference: true })) }]), { amount: t.grandTotal - one.grandTotal - 1_001 });
    expect(one.grandTotal + diff.grandTotal + rest.grandTotal).toBe(t.grandTotal);
    expect(one.lines[0].withheld + diff.withheldVat + rest.withheldVat).toBe(t.lines[0].withheld);
  });

  it('aradaki bir iade düşünce kalan yeniden doğru bölünür', () => {
    const a = asTaken(planReturn(inv, returnState(inv, []), [{ lineId: 'k0', quantity: 1 }]));
    const b = asTaken(planReturn(inv, returnState(inv, [a]), [{ lineId: 'k0', quantity: 1 }]));
    const rest = planReturn(inv, returnState(inv, [b]), 'ALL');
    expect(rest.grandTotal + b.grandTotal).toBe(inv.grandTotal);
  });

  it('elle bağlanan ucuz iadenin fiyat farkı ve yuvarlaması kalana eklenmez', () => {
    const plain = source([{ quantity: 10, unitPrice: 1_000, vatRate: 10 }]);
    const cheap: TakenReturn = { status: 'APPROVED', linked: true, shipping: 0, shippingVat: 0, rounding: -40, grandTotal: 4_360, lines: [{ lineId: 'k0', quantity: 5, gross: 4_000, discount: 0, discountShare: 0, otv: 0, base: 4_000, vat: 400, withheld: 0 }] };
    const s = returnState(plain, [cheap]);
    expect(s.remainingTotal).toBe(5_500);
    expect(planReturn(plain, s, 'ALL').grandTotal).toBe(5_500);
    // Pahalıya bağlanan iadede toplam yine asıl faturayı aşmaz.
    const dear = { ...cheap, rounding: 0, grandTotal: 6_600, lines: [{ ...cheap.lines[0], gross: 6_000, base: 6_000, vat: 600 }] };
    expect(planReturn(plain, returnState(plain, [dear]), 'ALL').grandTotal).toBe(4_400);
  });

  it('kalandan fazlası, bilinmeyen ve yinelenen kalem reddedilir', () => {
    const s = returnState(inv, []);
    expect(() => planReturn(inv, s, [{ lineId: 'k0', quantity: 3.001 }])).toThrow();
    expect(() => planReturn(inv, s, [{ lineId: 'yok', quantity: 1 }])).toThrow();
    expect(() => planReturn(inv, s, [{ lineId: 'k0', quantity: 1 }, { lineId: 'k0', quantity: 1 }])).toThrow();
    expect(() => planReturn(inv, s, [{ lineId: 'k0', quantity: 1 }], 1_000)).toThrow();
    const full = returnState(inv, [asTaken(planReturn(inv, s, 'ALL'))]);
    expect(() => planReturn(inv, full, 'ALL')).toThrow();
  });

  const asDifference = (p: ReturnType<typeof planDifference>): TakenReturn => ({ ...asTaken(p), lines: p.lines.map((l) => ({ ...l.amounts, lineId: l.lineId, quantity: l.quantity, difference: true })) });

  it('fark faturası miktarı düşürmez, kalan malı ucuzlatır; sonra bütün mal iade edilince fatura tam kapanır', () => {
    const d = planDifference(inv, returnState(inv, []), { lines: [{ lineId: 'k0', amount: 4_001 }] });
    expect(d).toMatchObject({ grandTotal: 4_001, shipping: 0, rounding: 0 });
    expect(d.lines[0].net - d.lines[0].amounts.discountShare + d.lines[0].amounts.otv).toBe(d.lines[0].amounts.base);
    const s = returnState(inv, [asDifference(d)]);
    expect(s).toMatchObject({ state: 'PARTIAL', returnedTotal: 4_001, remainingTotal: inv.grandTotal - 4_001 });
    expect(s.lines[0].remainingQuantity).toBe(3);
    const third = planReturn(inv, s, [{ lineId: 'k0', quantity: 1 }]);
    const left = s.lines[0].remaining.base + s.lines[0].remaining.vat;
    expect(Math.abs(third.grandTotal - left / 3)).toBeLessThanOrEqual(1);
    const rest = planReturn(inv, returnState(inv, [asDifference(d), asTaken(third)]), 'ALL');
    expect(rest.grandTotal + third.grandTotal + d.grandTotal).toBe(inv.grandTotal);
  });

  it('toplam tutardan istenen fark kalemlere dağılır; faturanın tamamı kargo ve yuvarlamayla birlikte düşer', () => {
    const s = returnState(inv, []);
    for (const amount of [1, 2, 777, inv.grandTotal - 1_500]) {
      const p = planDifference(inv, s, { amount });
      expect(p.grandTotal).toBe(amount);
      expect(p.vatBreakdown.reduce((a, b) => a + b.base + b.vat, 0)).toBe(amount);
    }
    const all = planDifference(inv, s, { amount: inv.grandTotal });
    expect(all).toMatchObject({ grandTotal: inv.grandTotal, shipping: 999, rounding: -3 });
    expect(returnState(inv, [asDifference(all)]).remainingTotal).toBe(0);
  });

  it('kalandan fazla ya da faturada olmayan kaleme fark reddedilir', () => {
    const s = returnState(inv, []);
    const k0 = inv.lines[0].base + inv.lines[0].vat;
    expect(() => planDifference(inv, s, { lines: [{ lineId: 'k0', amount: k0 + 1 }] })).toThrow();
    expect(() => planDifference(inv, s, { lines: [{ lineId: 'yok', amount: 1 }] })).toThrow();
    expect(() => planDifference(inv, s, { lines: [{ lineId: 'k0', amount: 1 }, { lineId: 'k0', amount: 1 }] })).toThrow();
    expect(() => planDifference(inv, s, { amount: inv.grandTotal + 1 })).toThrow();
  });
});
