import { ConsoleLogger, LogLevel } from '@nestjs/common';

import { currentDbContext, currentRequestMeta } from '../db/request-context';
import { maskUrls } from './adres-maskesi';
import { ErrorReporter, ErrorLevel } from './error-reporter';

const UNMASKED = new Set(['Mail', 'Sms']);
const LEVELS: LogLevel[] = ['fatal', 'error', 'warn', 'log', 'debug', 'verbose'];

/** `LOG_LEVEL` (ör. log) ve üstündeki seviyeler; geçersizse varsayılan log. */
export function logLevelsFromEnv(value: string | undefined): LogLevel[] {
  const idx = LEVELS.indexOf((value ?? 'log').trim().toLowerCase() as LogLevel);
  return LEVELS.slice(0, (idx < 0 ? LEVELS.indexOf('log') : idx) + 1);
}

/** `LOG_FORMAT=json|text`; boşsa üretimde json (kayıt toplayıcılar satır satır okur). */
export function useJsonLogs(env: NodeJS.ProcessEnv = process.env): boolean {
  const f = env.LOG_FORMAT?.trim().toLowerCase();
  if (f === 'json') return true;
  if (f === 'text') return false;
  return env.NODE_ENV === 'production';
}

/**
 * Uygulamanın günlük yazıcısı.
 *
 * - İletide ve yığın izinde geçen adreslerin gizli parçası maskelenir. Yalnız
 *   geliştirmede iletiyi günlüğe yazan e-posta ve SMS sürücüleri dışarıdadır:
 *   onların işi bağlantıyı göstermektir.
 * - Üretimde her satır tek bir JSON nesnesi (seviye, zaman, bağlam, istek no).
 * - `error` ve `fatal` seviyesindeki her kayıt, hata takibi açıksa olay olarak
 *   da gönderilir. Nest'in yakalanmamış istek hataları (ExceptionsHandler),
 *   zamanlayıcı ve gönderim hataları böylece tek yoldan takibe düşer.
 */
export class AppLogger extends ConsoleLogger {
  constructor(
    private readonly reporter: ErrorReporter | null,
    options: { json: boolean; logLevels: LogLevel[] },
  ) {
    super({ json: options.json, logLevels: options.logLevels, prefix: 'isletme-api' });
  }

  static fromEnv(reporter: ErrorReporter | null, env: NodeJS.ProcessEnv = process.env) {
    return new AppLogger(reporter, { json: useJsonLogs(env), logLevels: logLevelsFromEnv(env.LOG_LEVEL) });
  }

  override error(message: any, ...optionalParams: any[]) {
    super.error(message, ...optionalParams);
    this.report('error', [message, ...optionalParams]);
  }

  override fatal(message: any, ...optionalParams: any[]) {
    super.fatal(message, ...optionalParams);
    this.report('fatal', [message, ...optionalParams]);
  }

  protected override getJsonLogObject(
    message: unknown,
    options: { context: string; logLevel: LogLevel; writeStreamType?: 'stdout' | 'stderr'; errorStack?: unknown },
  ) {
    const base = super.getJsonLogObject(message, options);
    if (!UNMASKED.has(options.context)) {
      if (typeof base.message === 'string') base.message = maskUrls(base.message);
      else if (base.message instanceof Error) base.message = maskUrls(String(base.message));
      if (typeof base.stack === 'string') base.stack = maskUrls(base.stack);
    }
    const requestId = currentRequestMeta().requestId;
    return requestId ? { ...base, requestId } : base;
  }

  protected override formatMessage(...args: Parameters<ConsoleLogger['formatMessage']>) {
    const line = super.formatMessage(...args);
    return [...UNMASKED].some((c) => args[4].includes(`[${c}]`)) ? line : maskUrls(line);
  }

  protected override printStackTrace(stack: string) {
    super.printStackTrace(stack && maskUrls(stack));
  }

  private report(level: ErrorLevel, args: unknown[]) {
    if (!this.reporter) return;
    try {
      const { messages, context, stack } = this.getContextAndStackAndMessagesToPrint(args);
      const first = messages[0];
      const meta = currentRequestMeta();
      const db = currentDbContext();
      this.reporter.capture({
        level,
        error: first instanceof Error ? first : undefined,
        message: first instanceof Error ? undefined : messages.map((m) => (typeof m === 'string' ? m : safeJson(m))).join(' '),
        stack: typeof stack === 'string' ? stack : undefined,
        logger: context,
        request: { method: meta.method, path: meta.path, requestId: meta.requestId },
        user: { id: db?.userId, accountId: db?.accountId },
      });
    } catch {
      // Hata takibi günlük yazmayı asla bozmaz.
    }
  }
}

function safeJson(v: unknown): string {
  try {
    return JSON.stringify(v) ?? String(v);
  } catch {
    return String(v);
  }
}
