/**
 * Telefonda yönetici ekranları (53. aşama): durum adları, "Dikkat
 * isteyenler" cümleleri, onay sekmeleri ve yardımcı hesaplar (saf mantık).
 * Cümleler web panelindekiyle aynıdır (apps/web/src/lib/attention.ts).
 */
import type { ApprovalItem, ApprovalTab, AttentionItem, LiveState } from '../api/types';
import { fmtDateTime, fmtDay, fmtDuration, fmtMoney, timeOf } from './format';

export const LIVE_STATE: Record<LiveState, { label: string; tone: 'danger' | 'warning' | 'success' | 'muted' | 'info' }> = {
  NOT_ARRIVED: { label: 'Gelmedi', tone: 'danger' },
  ABSENT: { label: 'Gelmedi (vardiya bitti)', tone: 'danger' },
  ON_BREAK: { label: 'Molada', tone: 'warning' },
  WORKING: { label: 'Çalışıyor', tone: 'success' },
  UPCOMING: { label: 'Vardiyası başlamadı', tone: 'muted' },
  PLANNED: { label: 'Planlı', tone: 'muted' },
  DONE: { label: 'Çıktı', tone: 'muted' },
  ON_LEAVE: { label: 'İzinli', tone: 'info' },
};

/** Canlı durumda süzgeçler. */
export type LiveFilter = 'ALL' | 'INSIDE' | 'LATE' | 'MISSING';

export function liveFilter<R extends { state: LiveState; lateMinutes: number }>(rows: R[], f: LiveFilter): R[] {
  if (f === 'INSIDE') return rows.filter((r) => r.state === 'WORKING' || r.state === 'ON_BREAK');
  if (f === 'LATE') return rows.filter((r) => r.lateMinutes > 0);
  if (f === 'MISSING') return rows.filter((r) => r.state === 'NOT_ARRIVED' || r.state === 'ABSENT');
  return rows;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

function whenOf(iso: string, now: Date): string {
  const d = new Date(iso);
  return d.toDateString() === now.toDateString() ? timeOf(d) : fmtDateTime(d);
}

/** "Dikkat isteyenler" satırının cümlesi. */
export function attentionText(item: AttentionItem, now = new Date()): string {
  const d = item.data;
  switch (item.kind) {
    case 'COUNT_DIFF': {
      const diff = num(d.cashDifference);
      const amount = fmtMoney(Math.round(Math.abs(diff) * 100));
      const who = str(d.countedBy);
      const what = diff < 0 ? `Kasa sayımında ${amount} açık var` : `Kasa sayımında ${amount} fazla var`;
      return who ? `${what}, sayan ${who}` : what;
    }
    case 'SALES_BEHIND': {
      const net = num(d.net);
      const expected = num(d.expected);
      if (expected > 0) return `Ciro bu saatte beklenenin %${Math.round(((expected - net) / expected) * 100)} gerisinde: ${fmtMoney(net)}, beklenen ${fmtMoney(expected)}`;
      return `Ciro bugünün hedefinin gerisinde: ${fmtMoney(net)}`;
    }
    case 'NO_SALES': {
      const last = str(d.lastSaleAt);
      return last ? `Kasadan satış gelmiyor, son satış ${whenOf(last, now)}` : 'Kasadan bugün hiç satış gelmedi';
    }
    case 'OPEN_SHIFT': {
      const count = num(d.count);
      const first = str(d.firstStartsAt);
      const applicants = num(d.applicants);
      const head = `${count} açık vardiya kimseye verilmedi`;
      const start = first ? `, ilki ${fmtDay(first)} ${timeOf(first)}` : '';
      return `${head}${start}${applicants > 0 ? `; ${applicants} başvuru var` : ''}`;
    }
    case 'MISSING_CLOCK_OUT': {
      const name = str(d.personName) ?? 'Bir kişi';
      const since = str(d.clockInAt);
      if (!since) return `${name} çıkış yapmadı`;
      const minutes = Math.round((now.getTime() - new Date(since).getTime()) / 60_000);
      return `${name} çıkış yapmadı; ${whenOf(since, now)} girişinden beri ${fmtDuration(minutes)} içeride görünüyor`;
    }
    case 'BREAK_OVER':
      return `${str(d.personName) ?? 'Bir kişi'} molada, ${num(d.limitMinutes)} dakikalık sınırı ${num(d.overMinutes)} dakika aştı`;
    case 'SHIFT_REQUESTS':
      return `${num(d.count)} vardiya talebi onay bekliyor`;
    case 'LEAVE_REQUESTS': {
      const count = num(d.count);
      const name = str(d.personName);
      return count === 1 && name ? `${name} izin istedi` : `${count} izin isteği onay bekliyor`;
    }
    default:
      return 'Kontrol edilmesi gereken bir kayıt var';
  }
}

/** Dikkat satırına dokununca telefonda açılacak ekran (karşılığı yoksa null: panelde). */
export function attentionRoute(item: AttentionItem): string | null {
  switch (item.kind) {
    case 'SALES_BEHIND':
    case 'NO_SALES':
      return item.branchId ? `/satis?sube=${encodeURIComponent(item.branchId)}` : '/satis';
    case 'OPEN_SHIFT':
      return '/onaylar?sekme=open-shifts';
    case 'MISSING_CLOCK_OUT':
      return '/duzeltme';
    case 'BREAK_OVER':
      return '/durum';
    case 'SHIFT_REQUESTS':
      return '/onaylar?sekme=shift-requests';
    case 'LEAVE_REQUESTS':
      return '/onaylar?sekme=leaves';
    default:
      return null;
  }
}

export const APPROVAL_TAB_ORDER: ApprovalTab[] = ['leaves', 'shift-requests', 'open-shifts', 'overtime', 'corrections', 'operational'];

export function isApprovalTab(v: string | undefined): v is ApprovalTab {
  return !!v && (APPROVAL_TAB_ORDER as string[]).includes(v);
}

/** Onay satırının zaman bilgisi: saat aralığı ya da gün aralığı. */
export function approvalWhen(item: Pick<ApprovalItem, 'startsAt' | 'endsAt' | 'date' | 'endDate'>): string | null {
  if (item.startsAt && item.endsAt) {
    const sameDay = new Date(item.startsAt).toDateString() === new Date(item.endsAt).toDateString();
    return sameDay ? `${fmtDay(item.startsAt)} ${timeOf(item.startsAt)}–${timeOf(item.endsAt)}` : `${fmtDateTime(item.startsAt)} – ${fmtDateTime(item.endsAt)}`;
  }
  if (item.startsAt) return fmtDateTime(item.startsAt);
  if (item.date) {
    const [y, m, d] = item.date.split('-').map(Number);
    const start = fmtDay(new Date(y, m - 1, d));
    if (!item.endDate || item.endDate === item.date) return start;
    const [y2, m2, d2] = item.endDate.split('-').map(Number);
    return `${start} – ${fmtDay(new Date(y2, m2 - 1, d2))}`;
  }
  return null;
}

/** Ret gerekçesi: en az 3 karakter (boş ret, personele neden söylemez). */
export const MIN_REASON = 3;

export function reasonError(text: string): string | null {
  return text.trim().length >= MIN_REASON ? null : `Gerekçe en az ${MIN_REASON} karakter olmalı.`;
}

/** "SS:DD" geçerli mi. */
export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Telefonla aramak için numaradaki boşluk ve işaretler atılır ("+" kalır). */
export function telUrl(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, '')}`;
}

/** Profil fotoğrafının adresi; yüklenme zamanı eklenir ki yeni fotoğraf önbellekten gelmesin. */
export function avatarPath(membershipId: string, updatedAt: string | null | undefined): string | null {
  if (!updatedAt) return null;
  return `/members/${encodeURIComponent(membershipId)}/avatar?v=${encodeURIComponent(updatedAt)}`;
}

/** Ad soyadın baş harfleri (fotoğraf yoksa). */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? '';
  const last = parts.length > 1 ? parts[parts.length - 1][0] : '';
  return `${first}${last}`.toLocaleUpperCase('tr');
}

/** Kişinin kendi profil fotoğrafının adresi (hesap seçmeden). */
export function myAvatarPath(updatedAt: string | null | undefined): string | null {
  return updatedAt ? `/me/avatar?v=${encodeURIComponent(updatedAt)}` : null;
}
