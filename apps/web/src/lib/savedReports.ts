/**
 * Kayıtlı raporlar: süzgeçleri, sütunları ve dönemiyle saklanan rapor
 * görünümü. Dönem istenirse adıyla saklanır (`period=week`) ve her açılışta
 * o günün tarihlerine çevrilir; "Bu hafta" ertesi hafta eski haftayı açmaz.
 */
import { fmtDate } from './format';
import { type CatalogEntry, datePresets, presetNow, reportCap, REPORTS_PATH } from './salesReports';
import { t } from '../i18n';

/** Sunucunun kabul ettiği en uzun adres. */
export const MAX_VIEW_PATH = 500;

/** Listeden seçilebilen dönemler; en uzunu bir ay, her raporun aralık sınırına sığar. */
const PERIODS = ['today', 'yesterday', 'week', 'prevWeek', '7', '30', 'month', 'prevMonth'];
/** 7 günlük ürün tablosu bir haftadan uzun açılmaz. */
const SHORT = ['today', 'yesterday', 'week', 'prevWeek', '7'];

/** Öteki hazır dönemlerin en uzun hâli (gün); raporun sınırına bununla bakılır, bugünkü uzunluğuyla değil. */
const LONGEST: Record<string, number> = { m2: 62, m3: 92, m6: 184, m12: 365, m24: 731, year: 365, prevYear: 365 };

export const FIXED = 'fixed';
export const REPORT_DEFAULT = 'default';

const split = (path: string): [string, URLSearchParams] => {
  const at = path.indexOf('?');
  return at < 0 ? [path, new URLSearchParams()] : [path.slice(0, at), new URLSearchParams(path.slice(at + 1))];
};
const join = (pathname: string, params: URLSearchParams) => (params.size ? `${pathname}?${params}` : pathname);

export const periodLabel = (key: string) => datePresets().find((p) => p.key === key)?.label;

/** Adresteki dönem adını o günün tarihlerine çevirir; tanınmayan ad atılır. */
export function resolvePeriod(params: URLSearchParams, businessDay: string | null | undefined): URLSearchParams {
  const next = new URLSearchParams(params);
  const preset = datePresets(presetNow(businessDay)).find((p) => p.key === params.get('period'));
  next.delete('period');
  if (preset) {
    next.set('from', preset.from);
    next.set('to', preset.to);
  }
  return next;
}

/** Seçili tarihlere bugün denk gelen hazır dönemler; haftanın ve ayın ilk günü birden çok olabilir. `chosen` o tarihleri seçtiren dönemdir. */
function matching(params: URLSearchParams, businessDay: string | null | undefined, chosen?: string): string[] {
  const from = params.get('from');
  const all = from ? datePresets(presetNow(businessDay)).filter((p) => p.from === from && p.to === params.get('to')).map((p) => p.key) : [];
  return chosen && all.includes(chosen) ? [chosen] : all;
}

/** Görünümü seçilen dönemle saklanacak adrese çevirir. */
export function withPeriod(path: string, period: string): string {
  const [pathname, params] = split(path);
  if (period === FIXED || period === REPORT_DEFAULT) return path;
  params.delete('from');
  params.delete('to');
  params.set('period', period);
  return join(pathname, params);
}

/** Adresin dönemi: adıyla saklıysa o. Yeni kayıtta tarihler hazır bir döneme denkse o önerilir; kayıtlıysa tarihleri sabittir. */
export function periodOf(path: string, businessDay: string | null | undefined, saved: boolean, chosen?: string): string {
  const params = split(path)[1];
  return params.get('period') ?? (saved || secondRange(params) ? undefined : matching(params, businessDay, chosen)[0]) ?? (params.get('from') || params.get('to') ? FIXED : REPORT_DEFAULT);
}

/** İkinci tarih aralığı kaymaz; birincisi kayarsa iki uzunluk ayrılır. */
const secondRange = (params: URLSearchParams) => !!(params.get('from2') || params.get('to2'));

export interface PeriodChoice {
  value: string;
  label: string;
}

/** Kaydederken seçilebilen dönemler; dönemi olmayan raporda boş. */
export function periodChoices(path: string, entry: Pick<CatalogEntry, 'slug' | 'filters'>, businessDay: string | null | undefined): PeriodChoice[] {
  const params = split(path)[1];
  if (!entry.filters.includes('range') || params.get('allTime')) return [];
  const own = params.get('period');
  const cap = reportCap(entry.slug, params, 'auto');
  const keys = new Set([
    ...(secondRange(params) ? [] : [...(params.get('weekly') ? SHORT : PERIODS), ...matching(params, businessDay)].filter((k) => (LONGEST[k] ?? 31) <= cap || SHORT.includes(k))),
    ...(own ? [own] : []),
  ]);
  const from = params.get('from');
  const to = params.get('to');
  return [
    ...datePresets().filter((p) => keys.has(p.key)).map((p) => ({ value: p.key, label: p.label })),
    ...(from || to ? [{ value: FIXED, label: t('Hep aynı tarihler: {tarih}', { tarih: dates(from, to) }) }] : own ? [] : [{ value: REPORT_DEFAULT, label: t('Raporun kendi dönemi') }]),
  ];
}

const dates = (from: string | null, to: string | null) => [...new Set([from, to])].filter((d): d is string => !!d).map((d) => fmtDate(d)).join(' – ');

const canonical = (path: string) => {
  const [pathname, params] = split(path);
  params.sort();
  return join(pathname, params);
};

/**
 * Açık sayfanın kayıtlı karşılığı: seçilen dönemle, tarihleriyle ya da bugün
 * aynı günlere denk gelen dönem adıyla. Dönem seçildiyse öteki dönemin kaydı
 * bu sayfanınki sayılmaz.
 */
export function findSaved<T extends { path: string }>(list: T[] | undefined, path: string, businessDay: string | null | undefined, chosen?: string): T | undefined {
  const named = matching(split(path)[1], businessDay, chosen).map((key) => withPeriod(path, key));
  const asked = (chosen ? [...named, path] : [path, ...named]).map(canonical);
  for (const a of asked) {
    const hit = list?.find((s) => canonical(s.path) === a);
    if (hit) return hit;
  }
  return undefined;
}

/** Kayıtlı görünümün rapor adı (slug); satış raporu değilse null. */
export function savedSlug(path: string): string | null {
  const [pathname] = split(path);
  return pathname.startsWith(`${REPORTS_PATH}/`) ? pathname.slice(REPORTS_PATH.length + 1) : null;
}

/** Süzgeç sayılmayan adres alanları. */
const NOT_FILTER = ['from', 'to', 'period', 'columns', 'limit', 'offset', 'bucket', 'dim', 'measure', 'groupBy', 'allTime', 'weekly'];

/** Kartın alt yazısının parçaları: "Bu hafta", "2 süzgeç", "Seçili sütunlar". */
export function savedSummary(path: string): string[] {
  const params = split(path)[1];
  const period = params.get('period');
  const filters = [...params.keys()].filter((k) => !NOT_FILTER.includes(k)).length;
  return [
    period ? periodLabel(period) : dates(params.get('from'), params.get('to')),
    filters ? t('{n} süzgeç', { n: filters }) : '',
    params.get('columns') ? t('Seçili sütunlar') : '',
  ].filter((x): x is string => !!x);
}
