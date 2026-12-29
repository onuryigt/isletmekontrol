import { tx } from '../../i18n';
import { fmtRecordedMoney, recordedCurrency } from '../../lib/format';
import type { ApprovalAction } from '../../lib/posTicketOps';
import { type SharedText, turkishText } from './terminalLanguage';

export const actions: Record<ApprovalAction, string> = {
  TREAT: tx('İkram'), DISCOUNT: tx('İndirim'), WASTE: tx('Zayi'), LINE_VOID: tx('Kalem iptali'), TICKET_CANCEL: tx('Adisyon iptali'),
  PRICE_DROP: tx('Fiyat düşürme'), PRICE_INCREASE: tx('Fiyat artırma'), PAYMENT_DELETE: tx('Ödeme silme'), PAYMENT_EDIT: tx('Ödeme düzeltme'), REOPEN: tx('Yeniden açma'), REFUND: tx('İade'), MERGE: tx('Birleştirme'), MOVE_LINES: tx('Ürün taşıma'), MOVE_TABLE: tx('Masa taşıma'),
};
export const states: Record<string, string> = {
  PENDING: tx('Bekliyor'), APPROVED: tx('Onaylandı'), REJECTED: tx('Reddedildi'), WITHDRAWN: tx('Geri çekildi'), CANCELED: tx('İptal edildi'),
  EXPIRED: tx('Süresi doldu'), APPLIED: tx('Uygulandı'), FAILED: tx('Uygulanamadı'), WAITING_POS: tx("POS'tan iptal bekleniyor"),
};
export const failures: Record<string, string> = {
  targets_changed: tx('Adisyon değişti'), receipt_closed: tx('Adisyon kapandı'), receipt_locked: tx('Adisyon kilitli'), apply_error: tx('İşlem tamamlanamadı'),
  not_approver: tx('Yetki yok'), already_decided: tx('Karar verildi'), paid_amount_exceeded: tx('Ödenen tutar aşılıyor'), note_required: tx('Not gerekli'),
  price_change_failed: tx('Fiyat değişmedi'), payment_removal_failed: tx('Ödeme silinemedi'), refund_device_failed: tx('İade kaydedildi. Cihaz iadesi başarısız, ödemeyi kontrol edin.'), expired: tx('Süre doldu'),
};
export const channels: Record<string, string> = { APP: tx('Yönetici uygulaması'), PANEL: tx('İşletme paneli'), VENUE_PANEL: tx('Şube paneli'), SMS_LINK: tx('SMS'), POS_PIN: tx('Yerinde PIN'), TERMINAL: tx('Terminal') };

interface Daily { count: number; amount: number; currency?: string }
export interface RequestRow {
  hidden?: boolean;
  id: string; ticketId: string; action: ApprovalAction; summary: string; amount: number; expiresAt: string; decision: string;
  result?: string; failureCode?: string; branchId?: string; createdAt?: string; requesterName?: string; requesterId?: string;
  local?: boolean; scheduled?: boolean;
  own?: boolean; canDecide?: boolean; decidedAt?: string; decidedName?: string; decidedVia?: string; decisionNote?: string;
  smsAt?: string; smsSentAt?: string;
  /** u-pano: sunucu saatiyle bekleme süresi (sn) ve uzun bekleme işareti; yalnız açık talepte. */
  waitedSeconds?: number | null; longWait?: boolean;
  snapshot?: {
    currency?: string | null;
    number: number; branchName: string; tableName?: string; terminalName: string; version: number; total: number; discountTotal: number;
    reason?: string; note?: string; unitPrice?: number; discountType?: string; discountValue?: number; suspicious: boolean;
    targetNumber?: number; targetVersion?: number; targetTable?: string; targetTotal?: number;
    paid?: number; pending?: number; refunded?: number; refundable?: number; restock?: boolean;
    voids: Daily; treats: Daily; payments: { id: string; name: string; kind?: string; amount: number; status?: string; refunded?: number; requestedRefund?: number; selected?: boolean; device?: boolean }[];
    lines: { id: string; name: string; quantity: number; unitPrice: number; selected: boolean; requestedQuantity?: number; refundedQuantity?: number }[];
  };
}
export interface RequesterSummary {
  requesterId: string; name: string; total: number; approved: number; rejected: number; expired: number; pending: number; amount: number;
  /** Onaylanan / (onaylanan + reddedilen), yüzde; karar yoksa null. */
  approvalRate: number | null;
}
export interface RequestList {
  rows: RequestRow[];
  /** Talep edene göre özet (eski sunucularda yok). */
  requesters?: RequesterSummary[];
  branches: { id: string; name: string; manage?: boolean; requesters?: RequesterSummary[] }[];
}
export type Decide = (id: string, decision: string, note: string) => Promise<void>;
export const dailyText = (value: Daily, t: SharedText = turkishText) => t('{n} işlem', { n: value.count }) +
  (recordedCurrency(value.currency) ? ' · ' + fmtRecordedMoney(value.amount, value.currency) : '');

export function waitingForVoid(r: RequestRow) {
  const payments = r.snapshot?.payments;
  return r.action === 'PAYMENT_DELETE' && r.decision === 'APPROVED' && !r.result &&
    (!payments?.length || payments.some(p => p.selected && p.device));
}

export function metrics(rows: RequestRow[]) {
  const times = rows.flatMap(r => r.decidedAt && r.createdAt && ['APPROVED', 'REJECTED'].includes(r.decision) ?
    [(Date.parse(r.decidedAt) - Date.parse(r.createdAt)) / 1000] : []).sort((a, b) => a - b);
  const n = times.length;
  return {
    seconds: n ? Math.round((times[Math.floor(n / 2)] + times[Math.floor((n - 1) / 2)]) / 2) : null,
    expired: rows.length ? Math.round(100 * rows.filter(r => r.decision === 'EXPIRED').length / rows.length) : 0,
  };
}

export function pushHandler(accountId: string, show: (id: string) => void) {
  const seen = new Map<string, number>();
  return (data: { kind?: string; id?: string; accountId?: string }, now = Date.now()) => {
    if (data?.kind !== 'POS_APPROVAL' || !data.id || data.accountId !== accountId) return;
    if (now - (seen.get(data.id) ?? -Infinity) < 3000) return;
    seen.set(data.id, now);
    show(data.id);
  };
}

/** Ay sonu taşmasını önler. Aralık bugünü içerir. */
export function recentMonths(today: string, months: number) {
  const [year, month, day] = today.split('-').map(Number);
  const last = new Date(Date.UTC(year, month - months, 0)).getUTCDate();
  const first = new Date(Date.UTC(year, month - months - 1, Math.min(day, last) + 1));
  return { from: first.toISOString().slice(0, 10), to: today };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Sunucu süzgeci: İstanbul gününün başı ve sonu; talep eden yalnız kimlikse gönderilir. */
export function approvalQuery(range: { from: string; to: string }, requester?: string): string {
  const q = new URLSearchParams({ from: `${range.from}T00:00:00+03:00`, to: `${range.to}T23:59:59.999+03:00` });
  if (requester && UUID.test(requester)) q.set('requester', requester);
  return '?' + q.toString();
}

/** u-pano: tarih sırası; süresi dolmuş bekleyen talepler her iki sırada da açık olanların arkasında. */
export function sortRequests(rows: RequestRow[], ascending: boolean, now: number): RequestRow[] {
  const closed = (r: RequestRow) => r.decision !== 'PENDING' || Date.parse(r.expiresAt) <= now;
  return rows.sort((a, b) => Number(closed(a)) - Number(closed(b)) ||
    (Date.parse(a.createdAt!) - Date.parse(b.createdAt!)) * (ascending ? 1 : -1));
}

/** u-pano: "4 dk bekliyor" / "45 sn bekliyor"; sunucunun ölçtüğü süreye ekrandaki geçen süre eklenir. */
export function waitText(waitedSeconds: number, elapsedMs = 0, t: SharedText = turkishText): string {
  const s = Math.max(0, Math.floor(waitedSeconds + elapsedMs / 1000));
  if (s < 60) return t('{s} sn bekliyor', { s });
  const m = Math.floor(s / 60);
  return m < 60 ? t('{m} dk bekliyor', { m }) : t('{h} sa {m} dk bekliyor', { h: Math.floor(m / 60), m: m % 60 });
}
