/**
 * Kuyruktaki olayları alıcılara gönderir (en az bir kez).
 *
 * Satır alınır, işlem kapanır, sonra ağa çıkılır: yavaş alıcı ne veritabanı bağlantısı
 * ne kilit tutar. Her alıcının gönderimi ayrı yürür; biri takılınca ötekiler beklemez.
 * Gönderim sonucu yazılamadan süreç kapanırsa satır `LEASE_MS` sonra yeniden gönderilir;
 * alıcı `id` ile tekrarı ayıklar.
 *
 * `WEBHOOK_DISPATCH_TICK_MS` verilmezse kurulumda 5 saniyede bir bakar, geliştirmede ve testte kapalıdır. 0 kapatır.
 */
import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { audit } from '../audit/audit';
import { effectiveAccountState } from '../billing/account-state';
import { PrismaService, Tx } from '../db/prisma.service';
import { t } from '../i18n/dictionary';
import { branchBlocks } from '../modules/branch-policy';
import { isModuleEnabled } from '../modules/module-state';
import { NotificationsService } from '../notifications/notifications.service';
import { openConnectionSecret } from '../pos-hub/secret';
import { eventBody, WEBHOOK_TEST_EVENT } from './webhook-events';
import { SendResult, signatureHeader, WebhookTransport } from './webhook-transport';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** n. başarısız denemeden sonra beklenen süre; liste bitince gönderim FAILED olur (yaklaşık iki gün). */
export const WEBHOOK_RETRY_MS = [MINUTE, 5 * MINUTE, 15 * MINUTE, HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR, 24 * HOUR];
/** Bu süre boyunca hiçbir gönderim başarılı olmadıysa adres durdurulur. */
export const WEBHOOK_PAUSE_AFTER_MS = 72 * HOUR;
const BATCH = 20;
const BUDGET_MS = 20_000;
const LEASE_MS = 2 * MINUTE;
const HOLD_MS = 15 * MINUTE;
const MAX_PARALLEL = 10;
const MAX_PER_ACCOUNT = 3;
const LOG_KEEP = 20;

interface Claimed {
  id: string;
  event: string;
  eventId: string;
  payload: Prisma.JsonValue;
  attempts: number;
  attemptLog: Prisma.JsonValue;
}
interface EndpointSecrets {
  id: string;
  url: string;
  secretEnc: string | null;
  previousSecretEnc: string | null;
  previousSecretUntil: Date | null;
}

/** Alıcı yanıt vermiyor (4xx dışı): sıradakiler de denenip hakları harcanmasın. */
const unreachable = (r: SendResult) => !r.ok && (r.status === null || r.status >= 500 || r.status === 429);

/** Kuyruğa bakma aralığı (ms); 0 kapalı. */
export function dispatchTickMs(env: NodeJS.ProcessEnv) {
  const ms = Number(env.WEBHOOK_DISPATCH_TICK_MS?.trim() || (env.NODE_ENV === 'production' ? 5000 : 0));
  return Number.isFinite(ms) && ms > 0 ? Math.max(1000, ms) : 0;
}

@Injectable()
export class WebhookDispatcher implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('Webhook');
  private readonly inFlight = new Map<string, string>();
  private timer?: NodeJS.Timeout;
  private looking = false;
  private stopping = false;

  constructor(
    private readonly db: PrismaService,
    private readonly transport: WebhookTransport,
    private readonly notifications: NotificationsService,
  ) {}

  onApplicationBootstrap() {
    const ms = dispatchTickMs(process.env);
    if (!ms) return;
    this.timer = setInterval(() => void this.tick(), ms);
    this.timer.unref();
  }

  onApplicationShutdown() {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
  }

  private async tick() {
    if (this.looking || this.stopping) return;
    this.looking = true;
    try {
      await this.start();
    } catch (e) {
      this.logger.error(`Olay kuyruğu okunamadı: ${(e as Error).message}`);
    } finally {
      this.looking = false;
    }
  }

  /** Sırası gelen alıcıların gönderimini başlatır; `accountId` verilirse yalnız o hesap (testler). */
  async start(opts: { accountId?: string; now?: Date } = {}): Promise<Promise<void>[]> {
    const now = opts.now ?? new Date();
    const due = await this.db.run({}, (tx) => tx.$queryRaw<{ account_id: string; endpoint_id: string }[]>(Prisma.sql`
      SELECT account_id, endpoint_id FROM webhook_due_endpoints(${now}::timestamp, ${opts.accountId ? 10_000 : 100}::integer)`));
    const work: Promise<void>[] = [];
    for (const { account_id: accountId, endpoint_id: id } of due) {
      if (this.inFlight.size >= MAX_PARALLEL) break;
      if (this.inFlight.has(id) || (opts.accountId && accountId !== opts.accountId)) continue;
      if ([...this.inFlight.values()].filter((a) => a === accountId).length >= MAX_PER_ACCOUNT) continue;
      this.inFlight.set(id, accountId);
      work.push(this.db.trackBackground(
        this.serve(accountId, id, now)
          .catch((e: Error) => this.logger.error(`Olay gönderilemedi (${id}): ${e.message}`))
          .finally(() => this.inFlight.delete(id)),
      ));
    }
    return work;
  }

  private async serve(accountId: string, endpointId: string, now: Date) {
    const started = Date.now();
    // Hızlı alıcının birikmiş kuyruğu sonraki turu beklemeden sürer.
    for (;;) {
      const claimed = await this.db.run({ accountId }, (tx) => this.claim(tx, accountId, endpointId, now));
      if (!claimed?.rows.length) return;
      const { endpoint, rows } = claimed;
      for (const [i, row] of rows.entries()) {
        if (this.stopping || Date.now() - started > BUDGET_MS) return this.release(accountId, rows.slice(i), now);
        if (unreachable(await this.deliver(accountId, endpoint, row, now))) return this.release(accountId, rows.slice(i + 1), now);
      }
      if (rows.length < BATCH) return;
    }
  }

  /** Denenmeyenler sıraya döner; deneme hakları harcanmaz. */
  private async release(accountId: string, rows: Claimed[], now: Date) {
    if (!rows.length) return;
    await this.db.run({ accountId }, (tx) => tx.webhookDelivery.updateMany({ where: { id: { in: rows.map((r) => r.id) }, status: 'PENDING' }, data: { nextAttemptAt: now } }));
  }

  private async claim(tx: Tx, accountId: string, endpointId: string, now: Date) {
    const endpoint = await tx.webhookEndpoint.findFirst({
      where: { id: endpointId, accountId, active: true, archivedAt: null },
      select: { id: true, url: true, secretEnc: true, previousSecretEnc: true, previousSecretUntil: true },
    });
    if (!endpoint) return null;
    const account = await tx.account.findUniqueOrThrow({ where: { id: accountId } });
    if (effectiveAccountState(account, now).status === 'SUSPENDED' || !(await isModuleEnabled(tx, 'API_ACCESS'))) {
      await tx.webhookEndpoint.update({ where: { id: endpointId }, data: { blockedUntil: new Date(now.getTime() + HOLD_MS) } });
      return null;
    }
    // Olay beklerken Veri API'si kapatılan şubenin verisi gitmez; açılırsa kaldığı yerden sürer.
    const closed = (await branchBlocks(tx, accountId)).flatMap((b) => (b.blocked.includes('API_ACCESS') ? [b.branchId] : []));
    if (closed.length) {
      await tx.webhookDelivery.updateMany({ where: { accountId, endpointId, status: 'PENDING', nextAttemptAt: { lte: now }, branchId: { in: closed } }, data: { nextAttemptAt: new Date(now.getTime() + HOLD_MS) } });
    }
    const rows = await tx.$queryRaw<Claimed[]>(Prisma.sql`
      UPDATE webhook_deliveries SET next_attempt_at = ${new Date(now.getTime() + LEASE_MS)}::timestamp
      WHERE id IN (
        SELECT id FROM webhook_deliveries
        WHERE account_id = ${accountId}::uuid AND endpoint_id = ${endpointId}::uuid AND status = 'PENDING' AND next_attempt_at <= ${now}::timestamp
        ORDER BY next_attempt_at, created_at LIMIT ${BATCH} FOR UPDATE SKIP LOCKED)
      RETURNING id, event, event_id AS "eventId", payload, attempts, attempt_log AS "attemptLog", created_at AS "createdAt"`);
    if (rows.length) await tx.webhookEndpoint.update({ where: { id: endpointId }, data: { lastAttemptAt: now } });
    return { endpoint, rows: (rows as (Claimed & { createdAt: Date })[]).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()) };
  }

  private async send(endpoint: EndpointSecrets, row: Claimed, now: Date): Promise<SendResult> {
    let secrets: string[];
    try {
      const sealed = [endpoint.secretEnc!, ...(endpoint.previousSecretEnc && endpoint.previousSecretUntil && endpoint.previousSecretUntil > now ? [endpoint.previousSecretEnc] : [])];
      secrets = sealed.map((s) => openConnectionSecret<string>(endpoint.id, s));
    } catch {
      return { ok: false, status: null, error: 'SECRET', durationMs: 0 };
    }
    const body = JSON.stringify(row.payload);
    return this.transport.post(endpoint.url, body, {
      'X-Roof-Event': row.event,
      'X-Roof-Event-Id': row.eventId,
      'X-Roof-Signature': signatureHeader(secrets, body, new Date()),
    });
  }

  private async deliver(accountId: string, endpoint: EndpointSecrets, row: Claimed, now: Date): Promise<SendResult> {
    const r = await this.send(endpoint, row, now);
    await this.db.run({ accountId }, (tx) => this.settle(tx, accountId, endpoint.id, row, r, now));
    return r;
  }

  private async settle(tx: Tx, accountId: string, endpointId: string, row: Claimed, r: SendResult, now: Date) {
    const attempts = row.attempts + 1;
    const wait = WEBHOOK_RETRY_MS[attempts - 1];
    const status = r.ok ? 'DELIVERED' : row.event === WEBHOOK_TEST_EVENT || wait === undefined ? 'FAILED' : 'PENDING';
    const { count } = await tx.webhookDelivery.updateMany({
      where: { id: row.id, status: 'PENDING', attempts: row.attempts },
      data: {
        attempts,
        status,
        nextAttemptAt: status === 'PENDING' ? new Date(now.getTime() + wait) : null,
        deliveredAt: r.ok ? now : null,
        attemptLog: [...(row.attemptLog as Prisma.JsonArray), { at: now.toISOString(), durationMs: r.durationMs, status: r.status, error: r.error }].slice(-LOG_KEEP) as Prisma.InputJsonArray,
      },
    });
    if (!count) return;
    if (r.ok) {
      await tx.webhookEndpoint.update({ where: { id: endpointId }, data: { lastSuccessAt: now, consecutiveFailures: 0, failingSince: null, blockedUntil: null } });
      return;
    }
    // Panelden yapılan deneme adresin sağlık sayacını bozmaz.
    if (row.event === WEBHOOK_TEST_EVENT) return;
    const e = await tx.webhookEndpoint.update({ where: { id: endpointId }, data: { consecutiveFailures: { increment: 1 } } });
    const since = e.failingSince ?? now;
    const pause = e.active && e.consecutiveFailures > WEBHOOK_RETRY_MS.length && now.getTime() - since.getTime() >= WEBHOOK_PAUSE_AFTER_MS;
    await tx.webhookEndpoint.update({
      where: { id: endpointId },
      data: {
        failingSince: since,
        // 5, 10, 20 ... en çok 300 saniye.
        ...(unreachable(r) ? { blockedUntil: new Date(now.getTime() + Math.min(300, 5 * 2 ** Math.min(6, e.consecutiveFailures - 1)) * 1000) } : {}),
        ...(pause ? { active: false, pausedReason: 'FAILING' } : {}),
      },
    });
    if (!pause) return;
    await audit(tx, { accountId, userId: null }, { action: 'webhook.paused_failing', entityType: 'WEBHOOK', entityId: endpointId, meta: { name: e.name, failures: e.consecutiveFailures } });
    const owners = await tx.membership.findMany({ where: { accountId, status: 'ACTIVE', role: { isOwner: true } }, select: { id: true } });
    await this.notifications.notifyLocalized(tx, accountId, {
      kind: 'WEBHOOK_PAUSED',
      title: (lang) => t(lang, 'Dış sisteme bildirim durduruldu: {ad}', { ad: e.name }),
      body: (lang) => t(lang, 'Alıcı üç gündür yanıt vermiyor. Adresi düzeltip yeniden açtığınızda bekleyen bildirimler gönderilir.'),
      recipients: owners.map((o) => o.id),
    });
  }

  /** Panelden deneme: tek gönderim, sonucu hemen döner, yeniden denenmez. */
  async sendTest(accountId: string, endpoint: EndpointSecrets, now = new Date()) {
    const payload = eventBody(WEBHOOK_TEST_EVENT, null, { message: 'Roof POS' }, now);
    // Süresi dolmamış satır zamanlayıcıya görünmez; süreç kapanırsa oradan bir kez gider.
    const row = await this.db.run({ accountId }, (tx) => tx.webhookDelivery.create({
      data: { accountId, endpointId: endpoint.id, eventId: payload.id, event: WEBHOOK_TEST_EVENT, payload, nextAttemptAt: new Date(now.getTime() + LEASE_MS) },
    }));
    const r = await this.deliver(accountId, endpoint, row, now);
    return { deliveryId: row.id, eventId: payload.id, ok: r.ok, status: r.status, error: r.error, durationMs: r.durationMs };
  }
}
