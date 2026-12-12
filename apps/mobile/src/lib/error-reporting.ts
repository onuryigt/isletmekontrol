import Constants from 'expo-constants';
import { Platform } from 'react-native';

/**
 * Uygulama hata takibi (Sentry protokolü; Sentry, GlitchTip ve Bugsink kabul eder).
 *
 * Adres derlemede verilir: EXPO_PUBLIC_SENTRY_DSN (EAS derleme ortamında).
 * Boşsa hiçbir şey gönderilmez. Kişi, e-posta, konum gönderilmez; metinlerdeki
 * e-posta ve anahtarlar maskelenir. Yerel (native) çökmeler bu kapsamda değil:
 * yalnızca JavaScript hataları (docs/asama-14.md).
 */

export interface MobileErrorConfig {
  dsn: string;
  release?: string;
  environment?: string;
}

type GlobalHandler = (error: unknown, isFatal?: boolean) => void;
interface ErrorUtilsLike {
  getGlobalHandler(): GlobalHandler;
  setGlobalHandler(handler: GlobalHandler): void;
}

export function envelopeTarget(dsn: string): string | null {
  try {
    const u = new URL(dsn);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    const segments = u.pathname.split('/').filter(Boolean);
    const projectId = segments.pop();
    const key = decodeURIComponent(u.username);
    if (!key || !projectId) return null;
    const prefix = segments.length ? `/${segments.join('/')}` : '';
    return `${u.protocol}//${u.host}${prefix}/api/${projectId}/envelope/?sentry_version=7&sentry_key=${encodeURIComponent(key)}&sentry_client=isletme-mobil%2F1.0`;
  } catch {
    return null;
  }
}

export function scrub(text: string): string {
  return text
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[gizli]')
    .replace(/\b(Bearer)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [gizli]')
    .replace(/ExponentPushToken\[[^\]]+\]/g, '[gizli]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[e-posta]');
}

// Hermes/JSC: "fn@file:1:2" ya da "    at fn (file:1:2)"
const AT_RE = /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?\s*$/;
const AT_SIGN_RE = /^\s*(.*?)@(.+?):(\d+):(\d+)\s*$/;

export function parseStack(stack: string | undefined) {
  if (!stack) return [];
  const frames: { function: string; filename: string; lineno: number; colno: number; in_app: boolean }[] = [];
  for (const line of stack.split('\n')) {
    const m = AT_RE.exec(line) ?? AT_SIGN_RE.exec(line);
    if (!m) continue;
    frames.push({ function: m[1] || '<anonymous>', filename: m[2], lineno: Number(m[3]), colno: Number(m[4]), in_app: !m[2].includes('node_modules') });
  }
  return frames.reverse().slice(-50);
}

function randomId() {
  let s = '';
  for (let i = 0; i < 32; i++) s += Math.floor(Math.random() * 16).toString(16);
  return s;
}

export function createReporter(config: MobileErrorConfig, deps: { fetchImpl?: typeof fetch; now?: () => number } = {}) {
  const url = envelopeTarget(config.dsn);
  if (!url) return null;
  const fetchImpl = deps.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const now = deps.now ?? Date.now;
  const seen = new Map<string, number>();
  let windowStart = 0;
  let count = 0;
  return {
    capture(error: unknown, isFatal = false): boolean {
      try {
        const err = error instanceof Error ? error : new Error(String(error));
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
        const event = {
          event_id: randomId(),
          timestamp: t / 1000,
          platform: 'javascript',
          level: isFatal ? 'fatal' : 'error',
          release: config.release,
          environment: config.environment,
          exception: {
            values: [{ type: err.name || 'Error', value, stacktrace: { frames: parseStack(err.stack) }, mechanism: { type: 'onerror', handled: false } }],
          },
          contexts: { os: { name: Platform.OS, version: String(Platform.Version ?? '') } },
          tags: { arayuz: 'mobil' },
        };
        const body = `${JSON.stringify({ event_id: event.event_id, sent_at: new Date(t).toISOString() })}\n${JSON.stringify({ type: 'event' })}\n${JSON.stringify(event)}\n`;
        void fetchImpl(url, { method: 'POST', body, headers: { 'Content-Type': 'text/plain;charset=UTF-8' } }).catch(() => undefined);
        return true;
      } catch {
        return false;
      }
    },
  };
}

export function configFromEnv(
  dsn: string | undefined = process.env.EXPO_PUBLIC_SENTRY_DSN,
  release: string | undefined = Constants.expoConfig?.version,
  environment: string | undefined = process.env.EXPO_PUBLIC_APP_ENV,
): MobileErrorConfig | null {
  if (!dsn?.trim()) return null;
  return { dsn: dsn.trim(), release, environment: environment || (__DEV__ ? 'development' : 'production') };
}

/**
 * Açılışta bir kez: yakalanmamış JavaScript hatalarını bildirir, sonra
 * React Native'in kendi işleyicisine (kırmızı ekran / kapanma) bırakır.
 */
export function initErrorReporting(
  config: MobileErrorConfig | null = configFromEnv(),
  errorUtils: ErrorUtilsLike | undefined = (globalThis as unknown as { ErrorUtils?: ErrorUtilsLike }).ErrorUtils,
  fetchImpl?: typeof fetch,
): boolean {
  if (!config || !errorUtils) return false;
  const reporter = createReporter(config, { fetchImpl });
  if (!reporter) return false;
  const previous = errorUtils.getGlobalHandler();
  errorUtils.setGlobalHandler((error, isFatal) => {
    reporter.capture(error, Boolean(isFatal));
    previous(error, isFatal);
  });
  return true;
}
