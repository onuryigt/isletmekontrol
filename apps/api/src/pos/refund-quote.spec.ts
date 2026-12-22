import { allocate } from './money';
import { priceOf } from './pricing';
import { quoteRefund, refundablePayments, type RefundTicket } from './refund-quote';

/** Tekrarlanabilir rastgele sayı. */
function random(seed: number) {
  let x = seed;
  return (n: number) => ((x = (x * 48271) % 2147483647), x % n);
}

type Row = { quantity: number; price: number; treat?: boolean; discount?: number };

function ticket(rows: Row[], opts: { discount?: number; service?: number; free?: { kind: string; lineId?: string; amount?: number }; split?: number } = {}) {
  const t = {
    discountType: opts.discount ? 'PERCENT' : null, discountValue: opts.discount ?? null, discountMaxAmount: null, promoDiscount: 0, guestCount: null,
    serviceChargeType: opts.service ? 'PERCENT' : null, serviceChargeValue: opts.service ?? null,
    lines: rows.map((r, i) => ({ id: `l${i}`, name: `Ürün ${i}`, productKey: `n:${i}`, parentLineId: null, removedAt: null, unitPrice: r.price, quantity: r.quantity, taxRateBp: 1000,
      treat: !!r.treat, discountType: r.discount ? 'PERCENT' : null, discountValue: r.discount ?? null, discountMaxAmount: null, promoDiscount: 0, refundedQuantity: 0 })),
    payments: [] as object[],
  };
  const price = priceOf(t as never);
  const pay = (id: string, kind: string, amount: number, allocation: object[] | null = null) => {
    if (amount > 0) t.payments.push({ id, kind, amount, refundedAmount: 0, status: 'SUCCESS', allocation, createdAt: new Date(t.payments.length) });
  };
  let rest = price.total;
  if (opts.free) {
    const keys = [...t.lines.map((l) => l.id), 'SERVICE'];
    const nets = [...t.lines.map((l) => price.tops.get(l.id)!.net), price.serviceCharge];
    const amount = Math.min(rest, opts.free.amount ?? price.tops.get(opts.free.lineId!)!.net);
    pay('bedelsiz', opts.free.kind, amount, opts.free.lineId ? [{ lineId: opts.free.lineId, amount }] : allocate(amount, nets).map((x, i) => ({ lineId: keys[i], amount: x })));
    rest -= amount;
  }
  const first = Math.min(rest, opts.split ?? 0);
  pay('nakit', 'CASH', first);
  pay('kart', 'CARD', rest - first);
  return { t: t as unknown as RefundTicket & typeof t, price };
}

function refunder({ t }: ReturnType<typeof ticket>) {
  const refunds: { lines: any; payments: any; saleId: string }[] = [];
  return (picks?: { lineId: string; quantity?: number }[]) => {
    const { left } = refundablePayments(t as never);
    const q = quoteRefund(t as never, refunds as never, picks);
    expect(q.amount).toBeLessThanOrEqual(left);
    expect(q.lines.reduce((a, l) => a + l.amount + (l.service ?? 0), 0)).toBe(q.amount);
    expect(q.lines.reduce((a, l) => a + (l.service ?? 0), 0)).toBe(q.service);
    expect(q.parts.reduce((a, p) => a + p.amount, 0)).toBe(q.amount);
    for (const p of q.parts) (t.payments as any[]).find((x) => x.id === p.id).refundedAmount += p.amount;
    for (const l of q.lines) (t.lines as any[]).find((x) => x.id === l.lineId).refundedQuantity += l.quantity;
    refunds.push({ lines: q.lines, payments: [{ status: 'SUCCESS' }], saleId: 'fiş' });
    return q;
  };
}

describe('iade tutarı', () => {
  it('kalem iadesi servis payını da verir: 210,00 + %10 = 231,00', () => {
    const x = ticket([{ quantity: 1, price: 21_000 }, { quantity: 1, price: 9_000 }], { service: 1000 });
    expect(refunder(x)([{ lineId: 'l0' }])).toMatchObject({ kind: 'PARTIAL', amount: 23_100, service: 2_100, lines: [{ amount: 21_000, service: 2_100 }] });
  });

  it('rastgele adisyonlarda her sırada parça parça iadenin toplamı tahsil edilene eşittir', () => {
    const r = random(20261222);
    for (let n = 0; n < 1500; n++) {
      const rows = Array.from({ length: 1 + r(5) }, () => ({ quantity: 1 + r(6), price: 1 + r(20_000), treat: r(8) === 0, discount: r(4) === 0 ? 1 + r(9_000) : 0 }));
      const free = r(3) === 0 ? { kind: r(2) ? 'UNPAID' : 'STAFF_POINTS', ...(r(2) ? { lineId: `l${r(rows.length)}` } : { amount: 1 + r(20_000) }) } : undefined;
      const x = ticket(rows, { discount: r(3) === 0 ? 1 + r(9_000) : 0, service: r(4) ? 1 + r(2_500) : 0, free, split: r(30_000) });
      const paid = refundablePayments(x.t as never).left;
      if (!paid) continue;
      const refund = refunder(x);
      let sum = 0;
      for (let left = paid; left > 0; left = paid - sum) {
        const open = x.t.lines.filter((l) => Number(l.quantity) > Number(l.refundedQuantity));
        const l = open[r(open.length)];
        try {
          sum += refund([{ lineId: l.id, quantity: 1 + r(Number(l.quantity) - Number(l.refundedQuantity)) }]).amount;
        } catch (e) {
          // Yalnız karşılığı alınmamış kalem reddedilir; tek başına seçilmez.
          expect((e as { response: { message: string } }).response.message).toBe('İade tutarı sıfır.');
          (l as any).quantity = l.refundedQuantity;
          if (open.length === 1) sum += refund().amount;
        }
      }
      expect(sum).toBe(paid);
    }
  });

  it('Ödenmez yazılan kalemin parası geri verilmez, ikram servis payı almaz', () => {
    const x = ticket([{ quantity: 1, price: 10_000 }, { quantity: 1, price: 5_000 }, { quantity: 1, price: 4_000, treat: true }], { service: 1000, free: { kind: 'UNPAID', lineId: 'l0' } });
    const refund = refunder(x);
    expect(() => refund([{ lineId: 'l0' }])).toThrow();
    expect(() => refund([{ lineId: 'l2' }])).toThrow();
    // Servisin tamamı müşteriden alındı; parası alınan tek kaleme aittir.
    expect(refund([{ lineId: 'l1' }])).toMatchObject({ amount: 6_500, service: 1_500 });
  });

  it('sabit servis ücretinin kuruşu kaybolmaz', () => {
    for (const order of [[0, 1, 2], [2, 0, 1], [1, 2, 0]]) {
      const x = ticket([{ quantity: 1, price: 10_000 }, { quantity: 1, price: 10_000 }, { quantity: 1, price: 10_000 }], { service: 1 });
      Object.assign(x.t, { serviceChargeType: 'FIXED', serviceChargeValue: 1_000 });
      Object.assign(x.t.payments.at(-1)!, { amount: 31_000 });
      const refund = refunder(x);
      expect(order.map((i) => refund([{ lineId: `l${i}` }]).service).sort()).toEqual([333, 333, 334]);
      expect(refundablePayments(x.t as never).left).toBe(0);
    }
  });
});
