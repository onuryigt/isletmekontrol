/**
 * Kasa olacak cihazın yeterliliği: tarayıcı özellikleri, donanım, saat ve
 * internet. Ölçüm bu tarayıcıda yapılır, hiçbir yere gönderilmez. Tarayıcının
 * söylemediği değer "ölçülemedi" diye yazılır, uygun sayılmaz.
 */
import { API_BASE, APP_HEADERS } from '../config';
import { t } from '../i18n';
import { fmtNumber } from './format';

export type CheckState = 'OK' | 'WEAK' | 'BAD' | 'UNKNOWN';
export type CheckKey = 'browser' | 'cpu' | 'memory' | 'screen' | 'storage' | 'clock' | 'latency' | 'speed';
export interface CheckResult {
  key: CheckKey;
  state: CheckState;
  /** Ölçülen değer, okunur biçimde. */
  value: string;
}

/** İki eşik: `good` ve üstü uygun, `min` ve üstü sınırda, altı yetersiz. */
const atLeast = (v: number | null | undefined, good: number, min: number): CheckState => (v === null || v === undefined || !Number.isFinite(v) ? 'UNKNOWN' : v >= good ? 'OK' : v >= min ? 'WEAK' : 'BAD');
const atMost = (v: number | null, good: number, max: number): CheckState => (v === null || !Number.isFinite(v) ? 'UNKNOWN' : v <= good ? 'OK' : v <= max ? 'WEAK' : 'BAD');

const row = (key: CheckKey, state: CheckState, value: string): CheckResult => ({ key, state, value: state === 'UNKNOWN' ? '–' : value });

export function browserCheck(w: Record<string, unknown> = window as never, nav: object = navigator): CheckResult {
  const missing = [
    !('serviceWorker' in nav) && t('internetsiz açılış'),
    !w.indexedDB && t('internetsiz kayıt'),
    !w.EventSource && t('anlık güncelleme'),
    !w.localStorage && t('cihaz eşleme'),
  ].filter((x): x is string => !!x);
  // Bu ikisi olmadan kasa hiç eşleşmez ya da kesintide satış kaybolur.
  return row('browser', !missing.length ? 'OK' : !w.localStorage || !w.indexedDB ? 'BAD' : 'WEAK', missing.length ? t('Eksik: {liste}', { liste: missing.join(', ') }) : t('Gerekenlerin hepsi var'));
}

export async function hardwareChecks(nav: Navigator = navigator, scr: { width: number; height: number } = window.screen): Promise<CheckResult[]> {
  const cores = nav.hardwareConcurrency;
  const memory = (nav as { deviceMemory?: number }).deviceMemory;
  const [long, short] = [Math.max(scr.width, scr.height), Math.min(scr.width, scr.height)];
  let free: number | null = null;
  try {
    const e = await nav.storage?.estimate?.();
    if (e?.quota !== undefined) free = (e.quota - (e.usage ?? 0)) / 1e6;
  } catch {
    // Gizli pencerede ölçülemeyebilir.
  }
  return [
    row('cpu', atLeast(cores || null, 4, 2), t('{n} çekirdek', { n: cores })),
    // Tarayıcı en çok 8 GB der; üstü "8 GB ve üstü" demektir.
    row('memory', atLeast(memory, 4, 2), memory !== undefined && memory >= 8 ? t('8 GB ve üstü') : t('{n} GB', { n: fmtNumber(memory ?? 0) })),
    row('screen', long >= 1024 && short >= 700 ? 'OK' : long >= 800 && short >= 480 ? 'WEAK' : 'BAD', `${scr.width} × ${scr.height}`),
    row('storage', atLeast(free, 500, 100), t('{n} MB boş', { n: fmtNumber(Math.floor(free ?? 0)) })),
  ];
}

const PROBES = 8;
/** Yanıtsız kalan istek bu kadar beklenir; sonra kayıp sayılır. */
const PROBE_TIMEOUT = 4000;

export interface NetEnv {
  fetch: typeof fetch;
  now(): number;
  clock(): number;
  /** Aynı dosyanın ağdan gelen bayt sayısı (sıkıştırılmış); bilinmiyorsa null. */
  bytesOf(url: string): number | null;
  /** İndirme ölçümünde kullanılan, uygulamanın kendi dosyası. */
  asset: string | null;
}

const browserEnv = (): NetEnv => ({
  fetch: window.fetch.bind(window),
  now: () => performance.now(),
  clock: () => Date.now(),
  bytesOf: (url) => {
    const seen = performance.getEntriesByName(new URL(url, location.href).href).at(-1) as PerformanceResourceTiming | undefined;
    return seen?.encodedBodySize || null;
  },
  asset: largestAsset(),
});

/** Sayfada yüklenmiş en büyük kendi dosyamız: ayrıca deneme dosyası indirilmez. */
function largestAsset(): string | null {
  const own = (performance.getEntriesByType('resource') as PerformanceResourceTiming[]).filter((r) => r.name.startsWith(location.origin) && /\.(js|css)(\?|$)/.test(r.name));
  return own.sort((a, b) => b.encodedBodySize - a.encodedBodySize)[0]?.name ?? null;
}

export async function networkChecks(env: NetEnv = browserEnv()): Promise<CheckResult[]> {
  const times: number[] = [];
  let lost = 0;
  let skew: number | null = null;
  for (let i = 0; i < PROBES; i++) {
    const from = env.now();
    const wall = env.clock();
    try {
      const r = await env.fetch(`${API_BASE}/health`, { headers: APP_HEADERS, cache: 'no-store', signal: AbortSignal.timeout(PROBE_TIMEOUT) });
      if (!r.ok) throw new Error('health');
      const took = env.now() - from;
      times.push(took);
      const server = Date.parse(r.headers.get('date') ?? '');
      // Sunucu saati saniyeye yuvarlanır; yolun yarısı eklenir.
      if (skew === null && Number.isFinite(server)) skew = Math.abs(wall + took / 2 - server) / 1000;
    } catch {
      lost++;
    }
  }
  times.sort((a, b) => a - b);
  const middle = times.length ? times[Math.floor(times.length / 2)] : null;
  const latency: CheckState = middle === null ? 'BAD' : lost >= 3 ? 'BAD' : lost && atMost(middle, 200, 600) === 'OK' ? 'WEAK' : atMost(middle, 200, 600);

  let mbps: number | null = null;
  if (env.asset && times.length) {
    try {
      const from = env.now();
      const r = await env.fetch(env.asset, { cache: 'no-store', signal: AbortSignal.timeout(20_000) });
      await r.arrayBuffer();
      const took = (env.now() - from) / 1000;
      const bytes = env.bytesOf(env.asset);
      if (r.ok && bytes && took > 0) mbps = (bytes * 8) / 1e6 / took;
    } catch {
      mbps = null;
    }
  }
  return [
    row('clock', atMost(skew, 60, 300), skew === null ? '' : skew < 5 ? t('Doğru') : t('{n} saniye fark', { n: fmtNumber(Math.round(skew)) })),
    row('latency', latency, middle === null ? t('Sunucuya ulaşılamadı') : lost ? t('{ms} ms, {n} istek yanıtsız', { ms: Math.round(middle), n: lost }) : t('{ms} ms', { ms: Math.round(middle) })),
    row('speed', atLeast(mbps, 4, 1), t('{n} Mbit/sn', { n: fmtNumber(Math.round((mbps ?? 0) * 10) / 10) })),
  ];
}

/** Bütünün sonucu: en kötü ölçüm belirler; ölçülemeyen tek başına engel değildir. */
export function overall(results: CheckResult[]): Exclude<CheckState, 'UNKNOWN'> {
  return results.some((r) => r.state === 'BAD') ? 'BAD' : results.some((r) => r.state === 'WEAK') ? 'WEAK' : 'OK';
}
