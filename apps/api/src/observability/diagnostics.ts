import { CallHandler, ConflictException, ExecutionContext, HttpException, Injectable, NestInterceptor } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { tap } from 'rxjs';
import { currentRequestMeta } from '../db/request-context';

// Only literal server codes. Never retain a message, arbitrary code, request ID,
// raw URL, request body or client-provided account header.
const allowed = new Set([
  'POS_SESSION_REQUIRED', 'POS_TERMINAL_NOT_PAIRED', 'POS_BRANCH_CLOSED',
  'ACCOUNT_READ_ONLY', 'ACCOUNT_SUSPENDED', 'MODULE_DISABLED', 'SHIFT_CONFLICT',
  'EMAIL_NOT_VERIFIED', 'BRANCH_LIMIT', 'PLATFORM_VIEW_READ_ONLY', 'MEMBER_VIEW_READ_ONLY', 'PLATFORM_SESSION_REQUIRED',
]);
@Injectable()
export class DiagnosticCodes implements NestInterceptor {
  intercept(_: ExecutionContext, next: CallHandler) {
    return next.handle().pipe(tap({ error: (error: unknown) => {
      if (!(error instanceof HttpException)) return;
      const response = error.getResponse();
      if (response && typeof response === 'object' && 'code' in response &&
          typeof response.code === 'string' && allowed.has(response.code)) {
        currentRequestMeta().diagnosticCode = response.code;
      }
    } }));
  }
}

type Event = {
  id: string; at: number; status: number; code: string; ms: number;
  method: string; route: string; accountId: string | null; debug: boolean;
};
type Window = { accountId: string; id: string; start: number; until: number };
const minute = 60_000;
const maxEvents = 200;
const maxWindows = 10;
const slow = 2000;
const methods = new Set(['GET', 'PUT', 'POST', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);

@Injectable()
export class Diagnostics {
  private readonly windows = new Map<string, Window>();
  private readonly issues: Event[] = [];
  private readonly traces: Event[] = [];
  private readonly counts = new Map<number, { requests: number; errors: number; slow: number; rejects: number }>();
  private changing = false;
  private readonly instance = randomUUID().slice(0, 8);

  middleware(req: Request & { access?: {accountId: string} }, res: Response, next: NextFunction) {
    const meta = currentRequestMeta();
    const id = randomUUID();
    const started = Date.now();
    const timer = performance.now();
    res.setHeader('X-Diagnostic-Id', id);
    res.once('finish', () => {
      // Only Express's registered template (e.g. /tickets/:id), never req.path.
      const template: unknown = req.route?.path;
      const route = typeof template === 'string' && /^\/[a-zA-Z0-9/:_.*{}-]{0,180}$/.test(template) ? template : '—';
      if (route.startsWith('/platform/diagnostics') || (route.startsWith('/health') && res.statusCode < 500)) return;
      const ms = Math.max(0, Math.round(performance.now() - timer));
      this.record({
        id, at: Date.now(), status: res.statusCode, ms, route,
        code: meta.diagnosticCode || 'HTTP_' + res.statusCode,
        method: methods.has(req.method) ? req.method : '—',
        accountId: req.access?.accountId ?? meta.diagnosticTerminalAccount ?? null,
      }, started);
    });
    next();
  }

  private prune(now: number) {
    for (const [key, value] of this.windows) if (value.until <= now) this.windows.delete(key);
    const cutoff = Math.floor(now / minute) - 14;
    for (const key of this.counts.keys()) if (key < cutoff) this.counts.delete(key);
    for (const events of [this.issues, this.traces]) {
      while (events.length && events[0].at <= now - 60 * minute) events.shift();
    }
  }

  record(event: Omit<Event, 'debug'>, started: number) {
    const slot = Math.floor(event.at / minute);
    if (!this.counts.has(slot)) this.prune(event.at);
    const bucket = this.counts.get(slot) ?? { requests: 0, errors: 0, slow: 0, rejects: 0 };
    this.counts.set(slot, bucket);
    bucket.requests++;
    if (event.status >= 500) bucket.errors++;
    else if (event.status >= 400) bucket.rejects++;
    if (event.ms >= slow) bucket.slow++;
    const window = event.accountId && this.windows.get(event.accountId);
    const debug = !!window && window.start <= started && window.until > event.at;
    const issue = event.status >= 500 || event.ms >= slow;
    if (!debug && !issue) return;
    // Preserve serious incidents even if a busy customer fills the debug buffer.
    const events = issue ? this.issues : this.traces;
    events.push({ ...event, debug });
    if (events.length > maxEvents) events.shift();
  }

  snapshot(now = Date.now()) {
    this.prune(now);
    const counts = { requests: 0, errors: 0, slow: 0, rejects: 0 };
    for (const row of this.counts.values()) {
      counts.requests += row.requests;
      counts.errors += row.errors;
      counts.slow += row.slow;
      counts.rejects += row.rejects;
    }
    return { now, counts, instance: this.instance, slow, maxEvents, maxWindows,
      windows: [...this.windows.values()],
      events: [...this.issues, ...this.traces].sort((a,b) => b.at - a.at) };
  }

  // No window takes effect before the durable audit write succeeds. Serialize
  // the infrequent toggles only; API requests never wait on debug operations.
  async toggle(accountId: string, minutes: number, expected: string | undefined,
    audit: (id: string) => Promise<void>) {
    if (this.changing) throw new ConflictException('Tanılama ayarı değişiyor. Yenileyip tekrar deneyin.');
    this.prune(Date.now());
    const active = this.windows.get(accountId);
    if (minutes ? (active || expected) : (!active || expected !== active.id)) {
      throw new ConflictException('İzleme durumu değişti. Listeyi yenileyin.');
    }
    if (minutes && this.windows.size >= maxWindows) throw new ConflictException('Önce bir izlemeyi durdurun.');
    this.changing = true;
    try {
      const id = active?.id ?? randomUUID();
      await audit(id);
      const start = Date.now();
      if (minutes) this.windows.set(accountId, { id, accountId, start, until: start + minutes * minute });
      else this.windows.delete(accountId);
      return { ok: true };
    } finally {
      this.changing = false;
    }
  }
}
