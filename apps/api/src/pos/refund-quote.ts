/**
 * Kasadan iadenin tutarı (saf mantık; veritabanına dokunmaz). İade komutu,
 * ödeme öncesi önizleme ve uygulama ödemesinin kalemle iadesi aynı hesabı kullanır.
 *
 * - Kalemin iade edilebilir tutarı indirim ve ikram sonrası netidir; Ödenmez ve
 *   personel puanı yazılan pay müşteriden alınmadığı için geri verilmez.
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

/** Verilen türlerdeki ödemelerin kalemlere ve servise (`SERVICE`) yazılmış payı. */
export function allocated(payments: Pick<TicketPayment, 'status' | 'kind' | 'allocation'>[], kinds: string[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of payments) {
    if (p.status !== 'SUCCESS' || !kinds.includes(p.kind) || !Array.isArray(p.allocation)) continue;
    for (const a of p.allocation as { lineId: string; amount: number }[]) out.set(a.lineId, (out.get(a.lineId) ?? 0) + a.amount);
  }
  return out;
}

export interface OpenLine {
  line: RefundTicket['lines'][number];
  /** İade edilmemiş adet. */
  open: number;
  /** İade edilmemiş ürün tutarı. */
  amount: number;
  /** Kalemin servis payının tamamı (iade edilen dahil). */
  share: number;
  /** `quantity` adedin servis payı. */
  serviceFor(quantity: number): number;
}

/** Üst kalemlerin iade edilebilir kalanı. */
export function openLines(t: RefundTicket, refunds: RefundRow[], pricing: Pricing = priceOf(t)): { lines: OpenLine[]; serviceOpen: number } {
  const doneAmount = new Map<string, number>();
  let serviceDone = 0;
  for (const r of refunds) {
    if (!r.saleId && (r.payments as { status?: string }[]).some((p) => p.status !== 'SUCCESS')) continue;
    for (const l of r.lines as unknown as RefundLine[]) doneAmount.set(l.lineId, (doneAmount.get(l.lineId) ?? 0) + l.amount);
    serviceDone += serviceOf(r.lines as unknown as RefundLine[]);
  }
  const free = allocated(t.payments, NOT_COLLECTED);
  const top = t.lines.filter((l) => !l.parentLineId && !l.removedAt);
  const nets = top.map((l) => Math.max(0, (pricing.tops.get(l.id)?.net ?? 0) - (free.get(l.id) ?? 0)));
  const service = Math.max(0, pricing.serviceCharge - (free.get(SERVICE_ROW) ?? 0));
  const shares = allocate(service, nets);
  return {
    serviceOpen: Math.max(0, service - serviceDone),
    lines: top.map((line, i) => {
      const quantity = Number(line.quantity);
      const done = Number(line.refundedQuantity);
      const upTo = (q: number) => (quantity > 0 ? Math.round((shares[i] * Math.min(q, quantity)) / quantity) : 0);
      return { line, open: round3(quantity - done), amount: Math.max(0, nets[i] - (doneAmount.get(line.id) ?? 0)), share: shares[i], serviceFor: (q) => upTo(round3(done + q)) - upTo(done) };
    }),
  };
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
  const { lines: all, serviceOpen } = openLines(t, refunds);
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
    return { ...l, quantity, take: lineShare(l.amount, l.open, quantity), service: l.serviceFor(quantity) };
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
  const lines = chosen.map(({ line, quantity }, i): RefundLine => ({
    lineId: line.id, name: line.name, quantity, amount: takes[i], ...(services[i] ? { service: services[i] } : {}), productKey: line.productKey, taxRateBp: line.taxRateBp,
  }));
  return { kind: full ? 'FULL' : 'PARTIAL', amount, service, lines, parts: distributeRefund(amount, rewardRefundOrder(collectible, lines)).parts };
}
