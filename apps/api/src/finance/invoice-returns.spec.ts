import { computeInvoice } from './ledger';
import { planReturn, returnState, ReturnSource, TakenReturn } from './invoice-returns';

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
const asTaken = (p: ReturnType<typeof planReturn>, status = 'APPROVED'): TakenReturn => ({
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

  it('aradaki bir iade düşünce kalan yeniden doğru bölünür', () => {
    const a = asTaken(planReturn(inv, returnState(inv, []), [{ lineId: 'k0', quantity: 1 }]));
    const b = asTaken(planReturn(inv, returnState(inv, [a]), [{ lineId: 'k0', quantity: 1 }]));
    const rest = planReturn(inv, returnState(inv, [b]), 'ALL');
    expect(rest.grandTotal + b.grandTotal).toBe(inv.grandTotal);
  });

  it('elle bağlanan ucuz iadenin fiyat farkı ve yuvarlaması kalana eklenmez', () => {
    const plain = source([{ quantity: 10, unitPrice: 1_000, vatRate: 10 }]);
    const cheap: TakenReturn = { status: 'APPROVED', linked: true, shipping: 0, shippingVat: 0, rounding: -40, grandTotal: 4_360, lines: [{ lineId: 'k0', quantity: 5, gross: 4_000, discount: 0, discountShare: 0, otv: 0, base: 4_000, vat: 400 }] };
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
});
