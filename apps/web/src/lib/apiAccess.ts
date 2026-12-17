/**
 * Yerel kasa ajanı, olay günlüğü ve veri API'si (52. aşama) için ekran
 * yardımcıları: etiketler, durumlar ve tarih aralığı.
 */
import type { ApiKeyScope, ApiKeyStatus, PosAgentStatus, SourceEventKind, SourceEventOutcome } from '../api/types';
import type { Status } from '../components/ui';

export const EVENT_KIND_LABEL: Record<SourceEventKind, string> = {
  PUSH: 'Satış gönderimi',
  PRICE_CHANGES: 'Fiyat değişikliği',
  Z_REPORTS: 'Gün sonu raporu',
  ROWS: 'Dosya satırları',
  PULL: 'Çekme',
  HEARTBEAT: 'Ajan sinyali',
  API_WRITE: "Veri API'si yazma",
};

export const EVENT_KINDS = Object.keys(EVENT_KIND_LABEL) as SourceEventKind[];

export const OUTCOME_LABEL: Record<SourceEventOutcome, string> = {
  ACCEPTED: 'Kabul',
  REJECTED: 'Ret',
  DRY_RUN: 'Deneme',
};

export const OUTCOME_STATUS: Record<SourceEventOutcome, Status> = {
  ACCEPTED: 'ahead',
  REJECTED: 'critical',
  DRY_RUN: 'info',
};

export const AGENT_STATUS: Record<PosAgentStatus, { status: Status; label: string }> = {
  OK: { status: 'ahead', label: 'Çalışıyor' },
  LATE: { status: 'behind', label: 'Gecikti' },
  DOWN: { status: 'critical', label: 'Koptu' },
  NEVER: { status: 'info', label: 'Henüz bağlanmadı' },
};

export const SCOPE_LABEL: Record<ApiKeyScope | 'SALES_PUSH', string> = {
  READ: 'Okuma',
  POS_READ: 'Yalnızca POS okuma',
  READ_WRITE: 'Okuma ve yazma',
  SALES_PUSH: 'Yazma (satış gönderme)',
};

export const KEY_STATUS: Record<ApiKeyStatus, { status: Status; label: string }> = {
  ACTIVE: { status: 'ahead', label: 'Etkin' },
  EXPIRED: { status: 'behind', label: 'Süresi doldu' },
  REVOKED: { status: 'locked', label: 'İptal edildi' },
};

/** Sorgu dizgesi: boş değerler atlanır. */
export function query(params: Record<string, string | number | undefined | null>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** "2026-12-01" gününün başı ya da sonu (tarayıcı saatiyle) ISO olarak; geçersizse undefined. */
export function dayEdge(day: string | null | undefined, edge: 'start' | 'end'): string | undefined {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined;
  const d = new Date(`${day}T${edge === 'start' ? '00:00:00.000' : '23:59:59.999'}`);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

/** "12 sn", "850 ms" */
export function durationText(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '';
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} sn`;
}

/** Olay satırının kısa özeti: "12 satır, 10 yeni, 2 güncellenen". */
export function eventCountsText(e: { rowCount: number | null; createdCount: number | null; updatedCount: number | null }): string {
  const parts: string[] = [];
  if (e.rowCount !== null) parts.push(`${e.rowCount.toLocaleString('tr-TR')} kayıt`);
  if (e.createdCount) parts.push(`${e.createdCount.toLocaleString('tr-TR')} yeni`);
  if (e.updatedCount) parts.push(`${e.updatedCount.toLocaleString('tr-TR')} güncellenen`);
  return parts.join(', ');
}

/** Gün etiketi: "2026-12-13" → "13 Ara". */
export function shortDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' });
}
