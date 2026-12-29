/**
 * Anasayfa kartları: stok nabzı (tüketim kırılımı ve maliyet kapsaması),
 * izinler ve doğum günleri, son muhasebe kayıtları. Tipler burada (pano.ts
 * ve ortak api/types.ts dosyalarıyla çakışmasın).
 */
import type { SalesCurrency } from '../api/types';
import { type PanoFilter, qs } from './pano';
import { useAccountQuery } from './queries';
import { dateFormat, t, tx } from '../i18n';

export type PulseKind = 'sale' | 'waste' | 'treat' | 'staff';

export interface PulseLine {
  kind: PulseKind;
  label: string;
  quantity: number;
  /** Liste fiyatıyla değer (kuruş); stok kartında liste fiyatı yoksa null. */
  value: number | null;
  /** Satışta ciroya giren tutar (kuruş). */
  revenue: number | null;
  /** Maliyeti bilinen kalemlerin reçeteli maliyeti (kuruş); stok kapalıysa null. */
  cost: number | null;
  items: number;
  knownItems: number;
  unknown: string[];
}

export interface StockPulse extends SalesCurrency {
  period: { from: string; to: string; label: string; includesToday: boolean };
  asOf: string;
  costAvailable: boolean;
  salesAllowed: boolean;
  branchCount: number;
  lines: PulseLine[];
  coverage: { items: number; known: number } | null;
}

export interface HomeLeave {
  id: string;
  membershipId: string;
  personName: string;
  type: string;
  typeLabel: string;
  startDate: string;
  endDate: string;
  startTime: string | null;
  endTime: string | null;
  onLeaveToday: boolean;
  /** Bekleyen talebe bu kişi karar verebilir mi (kendi talebine yalnız hesap sahibi). */
  canDecide?: boolean;
}

export interface HomePeople {
  today: string;
  leaves: {
    weekFrom: string;
    weekTo: string;
    approvedCount: number;
    onLeaveToday: number;
    approved: HomeLeave[];
    pendingCount: number;
    pending: HomeLeave[];
  } | null;
  birthdays: {
    from: string;
    to: string;
    items: { membershipId: string; personName: string; date: string; monthDay: string; inDays: number; canCelebrate?: boolean; celebrated?: boolean }[];
  } | null;
}

export interface RecentEntry {
  id: string;
  source: 'INVOICE' | 'EXPENSE';
  kind: string;
  kindLabel: string;
  title: string;
  documentNo: string | null;
  date: string;
  amount: number;
  direction: 'in' | 'out' | 'none';
  status: string | null;
  statusLabel: string | null;
  branchName: string;
  createdByName: string;
  createdAt: string;
}

export interface RecentEntries {
  items: RecentEntry[];
  /** Süzülebilen türler; alan yoksa sunucu eskidir, sekme gösterilmez. */
  kinds?: string[];
  canInvoices: boolean;
  canExpenses: boolean;
}

const periodQs = (f: PanoFilter) => qs({ preset: f.preset, from: f.preset === 'custom' ? f.from : undefined, to: f.preset === 'custom' ? f.to : undefined, branchId: f.branchId });

export const useStockPulse = (f: PanoFilter, enabled = true) =>
  useAccountQuery<StockPulse>('pano-stock-pulse', `/overview/stock-pulse${periodQs(f)}`, enabled, [f.preset, f.from, f.to, f.branchId]);
export const useHomePeople = (branchId?: string, enabled = true) => useAccountQuery<HomePeople>('pano-people', `/overview/people${qs({ branchId })}`, enabled, [branchId]);
export const useRecentEntries = (branchId?: string, kind?: string, enabled = true) =>
  useAccountQuery<RecentEntries>('pano-recent-entries', `/overview/recent-entries${qs({ branchId, kind })}`, enabled, [branchId, kind]);

/** Pano sorgularının adları: tazelik rozeti bunları birlikte tazeler. */
export const PANO_QUERY_NAMES = ['pano-period', 'pano-freshness', 'pano-stock-pulse', 'pano-people', 'pano-recent-entries', 'stock-overview', 'activity', 'sales-report'];

/** Kapsama notu: "12/15 kalemin maliyeti biliniyor". */
export const coverageText = (c: { items: number; known: number }) => `${c.known}/${c.items} kalemin maliyeti biliniyor`;

/** Satırın ilgili rapora bağlantısı (aynı dönem ve şube). */
export function pulseHref(kind: PulseKind, r: { from: string; to: string; branchId?: string }): string {
  const p = new URLSearchParams();
  if (kind === 'waste') {
    p.set('bas', r.from);
    p.set('bit', r.to);
    if (r.branchId) p.set('sube', r.branchId);
    return `/panel/stok/zayi?${p}`;
  }
  if (kind === 'staff') {
    p.set('sekme', 'personel');
    p.set('bas', r.from);
    p.set('bit', r.to);
    if (r.branchId) p.set('sube', r.branchId);
    return `/panel/satis-ekrani/odeme-raporlari?${p}`;
  }
  p.set('from', r.from);
  p.set('to', r.to);
  if (r.branchId) p.set('branchId', r.branchId);
  return `/panel/satis-raporlari/${kind === 'treat' ? 'treats' : 'sell-counts'}?${p}`;
}

/** Doğum günü yazısı: "Bugün", "Yarın" ya da "24 Aralık" (yıl yok). */
export function birthdayText(b: { monthDay: string; inDays: number }): string {
  if (b.inDays === 0) return t('Bugün');
  if (b.inDays === 1) return t('Yarın');
  const [m, d] = b.monthDay.split('-').map(Number);
  return `${d} ${t(MONTHS[m - 1] ?? '')}`;
}

const MONTHS = [tx('Ocak'), tx('Şubat'), tx('Mart'), tx('Nisan'), tx('Mayıs'), tx('Haziran'), tx('Temmuz'), tx('Ağustos'), tx('Eylül'), tx('Ekim'), tx('Kasım'), tx('Aralık')];

/** "ss:dd" (yerel saat). */
export const clockOf = (at: number | string | Date) => dateFormat({ hour: '2-digit', minute: '2-digit' }).format(new Date(at));
