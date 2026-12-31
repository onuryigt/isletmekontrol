/**
 * Kayıtlı raporlar: süzgeçleri, sütunları ve dönemiyle saklanan rapor
 * görünümü. Dönem istenirse adıyla saklanır (`period=week`) ve her açılışta
 * o günün tarihlerine çevrilir; "Bu hafta" ertesi hafta eski haftayı açmaz.
 */
import { fmtDate } from './format';
import { type CatalogEntry, datePresets, presetNow, REPORTS_PATH } from './salesReports';
import { t } from '../i18n';

/** Sunucunun kabul ettiği en uzun adres. */
export const MAX_VIEW_PATH = 500;

/** Listeden seçilebilen dönemler; en uzunu bir ay, her raporun aralık sınırına sığar. */
const PERIODS = ['today', 'yesterday', 'week', 'prevWeek', '7', '30', 'month', 'prevMonth'];
/** 7 günlük ürün tablosu bir haftadan uzun açılmaz. */
const SHORT = ['today', 'yesterday', 'week', 'prevWeek', '7'];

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

/** Seçili tarihlere bugün denk gelen hazır dönemler; ayın ilk günü birden çok olabilir. */
function matching(params: URLSearchParams, businessDay: string | null | undefined): string[] {
  const from = params.get('from');
  return from ? datePresets(presetNow(businessDay)).filter((p) => p.from === from && p.to === params.get('to')).map((p) => p.key) : [];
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
export function periodOf(path: string, businessDay: string | null | undefined, saved: boolean): string {
  const params = split(path)[1];
  return params.get('period') ?? (saved ? undefined : matching(params, businessDay)[0]) ?? (params.get('from') || params.get('to') ? FIXED : REPORT_DEFAULT);
}

export interface PeriodChoice {
  value: string;
  label: string;
}

/** Kaydederken seçilebilen dönemler; dönemi olmayan raporda boş. */
export function periodChoices(path: string, entry: Pick<CatalogEntry, 'filters'>, businessDay: string | null | undefined): PeriodChoice[] {
  const params = split(path)[1];
  if (!entry.filters.includes('range') || params.get('allTime')) return [];
  const own = params.get('period');
  const keys = new Set([...(params.get('weekly') ? SHORT : PERIODS), ...matching(params, businessDay), ...(own ? [own] : [])]);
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

/** Açık sayfanın kayıtlı karşılığı: tarihleriyle ya da bugün aynı günlere denk gelen dönem adıyla. */
export function findSaved<T extends { path: string }>(list: T[] | undefined, path: string, businessDay: string | null | undefined): T | undefined {
  const params = split(path)[1];
  const asked = new Set([path, ...matching(params, businessDay).map((key) => withPeriod(path, key))].map(canonical));
  return list?.find((s) => asked.has(canonical(s.path)));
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
