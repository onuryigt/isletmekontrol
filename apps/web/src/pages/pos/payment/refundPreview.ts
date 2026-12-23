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

export function refundDestination(p: TicketPayment) {
  const suffix = /^\d{4}$/.test(p.cardLast4 ?? '') ? ' •••• ' + p.cardLast4 : '';
  if (p.kind === 'ACCOUNT') return p.partyName ? 'Cari hesap · ' + p.partyName : 'Cari hesap';
  if (p.kind === 'LOYALTY') return 'Sadakat hesabı';
  if (p.kind === 'CASH') return 'Nakit';
  if (p.source === 'QR') return 'Banka QR';
  if (p.kind === 'CARD' || p.kind === 'MEAL_CARD') return (p.kind === 'CARD' ? 'Kart' : 'Yemek kartı') + suffix;
  return p.name || 'Diğer ödeme';
}
