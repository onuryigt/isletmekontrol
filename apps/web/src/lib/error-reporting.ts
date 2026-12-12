/**
 * Tarayıcı hata takibi (Sentry protokolü; Sentry, GlitchTip ve Bugsink kabul eder).
 *
 * Adres (DSN) derlemeye gömülmez: sunucu açılışta `/runtime-config.js` ile
 * verir (deploy/Caddyfile, WEB_SENTRY_DSN). Boşsa hiçbir şey gönderilmez.
 *
 * Kişisel veri: sayfa adresi sorgu ve # kısmı olmadan gider; kişi, e-posta,
 * form içeriği gönderilmez; metinlerdeki e-posta ve anahtarlar maskelenir.
 */

export interface RuntimeErrorConfig {
  dsn: string;
  release?: string;
  environment?: string;
}

interface Frame {
  function: string;
  filename: string;
  lineno?: number;
  colno?: number;
  in_app: boolean;
}

declare global {
  interface Window {
    __APP_ERROR_DSN__?: string;
    __APP_RELEASE__?: string;
    __APP_ENV__?: string;
  }
}

export function readRuntimeConfig(w: Window = window): RuntimeErrorConfig | null {
  const dsn = (w.__APP_ERROR_DSN__ ?? '').trim();
  if (!dsn) return null;
  return { dsn, release: w.__APP_RELEASE__ || undefined, environment: w.__APP_ENV__ || 'production' };
}

export function envelopeTarget(dsn: string): { url: string; key: string } | null {
  try {
    const u = new URL(dsn);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    const segments = u.pathname.split('/').filter(Boolean);
    const projectId = segments.pop();
    const key = decodeURIComponent(u.username);
    if (!key || !projectId) return null;
    const prefix = segments.length ? `/${segments.join('/')}` : '';
    // Tarayıcıda özel başlık yerine sorgu: CORS ön isteği gerekmesin.
    return {
      key,
      url: `${u.protocol}//${u.host}${prefix}/api/${projectId}/envelope/?sentry_version=7&sentry_key=${encodeURIComponent(key)}&sentry_client=isletme-web%2F1.0`,
    };
  } catch {
    return null;
  }
}

// Chrome: "    at fn (url:1:2)"; Firefox/Safari: "fn@url:1:2"
const CHROME_RE = /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?\s*$/;
const GECKO_RE = /^\s*(.*?)@(.+?):(\d+):(\d+)\s*$/;

export function parseBrowserStack(stack: string | undefined, origin = location.origin): Frame[] {
  if (!stack) return [];
  const frames: Frame[] = [];
  for (const line of stack.split('\n')) {
    const m = CHROME_RE.exec(line) ?? GECKO_RE.exec(line);
    if (!m) continue;
    frames.push({
      function: m[1] || '<anonymous>',
      filename: m[2],
      lineno: Number(m[3]),
      colno: Number(m[4]),
      in_app: m[2].startsWith(origin),
    });
  }
  return frames.reverse().slice(-50);
}

export function scrub(text: string): string {
  return text
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[gizli]')
    .replace(/\b(Bearer)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [gizli]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[e-posta]');
}

function randomId() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface Reporter {
  capture(error: unknown, extra?: { mechanism?: string; componentStack?: string }): boolean;
}

export function createReporter(
  config: RuntimeErrorConfig,
  deps: { fetchImpl?: typeof fetch; now?: () => number; pageUrl?: () => string; userAgent?: string } = {},
): Reporter | null {
  const target = envelopeTarget(config.dsn);
  if (!target) return null;
  const fetchImpl = deps.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const now = deps.now ?? Date.now;
  const pageUrl = deps.pageUrl ?? (() => `${location.origin}${location.pathname}`);
  const seen = new Map<string, number>();
  let windowStart = 0;
  let count = 0;

  return {
    capture(error, extra = {}) {
      try {
        const err = error instanceof Error ? error : new Error(typeof error === 'string' ? error : safeString(error));
        const value = scrub(err.message || String(error)).slice(0, 2000);
        const key = `${err.name}:${value}`;
        const t = now();
        if (t - windowStart >= 60_000) {
          windowStart = t;
          count = 0;
        }
        const last = seen.get(key);
        if (count >= 10 || (last !== undefined && t - last < 60_000)) return false;
        if (seen.size > 200) seen.clear();
        seen.set(key, t);
        count++;
        const event: Record<string, unknown> = {
          event_id: randomId(),
          timestamp: t / 1000,
          platform: 'javascript',
          level: 'error',
          release: config.release,
          environment: config.environment,
          exception: {
            values: [
              {
                type: err.name || 'Error',
                value,
                stacktrace: { frames: parseBrowserStack(err.stack) },
                mechanism: { type: extra.mechanism ?? 'generic', handled: false },
              },
            ],
          },
          request: { url: pageUrl(), headers: { 'User-Agent': deps.userAgent ?? navigator.userAgent } },
          tags: { arayuz: 'web' },
        };
        if (extra.componentStack) event.contexts = { react: { componentStack: extra.componentStack.slice(0, 4000) } };
        const body = `${JSON.stringify({ event_id: event.event_id, sent_at: new Date(t).toISOString() })}\n${JSON.stringify({ type: 'event' })}\n${JSON.stringify(event)}\n`;
        void fetchImpl(target.url, { method: 'POST', body, keepalive: true, headers: { 'Content-Type': 'text/plain;charset=UTF-8' } }).catch(
          () => undefined,
        );
        return true;
      } catch {
        return false;
      }
    },
  };
}

function safeString(v: unknown) {
  try {
    return JSON.stringify(v) ?? String(v);
  } catch {
    return String(v);
  }
}

let active: Reporter | null = null;

/** Hata bildirir (takip kapalıysa bir şey yapmaz). */
export function reportError(error: unknown, extra?: { mechanism?: string; componentStack?: string }) {
  return active?.capture(error, extra) ?? false;
}

/** Açılışta bir kez: yakalanmamış hataları ve reddedilen sözleri dinler. */
export function initErrorReporting(w: Window = window): boolean {
  const config = readRuntimeConfig(w);
  if (!config) return false;
  active = createReporter(config);
  if (!active) return false;
  w.addEventListener('error', (e) => {
    if (e.error) reportError(e.error, { mechanism: 'onerror' });
  });
  w.addEventListener('unhandledrejection', (e) => reportError(e.reason, { mechanism: 'onunhandledrejection' }));
  return true;
}
