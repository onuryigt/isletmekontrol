/**
 * Ciro hedeflerini Excel'e dışa ve Excel'den içe aktarma (saf mantık).
 *
 * Dosya düzeni: her satır bir şube; sütunlar İşletme, Şube, Şube kimliği,
 * pazartesiden pazara günlük hedef (TL) ve bildirim eşiği (%). İçe
 * aktarmada şube önce kimlikle, yoksa adla (aynı ad birden çok işletmede
 * varsa "İşletme" sütunuyla) eşleşir. Dışa aktarılan dosya değiştirilip
 * aynen geri yüklenebilir.
 *
 * Dışa aktarmada ikinci sayfa, her şubenin son 4 haftadaki aynı günün
 * gerçekleşen ortalama net cirosunu verir; hedef bu sayıya bakılarak
 * girilebilir.
 */
import { WEEKDAY_LABELS } from './targets';

export const IMPORT_MAX_ROWS = 500;

export type TargetCell = string | number | null;

export interface ImportBranch {
  id: string;
  name: string;
  businessName: string;
  canManage: boolean;
  current: { dailyAmounts: number[]; alertThresholdPct: number } | null;
}

export interface ImportRowResult {
  row: number;
  branchId: string | null;
  branchName: string | null;
  status: 'NEW' | 'CHANGED' | 'SAME' | 'ERROR';
  error?: string;
  /** Kuruş, 7 değer. */
  dailyAmounts?: number[];
  alertThresholdPct?: number;
  before?: { dailyAmounts: number[]; alertThresholdPct: number } | null;
}

export const EXPORT_HEADERS = ['İşletme', 'Şube', 'Şube kimliği', ...WEEKDAY_LABELS.map((d) => `${d} (TL)`), 'Bildirim eşiği (%)'];

const norm = (v: unknown) =>
  String(v ?? '')
    .trim()
    .toLocaleLowerCase('tr')
    .replace(/\s+/g, ' ');

/** "18.450,50" / "18450.5" / 18450.5 → kuruş; boş → 0; geçersiz → null. */
export function parseTl(v: TargetCell): number | null {
  if (v === null || v === undefined || v === '') return 0;
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? Math.round(v * 100) : null;
  let s = String(v).replace(/\s|TL|₺/gi, '');
  if (!s) return 0;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0 || n > 100_000_000) return null;
  return Math.round(n * 100);
}

/** Başlık satırındaki sütunların yeri (Türkçe başlıklar; büyük-küçük harf ve "(TL)" önemsiz). */
export function headerIndex(header: TargetCell[]) {
  const h = header.map((c) => norm(c).replace(/\(.*?\)/g, '').trim());
  const find = (...names: string[]) => h.findIndex((x) => names.includes(x));
  return {
    business: find('işletme', 'isletme'),
    branch: find('şube', 'sube', 'şube adı'),
    branchId: find('şube kimliği', 'sube kimligi', 'kimlik', 'id'),
    days: WEEKDAY_LABELS.map((d) => find(norm(d))),
    threshold: find('bildirim eşiği', 'eşik', 'esik'),
  };
}

export function planImport(table: TargetCell[][], branches: ImportBranch[]): { rows: ImportRowResult[]; missingColumns: string[] } {
  const [header, ...body] = table;
  const ix = headerIndex(header ?? []);
  const missingColumns = [
    ...(ix.branch < 0 && ix.branchId < 0 ? ['Şube'] : []),
    ...WEEKDAY_LABELS.filter((_, i) => ix.days[i] < 0),
  ];
  if (missingColumns.length) return { rows: [], missingColumns };
  const byId = new Map(branches.map((b) => [b.id, b]));
  const seen = new Set<string>();
  const rows: ImportRowResult[] = [];
  body.slice(0, IMPORT_MAX_ROWS).forEach((cells, i) => {
    const row = i + 2;
    if (cells.every((c) => c === null || c === '')) return;
    const id = ix.branchId >= 0 ? String(cells[ix.branchId] ?? '').trim() : '';
    const name = ix.branch >= 0 ? norm(cells[ix.branch]) : '';
    const business = ix.business >= 0 ? norm(cells[ix.business]) : '';
    let branch = id ? byId.get(id) : undefined;
    if (!branch && name) {
      const same = branches.filter((b) => norm(b.name) === name && (!business || norm(b.businessName) === business));
      if (same.length > 1) {
        rows.push({ row, branchId: null, branchName: String(cells[ix.branch]), status: 'ERROR', error: 'Bu adda birden çok şube var; "İşletme" ya da "Şube kimliği" sütununu doldurun.' });
        return;
      }
      branch = same[0];
    }
    if (!branch) {
      rows.push({ row, branchId: null, branchName: ix.branch >= 0 ? String(cells[ix.branch] ?? '') : id, status: 'ERROR', error: 'Şube bulunamadı.' });
      return;
    }
    const base = { row, branchId: branch.id, branchName: branch.name, before: branch.current };
    if (!branch.canManage) return void rows.push({ ...base, status: 'ERROR', error: 'Bu şubenin hedefini değiştirme yetkiniz yok.' });
    if (seen.has(branch.id)) return void rows.push({ ...base, status: 'ERROR', error: 'Şube dosyada birden çok kez geçiyor.' });
    seen.add(branch.id);
    const amounts = ix.days.map((c) => parseTl(cells[c]));
    const bad = amounts.findIndex((a) => a === null);
    if (bad >= 0) return void rows.push({ ...base, status: 'ERROR', error: `${WEEKDAY_LABELS[bad]} tutarı okunamadı.` });
    let pct = branch.current?.alertThresholdPct ?? 100;
    if (ix.threshold >= 0 && cells[ix.threshold] !== null && cells[ix.threshold] !== '') {
      const p = Number(String(cells[ix.threshold]).replace('%', '').replace(',', '.'));
      if (!Number.isInteger(p) || p < 1 || p > 100) return void rows.push({ ...base, status: 'ERROR', error: 'Bildirim eşiği 1 ile 100 arasında tam sayı olmalı.' });
      pct = p;
    }
    const dailyAmounts = amounts as number[];
    const same = !!branch.current && branch.current.alertThresholdPct === pct && branch.current.dailyAmounts.every((v, k) => v === dailyAmounts[k]);
    rows.push({ ...base, status: !branch.current ? 'NEW' : same ? 'SAME' : 'CHANGED', dailyAmounts, alertThresholdPct: pct });
  });
  return { rows, missingColumns };
}
