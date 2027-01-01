/**
 * Üstünlük turu (menü): panelin yeni salt-okur görünümleri için tipler ve
 * saf yardımcılar (ön izleme kanalı, şube fiyat matrisi, versiyon ulaşma
 * durumu, seçenek satışları, tükendi açılış saati, Excel şube sütunları).
 */
import type { SaleCategory, SaleItem } from './pos';
import { currentLocale, t, tx, signMark } from '../i18n';
import { searchKey } from './searchKey';

export type PreviewChannel = 'TAKEAWAY' | 'DINE_IN' | 'DELIVERY' | 'QR_ORDER';
export const PREVIEW_CHANNELS: { value: PreviewChannel; label: string }[] = [
  { value: 'TAKEAWAY', label: tx('Kasa (gel-al)') },
  { value: 'DINE_IN', label: tx('Masa') },
  { value: 'DELIVERY', label: tx('Paket servis') },
  { value: 'QR_ORDER', label: tx('QR sipariş') },
];

/** M1: sunucunun kasaya gönderdiği paket (ön izleme ucu). */
export interface PreviewPackage {
  channel: PreviewChannel;
  soldOutCount: number;
  categories: SaleCategory[];
  items: SaleItem[];
}

/** M7/M23: ürün × şube hücresi. */
export interface MatrixCell {
  branchId: string;
  price: number;
  override: boolean;
  available: boolean;
  soldOut: boolean;
  reopenAt: string | null;
  deviationBp: number | null;
  /** Şubeye bağlı fiyat listesindeki fiyat; doluysa kasada `price` yerine bu geçer. */
  listPrice?: number | null;
}
export interface MatrixItem {
  id: string;
  name: string;
  code: string | null;
  categoryId: string | null;
  active: boolean;
  price: number;
  cells: MatrixCell[];
  spread: number;
  spreadBp: number;
  closedIn: number;
  soldOutIn: number;
  overrides: number;
  /** Salon bölümünün ayrı fiyatı; satırı olmayan bölümde şubenin fiyatı geçer. */
  areaPrices?: { areaId: string; price: number }[];
}
export interface MatrixArea {
  id: string;
  name: string;
  branchId: string;
  listId: string;
  /** Dövizle yazılan liste; bu tabloda salt okunur. */
  currency?: string;
  revenueCenter: { id: string; name: string } | null;
}
export interface BranchMatrix {
  branches: { id: string; name: string }[];
  items: MatrixItem[];
  /** Kendi fiyat listesi olan bölümler; alan yoksa sunucu eskidir, tablo salt okunurdur. */
  areas?: MatrixArea[];
  lists?: { id: string; name: string; currency?: string; branchIds: string[] }[];
}

/** Bu sapmanın üstü vurgulanır (on binde; 1000 = %10). */
export const DEVIATION_ALERT_BP = 1000;

export type MatrixFilter = 'all' | 'differs' | 'closed' | 'alert' | 'area';
export const MATRIX_FILTERS: { value: MatrixFilter; label: string }[] = [
  { value: 'differs', label: tx('Şubelerde farklı') },
  { value: 'alert', label: tx('%10 üstü sapma') }, // DEVIATION_ALERT_BP = 1000
  { value: 'closed', label: tx('Bir şubede kapalı/tükendi') },
  { value: 'area', label: tx('Bölümde ayrı fiyatı olan') },
  { value: 'all', label: tx('Tümü') },
];

export function filterMatrix(items: MatrixItem[], filter: MatrixFilter, query = ''): MatrixItem[] {
  const q = searchKey(query);
  return items
    .filter((i) => !q || searchKey(i.name).includes(q) || searchKey(i.code ?? '').includes(q))
    .filter((i) => {
      if (filter === 'differs') return i.spread > 0 || i.closedIn > 0;
      if (filter === 'alert') return i.cells.some((c) => c.available && Math.abs(c.deviationBp ?? 0) >= DEVIATION_ALERT_BP);
      if (filter === 'area') return !!i.areaPrices?.length;
      if (filter === 'closed') return i.closedIn > 0 || i.soldOutIn > 0;
      return true;
    })
    .sort((a, b) => (filter === 'all' ? 0 : b.spreadBp - a.spreadBp));
}

/** "+%20,0" / "−%10,0"; sapma yoksa boş. */
export function deviationText(bp: number | null): string {
  if (!bp) return '';
  const pct = (Math.abs(bp) / 100).toLocaleString(currentLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return `${signMark(bp > 0 ? '+' : '−')}%${pct}`;
}

/** Hücrenin kısa durumu (ekran okuyucu ve kart görünümü için). */
export function cellText(c: MatrixCell): string {
  if (!c.available) return t('satışa kapalı');
  if (c.soldOut) return t('tükendi');
  return c.override ? t('şubeye özel fiyat') : t('merkez fiyatı');
}

/** M15: kasanın versiyona göre durumu. */
export type ReachState = 'REACHED' | 'WAITING' | 'OFFLINE';
export interface VersionReach {
  version: { id: string; status: string; publishedAt: string | null; effectiveAt: string | null };
  published: boolean;
  reached: number;
  total: number;
  branches: { id: string; name: string; reached: number; total: number; terminals: { id: string; name: string; catalogFetchedAt: string | null; state: ReachState }[] }[];
  relabel: { items: number; branchIds: (string | null)[] };
}
export const REACH_LABEL: Record<ReachState, string> = { REACHED: tx('Ulaştı'), WAITING: tx('Bekliyor'), OFFLINE: tx('Kasa çevrimdışı olabilir') };

/** M16: seçenek satışları. */
export interface OptionSales {
  days: number;
  options: { optionId: string; quantity: number; revenue: number; tickets: number }[];
}
export const OPTION_SALES_DAYS = [7, 30, 90] as const;

/** Grup içinde seçeneğin adet payı (yüzde, bir ondalık). */
export function shareOf(quantity: number, total: number): number {
  return total > 0 ? Math.round((quantity / total) * 1000) / 10 : 0;
}

/** M20: tükendi açılış seçimi. */
export type ReopenChoice = 'none' | 'today' | 'tomorrow';
/** "Elle açarım": yalnız var olan zaman kaldırılırken null gönderilir; yoksa alan hiç gönderilmez. */
export function reopenBody(choice: ReopenChoice, time: string, hadReopen = false): { reopenTime?: string | null; reopenTomorrow?: boolean } {
  if (choice === 'none') return hadReopen ? { reopenTime: null } : {};
  return { reopenTime: time, reopenTomorrow: choice === 'tomorrow' };
}

/** Açılış anını şube saatiyle "bugün 18:00" / "yarın 06:00" / tarih biçiminde yazar. */
export function reopenText(at: string, timeZone: string, now = new Date()): string {
  const day = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  const time = new Intl.DateTimeFormat(currentLocale(), { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(at));
  const target = day(new Date(at));
  if (target === day(now)) return t('bugün {time}', { time });
  if (target === day(new Date(now.getTime() + 86_400_000))) return t('yarın {time}', { time });
  return new Intl.DateTimeFormat(currentLocale(), { timeZone, day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(at));
}

/** M6: dışa aktarılan dosyanın şube sütunları ("<Şube> fiyatı (TL)", "<Şube> satışta"). */
export interface BranchColumns {
  branchId: string;
  name: string;
  price?: number;
  available?: number;
}

export function mapBranchHeaders(headers: (string | number | null)[], branches: { id: string; name: string }[]): BranchColumns[] {
  const text = headers.map((h) => (h === null ? '' : String(h).trim()));
  const out: BranchColumns[] = [];
  for (const b of branches) {
    const price = text.indexOf(t('{name} fiyatı (TL)', { name: b.name }));
    const available = text.indexOf(t('{name} satışta', { name: b.name }));
    if (price < 0 && available < 0) continue;
    out.push({ branchId: b.id, name: b.name, ...(price >= 0 ? { price } : {}), ...(available >= 0 ? { available } : {}) });
  }
  return out;
}

/** Satırın şube hücreleri; boş fiyat hücresi null (şubeye özel fiyat kalkar), boş durum hücresi gönderilmez. */
export function branchCells(row: (string | number | null)[], cols: BranchColumns[]) {
  return cols.map((c) => {
    const cell: { branchId: string; price?: string | number | null; available?: string } = { branchId: c.branchId };
    if (c.price !== undefined) {
      const v = row[c.price];
      cell.price = v === null || v === undefined || String(v).trim() === '' ? null : typeof v === 'number' ? v : String(v).trim();
    }
    if (c.available !== undefined) {
      const v = row[c.available];
      if (v !== null && v !== undefined && String(v).trim() !== '') cell.available = String(v).trim();
    }
    return cell;
  });
}

/** Ön izleme satırındaki şube değişikliği: "Kadıköy: 90,00 → 95,00 · satışa kapanır". */
export function branchChangeText(b: { branchName: string; oldPrice: number | null; newPrice: number | null; oldAvailable: boolean; newAvailable: boolean }): string {
  const tl = (k: number | null) => (k === null ? t('merkez fiyatı') : (k / 100).toLocaleString(currentLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const parts: string[] = [];
  if (b.oldPrice !== b.newPrice) parts.push(`${tl(b.oldPrice)} → ${tl(b.newPrice)}`);
  if (b.oldAvailable !== b.newAvailable) parts.push(b.newAvailable ? t('satışa açılır') : t('satışa kapanır'));
  return `${b.branchName}: ${parts.join(' · ') || t('değişmez')}`;
}
