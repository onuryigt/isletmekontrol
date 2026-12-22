import { BadRequestException, ConflictException, UnprocessableEntityException } from '@nestjs/common';
import { denominationTotal, normalizeDenominations } from '../../finance/finance';
import type { DayEnd } from './drawer.dto';
import { tmsg } from '../../i18n/msg';

export function conflict(code: string, message: string, extra: object = {}): never {
  throw new ConflictException({ statusCode: 409, code, message, ...extra });
}

export function reason(value?: string) {
  if (!value?.trim()) throw new UnprocessableEntityException({ statusCode: 422, code: 'REASON_REQUIRED', message: 'İşlem gerekçesini yazın.' });
  return value.trim();
}

export function money(n: number) {
  if (!Number.isInteger(n) || Math.abs(n) > 2_147_483_647) throw new BadRequestException('Tutar sınırı aşıldı.');
  return n;
}

export interface Tender {
  kind: string;
  amount: number;
  tip: number;
  tendered: number | null;
  change: number;
  bankName: string | null;
  source: string;
  courierShift?: boolean;
}

export const sum = <T>(rows: T[], value: (row: T) => number) => rows.reduce((a, r) => a + value(r), 0);

// Nakit bahşiş doğrudan personele gider. Kart ve mobil bahşişi çekmeceden ödenir.
export function expected(opening: number, movements: { kind: string; amount: number }[], expenses: number,
  payments: Tender[], refunds: { kind: string; amount: number; status: string }[], collections: { method: string | null; amount: number }[]) {
  const flow = sum(movements, r => r.kind === 'IN' ? r.amount : ['OUT', 'DROP'].includes(r.kind) ? -r.amount : 0);
  const cashPayout = sum(payments, p => p.kind === 'CASH' ? 0 : p.tip);
  const byKind = (kind: string) => money(sum(payments.filter(p => p.kind === kind), p =>
    kind === 'CASH' ? (p.tendered ?? p.amount + p.tip) - p.change - p.tip : p.amount + p.tip)
    + sum(collections, c => c.method === kind ? c.amount : 0)
    - sum(refunds, r => r.kind === kind && r.status === 'SUCCESS' ? r.amount : 0));
  return {
    cash: money(opening + flow - expenses - cashPayout + byKind('CASH')), card: byKind('CARD'), mobile: byKind('MOBILE'),
    cashPayout, expenses, flow, collections: sum(collections, c => c.amount),
    courier: sum(payments, p => p.source === 'DELIVERY' && p.courierShift && p.kind === 'CASH' ? p.amount : 0),
    refund: sum(refunds, r => r.status === 'SUCCESS' ? r.amount : 0),
  };
}

/** Sayılan nakit: ya toplam ya da küpür adetleri verilir. Gün sonu ve ara sayım aynı kuralı kullanır. */
export function countedCash(input: Pick<DayEnd, 'cash' | 'denominations'>) {
  const denominations = normalizeDenominations(input.denominations);
  if (!denominations || (input.cash == null) === (input.denominations == null)) throw new BadRequestException('Nakit toplamını veya küpür adetlerini girin.');
  return { cash: money(input.cash ?? denominationTotal(denominations)), denominations };
}

export function declaration(input: DayEnd, system: ReturnType<typeof expected>) {
  const { cash, denominations } = countedCash(input);
  if (input.carryOver > cash) throw new BadRequestException('Bırakılan tutar sayımı aşamaz.');
  const banks = input.banks.map(b => ({ name: b.name.trim(), amount: b.amount }));
  if (banks.some(b => !b.name) || new Set(banks.map(b => b.name.toLocaleLowerCase('tr'))).size !== banks.length)
    throw new BadRequestException('Her banka için tek satır ve bir ad gerekli.');
  const card = money(sum(banks, b => b.amount));
  const diff = { cash: money(cash - system.cash), card: money(card - system.card), mobile: money(input.mobile - system.mobile) };
  const note = Object.values(diff).some(Boolean) ? reason(input.reason) : input.reason?.trim();
  return { cash, banks, card, mobile: input.mobile, denominations, diff, note, totalDiff: money(diff.cash + diff.card + diff.mobile) };
}

export function attention(opened: Date, now: Date, minutes: number) {
  return +now - +opened >= minutes * 60_000;
}

export function treatWarning(today: number, history: number, minimum: number, deviation: number) {
  return today > 0 && today - history >= minimum && (history === 0 || (today - history) * 100 >= history * deviation);
}

export function mean(tickets: { total: number; account: boolean; treat: boolean }[], policy?: { excludeAccountFromAvg: boolean; excludeTreatFromAvg: boolean } | null) {
  const rows = tickets.filter(t => !(policy?.excludeAccountFromAvg && t.account) && !(policy?.excludeTreatFromAvg && t.treat));
  return rows.length ? Math.round(sum(rows, t => t.total) / rows.length) : 0;
}

export function checkEnd(checks: { pending: number; pendingVoid: number; approvals: number; couriers?: number; open: unknown[] }) {
  if (checks.pending || checks.pendingVoid) conflict('PENDING_PAYMENTS', tmsg('Bekleyen ödeme, iade veya cihaz iptalini sonuçlandırın.'));
  if (checks.couriers) conflict('COURIER_CASH_PENDING', tmsg('Nakit taşıyan kuryelerin vardiyalarını kapatın.'));
  if (checks.approvals) conflict('PENDING_APPROVALS', tmsg('Önce bekleyen yönetici onaylarını sonuçlandırın.'));
  if (checks.open.length) conflict('OPEN_TICKETS', tmsg('Önce açık adisyonları kapatın.'));
}
