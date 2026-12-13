/**
 * Kasa bağlantı merkezi (34. aşama) için ekran yardımcıları.
 * API bu ekranda tutarları TL olarak verir (kuruş değil).
 */
import type { PosMappingKind, PosSource } from '../api/types';
import type { Status } from '../components/ui';

const tlFmt = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY', minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "1.234,50 ₺" */
export const fmtTl = (tl: number) => tlFmt.format(tl);

/** Farkı işaretli yazar: "+12,00 ₺", "-3,50 ₺", "0,00 ₺". */
export function fmtSignedTl(tl: number): string {
  if (Math.abs(tl) < 0.005) return fmtTl(0);
  return `${tl > 0 ? '+' : '-'}${fmtTl(Math.abs(tl))}`;
}

export const MAPPING_KINDS: PosMappingKind[] = ['CATEGORY', 'PRODUCT', 'TAX', 'PAYMENT', 'STAFF'];

export const MAPPING_KIND_LABEL: Record<PosMappingKind, string> = {
  CATEGORY: 'Kategori',
  PRODUCT: 'Ürün',
  TAX: 'KDV',
  PAYMENT: 'Ödeme türü',
  STAFF: 'Garson',
};

/** Eşlenmemiş kayıt sayısı (yoksayılanlar sayılmaz). */
export function unmappedTotal(s: Pick<PosSource, 'unmapped'>): number {
  return MAPPING_KINDS.reduce((a, k) => a + (s.unmapped[k] ?? 0), 0);
}

/** Eşlenmemişlerin kısa özeti: "3 garson, 12 ürün". */
export function unmappedText(s: Pick<PosSource, 'unmapped'>): string {
  const parts = MAPPING_KINDS.filter((k) => (s.unmapped[k] ?? 0) > 0).map((k) => `${s.unmapped[k]} ${MAPPING_KIND_LABEL[k].toLocaleLowerCase('tr')}`);
  return parts.join(', ');
}

export interface SourceHealth {
  status: Status;
  label: string;
}

/**
 * Kaynağın tek bakışta durumu. Sıra önemli: durdurulmuş bağlantı uyarı
 * vermez; çekme hatası veri gecikmesinden önce gelir, çünkü nedenidir.
 */
export function sourceHealth(s: Pick<PosSource, 'kind' | 'stale' | 'lastDataAt' | 'sync'> & Partial<Pick<PosSource, 'paused' | 'down'>>): SourceHealth {
  if (s.paused) return { status: 'locked', label: 'Duraklatıldı' };
  if (s.kind === 'PULL' && s.sync) {
    if (s.sync.paused) return { status: 'locked', label: 'Durduruldu' };
    if (s.sync.failures > 0 || (s.sync.lastError && !s.sync.lastOkAt)) return { status: 'critical', label: 'Bağlantı hatası' };
    if (!s.sync.lastAt) return { status: 'info', label: 'İlk çekme bekleniyor' };
  }
  if (!s.lastDataAt) return { status: s.down ? 'critical' : 'info', label: s.down ? 'Koptu' : 'Henüz veri yok' };
  if (s.down) return { status: 'critical', label: 'Koptu' };
  if (s.stale) return { status: 'behind', label: 'Veri gecikiyor' };
  return { status: 'ahead', label: 'Güncel' };
}

/** Son 24 saatin kısa özeti: "12 kabul, 1 ret". Hiç olay yoksa boş. */
export function countersText(c: { accepted: number; rejected: number; dryRun: number } | null | undefined): string {
  if (!c) return '';
  const parts: string[] = [];
  if (c.accepted) parts.push(`${c.accepted.toLocaleString('tr-TR')} kabul`);
  if (c.rejected) parts.push(`${c.rejected.toLocaleString('tr-TR')} ret`);
  if (c.dryRun) parts.push(`${c.dryRun.toLocaleString('tr-TR')} deneme`);
  return parts.join(', ');
}

/** "12 dk önce", "3 sa önce", "2 gün önce". */
export function ago(iso: string | null, now = new Date()): string {
  if (!iso) return 'hiç';
  const min = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 60_000));
  if (min < 1) return 'az önce';
  if (min < 60) return `${min} dk önce`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h} sa önce`;
  return `${Math.round(h / 24)} gün önce`;
}

/** Dakikayı okunur süreye çevirir: 90 → "1,5 saat", 1440 → "1 gün". */
export function minutesText(min: number): string {
  if (min < 60) return `${min} dakika`;
  if (min < 1440) {
    const h = min / 60;
    return `${Number.isInteger(h) ? h : h.toLocaleString('tr-TR', { maximumFractionDigits: 1 })} saat`;
  }
  const d = min / 1440;
  return `${Number.isInteger(d) ? d : d.toLocaleString('tr-TR', { maximumFractionDigits: 1 })} gün`;
}

/** Tarih aralığı için gün anahtarları (yerel saat). */
export function lastDays(n: number, now = new Date()): { from: string; to: string } {
  const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const from = new Date(now);
  from.setDate(from.getDate() - (n - 1));
  return { from: key(from), to: key(now) };
}

/** "12,5" ya da "12.5" → 12.5; boş ya da geçersizse null. */
export function parseTl(text: string): number | null {
  const t = text.trim().replace(/\s|₺|TL/gi, '');
  if (!t) return null;
  // "1.234,56" → 1234.56; "1234.56" → 1234.56
  const normalized = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
  if (!/^-?\d+(\.\d{1,2})?$/.test(normalized)) return null;
  return Number(normalized);
}
