/**
 * Dış sisteme olay bildirimi: alıcı adresleri ve gönderim izleme (docs/sozlesme/dis-olay-bildirimi.md).
 *
 * İmza anahtarı yalnız oluşturma ve yenileme yanıtında görünür; veritabanında adresin
 * kimliğine bağlı şifreli metin durur. İşlem kaydına anahtar da adresin yolu da yazılmaz
 * (bazı alıcılar gizli bilgiyi adresin içinde taşır), yalnız alan adı yazılır.
 */
import { BadRequestException, ConflictException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { sealConnectionSecret } from '../pos-hub/secret';
import { decodeCursor, page } from './v1.service';
import { WEBHOOK_RETRY_MS, WebhookDispatcher } from './webhook-dispatcher';
import { WEBHOOK_EVENTS } from './webhook-events';
import { newWebhookSecret, WEBHOOK_TIMEOUT_MS, WebhookTransport, webhookUrl } from './webhook-transport';
import { CreateWebhookDto, RotateWebhookSecretDto, UpdateWebhookDto, WebhookDeliveriesQueryDto } from './webhooks.dto';

export const WEBHOOK_MAX_ENDPOINTS = 10;
export const WEBHOOK_RETENTION_DAYS = 30;
const HOUR_MS = 3_600_000;

@Injectable()
export class WebhooksService {
  constructor(
    private readonly db: PrismaService,
    private readonly dispatcher: WebhookDispatcher,
    private readonly transport: WebhookTransport,
  ) {}

  private async checkBranches(tx: Tx, accountId: string, ids: string[]) {
    if (!ids.length) return;
    const n = await tx.branch.count({ where: { accountId, id: { in: ids }, archivedAt: null } });
    if (n !== ids.length) throw new BadRequestException('Seçilen şubelerden biri bulunamadı ya da kapatılmış.');
  }

  private async load(tx: Tx, access: Access, id: string) {
    const e = await tx.webhookEndpoint.findFirst({ where: { id, accountId: access.accountId, archivedAt: null } });
    if (!e) throw new NotFoundException('Bildirim adresi bulunamadı.');
    return e;
  }

  list(access: Access) {
    return this.db.run(access, async (tx) => {
      const rows = await tx.webhookEndpoint.findMany({ where: { accountId: access.accountId, archivedAt: null }, orderBy: { createdAt: 'desc' }, omit: { secretEnc: true, previousSecretEnc: true } });
      // Durumlar ayrı sayılır: ikisi tek sorguda istenince kısmi dizinler kullanılmıyor, bütün gönderimler okunuyordu.
      const countOf = async (status: string) =>
        new Map((await tx.webhookDelivery.groupBy({ by: ['endpointId'], where: { accountId: access.accountId, endpointId: { in: rows.map((r) => r.id) }, status }, _count: { _all: true } })).map((c) => [c.endpointId, c._count._all]));
      const [branches, pending, failed] = await Promise.all([
        tx.branch.findMany({ where: { accountId: access.accountId, id: { in: rows.flatMap((r) => r.branchIds) } }, select: { id: true, name: true } }),
        countOf('PENDING'),
        countOf('FAILED'),
      ]);
      const names = new Map(branches.map((b) => [b.id, b.name]));
      return {
        acceptsWebhooks: true,
        outboundOpen: this.transport.outboundOpen,
        events: WEBHOOK_EVENTS,
        limits: { maxEndpoints: WEBHOOK_MAX_ENDPOINTS, timeoutSeconds: WEBHOOK_TIMEOUT_MS / 1000, retryMinutes: WEBHOOK_RETRY_MS.map((ms) => ms / 60_000), retentionDays: WEBHOOK_RETENTION_DAYS },
        endpoints: rows.map((r) => ({
          id: r.id,
          name: r.name,
          url: r.url,
          events: r.events,
          branches: r.branchIds.map((id) => ({ id, name: names.get(id) ?? '' })),
          allBranches: !r.branchIds.length,
          active: r.active,
          pausedReason: r.pausedReason,
          consecutiveFailures: r.consecutiveFailures,
          failingSince: r.failingSince,
          lastAttemptAt: r.lastAttemptAt,
          lastSuccessAt: r.lastSuccessAt,
          previousSecretUntil: r.previousSecretUntil && r.previousSecretUntil > new Date() ? r.previousSecretUntil : null,
          pending: pending.get(r.id) ?? 0,
          failed: failed.get(r.id) ?? 0,
          createdAt: r.createdAt,
          createdByName: r.createdByName,
        })),
      };
    });
  }

  create(access: Access, dto: CreateWebhookDto) {
    const url = webhookUrl(dto.url);
    const branchIds = dto.branchIds ?? [];
    return this.db.run(access, async (tx) => {
      await this.checkBranches(tx, access.accountId, branchIds);
      // Aynı anda gelen iki istek sınırı aşmasın.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`webhook:${access.accountId}`}, 0))`;
      if ((await tx.webhookEndpoint.count({ where: { accountId: access.accountId, archivedAt: null } })) >= WEBHOOK_MAX_ENDPOINTS) {
        throw new ConflictException({ statusCode: 409, code: 'WEBHOOK_LIMIT', message: tmsg('En çok {sayi} bildirim adresi eklenebilir.', { sayi: WEBHOOK_MAX_ENDPOINTS }) });
      }
      const id = randomUUID();
      const secret = newWebhookSecret();
      const user = await tx.user.findUnique({ where: { id: access.userId }, select: { fullName: true } });
      await tx.webhookEndpoint.create({
        data: { id, accountId: access.accountId, name: dto.name, url, events: dto.events, branchIds, secretEnc: sealConnectionSecret(id, secret), createdById: access.userId, createdByName: user?.fullName ?? null },
      });
      await audit(tx, access, { action: 'webhook.created', entityType: 'WEBHOOK', entityId: id, meta: { name: dto.name, host: new URL(url).hostname, events: dto.events, branchCount: branchIds.length } });
      return { id, secret };
    });
  }

  update(access: Access, id: string, dto: UpdateWebhookDto) {
    const url = dto.url === undefined ? undefined : webhookUrl(dto.url);
    return this.db.run(access, async (tx) => {
      const e = await this.load(tx, access, id);
      if (dto.branchIds) await this.checkBranches(tx, access.accountId, dto.branchIds);
      const data: Prisma.WebhookEndpointUpdateInput = {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(url !== undefined ? { url } : {}),
        ...(dto.events ? { events: dto.events } : {}),
        ...(dto.branchIds ? { branchIds: dto.branchIds } : {}),
        ...(dto.active !== undefined ? { active: dto.active } : {}),
      };
      if (!Object.keys(data).length) return { ok: true };
      if (dto.active === false && e.active) data.pausedReason = 'MANUAL';
      // Yeniden açılan ya da adresi düzeltilen alıcı temiz sayaçla başlar; bekleyenler hemen denenir.
      if ((dto.active && !e.active) || (url !== undefined && url !== e.url)) Object.assign(data, { consecutiveFailures: 0, failingSince: null, blockedUntil: null });
      if (dto.active) data.pausedReason = null;
      await tx.webhookEndpoint.update({ where: { id }, data });
      await audit(tx, access, {
        action: 'webhook.updated',
        entityType: 'WEBHOOK',
        entityId: id,
        meta: { name: dto.name ?? e.name, fields: Object.keys(dto).filter((k) => dto[k as keyof UpdateWebhookDto] !== undefined), ...(url !== undefined ? { host: new URL(url).hostname } : {}), ...(dto.active !== undefined ? { active: dto.active } : {}) },
      });
      return { ok: true };
    });
  }

  remove(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const e = await this.load(tx, access, id);
      await tx.webhookEndpoint.update({ where: { id }, data: { archivedAt: new Date(), active: false, secretEnc: null, previousSecretEnc: null, previousSecretUntil: null } });
      await tx.webhookDelivery.updateMany({ where: { accountId: access.accountId, endpointId: id, status: 'PENDING' }, data: { status: 'CANCELLED', nextAttemptAt: null } });
      await audit(tx, access, { action: 'webhook.deleted', entityType: 'WEBHOOK', entityId: id, meta: { name: e.name, host: new URL(e.url).hostname } });
      return { ok: true };
    });
  }

  rotateSecret(access: Access, id: string, dto: RotateWebhookSecretDto, now = new Date()) {
    const hours = dto.graceHours ?? 24;
    return this.db.run(access, async (tx) => {
      // Aynı anda iki yenileme: ikincisi ilkinin anahtarını eski sayar. Kuyruğa olay yazan satış bu kilidi beklemez.
      await tx.$queryRaw`SELECT id FROM webhook_endpoints WHERE account_id = ${access.accountId}::uuid AND id = ${id}::uuid FOR NO KEY UPDATE`;
      const e = await this.load(tx, access, id);
      const secret = newWebhookSecret();
      const until = hours ? new Date(now.getTime() + hours * HOUR_MS) : null;
      await tx.webhookEndpoint.update({ where: { id }, data: { secretEnc: sealConnectionSecret(id, secret), previousSecretEnc: until ? e.secretEnc : null, previousSecretUntil: until } });
      await audit(tx, access, { action: 'webhook.secret_rotated', entityType: 'WEBHOOK', entityId: id, meta: { name: e.name, graceHours: hours } });
      return { id, secret, previousSecretUntil: until };
    });
  }

  async test(access: Access, id: string) {
    const e = await this.db.run(access, (tx) => this.load(tx, access, id));
    return this.dispatcher.sendTest(access.accountId, e);
  }

  deliveries(access: Access, id: string, q: WebhookDeliveriesQueryDto) {
    const limit = q.limit ?? 50;
    const cursor = decodeCursor(q.cursor);
    if (cursor && !cursor.at) throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: 'Geçersiz sayfa imleci.' });
    return this.db.run(access, async (tx) => {
      await this.load(tx, access, id);
      const rows = await tx.webhookDelivery.findMany({
        where: {
          accountId: access.accountId,
          endpointId: id,
          ...(q.status ? { status: q.status } : {}),
          ...(q.event ? { event: q.event } : {}),
          ...(cursor?.at ? { OR: [{ createdAt: { lt: cursor.at } }, { createdAt: cursor.at, id: { lt: cursor.id } }] } : {}),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
        omit: { payload: true },
      });
      const p = page(rows, limit, (r) => r.createdAt);
      return { items: p.items.map(deliveryView), nextCursor: p.nextCursor };
    });
  }

  delivery(access: Access, id: string, deliveryId: string) {
    return this.db.run(access, async (tx) => {
      await this.load(tx, access, id);
      const d = await tx.webhookDelivery.findFirst({ where: { accountId: access.accountId, endpointId: id, id: deliveryId } });
      if (!d) throw new NotFoundException('Gönderim bulunamadı.');
      return { ...deliveryView(d), payload: d.payload };
    });
  }

  /** Elle yeniden gönderme: sonuçlanmış gönderim aynı olay kimliğiyle sıraya döner, deneme hakkı baştan başlar. */
  retry(access: Access, id: string, deliveryId?: string) {
    return this.db.run(access, async (tx) => {
      const e = await this.load(tx, access, id);
      if (!e.active) throw new HttpException({ statusCode: 409, code: 'WEBHOOK_PAUSED', message: 'Bildirim adresi durdurulmuş; önce yeniden açın.' }, 409);
      const { count } = await tx.webhookDelivery.updateMany({
        where: { accountId: access.accountId, endpointId: id, event: { in: [...WEBHOOK_EVENTS] }, ...(deliveryId ? { id: deliveryId, status: { in: ['FAILED', 'DELIVERED'] } } : { status: 'FAILED' }) },
        data: { status: 'PENDING', attempts: 0, nextAttemptAt: new Date(), deliveredAt: null },
      });
      if (deliveryId && !count) {
        const found = await tx.webhookDelivery.count({ where: { accountId: access.accountId, endpointId: id, id: deliveryId } });
        if (!found) throw new NotFoundException('Gönderim bulunamadı.');
        throw new ConflictException({ statusCode: 409, code: 'WEBHOOK_NOT_RETRYABLE', message: 'Bu gönderim yeniden sıraya alınamaz.' });
      }
      if (count) {
        await tx.webhookEndpoint.update({ where: { id }, data: { blockedUntil: null } });
        await audit(tx, access, { action: 'webhook.retried', entityType: 'WEBHOOK', entityId: id, meta: { name: e.name, count } });
      }
      return { queued: count };
    });
  }
}

type DeliveryRow = Omit<Prisma.WebhookDeliveryGetPayload<object>, 'payload'>;
const deliveryView = (d: DeliveryRow) => ({
  id: d.id,
  eventId: d.eventId,
  event: d.event,
  branchId: d.branchId,
  status: d.status,
  attempts: d.attempts,
  nextAttemptAt: d.nextAttemptAt,
  deliveredAt: d.deliveredAt,
  createdAt: d.createdAt,
  log: d.attemptLog,
});
