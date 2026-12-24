/**
 * Kasadan iadenin tutarı (saf mantık; veritabanına dokunmaz). İade komutu,
 * ödeme öncesi önizleme ve uygulama ödemesinin kalemle iadesi aynı hesabı kullanır.
 *
 * - Kalemin iade edilebilir tutarı indirim ve ikram sonrası netidir; Ödenmez ve
 *   personel puanı yazılan pay müşteriden alınmadığı için geri verilmez. Paylar
 *   satış kaydıyla aynı hesaptan okunur (`mirror.uncollectedShares`).
 * - Puanla ödenen pay para değil puan olarak döner: kalemin para olarak dönen
 *   kısmı satışta kalan tutarıdır, gerisi üyenin puanıdır.
 * - Servis ücreti kalemlere bu tutarlarla bir kez paylaştırılır. Kısmi iade,
 *   kalemin payını birikimli adetle alır: parçalar hangi sırayla iade edilirse
 *   edilsin toplam kuruşu kuruşuna aynıdır.
 * - Tutarı olan bütün kalemleri kapatan iade kalan tahsilatın tamamını verir:
 *   eski kuralla servissiz yapılmış iadelerin açığı burada kapanır. Hiçbir iade
 *   kalan tahsilatı aşamaz. Bahşiş iadeye girmez.
 */
import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import { tmsg } from '../i18n/msg';
import { rewardRefundOrder } from './loyalty-products';
import { allocate } from './money';
import { uncollectedShares, type MirrorPayment } from './mirror';
import { priceOf, type Pricing } from './pricing';
import { distributeRefund, lineShare, SERVICE_ROW } from './split';

/** Müşteriden tahsil edilmeyen türler (iade edilecek para yoktur). */
export const NOT_COLLECTED = ['UNPAID', 'STAFF_POINTS'];

export interface RefundLine {
  lineId: string;
  name: string;
  quantity: number;
  /** Ürün tutarı; servis payı ayrıdır. */
  amount: number;
  /** Servis ücreti payı. Yoksa 0; eski tam iadelerde pay `amount` içindedir. */
  service?: number;
  /** `amount` ve `service` içinde puanla ödenmiş pay (para dönmez). Yoksa 0. */
  points?: number;
  servicePoints?: number;
  productKey: string;
  taxRateBp: number;
}

type TicketPayment = Prisma.PosTicketPaymentGetPayload<object>;
type RefundRow = Pick<Prisma.PosRefundGetPayload<object>, 'lines' | 'payments' | 'saleId'>;
export type RefundTicket = Omit<Parameters<typeof priceOf>[0], 'lines'> & {
  lines: Prisma.PosTicketLineGetPayload<object>[];
  payments: TicketPayment[];
};

const round3 = (q: number) => Math.round(q * 1000) / 1000;
const sum = (xs: number[]) => xs.reduce((a, x) => a + x, 0);
const invalid = (message: string, extra: object = {}) => new BadRequestException({ statusCode: 400, code: 'POS_REFUND_INVALID', message, ...extra });

export const serviceOf = (lines: { service?: number }[]) => sum(lines.map((l) => l.service ?? 0));

export function refundablePayments(t: { payments: TicketPayment[] }) {
  const collectible = t.payments.filter((p) => p.status === 'SUCCESS' && !NOT_COLLECTED.includes(p.kind)).sort((a, b) => +a.createdAt - +b.createdAt);
  return { collectible, left: collectible.reduce((a, p) => a + p.amount - p.refundedAmount, 0) };
}

/** Kalemlerin ve servis ücretinin satışa yazılmayan payları (satış kaydıyla aynı hesap). */
export function sharesOf(t: Pick<RefundTicket, 'lines' | 'payments'>, pricing: Pricing) {
  return uncollectedShares(t.lines, t.payments as unknown as MirrorPayment[], pricing);
}

/** İadenin puan olarak dönen payı, kalem kalem. Payı yazılmamış eski iadede tutarlara oranla. */
export function pointsBack(refund: { lines: RefundLine[]; payments: { kind?: string; amount?: number }[] }): { lines: number[]; service: number } {
  const { lines } = refund;
  const own = lines.map((l) => l.points ?? 0);
  const service = sum(lines.map((l) => l.servicePoints ?? 0));
  const total = sum(refund.payments.map((p) => (p.kind === 'LOYALTY' ? (p.amount ?? 0) : 0)));
  if (!total || service + sum(own)) return { lines: own, service };
  const [fee, ...rest] = allocate(total, [serviceOf(lines), ...lines.map((l) => l.amount)]);
  return { lines: rest, service: fee };
}

export interface OpenLine {
  line: RefundTicket['lines'][number];
  /** İade edilmemiş adet. */
  open: number;
  /** İade edilmemiş ürün tutarı. */
  amount: number;
  /** `amount` içinde puan olarak dönecek pay; `gift`: bunun ödül ürünü kısmı (önce o döner). */
  points: number;
  gift: number;
  /** Önceki iadelerde dönen ürün tutarı. */
  done: number;
  /** Kalemin servis payının tamamı (iade edilen dahil). */
  share: number;
  /** `quantity` adedin servis payı ve bunun puan olarak dönecek kısmı. */
  serviceFor(quantity: number): number;
  servicePointsFor(quantity: number): number;
}

/** Ödül ödemesinin kalem payları: puan bedelli ödül tek kaleme, seçili ürünlere verilen ödül birden çok kaleme yazılmış olabilir. */
const giftsOf = (p: TicketPayment, done: (lineId: string) => number) => {
  const rows = p.kind === 'LOYALTY' && Array.isArray(p.allocation) ? (p.allocation as { lineId: string; amount: number; points?: number; reward?: boolean }[]) : [];
  if (rows[0]?.points) return [{ lineId: rows[0].lineId, amount: p.amount - p.refundedAmount }];
  return rows[0]?.reward ? rows.map((x) => ({ lineId: x.lineId, amount: Math.max(0, x.amount - done(x.lineId)) })) : [];
};

/** Üst kalemlerin iade edilebilir kalanı. */
export function openLines(t: RefundTicket, refunds: RefundRow[], pricing: Pricing = priceOf(t)): { lines: OpenLine[]; serviceOpen: number; servicePointsOpen: number } {
  const done = new Map<string, { amount: number; points: number }>();
  let serviceDone = 0;
  let servicePointsDone = 0;
  for (const r of refunds) {
    const payments = r.payments as { status?: string; kind?: string; amount?: number }[];
    if (!r.saleId && payments.some((p) => p.status !== 'SUCCESS')) continue;
    const lines = r.lines as unknown as RefundLine[];
    // Açık adisyonda geri verilen ödeme kalem iadesi değildir.
    if (!lines.length) continue;
    const points = pointsBack({ lines, payments });
    lines.forEach((l, i) => {
      const cur = done.get(l.lineId) ?? { amount: 0, points: 0 };
      done.set(l.lineId, { amount: cur.amount + l.amount, points: cur.points + points.lines[i] });
    });
    serviceDone += serviceOf(lines);
    servicePointsDone += points.service;
  }
  const gifts = new Map<string, number>();
  for (const p of t.payments) {
    if (p.status !== 'SUCCESS') continue;
    for (const g of giftsOf(p, (id) => done.get(id)?.amount ?? 0)) gifts.set(g.lineId, (gifts.get(g.lineId) ?? 0) + g.amount);
  }
  const shares = sharesOf(t, pricing);
  const of = (id: string) => shares.get(id) ?? { free: 0, points: 0 };
  const top = t.lines.filter((l) => !l.parentLineId && !l.removedAt);
  const nets = top.map((l) => Math.max(0, (pricing.tops.get(l.id)?.net ?? 0) - of(l.id).free));
  const service = Math.max(0, pricing.serviceCharge - of(SERVICE_ROW).free);
  const fees = allocate(service, nets);
  const feePoints = allocate(of(SERVICE_ROW).points, fees);
  return {
    serviceOpen: Math.max(0, service - serviceDone),
    servicePointsOpen: Math.max(0, of(SERVICE_ROW).points - servicePointsDone),
    lines: top.map((line, i) => {
      const quantity = Number(line.quantity);
      const back = Number(line.refundedQuantity);
      const upTo = (total: number, q: number) => (quantity > 0 ? Math.round((total * Math.min(q, quantity)) / quantity) : 0);
      const part = (total: number, q: number) => upTo(total, round3(back + q)) - upTo(total, back);
      const amount = Math.max(0, nets[i] - (done.get(line.id)?.amount ?? 0));
      const points = Math.min(amount, Math.max(0, of(line.id).points - (done.get(line.id)?.points ?? 0)));
      return {
        line, open: round3(quantity - back), amount, points, gift: Math.min(points, gifts.get(line.id) ?? 0), done: done.get(line.id)?.amount ?? 0, share: fees[i],
        serviceFor: (q) => part(fees[i], q),
        servicePointsFor: (q) => Math.min(part(feePoints[i], q), part(fees[i], q)),
      };
    }),
  };
}

/** Tutarın puan olarak dönen kısmı: önce ödül ürünü, kalanı oranla. */
function pointsIn(l: OpenLine, take: number): number {
  const gift = Math.min(take, l.gift);
  const rest = l.amount - l.gift;
  return gift + (rest > 0 ? Math.round(((l.points - l.gift) * (take - gift)) / rest) : 0);
}

export interface RefundQuote {
  kind: 'FULL' | 'PARTIAL';
  amount: number;
  service: number;
  lines: RefundLine[];
  /** Geri ödemenin ödemelere dağılımı. */
  parts: { id: string; amount: number }[];
}

/** İade tutarı, kalem ve servis payları, ödemelere dağılım. `picks` boşsa kalanın tamamı. */
export function quoteRefund(t: RefundTicket, refunds: RefundRow[], picks?: { lineId: string; quantity?: number }[] | null): RefundQuote {
  const { collectible, left } = refundablePayments(t);
  if (left <= 0) throw invalid(tmsg('İade edilecek tahsilat kalmadı.'));
  const { lines: all, serviceOpen, servicePointsOpen } = openLines(t, refunds);
  const full = !picks?.length;
  const want = new Map<string, number>();
  if (full) {
    for (const l of all) if (l.open > 0) want.set(l.line.id, l.open);
    // Eski kuralla bütün kalemler servissiz iade edilmişse servis açığı kalır: adetsiz iade edilir.
    if (!want.size) for (const l of all) if (l.share > 0) want.set(l.line.id, 0);
  } else {
    for (const x of picks) {
      const l = all.find((y) => y.line.id === x.lineId);
      if (!l) throw invalid(tmsg('İade edilecek kalem bulunamadı.'), { lineId: x.lineId });
      want.set(x.lineId, round3((want.get(x.lineId) ?? 0) + (x.quantity ?? l.open)));
    }
  }
  const chosen = [...want].map(([id, quantity]) => {
    const l = all.find((y) => y.line.id === id)!;
    if ((!full && quantity <= 0) || quantity > l.open + 1e-9) throw invalid(tmsg('{name}: en çok {l} adet iade edilebilir.', { name: l.line.name, l: l.open }), { lineId: id });
    const take = lineShare(l.amount, l.open, quantity);
    return { ...l, quantity, take, takePoints: pointsIn(l, take), service: l.serviceFor(quantity), servicePoints: l.servicePointsFor(quantity) };
  });
  if (!chosen.length) throw invalid(tmsg('İade edilecek kalem kalmadı.'));

  const closing = full || all.every((l) => l.amount + l.share <= 0 || l.open <= 0 || (want.get(l.line.id) ?? 0) >= l.open - 1e-9);
  const products = Math.min(left, sum(chosen.map((c) => c.take)));
  // Kapatan iadede kalan servis; ondan da artan tahsilat ürünlere yazılır.
  const service = closing ? Math.min(left - products, serviceOpen) : Math.min(left - products, sum(chosen.map((c) => c.service)));
  const amount = closing ? left : products + service;
  if (amount <= 0) throw invalid(tmsg('İade tutarı sıfır.'));
  const share = (total: number, weights: number[], other: number[]) =>
    total === sum(weights) ? weights : allocate(total, [weights, other, chosen.map((c) => c.quantity)].find((w) => sum(w) > 0) ?? weights);
  const takes = share(amount - service, chosen.map((c) => c.take), chosen.map((c) => c.share));
  const services = share(service, chosen.map((c) => c.service), chosen.map((c) => c.share));

  // Puan ve para ayrı döner; biri yetmezse (eski kuralla yapılmış iade) kalanı öbüründen.
  const points = collectible.filter((p) => p.kind === 'LOYALTY');
  const pointsLeft = refundablePayments({ payments: points }).left;
  const wanted = sum(chosen.map((c) => c.takePoints + c.servicePoints));
  const back = closing ? pointsLeft : Math.min(amount, pointsLeft, Math.max(wanted, amount - (left - pointsLeft)));
  const backService = Math.max(back - (amount - service), Math.min(back, service, closing ? servicePointsOpen : sum(chosen.map((c) => c.servicePoints))));
  const within = (total: number, own: number[], limits: number[]) => (total === sum(own) && own.every((x, i) => x <= limits[i]) ? own : allocate(total, limits));
  const linePoints = within(back - backService, chosen.map((c) => c.takePoints), takes);
  const servicePoints = within(backService, chosen.map((c) => c.servicePoints), services);

  const lines = chosen.map(({ line, quantity }, i): RefundLine => ({
    lineId: line.id, name: line.name, quantity, amount: takes[i], ...(services[i] ? { service: services[i] } : {}),
    ...(linePoints[i] ? { points: linePoints[i] } : {}), ...(servicePoints[i] ? { servicePoints: servicePoints[i] } : {}),
    productKey: line.productKey, taxRateBp: line.taxRateBp,
  }));
  const money = collectible.filter((p) => p.kind !== 'LOYALTY').map((p) => ({ id: p.id, available: p.amount - p.refundedAmount }));
  const sums = new Map<string, number>();
  for (const x of [...distributeRefund(back, rewardRefundOrder(points, lines, new Map(chosen.map((c) => [c.line.id, c.done])))).parts, ...distributeRefund(amount - back, money).parts]) sums.set(x.id, (sums.get(x.id) ?? 0) + x.amount);
  // Sondan başa: önce son ödeme.
  const parts = collectible.filter((p) => sums.has(p.id)).reverse().map((p) => ({ id: p.id, amount: sums.get(p.id)! }));
  return { kind: full ? 'FULL' : 'PARTIAL', amount, service, lines, parts };
}
