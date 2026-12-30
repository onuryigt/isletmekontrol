/**
 * Pano dönem seçicisi (51. aşama, saf mantık): hazır dönemler, özel aralık
 * ve karşılaştırılacak önceki dönem.
 *
 * Günler "YYYY-AA-GG" biçimindedir; bugün şubenin süren kayıtlı iş günüdür.
 * Bugünü içeren dönemlerde (bugün, bu hafta, bu ay, bugünle biten özel
 * aralık) önceki dönemin son günü "aynı saate kadar" sayılır; yarım günü tam
 * günle kıyaslamamak için.
 */
import { openAt, OpenSpanOn, silenceReference } from '../common/clock';
import { tmsg } from '../i18n/msg';
import { labelText } from '../i18n/label-text';

export const PERIOD_PRESETS = ['today', 'yesterday', 'thisWeek', 'lastWeek', 'thisMonth', 'lastMonth', 'last7', 'last30', 'custom'] as const;
export type PeriodPreset = (typeof PERIOD_PRESETS)[number];

export const PERIOD_LABEL: Record<PeriodPreset, string> = {
  today: 'Bugün',
  yesterday: 'Dün',
  thisWeek: 'Bu hafta',
  lastWeek: 'Geçen hafta',
  thisMonth: 'Bu ay',
  lastMonth: 'Geçen ay',
  last7: 'Son 7 gün',
  last30: 'Son 30 gün',
  custom: 'Özel aralık',
};

/** Özel aralığın üst sınırı (gün). Arayüzdeki tarih seçicisi de bunu yazar. */
export const MAX_PERIOD_DAYS = 92;

const DAY = 86_400_000;

export const toDay = (d: Date) => d.toISOString().slice(0, 10);
export const fromDay = (s: string) => new Date(`${s}T00:00:00Z`);
export const addDays = (s: string, n: number) => toDay(new Date(fromDay(s).getTime() + n * DAY));
export const daysBetween = (from: string, to: string) => Math.round((fromDay(to).getTime() - fromDay(from).getTime()) / DAY) + 1;

/** Haftanın pazartesisi. */
export function mondayOf(day: string): string {
  const dow = (fromDay(day).getUTCDay() + 6) % 7;
  return addDays(day, -dow);
}

function monthStart(day: string) {
  return `${day.slice(0, 7)}-01`;
}

function lastDayOfMonth(day: string) {
  const d = fromDay(monthStart(day));
  return toDay(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)));
}

export interface ResolvedPeriod {
  preset: PeriodPreset;
  label: string;
  from: string;
  to: string;
  days: number;
  previous: { from: string; to: string; days: number };
  /** Dönem bugünü içeriyor: önceki dönemin son günü aynı saate kadar sayılır. */
  includesToday: boolean;
}

export type PeriodError = { error: string };

/**
 * Dönemi çözer. `today` şubenin süren iş günüdür.
 * Hata durumunda Türkçe ileti döner (uç 400 verir).
 */
export function resolvePeriod(preset: PeriodPreset, today: string, custom?: { from?: string; to?: string }): ResolvedPeriod | PeriodError {
  let from: string;
  let to: string;
  let previous: { from: string; to: string };
  switch (preset) {
    case 'today':
      from = to = today;
      previous = { from: addDays(today, -1), to: addDays(today, -1) };
      break;
    case 'yesterday':
      from = to = addDays(today, -1);
      previous = { from: addDays(today, -2), to: addDays(today, -2) };
      break;
    case 'thisWeek':
      from = mondayOf(today);
      to = today;
      previous = { from: addDays(from, -7), to: addDays(to, -7) };
      break;
    case 'lastWeek':
      from = addDays(mondayOf(today), -7);
      to = addDays(from, 6);
      previous = { from: addDays(from, -7), to: addDays(to, -7) };
      break;
    case 'thisMonth': {
      from = monthStart(today);
      to = today;
      const prevStart = monthStart(addDays(from, -1));
      const span = daysBetween(from, to);
      const prevEnd = addDays(prevStart, span - 1);
      const prevLast = lastDayOfMonth(prevStart);
      previous = { from: prevStart, to: prevEnd < prevLast ? prevEnd : prevLast };
      break;
    }
    case 'lastMonth': {
      to = addDays(monthStart(today), -1);
      from = monthStart(to);
      const pf = monthStart(addDays(from, -1));
      previous = { from: pf, to: lastDayOfMonth(pf) };
      break;
    }
    case 'last7':
    case 'last30': {
      // Bugünle biten kayan pencere; önceki dönem hemen öncesindeki eş uzunlukta pencere.
      const span = preset === 'last7' ? 7 : 30;
      to = today;
      from = addDays(today, -(span - 1));
      previous = { from: addDays(from, -span), to: addDays(from, -1) };
      break;
    }
    case 'custom': {
      if (!custom?.from || !custom?.to) return { error: tmsg('Özel aralıkta başlangıç ve bitiş tarihi gerekli.') };
      from = custom.from;
      to = custom.to;
      if (Number.isNaN(fromDay(from).getTime()) || Number.isNaN(fromDay(to).getTime()) || toDay(fromDay(from)) !== from || toDay(fromDay(to)) !== to) {
        return { error: tmsg('Tarih geçersiz (YYYY-AA-GG).') };
      }
      if (from > to) return { error: tmsg('Başlangıç tarihi bitişten sonra olamaz.') };
      if (to > today) return { error: tmsg('Gelecekteki bir gün seçilemez.') };
      const span = daysBetween(from, to);
      if (span > MAX_PERIOD_DAYS) return { error: tmsg('Aralık en fazla {gun} gün olabilir.', { gun: MAX_PERIOD_DAYS }) };
      previous = { from: addDays(from, -span), to: addDays(from, -1) };
      break;
    }
    default:
      return { error: tmsg('Dönem geçersiz.') };
  }
  return {
    preset,
    label: labelText(PERIOD_LABEL[preset]),
    from,
    to,
    days: daysBetween(from, to),
    previous: { ...previous, days: daysBetween(previous.from, previous.to) },
    includesToday: to === today,
  };
}

/**
 * Şubelerin süren iş günlerine göre dönem. `period` ekranda yazılan dönemdir ve
 * en ileri iş gününü bugün sayar; kesim saati gelmemiş şube "bugün" ve "dün"de
 * `of` ile kendi gününü kullanır. Özel aralıkta takvimin bugünü de seçilebilir.
 */
export function periodsFor(preset: PeriodPreset, branches: { today: string; calendar: string }[], fallback: string, custom?: { from?: string; to?: string }) {
  const latest = (days: string[]) => days.reduce((a, d) => (d > a ? d : a), days[0] ?? fallback);
  const today = latest(branches.map((b) => b.today));
  const calendar = latest(branches.map((b) => b.calendar));
  const period = resolvePeriod(preset, preset === 'custom' && custom?.to === calendar ? calendar : today, custom);
  if ('error' in period) return period;
  const own = preset === 'today' || preset === 'yesterday';
  return { period, today, of: (b: { today: string }) => (own ? (resolvePeriod(preset, b.today) as ResolvedPeriod) : period) };
}

/** Dönemdeki günler (eskiden yeniye). */
export function eachDay(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Yüzde değişim (bir ondalık). Önceki 0 ise null. */
export function changePct(current: number, previous: number): number | null {
  if (!previous) return null;
  return Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10;
}

export interface WeekPoint {
  /** Haftanın pazartesisi. */
  week: string;
  net: number;
  /** Bu hafta henüz bitmedi (bugüne kadar). */
  partial: boolean;
}

export interface TrendSummary {
  /** Bu hafta ile geçen haftanın aynı günlerine kadar değişim (%). */
  weekChangePct: number | null;
  /** Son tam haftalar içinde geçen haftanın sırası (1 = en iyi). */
  lastWeekRank: number | null;
  /** Tam haftalar arasında en yüksek ve en düşük. */
  best: WeekPoint | null;
  worst: WeekPoint | null;
  /** Son dört tam haftanın, önceki dörde göre ortalama değişimi (%). */
  fourWeekChangePct: number | null;
  /** Ekranda yazılacak tek cümle. */
  sentence: string;
}

const pctText = (v: number) => `%${Math.abs(v).toLocaleString('tr-TR', { maximumFractionDigits: 1 })}`;

/**
 * Haftalık eğilimin özet cümlesi. `sameTimeChange`, bu haftanın geçen
 * haftanın aynı anına göre değişimidir (yarım haftayı tam haftayla
 * kıyaslamamak için ayrıca hesaplanır).
 */
export function trendSummary(weeks: WeekPoint[], sameTimeChange: number | null): TrendSummary {
  const full = weeks.filter((w) => !w.partial);
  const lastFull = full[full.length - 1] ?? null;
  const sorted = [...full].sort((a, b) => b.net - a.net);
  const rank = lastFull && full.length > 1 ? sorted.findIndex((w) => w.week === lastFull.week) + 1 : null;
  const best = sorted[0] ?? null;
  const worst = sorted[sorted.length - 1] ?? null;
  const recent = full.slice(-4);
  const before = full.slice(-8, -4);
  const avg = (xs: WeekPoint[]) => xs.reduce((a, w) => a + w.net, 0) / (xs.length || 1);
  const fourWeekChangePct = recent.length === 4 && before.length === 4 ? changePct(avg(recent), avg(before)) : null;

  const parts: string[] = [];
  if (weeks.every((w) => w.net === 0)) {
    return { weekChangePct: null, lastWeekRank: null, best: null, worst: null, fourWeekChangePct: null, sentence: 'Son haftalarda satış verisi yok.' };
  }
  if (sameTimeChange === null) parts.push('Bu hafta için karşılaştırılacak geçen hafta verisi yok');
  else if (sameTimeChange === 0) parts.push('Bu hafta ciro geçen haftanın aynı dönemiyle aynı');
  else parts.push(`Bu hafta ciro geçen haftanın aynı dönemine göre ${pctText(sameTimeChange)} ${sameTimeChange > 0 ? 'yukarıda' : 'aşağıda'}`);
  if (rank !== null) {
    if (rank === 1) parts.push(`geçen hafta son ${full.length} haftanın en iyisiydi`);
    else if (rank === full.length) parts.push(`geçen hafta son ${full.length} haftanın en zayıfıydı`);
    else parts.push(`geçen hafta son ${full.length} haftanın ${rank}. sıradaydı`);
  }
  if (fourWeekChangePct !== null && Math.abs(fourWeekChangePct) >= 3) {
    parts.push(`son dört hafta önceki dörde göre ${pctText(fourWeekChangePct)} ${fourWeekChangePct > 0 ? 'güçlü' : 'zayıf'}`);
  }
  const sentence = parts.join('; ') + '.';
  return { weekChangePct: sameTimeChange, lastWeekRank: rank, best, worst, fourWeekChangePct, sentence: sentence.charAt(0).toLocaleUpperCase('tr') + sentence.slice(1) };
}

/** Şubenin karşılaştırılan iki haftası; gün sayısı en az bir satış olan günlerdir. */
export interface MoverInput {
  id: string;
  name: string;
  businessName: string;
  net: number;
  previousNet: number;
  salesDays: number;
  previousSalesDays: number;
}

export type MoverRow = MoverInput & { changePct: number };

/** Karşılaştırılamama nedenleri, listelendikleri sırayla. */
const NOT_COMPARED = ['NO_SALES_LAST_WEEK', 'NO_POSITIVE_BASE', 'NO_SALES_PREVIOUS_WEEK', 'NO_SALES'] as const;
export type NotComparedReason = (typeof NOT_COMPARED)[number];

export interface BranchMovers {
  comparison: { from: string; to: string; previousFrom: string; previousTo: string };
  /** Bu yüzdeye kadar (dahil) değişim aynı kaldı sayılır. */
  flatPct: number;
  risingCount: number;
  fallingCount: number;
  unchangedCount: number;
  notComparedCount: number;
  rising: MoverRow[];
  falling: MoverRow[];
  notCompared: { id: string; name: string; businessName: string; reason: NotComparedReason }[];
}

const MOVER_LIMIT = 5;

function notComparedReason(r: MoverInput): NotComparedReason | null {
  if (!r.salesDays) return r.previousSalesDays ? 'NO_SALES_LAST_WEEK' : 'NO_SALES';
  if (!r.previousSalesDays) return 'NO_SALES_PREVIOUS_WEEK';
  return r.previousNet <= 0 ? 'NO_POSITIVE_BASE' : null;
}

/**
 * Yükselen ve düşen şubeler: son biten hafta, önceki haftaya göre. Satışı
 * olmayan şube %-100 düşmüş sayılmaz, nedeniyle ayrı listelenir.
 * `thisMonday` içinde bulunulan haftanın pazartesisidir. Tek şubede null.
 */
export function branchMovers(rows: readonly MoverInput[], thisMonday: string, flatPct = 0): BranchMovers | null {
  if (rows.length < 2) return null;
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'tr');
  const compared: MoverRow[] = [];
  const notCompared: BranchMovers['notCompared'] = [];
  for (const r of rows) {
    const reason = notComparedReason(r);
    if (reason) notCompared.push({ id: r.id, name: r.name, businessName: r.businessName, reason });
    else compared.push({ ...r, changePct: changePct(r.net, r.previousNet)! });
  }
  const rising = compared.filter((r) => r.changePct > flatPct).sort((a, b) => b.changePct - a.changePct || byName(a, b));
  const falling = compared.filter((r) => r.changePct < -flatPct).sort((a, b) => a.changePct - b.changePct || byName(a, b));
  notCompared.sort((a, b) => NOT_COMPARED.indexOf(a.reason) - NOT_COMPARED.indexOf(b.reason) || byName(a, b));
  return {
    comparison: { from: addDays(thisMonday, -7), to: addDays(thisMonday, -1), previousFrom: addDays(thisMonday, -14), previousTo: addDays(thisMonday, -8) },
    flatPct,
    risingCount: rising.length,
    fallingCount: falling.length,
    unchangedCount: compared.length - rising.length - falling.length,
    notComparedCount: notCompared.length,
    rising: rising.slice(0, MOVER_LIMIT),
    falling: falling.slice(0, MOVER_LIMIT),
    notCompared: notCompared.slice(0, MOVER_LIMIT),
  };
}

/** Kasa verisi tazeliği: kaynak ne kadar süredir veri göndermiyor. */
export type Freshness = 'FRESH' | 'LATE' | 'STALE' | 'NEVER' | 'ERROR';

export function freshnessOf(s: { lastDataAt: Date | null; staleAfterMinutes: number | null; lastSyncError: string | null; syncFailures: number }, now: Date): Freshness {
  if (s.lastSyncError && s.syncFailures > 0) return 'ERROR';
  if (!s.lastDataAt) return 'NEVER';
  const limit = s.staleAfterMinutes ?? 24 * 60;
  const age = (now.getTime() - s.lastDataAt.getTime()) / 60_000;
  if (age > limit * 2) return 'STALE';
  if (age > limit) return 'LATE';
  return 'FRESH';
}

/** Şube satırının değerlendirdiği kasa kaynağı. */
export interface FreshnessSource {
  name: string;
  kind: string;
  /** Şubeye bağlı değil, işletme düzeyinde. */
  businessWide: boolean;
  paused: boolean;
  createdAt: Date;
  lastDataAt: Date | null;
  staleAfterMinutes: number | null;
  lastSyncOkAt: Date | null;
  lastSyncError: string | null;
  syncFailures: number;
}

export interface FreshnessBranch {
  id: string;
  name: string;
  businessName: string;
  timeZone: string;
  /** Güne göre çalışma saatleri; girilmemişse null. */
  hours: OpenSpanOn | null;
  lastSaleAt: Date | null;
  /** Şubeye bağlı, arşivlenmemiş kaynaklar. */
  sources: FreshnessSource[];
  /** Şubenin son satışını getiren kaynak (arşivlenmişse null). */
  lastSaleSource: FreshnessSource | null;
  /** Görüntüleyen işletmenin tamamını görüyor: işletme düzeyindeki kaynağın adı yazılır. */
  seesBusinessSources: boolean;
}

export type BranchFreshnessState = Freshness | 'PAUSED' | 'NO_SOURCE';

export interface BranchFreshnessRow {
  branchId: string;
  branchName: string;
  businessName: string;
  state: BranchFreshnessState;
  late: boolean;
  openNow: boolean | null;
  lastSaleAt: string | null;
  lastDataAt: string | null;
  lastSyncOkAt: string | null;
  minutesSince: number | null;
  limitMinutes: number | null;
  sourceName: string | null;
}

const BRANCH_ROW_LIMIT = 50;
const WORST_FIRST: Freshness[] = ['ERROR', 'STALE', 'NEVER', 'LATE', 'FRESH'];
const ROW_ORDER: BranchFreshnessState[] = ['ERROR', 'STALE', 'NEVER', 'LATE', 'PAUSED', 'NO_SOURCE', 'FRESH'];

function branchRow(b: FreshnessBranch, now: Date): BranchFreshnessRow {
  // Elle yüklenen dosyanın sınırı yoksa canlı kasa sayılmaz.
  const candidates = b.sources.filter((s) => s.kind !== 'FILE' || s.staleAfterMinutes !== null);
  // İşletme düzeyindeki kaynağın kendi son verisi başka şubeden olabilir: bu şubenin son satışına bakılır.
  const wide = b.lastSaleSource;
  if (wide?.businessWide && wide.kind !== 'FILE') candidates.push({ ...wide, lastDataAt: b.lastSaleAt });
  const row: BranchFreshnessRow = {
    branchId: b.id,
    branchName: b.name,
    businessName: b.businessName,
    state: 'NO_SOURCE',
    late: false,
    openNow: b.hours ? openAt(now, b.timeZone, b.hours) : null,
    lastSaleAt: b.lastSaleAt?.toISOString() ?? null,
    lastDataAt: null,
    lastSyncOkAt: null,
    minutesSince: null,
    limitMinutes: null,
    sourceName: null,
  };
  if (!candidates.length) return row;
  const active = candidates
    .filter((s) => !s.paused)
    .map((source) => {
      const state = freshnessOf(source, now);
      const limit = source.staleAfterMinutes;
      const silentFrom = (source.lastDataAt ?? source.createdAt).getTime();
      const until = limit === null ? null : silenceReference(now, b.timeZone, b.hours, limit);
      const late = state === 'ERROR' || (limit !== null && until !== null && until.getTime() - silentFrom > limit * 60_000);
      return { source, state, late, dataAt: source.lastDataAt?.getTime() ?? -Infinity };
    });
  if (!active.length) return { ...row, state: 'PAUSED' };
  // Farklar yerine karşılaştırma: hiç veri göndermeyen iki kaynakta sonsuz eksi sonsuz sayı değildir.
  const older = (a: number, c: number) => (a < c ? -1 : a > c ? 1 : 0);
  const late = active.filter((c) => c.late).sort((a, c) => WORST_FIRST.indexOf(a.state) - WORST_FIRST.indexOf(c.state) || older(a.dataAt, c.dataAt));
  const shown = late[0] ?? active.sort((a, c) => older(c.dataAt, a.dataAt))[0]!;
  const { source } = shown;
  const named = !source.businessWide || b.seesBusinessSources;
  return {
    ...row,
    state: shown.state,
    late: shown.late,
    lastDataAt: source.lastDataAt?.toISOString() ?? null,
    lastSyncOkAt: named ? (source.lastSyncOkAt?.toISOString() ?? null) : null,
    minutesSince: source.lastDataAt ? Math.max(0, Math.floor((now.getTime() - source.lastDataAt.getTime()) / 60_000)) : null,
    limitMinutes: source.staleAfterMinutes,
    sourceName: named ? source.name : null,
  };
}

/** Şube başına tek tazelik satırı: gecikenler önce; satırlar sınırlı ya da seçilen şubeler, sayılar bütün şubelerden. */
export function branchFreshness(branches: readonly FreshnessBranch[], now: Date, only?: readonly string[]): { branchTotal: number; lateCount: number; branches: BranchFreshnessRow[] } {
  const rows = branches
    .map((b) => branchRow(b, now))
    .sort(
      (a, b) =>
        Number(b.late) - Number(a.late) ||
        ROW_ORDER.indexOf(a.state) - ROW_ORDER.indexOf(b.state) ||
        (b.minutesSince ?? -1) - (a.minutesSince ?? -1) ||
        a.branchName.localeCompare(b.branchName, 'tr'),
    );
  const picked = only?.length ? rows.filter((r) => only.includes(r.branchId)) : rows.slice(0, BRANCH_ROW_LIMIT);
  return { branchTotal: rows.length, lateCount: rows.filter((r) => r.late).length, branches: picked };
}
