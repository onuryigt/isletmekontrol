/** Kasa bağlantı merkezi için saf hesaplar (derinlik turu): mutabakat özeti, eksik Z günleri, sıradaki çekme. */
import type { Branch, PosDayCloseGroup, PosSource, PosSyncInfo } from '../../api/types';
import { fmtDate } from '../../lib/format';
import { fmtSignedTl } from '../../lib/posHub';
import { t } from '../../i18n';

export interface ReconcileSummary {
  total: number;
  ok: number;
  mismatched: number;
  /** Bizdeki eksi Z toplamı, TL; eksi değer bizde eksik demek. */
  netDiff: number;
  worst: PosDayCloseGroup | null;
}

export function reconcileSummary(groups: PosDayCloseGroup[]): ReconcileSummary {
  const mismatched = groups.filter((g) => g.status === 'MISMATCH');
  const worst = mismatched.reduce<PosDayCloseGroup | null>((a, g) => (!a || Math.abs(g.diff) > Math.abs(a.diff) ? g : a), null);
  const netDiff = Math.round(groups.reduce((a, g) => a + g.diff, 0) * 100) / 100;
  return { total: groups.length, ok: groups.length - mismatched.length, mismatched: mismatched.length, netDiff, worst };
}

/** "4 raporun 3'ü tutuyor. Toplam fark -50,00 ₺, bizde Z raporundan az satış var." */
export function reconcileText(s: ReconcileSummary): string {
  const head = s.mismatched === 0 ? t('{n} raporun hepsi tutuyor.', { n: s.total }) : s.ok === 0 ? t('{n} raporun hiçbiri tutmuyor.', { n: s.total }) : t('{n} raporun {tutan} tanesi tutuyor.', { n: s.total, tutan: s.ok });
  if (Math.abs(s.netDiff) < 0.005) return head;
  const side = s.netDiff < 0 ? t('bizde Z raporundan az satış var') : t('bizde Z raporundan fazla satış var');
  return `${head} ${t('Toplam fark {fark}, {yon}.', { fark: fmtSignedTl(s.netDiff), yon: side })}`;
}

/** "En büyük fark: 10 Ara 2026 · Kadıköy, -50,00 ₺." */
export function worstText(s: ReconcileSummary): string | null {
  if (!s.worst) return null;
  return t('En büyük fark: {tarih} · {sube}, {fark}.', { tarih: fmtDate(s.worst.businessDate), sube: s.worst.branchName, fark: fmtSignedTl(s.worst.diff) });
}

function dayKeys(from: string, to: string): string[] {
  const out: string[] = [];
  const [y, m, d] = from.split('-').map(Number);
  const cur = new Date(y, m - 1, d);
  for (let i = 0; i < 62; i++) {
    const k = `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, '0')}-${String(cur.getDate()).padStart(2, '0')}`;
    if (k > to) break;
    out.push(k);
    cur.setDate(cur.getDate() + 1);
  }
  return out;
}

/** Kaynağı olan, açık şubeler: şubesiz kaynak işletmenin bütün açık şubelerini kapsar. */
export function coveredBranches(sources: Pick<PosSource, 'businessId' | 'branchId'>[], branches: Pick<Branch, 'id' | 'name' | 'businessId' | 'archivedAt'>[]) {
  return branches.filter((b) => !b.archivedAt && sources.some((s) => (s.branchId ? s.branchId === b.id : s.businessId === b.businessId)));
}

export interface MissingZ {
  branchId: string;
  branchName: string;
  days: string[];
}

/**
 * Aralıkta Z raporu olmayan günler. Bugün sayılmaz (gün kapanmadı); günü
 * karşılaştırmak için kasanın Z toplamı gerekir.
 */
export function missingZDays(groups: Pick<PosDayCloseGroup, 'branchId' | 'businessDate'>[], branches: Pick<Branch, 'id' | 'name'>[], from: string, to: string, today: string): MissingZ[] {
  const [y, m, d] = today.split('-').map(Number);
  const prev = new Date(y, m - 1, d - 1);
  const yesterday = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}-${String(prev.getDate()).padStart(2, '0')}`;
  const last = to < today ? to : yesterday;
  if (last < from) return [];
  const days = dayKeys(from, last);
  const have = new Set(groups.map((g) => `${g.branchId}|${g.businessDate}`));
  return branches
    .map((b) => ({ branchId: b.id, branchName: b.name, days: days.filter((d) => !have.has(`${b.id}|${d}`)) }))
    .filter((r) => r.days.length > 0);
}

/** "Kadıköy: 9 Ara 2026, 11 Ara 2026 · Moda: 11 Ara 2026" (en fazla 6 gün yazılır). */
export function missingZText(rows: MissingZ[], max = 6): string {
  let left = max;
  let hidden = 0;
  const parts: string[] = [];
  for (const r of rows) {
    const shown = r.days.slice(0, Math.max(0, left));
    hidden += r.days.length - shown.length;
    left -= shown.length;
    if (shown.length) parts.push(`${r.branchName}: ${shown.map(fmtDate).join(', ')}`);
  }
  return parts.join(' · ') + (hidden ? ' ' + t('ve {n} gün daha', { n: hidden }) : '');
}

/** "Sonraki çekme 4 dk sonra"; durdurulmuşsa ya da zaman belli değilse null. */
export function nextSyncText(sync: Pick<PosSyncInfo, 'paused' | 'nextAt'> | null, now: Date): string | null {
  if (!sync || sync.paused || !sync.nextAt) return null;
  const min = Math.round((new Date(sync.nextAt).getTime() - now.getTime()) / 60_000);
  if (min <= 0) return t('Sonraki çekme birazdan');
  if (min < 60) return t('Sonraki çekme {n} dk sonra', { n: min });
  return t('Sonraki çekme {n} sa sonra', { n: Math.round(min / 60) });
}
