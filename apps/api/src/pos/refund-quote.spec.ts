import { allocate } from './money';
import { openShares, saleItemsByLine, uncollectedShares, type MirrorPayment } from './mirror';
import { priceOf } from './pricing';
import { quoteRefund, refundablePayments, type RefundLine, type RefundTicket } from './refund-quote';
import { allocateOpen, SERVICE_ROW } from './split';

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
    refunds.push({ lines: q.lines, payments: q.parts.map((p) => ({ status: 'SUCCESS', kind: (t.payments as any[]).find((x) => x.id === p.id).kind, amount: p.amount })), saleId: 'fiş' });
    return q;
  };
}

describe('iade tutarı', () => {
  it('açık adisyonda geri verilen puan, sonraki iadenin para ve puan payını değiştirmez', () => {
    const quote = (earlier: object[]) => {
      const x = ticket([{ quantity: 2, price: 10_000 }, { quantity: 1, price: 10_000 }], { service: 1000, free: { kind: 'LOYALTY', amount: 12_000 } });
      return quoteRefund(x.t as never, earlier as never);
    };
    const plain = quote([]);
    expect(plain.lines[0]).toMatchObject({ points: expect.any(Number), servicePoints: expect.any(Number) });
    expect(quote([{ kind: 'OPEN_RETURN', saleId: null, lines: [], payments: [{ status: 'SUCCESS', kind: 'LOYALTY', amount: 12_000 }] }])).toEqual(plain);
  });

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

describe('puan, Ödenmez ve para birlikte', () => {
  const loyal = (rows: Row[], amount: number, service = 0) => {
    const x = ticket(rows, { service });
    x.t.payments.length = 0;
    const add = (id: string, kind: string, value: number, allocation: object[] | null) => x.t.payments.push({ id, kind, amount: value, refundedAmount: 0, status: 'SUCCESS', allocation, createdAt: new Date(x.t.payments.length) });
    const open = openShares(x.t.lines as never, [], x.price);
    add('puan', 'LOYALTY', amount, allocateOpen(amount, open.lines, open.service));
    add('nakit', 'CASH', x.price.total - amount, null);
    return x;
  };

  it('kalemin parası satışta kalanıdır, gerisi puandır', () => {
    const refund = refunder(loyal([{ quantity: 1, price: 30_000 }, { quantity: 1, price: 10_000 }], 12_000));
    expect(refund([{ lineId: 'l1' }])).toMatchObject({ amount: 10_000, lines: [{ amount: 10_000, points: 3_000 }], parts: [{ id: 'nakit', amount: 7_000 }, { id: 'puan', amount: 3_000 }] });
    expect(refund().parts).toEqual([{ id: 'nakit', amount: 21_000 }, { id: 'puan', amount: 9_000 }]);
  });

  it('ödül ürünü önce puanıyla döner; aynı ödeme tek parça yazılır', () => {
    const x = ticket([{ quantity: 2, price: 5_000 }, { quantity: 1, price: 7_000 }]);
    x.t.payments.length = 0;
    x.t.payments.push(
      { id: 'ödül', kind: 'LOYALTY', amount: 5_000, refundedAmount: 0, status: 'SUCCESS', allocation: [{ lineId: 'l0', amount: 5_000, quantity: 1, points: 40 }], createdAt: new Date(0) },
      { id: 'nakit', kind: 'CASH', amount: 12_000, refundedAmount: 0, status: 'SUCCESS', allocation: null, createdAt: new Date(1) },
    );
    const refund = refunder(x);
    expect(refund([{ lineId: 'l1' }]).parts).toEqual([{ id: 'nakit', amount: 7_000 }]);
    expect(refund([{ lineId: 'l0', quantity: 1 }]).parts).toEqual([{ id: 'ödül', amount: 5_000 }]);
    expect(refund([{ lineId: 'l0', quantity: 1 }]).parts).toEqual([{ id: 'nakit', amount: 5_000 }]);
  });

  it('seçili ürünlere verilen ödül kendi kaleminin iadesinde puan olarak döner', () => {
    const x = ticket([{ quantity: 1, price: 10_000 }, { quantity: 2, price: 10_000 }, { quantity: 1, price: 7_000 }]);
    const at = (n: number) => new Date(n);
    (x.t as any).payments = [
      { id: 'ödül', kind: 'LOYALTY', amount: 9_000, refundedAmount: 0, status: 'SUCCESS', allocation: [{ lineId: 'l0', amount: 4_000, reward: true }, { lineId: 'l1', amount: 5_000, reward: true }], createdAt: at(0) },
      { id: 'kart', kind: 'CARD', amount: 28_000, refundedAmount: 0, status: 'SUCCESS', allocation: null, createdAt: at(1) },
    ];
    const refund = refunder(x);
    const by = (q: { parts: { id: string; amount: number }[] }) => Object.fromEntries(q.parts.map((p) => [p.id, p.amount]));
    // Ödül almayan kalem yalnız para döndürür.
    expect(by(refund([{ lineId: 'l2' }]))).toEqual({ kart: 7_000 });
    // İki adetlik kalemin ödülü ilk iadede bir kez döner, ikincide yinelenmez.
    expect(by(refund([{ lineId: 'l1', quantity: 1 }]))).toEqual({ ödül: 5_000, kart: 5_000 });
    expect(by(refund([{ lineId: 'l1', quantity: 1 }]))).toEqual({ kart: 10_000 });
    expect(by(refund([{ lineId: 'l0' }]))).toEqual({ ödül: 4_000, kart: 6_000 });
  });

  it('eski iadede puan yerine nakit verilmişse kalan iade kalan nakit ve puanı aşmaz', () => {
    const x = loyal([{ quantity: 1, price: 30_000 }, { quantity: 1, price: 10_000 }], 12_000);
    Object.assign(x.t.payments[1]!, { refundedAmount: 10_000 });
    Object.assign(x.t.lines[1], { refundedQuantity: 1 });
    const old = [{ lines: [{ lineId: 'l1', amount: 10_000, quantity: 1 }], payments: [{ status: 'SUCCESS', kind: 'CASH', amount: 10_000 }], saleId: 'fiş' }];
    expect(quoteRefund(x.t as never, old as never, [{ lineId: 'l0' }])).toMatchObject({ amount: 30_000, parts: [{ id: 'nakit', amount: 18_000 }, { id: 'puan', amount: 12_000 }] });
  });

  it('rastgele: her sırada kalem kalem dönen para satıştaki tutardır, puan harcanan kadardır', () => {
    const r = random(20261224);
    let mixed = 0;
    for (let n = 0; n < 2000; n++) {
      const rows = Array.from({ length: 1 + r(5) }, () => ({ quantity: r(4) ? 1 + r(5) : (1 + r(3_000)) / 1000, price: 1 + r(20_000), treat: r(8) === 0, discount: r(4) === 0 ? 1 + r(9_000) : 0 }));
      const { t, price } = ticket(rows, { discount: r(3) === 0 ? 1 + r(9_000) : 0, service: r(2) ? 1 + r(2_500) : 0 });
      t.payments.length = 0;
      let rest = price.total;
      const add = (kind: string, amount: number, allocation: object[] | null) => {
        t.payments.push({ id: `p${t.payments.length}`, kind, amount, refundedAmount: 0, status: 'SUCCESS', allocation, createdAt: new Date(t.payments.length) });
        rest -= amount;
      };
      for (let i = r(5); i > 0 && rest > 0; i--) {
        const kind = ['UNPAID', 'STAFF_POINTS', 'LOYALTY', 'LOYALTY', 'CASH', 'CARD', 'ACCOUNT'][r(7)];
        const open = openShares(t.lines as never, t.payments as never, price);
        const amount = 1 + r(rest);
        const whole = open.lines.find((l) => l.open > 0 && l.open <= rest);
        if (['CASH', 'CARD'].includes(kind)) add(kind, amount, null);
        else if (whole && r(3) === 0) add(kind, whole.open, [{ lineId: whole.id, amount: whole.open, quantity: 1, ...(kind === 'LOYALTY' ? { points: 7 } : {}) }]);
        // Arada payları kalemi aşan eski kayıt: kesinti başka satıra taşar.
        else add(kind, amount, r(4) ? allocateOpen(amount, open.lines, open.service) : [{ lineId: open.lines[0].id, amount }]);
      }
      if (rest > 0) add(r(2) ? 'CASH' : 'CARD', rest, null);
      const paid = refundablePayments(t as never).left;
      if (!paid) continue;
      if (t.payments.some((p: any) => p.kind === 'LOYALTY') && t.payments.some((p: any) => p.kind === 'UNPAID')) mixed++;
      const sold = new Map([...saleItemsByLine(t.lines as never, t.payments as MirrorPayment[], price)].map(([id, items]) => [id, items.reduce((a, i) => a + i.total, 0)]));
      const fee = uncollectedShares(t.lines as never, t.payments as never, price).get(SERVICE_ROW);
      const soldFee = price.serviceCharge - (fee?.free ?? 0) - (fee?.points ?? 0);
      const refund = refunder({ t, price } as never);
      const money = new Map<string, number>();
      let service = 0;
      const take = (q: { lines: RefundLine[]; parts: { id: string; amount: number }[] }) => {
        for (const l of q.lines) {
          const own = l.amount - (l.points ?? 0);
          expect(own).toBeGreaterThanOrEqual(0);
          expect((l.service ?? 0) - (l.servicePoints ?? 0)).toBeGreaterThanOrEqual(0);
          money.set(l.lineId, (money.get(l.lineId) ?? 0) + own);
          service += (l.service ?? 0) - (l.servicePoints ?? 0);
          expect(money.get(l.lineId)).toBeLessThanOrEqual(sold.get(l.lineId)!);
        }
        const points = q.parts.reduce((a, p) => a + ((t.payments as any[]).find((x) => x.id === p.id).kind === 'LOYALTY' ? p.amount : 0), 0);
        expect(q.lines.reduce((a, l) => a + (l.points ?? 0) + (l.servicePoints ?? 0), 0)).toBe(points);
      };
      for (let i = r(8); i > 0; i--) {
        const open = t.lines.filter((l) => Number(l.quantity) - Number(l.refundedQuantity) > 1e-9);
        if (!open.length || !refundablePayments(t as never).left) break;
        const l = open[r(open.length)];
        const left = Math.round((Number(l.quantity) - Number(l.refundedQuantity)) * 1000) / 1000;
        const quantity = r(3) ? Math.min(left, 1) : Math.max(0.001, Math.round(left * 1000 * Math.min(1, (1 + r(1000)) / 1000)) / 1000);
        try {
          take(refund([{ lineId: l.id, quantity }]));
        } catch (e) {
          if ((e as { response?: { message: string } }).response?.message !== 'İade tutarı sıfır.') throw e;
        }
      }
      if (refundablePayments(t as never).left) take(refund());
      expect(refundablePayments(t as never).left).toBe(0);
      for (const p of t.payments as any[]) expect(p.refundedAmount).toBe(['UNPAID', 'STAFF_POINTS'].includes(p.kind) ? 0 : p.amount);
      for (const [id, total] of sold) expect({ n, id, money: money.get(id) ?? 0 }).toEqual({ n, id, money: total });
      expect(service).toBe(soldFee);
    }
    expect(mixed).toBeGreaterThan(200);
  });
});
