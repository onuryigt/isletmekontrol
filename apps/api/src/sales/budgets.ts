/**
 * Aylık ciro bütçesi (saf mantık).
 *
 * Her şube için yılın her ayına bir net ciro bütçesi (kuruş) girilir. Ay
 * içinde gerçekleşen net ciro bütçeyle karşılaştırılır: ilerleme yüzdesi,
 * bu güne kadar beklenen pay ve sapma.
 *
 * Beklenen pay ("bu güne kadar bütçenin yüzde kaçı yapılmış olmalıydı"):
 * şubenin haftalık günlük hedefi varsa ayın kalan günlerinin haftagünü
 * ağırlığıyla (cumartesi yoğun şubede ilk hafta sonu geçmeden geride
 * görünmez), yoksa geçen gün sayısıyla orantılı. Hedefi 0 olan günler
 * (kapalı gün) beklenen paya hiç katkı vermez.
 */
export const MONTH_LABELS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

/** Bir şube-ay bütçesinin üst sınırı (kuruş): 20 milyon TL. */
export const BUDGET_MAX = 2_000_000_000;

/** Ay başından en az bu kadar gün geçmeden sapma uyarısı gitmez (ilk günlerin oynaklığı). */
export const ALERT_MIN_DAYS = 7;

export type BudgetStatus = 'NONE' | 'FUTURE' | 'AHEAD' | 'ON_TRACK' | 'BEHIND' | 'MET' | 'MISSED';

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Ayın gününün pazartesi=0 haftagünü. */
function weekdayOf(year: number, month: number, day: number): number {
  return (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7;
}

/**
 * Ayın ilk `elapsedDays` günü bittiğinde bütçenin beklenen payı (0-1).
 * `dailyAmounts` (pazartesi..pazar) verilirse haftagünü ağırlığıyla.
 */
export function expectedShare(year: number, month: number, elapsedDays: number, dailyAmounts?: number[] | null): number {
  const total = daysInMonth(year, month);
  const done = Math.max(0, Math.min(total, elapsedDays));
  if (done === total) return 1;
  const weights = dailyAmounts && dailyAmounts.length === 7 && dailyAmounts.some((v) => v > 0) ? dailyAmounts : null;
  if (!weights) return done / total;
  let all = 0;
  let sofar = 0;
  for (let d = 1; d <= total; d += 1) {
    const w = weights[weekdayOf(year, month, d)] ?? 0;
    all += w;
    if (d <= done) sofar += w;
  }
  return all > 0 ? sofar / all : done / total;
}

/** Yüzde, bir ondalık; payda yoksa null. */
export function pct(part: number, whole: number): number | null {
  if (!whole) return null;
  return Math.round((part / whole) * 1000) / 10;
}

export interface MonthState {
  budget: number | null;
  actual: number;
  /** Bütçenin yüzde kaçı gerçekleşti. */
  progressPct: number | null;
  /** Bu güne kadar beklenen ilerleme (yüzde); geçmiş ayda 100, gelecek ayda 0. */
  expectedPct: number | null;
  /** Gerçekleşen eksi bu güne kadar beklenen tutar (kuruş); eksi: geride. */
  gap: number | null;
  /** Ay sonunda bu hızla varılacak tahmini ciro (yalnız içinde bulunulan ay). */
  forecast: number | null;
  status: BudgetStatus;
}

/**
 * Bir şube-ayın durumu. `today` şubenin yerel günü (YYYY-AA-GG);
 * `thresholdPct`: gerçekleşen, beklenenin bu yüzdesinin altındaysa geride.
 */
export function monthState(input: { year: number; month: number; budget: number | null; actual: number; today: string; thresholdPct: number; dailyAmounts?: number[] | null }): MonthState {
  const { year, month, budget, actual } = input;
  const [ty, tm, td] = input.today.split('-').map(Number);
  const key = year * 12 + month;
  const nowKey = ty * 12 + tm;
  const base = { budget, actual, progressPct: budget ? pct(actual, budget) : null };
  if (!budget) return { ...base, expectedPct: null, gap: null, forecast: null, status: key > nowKey ? 'FUTURE' : 'NONE' };
  if (key > nowKey) return { ...base, expectedPct: 0, gap: null, forecast: null, status: 'FUTURE' };
  if (key < nowKey) return { ...base, expectedPct: 100, gap: actual - budget, forecast: null, status: actual >= budget ? 'MET' : 'MISSED' };
  // İçinde bulunulan ay: bugün henüz bitmedi, dün dahil geçen günler sayılır.
  const elapsed = td - 1;
  const share = expectedShare(year, month, elapsed, input.dailyAmounts);
  const expected = Math.round(budget * share);
  const forecast = share > 0 ? Math.round(actual / share) : null;
  let status: BudgetStatus = 'ON_TRACK';
  if (actual >= budget) status = 'MET';
  else if (expected > 0 && actual < (expected * input.thresholdPct) / 100) status = 'BEHIND';
  else if (expected > 0 && actual > expected * 1.05) status = 'AHEAD';
  return { ...base, expectedPct: Math.round(share * 1000) / 10, gap: actual - expected, forecast, status };
}

/** Sapma uyarısı bu ay için gönderilmeli mi (bir kez, ilk haftadan sonra). */
export function shouldAlert(state: MonthState, today: string, alreadyAlerted: boolean): boolean {
  if (alreadyAlerted || state.status !== 'BEHIND') return false;
  const elapsed = Number(today.slice(8, 10)) - 1;
  return elapsed >= ALERT_MIN_DAYS;
}

/** Geçen yılın gerçekleşenine büyüme oranı uygulayarak bütçe önerisi (kuruş, 100 TL'ye yuvarlı). */
export function suggestFromLastYear(lastYear: number[], growthPct: number): (number | null)[] {
  return lastYear.map((v) => (v > 0 ? Math.min(BUDGET_MAX, Math.round((v * (1 + growthPct / 100)) / 10_000) * 10_000) : null));
}

// ---------------------------------------------------------------------------
// Excel içe/dışa aktarma
// ---------------------------------------------------------------------------

export type Cell = string | number | null;

export const BUDGET_HEADERS = ['İşletme', 'Şube', 'Şube kimliği', ...MONTH_LABELS.map((m) => `${m} (TL)`), 'Yıl toplamı (TL)'];

export interface BudgetImportBranch {
  id: string;
  name: string;
  businessName: string;
  canManage: boolean;
  /** Kuruş, 12 değer; null: bütçe yok. */
  current: (number | null)[];
}

export interface BudgetImportRow {
  row: number;
  branchId: string | null;
  branchName: string | null;
  status: 'NEW' | 'CHANGED' | 'SAME' | 'ERROR';
  error?: string;
  months?: (number | null)[];
  before?: (number | null)[];
}

const norm = (v: unknown) =>
  String(v ?? '')
    .trim()
    .toLocaleLowerCase('tr')
    .replace(/\s+/g, ' ');

/** "1.250.000,50" / 1250000.5 → kuruş; boş → null (bütçe yok); geçersiz → undefined. */
export function parseBudgetCell(v: Cell): number | null | undefined {
  if (v === null || v === undefined || v === '') return null;
  let n: number;
  if (typeof v === 'number') n = v;
  else {
    let s = String(v).replace(/\s|TL|₺/gi, '');
    if (!s) return null;
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
    else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
    n = Number(s);
  }
  if (!Number.isFinite(n) || n < 0) return undefined;
  const k = Math.round(n * 100);
  if (k > BUDGET_MAX) return undefined;
  return k === 0 ? null : k;
}

export function planBudgetImport(table: Cell[][], branches: BudgetImportBranch[]): { rows: BudgetImportRow[]; missingColumns: string[] } {
  const [header, ...body] = table;
  const h = (header ?? []).map((c) => norm(c).replace(/\(.*?\)/g, '').trim());
  const find = (...names: string[]) => h.findIndex((x) => names.includes(x));
  const ix = {
    business: find('işletme', 'isletme'),
    branch: find('şube', 'sube', 'şube adı'),
    branchId: find('şube kimliği', 'sube kimligi', 'kimlik', 'id'),
    months: MONTH_LABELS.map((m) => find(norm(m))),
  };
  const missingColumns = [...(ix.branch < 0 && ix.branchId < 0 ? ['Şube'] : []), ...MONTH_LABELS.filter((_, i) => ix.months[i] < 0)];
  if (missingColumns.length) return { rows: [], missingColumns };
  const byId = new Map(branches.map((b) => [b.id, b]));
  const seen = new Set<string>();
  const rows: BudgetImportRow[] = [];
  body.slice(0, 500).forEach((cells, i) => {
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
    if (!branch.canManage) return void rows.push({ ...base, status: 'ERROR', error: 'Bu şubenin bütçesini değiştirme yetkiniz yok.' });
    if (seen.has(branch.id)) return void rows.push({ ...base, status: 'ERROR', error: 'Şube dosyada birden çok kez geçiyor.' });
    seen.add(branch.id);
    const months = ix.months.map((c) => parseBudgetCell(cells[c]));
    const bad = months.findIndex((m) => m === undefined);
    if (bad >= 0) return void rows.push({ ...base, status: 'ERROR', error: `${MONTH_LABELS[bad]} tutarı okunamadı (0 ile 20 milyon TL arası).` });
    const clean = months as (number | null)[];
    const had = branch.current.some((v) => v !== null);
    const same = clean.every((v, k) => v === branch!.current[k]);
    rows.push({ ...base, status: same ? 'SAME' : had ? 'CHANGED' : 'NEW', months: clean });
  });
  return { rows, missingColumns };
}
