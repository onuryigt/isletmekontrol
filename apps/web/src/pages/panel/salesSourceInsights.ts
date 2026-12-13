/** Satış kaynakları için saf hesaplar (derinlik turu): kaynak sağlığı, eksik anahtarlar, özet. */
import type { Branch, SalesSource } from '../../api/types';
import type { Status } from '../../components/ui';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Dosyayla beslenen kaynak bu kadar gün dosyasız kalırsa uyarılır, iki katında kritik sayılır. */
export const FILE_STALE_DAYS = 3;
/** Kasanın kendisi gönderdiği kaynakta bu kadar saat sessizlik uyarı, üç katı kritik. */
export const API_STALE_HOURS = 24;

/** "az önce", "3 saat önce", "dün", "5 gün önce". */
export function sinceText(iso: string, now: Date): string {
  const ms = Math.max(0, now.getTime() - new Date(iso).getTime());
  if (ms < HOUR) return 'az önce';
  if (ms < DAY) return `${Math.floor(ms / HOUR)} saat önce`;
  const days = Math.floor(ms / DAY);
  return days === 1 ? 'dün' : `${days} gün önce`;
}

/** Kaynağa en son ne zaman veri geldiği; PULL kaynakları kasa merkezinden izlenir. */
export function lastActivity(s: Pick<SalesSource, 'kind' | 'lastImport' | 'apiKeys'>): string | null {
  if (s.kind === 'FILE') return s.lastImport?.createdAt ?? null;
  if (s.kind === 'API') {
    const used = s.apiKeys.map((k) => k.lastUsedAt).filter((d): d is string => !!d);
    return used.length ? used.reduce((a, b) => (a > b ? a : b)) : null;
  }
  return null;
}

export interface SourceHealth {
  status: Status;
  label: string;
  /** Günlerce veri gelmeyen kaynak: özette sayılır. */
  stale: boolean;
}

export function sourceHealth(s: Pick<SalesSource, 'kind' | 'lastImport' | 'apiKeys'>, now: Date): SourceHealth {
  if (s.kind === 'PULL') return { status: 'info', label: 'Kasa merkezinden izleniyor', stale: false };
  if (s.kind === 'POS') return { status: 'info', label: 'Satış ekranından geliyor', stale: false };
  const last = lastActivity(s);
  if (s.kind === 'API' && s.apiKeys.length === 0) return { status: 'info', label: 'Anahtar bekleniyor', stale: false };
  if (!last) return { status: 'info', label: s.kind === 'FILE' ? 'İlk dosya bekleniyor' : 'İlk satış bekleniyor', stale: false };
  const ms = Math.max(0, now.getTime() - new Date(last).getTime());
  if (s.kind === 'FILE') {
    const days = Math.floor(ms / DAY);
    if (days < FILE_STALE_DAYS) return { status: 'ahead', label: 'Güncel', stale: false };
    return { status: days >= FILE_STALE_DAYS * 2 ? 'critical' : 'behind', label: `${days} gündür dosya yok`, stale: true };
  }
  const hours = Math.floor(ms / HOUR);
  if (hours < API_STALE_HOURS) return { status: 'ahead', label: 'Satışlar geliyor', stale: false };
  const days = Math.floor(ms / DAY);
  return { status: hours >= API_STALE_HOURS * 3 ? 'critical' : 'behind', label: `${days} gündür satış gelmiyor`, stale: true };
}

/** Kasanın gönderdiği kaynakta anahtarı olmayan açık şubeler. */
export function branchesWithoutKey(s: Pick<SalesSource, 'kind' | 'businessId' | 'apiKeys'>, branches: Pick<Branch, 'id' | 'name' | 'businessId' | 'archivedAt'>[]): string[] {
  if (s.kind !== 'API') return [];
  const keyed = new Set(s.apiKeys.map((k) => k.branchId));
  return branches.filter((b) => b.businessId === s.businessId && !b.archivedAt && !keyed.has(b.id)).map((b) => b.name);
}

/** Hiç kullanılmamış ve 3 günden eski anahtarlar: kasaya verilmemiş olabilir. */
export function idleKeys(s: Pick<SalesSource, 'apiKeys'>, now: Date): string[] {
  return s.apiKeys.filter((k) => !k.lastUsedAt && now.getTime() - new Date(k.createdAt).getTime() >= 3 * DAY).map((k) => k.name);
}

/** "3 kaynak · 12.430 satış · 1 kaynakta veri gecikiyor". */
export function sourcesSummary(sources: SalesSource[], now: Date): string {
  const sales = sources.reduce((a, s) => a + s.salesCount, 0);
  const health = sources.map((s) => sourceHealth(s, now));
  const stale = health.filter((h) => h.stale).length;
  const fresh = health.filter((h) => h.status === 'ahead').length;
  const parts = [`${sources.length} kaynak`, `${sales.toLocaleString('tr-TR')} satış`];
  parts.push(stale ? `${stale} kaynakta veri gecikiyor` : fresh ? 'veri akışı yolunda' : 'kurulum sürüyor');
  return parts.join(' · ');
}
