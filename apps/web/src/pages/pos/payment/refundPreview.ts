import type { Ticket, TicketPayment } from '../../../lib/pos';

type Part = { payment: TicketPayment; amount: number };
const money = (n: number) => Number.isSafeInteger(n) && n >= 0;

// Önizleme ödeme emri üretmez. Sunucu tam iadede tüm kalanları,
// kısmi iadede önce son tahsilatı kullanır. Ödül tahsisleri ekrana gelmez.
export function refundPreview(ticket: Ticket, amount: number): Part[] | null {
  if (!money(amount) || !amount || ticket.refundAttempts?.some(a => a.status === 'PENDING')) return null;
  const parts: Part[] = [];
  const ids = new Set<string>();
  let total = 0;
  for (const p of ticket.payments ?? []) {
    if (p.status !== 'SUCCESS' || p.kind === 'STAFF_POINTS' || p.kind === 'UNPAID') continue;
    if (!p.id || ids.has(p.id) || !money(p.amount) || !money(p.refundedAmount ?? 0)) return null;
    ids.add(p.id);
    const available = p.amount - (p.refundedAmount ?? 0);
    if (available < 0) return null;
    if (!available) continue;
    total += available;
    parts.push({ payment: p, amount: available });
  }
  if (!Number.isSafeInteger(total) || amount > total || total !== ticket.refundableTotal) return null;
  if (amount === total) return parts;
  if (parts.length === 1) return [{ ...parts[0], amount }];
  if (parts.some(({ payment: p }) => p.kind === 'LOYALTY' || !Number.isFinite(Date.parse(p.createdAt)))) return null;
  parts.sort((a, b) => Date.parse(b.payment.createdAt) - Date.parse(a.payment.createdAt));
  const preview: Part[] = [];
  let left = amount;
  for (let i = 0; i < parts.length && left > 0;) {
    // Eşzamanlı tahsilatların sırası belirsizse yalnız grubun tamamını gösterebiliriz.
    let j = i + 1;
    let group = parts[i].amount;
    while (j < parts.length && Date.parse(parts[j].payment.createdAt) === Date.parse(parts[i].payment.createdAt)) {
      group += parts[j++].amount;
    }
    if (j > i + 1 && left < group) return null;
    for (; i < j; i++) {
      const take = Math.min(left, parts[i].amount);
      preview.push({ payment: parts[i].payment, amount: take });
      left -= take;
    }
  }
  return preview;
}

type Translate = (tr: string, english: string) => string;

/** Ödeme satırının ekrandaki adı. Puan para değildir: üyenin puanına döner. */
export function refundDestination(p: TicketPayment, t: Translate = (tr) => tr) {
  const suffix = /^\d{4}$/.test(p.cardLast4 ?? '') ? ' •••• ' + p.cardLast4 : '';
  if (p.kind === 'ACCOUNT') return t('Cari hesap', 'Customer account') + (p.partyName ? ' · ' + p.partyName : '');
  if (p.kind === 'LOYALTY') return t('Puan olarak dönecek', 'Returned as points');
  if (p.kind === 'CASH') return t('Nakit', 'Cash');
  if (p.source === 'QR') return t('Banka QR', 'Bank QR');
  if (p.kind === 'CARD') return t('Kart', 'Card') + suffix;
  if (p.kind === 'MEAL_CARD') return t('Yemek kartı', 'Meal card') + suffix;
  return p.name || t('Diğer ödeme', 'Other payment');
}

/** Puanlı iade: toplam puanı içerir, elden verilecek para yalnız nakit satırlarıdır. Puan yoksa null. */
export function pointsSplit(parts: { kind: string; amount: number }[]) {
  const sum = (kind: string) => parts.reduce((a, p) => a + (p.kind === kind ? p.amount : 0), 0);
  const points = sum('LOYALTY');
  return points > 0 ? { points, cash: sum('CASH') } : null;
}

/** İade tutarını belirleyen bilgiler. Yalnız sürümü artıran işlem (fiş gibi) yeniden onay istetmez. */
export const refundBasis = (t: Ticket) => JSON.stringify([
  t.status, t.total, t.refundedTotal ?? 0, t.refundableTotal ?? null,
  t.payments?.map((p) => [p.id, p.kind, p.status, p.amount, p.refundedAmount ?? 0]) ?? [],
  t.lines.map((l) => [l.id, l.quantity, l.refundedQuantity ?? 0]),
]);
