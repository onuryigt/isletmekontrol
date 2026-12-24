import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { loggedPath, maskUrls } from './adres-maskesi';

/**
 * Hata takibi: Sentry protokolüyle (envelope) olay gönderir.
 *
 * Ek paket gerektirmez; Sentry, GlitchTip ve Bugsink aynı protokolü kabul eder,
 * hangisi seçilirse yalnızca `SENTRY_DSN` değişir. DSN verilmezse hiçbir şey
 * gönderilmez ve uygulama eskisi gibi çalışır.
 *
 * Kişisel veri (KVKK): istek gövdesi, sorgu dizesi, IP, e-posta ve oturum
 * anahtarı gönderilmez. Kişi yalnızca kimlik numarasıyla (id) geçer. Metinlerde
 * e-posta adresleri ve uzun anahtar benzeri değerler maskelenir.
 */

export type ErrorLevel = 'fatal' | 'error' | 'warning';

export interface ParsedDsn {
  dsn: string;
  publicKey: string;
  envelopeUrl: string;
}

export interface StackFrame {
  function: string;
  filename: string;
  abs_path: string;
  lineno: number;
  colno: number;
  in_app: boolean;
}

export interface ReportInput {
  error?: unknown;
  message?: string;
  stack?: string;
  level?: ErrorLevel;
  /** Hatayı yazan bölüm (Nest günlük bağlamı, ör. NotificationsService). */
  logger?: string;
  request?: { method?: string; path?: string; requestId?: string };
  user?: { id?: string; accountId?: string };
  tags?: Record<string, string>;
}

export interface ErrorReporterOptions {
  dsn: string;
  release?: string;
  environment?: string;
  serverName?: string;
  platform?: string;
  /** Dakikada en çok kaç olay (taşkını önler). */
  maxPerMinute?: number;
  /** Aynı hata en çok bu kadar milisaniyede bir gönderilir. */
  dedupeMs?: number;
  /** Çökme anında olayın yazılacağı klasör (açılışta gönderilir). */
  spoolDir?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export function parseDsn(dsn: string | undefined | null): ParsedDsn | null {
  if (!dsn || !dsn.trim()) return null;
  try {
    const u = new URL(dsn.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    const publicKey = decodeURIComponent(u.username);
    const segments = u.pathname.split('/').filter(Boolean);
    const projectId = segments.pop();
    if (!publicKey || !projectId) return null;
    const prefix = segments.length ? `/${segments.join('/')}` : '';
    return { dsn: dsn.trim(), publicKey, envelopeUrl: `${u.protocol}//${u.host}${prefix}/api/${projectId}/envelope/` };
  } catch {
    return null;
  }
}

const FRAME_RE = /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?\s*$/;

/** V8 yığın izini Sentry çerçevelerine çevirir (en eski çağrı başta). */
export function parseStack(stack: string | undefined): StackFrame[] {
  if (!stack) return [];
  const frames: StackFrame[] = [];
  for (const line of stack.split('\n')) {
    const m = FRAME_RE.exec(line);
    if (!m) continue;
    const file = m[2].replace(/^file:\/\//, '');
    frames.push({
      function: m[1] || '<anonymous>',
      filename: file,
      abs_path: file,
      lineno: Number(m[3]),
      colno: Number(m[4]),
      in_app: !file.includes('node_modules') && !file.startsWith('node:'),
    });
  }
  return frames.reverse().slice(-50);
}

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const BEARER_RE = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi;
const JWT_RE = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g;
const URL_CRED_RE = /(\w+:\/\/)[^/\s:@]+:[^/\s@]+@/g;

/** Metindeki kişisel ve gizli değerleri maskeler. */
export function scrub(text: string): string {
  return maskUrls(text)
    .replace(URL_CRED_RE, '$1[gizli]@')
    .replace(JWT_RE, '[gizli]')
    .replace(BEARER_RE, '$1 [gizli]')
    .replace(EMAIL_RE, '[e-posta]');
}

/** Aynı türden hataları tek başlıkta toplamak için değişken kısımları atar. */
export function normalizeForFingerprint(text: string): string {
  return scrub(text)
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '{id}')
    .replace(/\b(?=[a-z0-9]*\d)[a-z0-9]{16,}\b/gi, '{id}')
    .replace(/\d+/g, '{n}')
    .slice(0, 200);
}

function errorParts(input: ReportInput): { type: string; value: string; stack?: string } | null {
  const e = input.error;
  if (e instanceof Error) {
    return { type: e.name || 'Error', value: e.message, stack: e.stack };
  }
  if (input.stack) {
    const firstLine = input.stack.split('\n')[0] ?? '';
    const m = /^([A-Za-z_$][\w$]*(?:Error|Exception)):\s*(.*)$/.exec(firstLine);
    return { type: m?.[1] ?? 'Error', value: input.message ?? m?.[2] ?? firstLine, stack: input.stack };
  }
  return null;
}

function safeString(v: unknown): string {
  if (typeof v === 'string') return v;
  try {
    return JSON.stringify(v) ?? String(v);
  } catch {
    return String(v);
  }
}

export class ErrorReporter {
  private readonly parsed: ParsedDsn;
  private readonly inFlight = new Set<Promise<void>>();
  private readonly lastSent = new Map<string, number>();
  private windowStart = 0;
  private windowCount = 0;
  private lastFailureNote = 0;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly options: ErrorReporterOptions) {
    const parsed = parseDsn(options.dsn);
    if (!parsed) throw new Error('SENTRY_DSN geçersiz (ör. https://anahtar@ornek.com/1).');
    this.parsed = parsed;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? Date.now;
  }

  /** Ortam değişkenlerinden kurar; DSN yoksa ya da geçersizse null (takip kapalı). */
  static fromEnv(env: NodeJS.ProcessEnv = process.env): ErrorReporter | null {
    const dsn = env.SENTRY_DSN?.trim();
    if (!dsn) return null;
    if (!parseDsn(dsn)) {
      process.stderr.write('Hata takibi kapalı: SENTRY_DSN geçersiz.\n');
      return null;
    }
    return new ErrorReporter({
      dsn,
      release: env.APP_RELEASE || undefined,
      environment: env.SENTRY_ENVIRONMENT || (env.NODE_ENV === 'production' ? 'production' : 'development'),
      spoolDir: env.ERROR_SPOOL_DIR || path.join(os.tmpdir(), 'isletme-hatalar'),
      maxPerMinute: Number(env.SENTRY_MAX_EVENTS_PER_MINUTE ?? 30) || 30,
    });
  }

  get envelopeUrl() {
    return this.parsed.envelopeUrl;
  }

  /** Olayı oluşturur (gönderim kararı ayrı). */
  buildEvent(input: ReportInput): Record<string, unknown> {
    const parts = errorParts(input);
    const level = input.level ?? 'error';
    const message = input.message ?? (input.error !== undefined && !(input.error instanceof Error) ? safeString(input.error) : undefined);
    const event: Record<string, unknown> = {
      event_id: randomUUID().replace(/-/g, ''),
      timestamp: this.now() / 1000,
      platform: this.options.platform ?? 'node',
      level,
      logger: input.logger,
      release: this.options.release,
      environment: this.options.environment,
      server_name: this.options.serverName ?? os.hostname(),
    };
    if (parts) {
      event.exception = {
        values: [
          {
            type: parts.type,
            value: scrub(parts.value).slice(0, 2000),
            stacktrace: { frames: parseStack(parts.stack) },
          },
        ],
      };
      if (message && message !== parts.value) event.message = { formatted: scrub(message).slice(0, 2000) };
    } else {
      event.message = { formatted: scrub(message ?? 'Bilinmeyen hata').slice(0, 2000) };
    }
    const fingerprintText = parts ? `${parts.type}:${message ?? parts.value}` : (message ?? '');
    event.fingerprint = [input.logger ?? '-', normalizeForFingerprint(fingerprintText)];
    if (input.request?.method || input.request?.path) {
      event.request = { method: input.request.method, url: input.request.path && loggedPath(input.request.path) };
    }
    const tags: Record<string, string> = { ...(input.tags ?? {}) };
    if (input.request?.requestId) tags.request_id = input.request.requestId;
    if (input.user?.accountId) tags.account_id = input.user.accountId;
    if (Object.keys(tags).length) event.tags = tags;
    if (input.user?.id) event.user = { id: input.user.id };
    return event;
  }

  /** Hata bildirir. Taşkın ve tekrar sınırına takılırsa false. Asla hata fırlatmaz. */
  capture(input: ReportInput): boolean {
    try {
      const event = this.buildEvent(input);
      if (!this.allow((event.fingerprint as string[]).join('|'))) return false;
      this.track(this.send(event));
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Süreç çökerken (eşzamanlı): olay diske yazılır, bir sonraki açılışta
   * `sendSpooled` ile gönderilir. Ağ isteği çökme anında tamamlanamaz.
   */
  captureCrashSync(error: unknown, origin = 'uncaughtException') {
    const dir = this.options.spoolDir;
    if (!dir) return;
    try {
      const event = this.buildEvent({ error, level: 'fatal', logger: 'process', tags: { origin } });
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(path.join(dir, `${event.event_id as string}.json`), JSON.stringify(event), { mode: 0o600 });
    } catch {
      // Çökme anında yapılacak başka bir şey yok.
    }
  }

  /** Önceki çökmelerden kalan olayları gönderir ve siler. */
  async sendSpooled(): Promise<number> {
    const dir = this.options.spoolDir;
    if (!dir || !fs.existsSync(dir)) return 0;
    let sent = 0;
    for (const name of fs.readdirSync(dir).filter((n) => n.endsWith('.json')).slice(0, 20)) {
      const file = path.join(dir, name);
      try {
        const event = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
        if (await this.send(event)) sent++;
      } catch {
        // bozuk dosya: silinir
      }
      fs.rmSync(file, { force: true });
    }
    return sent;
  }

  /** Bekleyen gönderimlerin bitmesini (en çok `timeoutMs`) bekler. */
  async flush(timeoutMs = 2000): Promise<void> {
    if (!this.inFlight.size) return;
    await Promise.race([Promise.allSettled([...this.inFlight]), new Promise((r) => setTimeout(r, timeoutMs).unref())]);
  }

  private allow(fingerprint: string): boolean {
    const now = this.now();
    if (now - this.windowStart >= 60_000) {
      this.windowStart = now;
      this.windowCount = 0;
    }
    if (this.windowCount >= (this.options.maxPerMinute ?? 30)) return false;
    const last = this.lastSent.get(fingerprint);
    if (last !== undefined && now - last < (this.options.dedupeMs ?? 60_000)) return false;
    if (this.lastSent.size >= 500) this.lastSent.clear();
    this.lastSent.set(fingerprint, now);
    this.windowCount++;
    return true;
  }

  private track(p: Promise<unknown>) {
    const done = p.then(
      () => undefined,
      () => undefined,
    );
    this.inFlight.add(done);
    void done.finally(() => this.inFlight.delete(done));
  }

  private async send(event: Record<string, unknown>): Promise<boolean> {
    const header = { event_id: event.event_id, sent_at: new Date(this.now()).toISOString(), dsn: this.parsed.dsn };
    const body = `${JSON.stringify(header)}\n${JSON.stringify({ type: 'event' })}\n${JSON.stringify(event)}\n`;
    try {
      const res = await this.fetchImpl(this.parsed.envelopeUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-sentry-envelope',
          'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${this.parsed.publicKey}, sentry_client=isletme-api/1.0`,
        },
        body,
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 5000),
      });
      if (!res.ok) this.noteFailure(`HTTP ${res.status}`);
      return res.ok;
    } catch (e) {
      this.noteFailure((e as Error).message);
      return false;
    }
  }

  /** Gönderim hatası günlüğe yazılır (dakikada en çok bir kez, döngüye girmesin diye doğrudan stderr). */
  private noteFailure(reason: string) {
    const now = this.now();
    if (now - this.lastFailureNote < 60_000) return;
    this.lastFailureNote = now;
    process.stderr.write(`${JSON.stringify({ level: 'warn', context: 'ErrorReporter', message: `Hata takibine gönderilemedi: ${reason}` })}\n`);
  }
}
