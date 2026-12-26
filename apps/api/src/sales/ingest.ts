/**
 * Kasa bağlantısı (push) ucu: kasa programı ya da aracı yazılım, şube için
 * üretilmiş anahtarla satışları gönderir. Marka bağımsızdır; gönderilen
 * biçim `PushSalesDto`'dur.
 *
 *   POST /integrations/sales      Authorization: Bearer ikp_...
 *   GET  /integrations/sales/me   anahtarın bağlı olduğu şube (bağlantı testi)
 *   POST /integrations/sales/heartbeat   yerel ajanın kalp atışı (52. aşama)
 *   POST /integrations/sales/rows        yerel ajanın klasörden okuduğu tablo (52. aşama)
 *
 * 52. aşama: her gönderim (kabul, ret, kuru deneme) kaynağın olay
 * günlüğüne yazılır; `?dryRun=1` doğrular ama yazmaz; duraklatılmış
 * kaynağa gelen gönderim 423 ile reddedilir. Gövde, anahtar çözüldükten
 * sonra elle doğrulanır: hatalı gönderim de nedeniyle günlüğe düşer.
 *
 * Anahtar veritabanında yalnızca SHA-256 özetiyle durur. Özet, hesap
 * bağlamı olmadan çalışabilen dar bir SECURITY DEFINER fonksiyonuyla
 * çözülür; sonraki bütün işler o hesabın bağlamında, RLS altında yapılır.
 */
import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, HttpException, Injectable, Post, Query, Req, UnauthorizedException } from '@nestjs/common';
import { closeAgentFaults } from '../pos-hub/agent-faults';
import { Prisma, SalesSourceEventKind, SaleStatus, SaleType } from '@prisma/client';
import type { Request } from 'express';

import { effectiveAccountState } from '../billing/account-state';
import { Public } from '../common/decorators';
import { branchModuleEnabled } from '../modules/branch-policy';
import { moduleDisabled } from '../modules/errors';
import { isModuleEnabled } from '../modules/module-state';
import type { ModuleKey } from '../modules/modules';
import { LIMITS, RateLimit } from '../common/rate-limit';
import { PrismaService, Tx } from '../db/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PushPriceChangesDto, PushSaleDto, PushSalesDto, PushZReportsDto } from './dto';
import { addDays } from '../common/clock';
import { lastCloseDay, upsertDayClose } from '../pos-hub/pos-hub.service';
import { AgentHeartbeatDto, AgentRowsDto } from '../pos-hub/agent.dto';
import { auditExternalWrite, countOf, describeError, recordSourceEvent, validateBody, wantsDryRun } from '../pos-hub/source-events';
import { mappingProblems, mapRows, parseMapping, tableProblem } from './mapping';
import type { Cell } from './parse';
import { NormalizedItem, NormalizedRemovedItem, NormalizedSale, orderTypeOf, paymentMethodOf } from './normalized';
import { notifySuspicious } from './sale-alerts.service';
import { existingIds, insertPriceChanges, upsert } from './sales-writer';
import { API_KEY_PREFIX, hashApiKey } from './sources.service';
import { tmsg } from '../i18n/msg';

interface ResolvedKey {
  key_id: string;
  account_id: string;
  branch_id: string;
  source_id: string;
  prefix: string;
  revoked_at: Date | null;
  source_archived_at: Date | null;
  paused_at: Date | null;
}

const LAST_USED_EVERY_MS = 5 * 60_000;
const PUSH_TIMEOUT_MS = 60_000;
/** Kalp atışı olay günlüğüne en çok bu sıklıkta yazılır (durum değişince hemen). */
const HEARTBEAT_EVENT_EVERY_MS = 15 * 60_000;
/** Ajanın kalp atışı aralığı (saniye); ajan bu değeri yanıttan okur. */
export const AGENT_HEARTBEAT_SECONDS = 60;

/** TL → kuruş. */
export const kurus = (tl: number) => Math.round(tl * 100);

const trimmed = (v: string | undefined | null) => v?.trim() || null;
const when = (v: string | undefined) => (v ? new Date(v) : null);

/** Gönderilen fişi ortak biçime çevirir. Tutarlar pozitif saklanır; iade türüyle ayrılır. */
export function normalizePush(s: PushSaleDto, branchId: string): NormalizedSale {
  const negative = s.total < 0;
  const type: SaleType = s.type ?? (negative ? 'RETURN' : 'SALE');
  const status: SaleStatus = s.status ?? 'COMPLETED';
  const items: NormalizedItem[] = [];
  const removedItems: NormalizedRemovedItem[] = [];
  for (const i of s.items ?? []) {
    const unitPrice = Math.abs(kurus(i.unitPrice));
    const quantity = Math.abs(i.quantity);
    const total = i.total === undefined ? Math.round(unitPrice * quantity) : Math.abs(kurus(i.total));
    const base = { name: i.name.trim(), category: trimmed(i.category), productCode: trimmed(i.code), quantity, unitPrice, total };
    if (i.removed || i.waste) {
      // Silinen kalem satış sayılmaz: ayrı listeye gider.
      removedItems.push({
        ...base,
        waste: !!i.waste,
        sentToKitchen: i.sentToKitchen ?? null,
        reason: trimmed(i.removeReason),
        note: trimmed(i.note),
        removedAt: when(i.removedAt),
        removedById: trimmed(i.removedBy?.id),
        removedByName: trimmed(i.removedBy?.name),
        staffId: trimmed(i.staff?.id),
        staffName: trimmed(i.staff?.name),
      });
      continue;
    }
    const discount = i.discount === undefined ? 0 : kurus(i.discount);
    items.push({
      ...base,
      taxLabel: trimmed(i.taxLabel),
      taxRateBp: i.taxRate === undefined ? null : Math.round(i.taxRate * 100),
      staffId: trimmed(i.staff?.id),
      staffName: trimmed(i.staff?.name),
      treat: !!i.treat,
      inBundle: !!i.inBundle,
      grossTotal: discount > 0 ? total + discount : null,
      discountTotal: discount,
      discountName: trimmed(i.discountName),
      discountReason: trimmed(i.discountReason),
      note: trimmed(i.note),
    });
  }
  return {
    externalId: s.externalId.trim(),
    receiptNo: s.receiptNo?.trim() || null,
    branchId,
    soldAt: new Date(s.soldAt),
    type,
    status,
    total: Math.abs(kurus(s.total)),
    discountTotal: kurus(s.discountTotal ?? 0),
    taxTotal: s.taxTotal === undefined ? null : kurus(s.taxTotal),
    items,
    payments: (s.payments ?? []).map((p) => ({
      method: paymentMethodOf(p.method),
      label: p.method.trim().slice(0, 60),
      amount: Math.abs(kurus(p.amount)),
      bankName: trimmed(p.bank),
      authCode: trimmed(p.authCode),
      referenceNo: trimmed(p.reference),
      terminalId: trimmed(p.terminalId),
      batchNo: trimmed(p.batchNo),
      cardLast4: trimmed(p.cardLast4),
      origin: trimmed(p.origin),
      paidAt: when(p.paidAt),
      staffId: trimmed(p.staff?.id),
      staffName: trimmed(p.staff?.name),
      state: p.status ?? 'SUCCESS',
      removed: !!p.removed,
      removedByName: trimmed(p.removedBy?.name),
    })),
    staffId: s.staff?.id?.trim() || null,
    staffName: s.staff?.name?.trim() || null,
    tableName: trimmed(s.table),
    tableSection: trimmed(s.tableSection),
    guestCount: s.guestCount ?? null,
    customer: trimmed(s.customer),
    channel: trimmed(s.channel),
    orderType: orderTypeOf(s.orderType) ?? orderTypeOf(s.channel),
    tipTotal: kurus(s.tip ?? 0),
    serviceCharge: kurus(s.serviceCharge ?? 0),
    treatTotal: s.treatTotal === undefined ? null : kurus(s.treatTotal),
    discountName: trimmed(s.discountName),
    discountReason: trimmed(s.discountReason),
    cancelNote: trimmed(s.cancelNote),
    cancelledById: trimmed(s.cancelledBy?.id),
    cancelledByName: trimmed(s.cancelledBy?.name),
    deviceName: trimmed(s.device),
    openedAt: when(s.openedAt),
    closedAt: when(s.closedAt),
    businessDate: s.businessDate ?? null,
    removedItems,
  };
}

function bearer(req: Request): string | null {
  const h = req.headers.authorization;
  if (typeof h !== 'string') return null;
  const m = /^Bearer\s+(\S+)$/i.exec(h.trim());
  return m ? m[1] : null;
}

const PAUSED_MESSAGE = tmsg('Bu satış kaynağı panelden duraklatıldı; gönderim kabul edilmiyor. Veriyi saklayın, kaynak yeniden açılınca gönderin.');

const MARKET_PAUSE = tmsg('Bu şubede yerel kasa ajanı Market üzerinden duraklatıldı. Kayıtları kuyrukta saklayın.');

/** Yazma engeli iletileri: neyin kabul edilmediği iletinin içinde (çeviri bütün cümleyle yapılır). */
const READ_ONLY_MESSAGE = {
  'satış': tmsg('Hesap salt okunur; satış kabul edilmiyor.'),
  'kayıt': tmsg('Hesap salt okunur; kayıt kabul edilmiyor.'),
  'rapor': tmsg('Hesap salt okunur; rapor kabul edilmiyor.'),
  'ajan bildirimi': tmsg('Hesap salt okunur; ajan bildirimi kabul edilmiyor.'),
} as const;
const BRANCH_CLOSED_MESSAGE: Record<keyof typeof READ_ONLY_MESSAGE, string> = {
  'satış': tmsg('Şube kapatılmış; satış kabul edilmiyor.'),
  'kayıt': tmsg('Şube kapatılmış; kayıt kabul edilmiyor.'),
  'rapor': tmsg('Şube kapatılmış; rapor kabul edilmiyor.'),
  'ajan bildirimi': tmsg('Şube kapatılmış; ajan bildirimi kabul edilmiyor.'),
};

// An agent may share its source with independent API keys. For a paused branch
// match only keys issued by agent setup (including before the first heartbeat)
// or enrolled by a heartbeat. CSV rows always use the local-agent protocol.
// Keep the installation locked through the write so a successful pause waits
// for an earlier batch and no new one slips through after it.
async function agentPaused(tx: Tx, key: ResolvedKey, agentProtocol = false) {
  const [install] = await tx.$queryRaw<{enabled:boolean}[]>`SELECT enabled FROM market_installations
    WHERE account_id=${key.account_id}::uuid AND branch_id=${key.branch_id}::uuid
      AND integration_key='LOCAL_AGENT' FOR SHARE`;
  if (install?.enabled !== false) return false;
  if (agentProtocol) return true;
  const [issuer] = await tx.$queryRaw<{agent:boolean}[]>`SELECT
    EXISTS (SELECT FROM pos_agents WHERE account_id=${key.account_id}::uuid
      AND branch_id=${key.branch_id}::uuid AND key_id=${key.key_id}::uuid)
    OR EXISTS (SELECT FROM audit_logs WHERE account_id=${key.account_id}::uuid
      AND entity_id=${key.key_id} AND action='sales.api_key_created' AND meta->>'via'='agent_setup') AS agent`;
  return issuer.agent;
}

interface GuardOpts {
  kind: SalesSourceEventKind;
  /** Gelen kayıt sayısı (ret satırı için, doğrulanmamış gövdeden). */
  rows: number;
  /** Duraklatılmış kaynakta reddedilir mi (kalp atışı reddedilmez). */
  pausable: boolean;
}

@Injectable()
export class SalesIngestService {
  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * Anahtarı çözer; geçersizse 401. İptal edilmiş anahtar ya da kapatılmış
   * kaynak da 401 döner ama ret, kaynağın olay günlüğüne nedeniyle yazılır.
   */
  async resolve(rawKey: string | null, kind?: SalesSourceEventKind, rows = 0): Promise<ResolvedKey> {
    if (!rawKey || !rawKey.startsWith(API_KEY_PREFIX) || rawKey.length > 200) {
      throw new UnauthorizedException({ statusCode: 401, code: 'KEY_INVALID', message: 'Geçersiz kasa anahtarı.' });
    }
    const rows0 = await this.db.run({}, (tx) =>
      tx.$queryRaw<ResolvedKey[]>(
        Prisma.sql`SELECT key_id, account_id, branch_id, source_id, prefix, revoked_at, source_archived_at, paused_at FROM sales_api_key_lookup(${hashApiKey(rawKey)})`,
      ),
    );
    const key = rows0[0];
    if (!key) throw new UnauthorizedException({ statusCode: 401, code: 'KEY_INVALID', message: 'Geçersiz ya da iptal edilmiş kasa anahtarı.' });
    const code = key.revoked_at ? 'KEY_REVOKED' : key.source_archived_at ? 'SOURCE_ARCHIVED' : null;
    if (code) {
      const message = code === 'KEY_REVOKED' ? 'Bu kasa anahtarı iptal edilmiş.' : 'Anahtarın bağlı olduğu satış kaynağı kapatılmış.';
      if (kind) await this.reject(key, { kind, rows, pausable: false }, code, message, 401, Date.now());
      throw new UnauthorizedException({ statusCode: 401, code, message: code === 'KEY_REVOKED' ? 'Geçersiz ya da iptal edilmiş kasa anahtarı. Bu kasa anahtarı iptal edilmiş.' : 'Geçersiz ya da iptal edilmiş kasa anahtarı. Anahtarın bağlı olduğu satış kaynağı kapatılmış.' });
    }
    return key;
  }

  private async reject(key: ResolvedKey, o: GuardOpts, code: string, message: string, status: number, started: number) {
    try {
      await this.db.run({ accountId: key.account_id }, (tx) =>
        recordSourceEvent(tx, {
          accountId: key.account_id,
          sourceId: key.source_id,
          branchId: key.branch_id,
          keyId: key.key_id,
          keyPrefix: key.prefix,
          kind: o.kind,
          outcome: 'REJECTED',
          rowCount: o.rows,
          errorCode: code,
          message,
          httpStatus: status,
          durationMs: Date.now() - started,
        }),
      );
    } catch {
      // Günlüğe yazılamaması asıl yanıtı değiştirmez.
    }
  }

  /** Anahtarı çözer, duraklatmayı denetler; iş hata verirse ret satırı yazar. */
  private async guarded<T>(rawKey: string | null, o: GuardOpts, fn: (key: ResolvedKey, started: number) => Promise<T>): Promise<T> {
    const started = Date.now();
    const key = await this.resolve(rawKey, o.kind, o.rows);
    try {
      if (o.pausable && key.paused_at) {
        throw new HttpException({ statusCode: 423, code: 'SOURCE_PAUSED', message: PAUSED_MESSAGE }, 423);
      }
      return await fn(key, started);
    } catch (e) {
      const d = describeError(e);
      await this.reject(key, o, d.code, d.message, d.status, started);
      throw e;
    }
  }

  /** Yazmadan önceki ortak denetimler: hesap yazılabilir, modüller açık, şube açık. */
  private async assertWritable(tx: Tx, key: ResolvedKey, modules: ModuleKey[], what: keyof typeof READ_ONLY_MESSAGE, write?: SalesSourceEventKind) {
    const account = await tx.account.findUnique({ where: { id: key.account_id } });
    if (!account) throw new UnauthorizedException('Geçersiz kasa anahtarı.');
    const state = effectiveAccountState(account);
    if (state.status !== 'TRIAL' && state.status !== 'ACTIVE') {
      throw new ForbiddenException({ statusCode: 403, code: 'ACCOUNT_READ_ONLY', message: READ_ONLY_MESSAGE[what] });
    }
    for (const m of modules) if (!(await isModuleEnabled(tx, m))) throw moduleDisabled(m);
    // Şube istisnası hem POS_HUB hem de bağımlılığı SALES kapatıldığında geçerli.
    // Sadece SALES aboneliğiyle kullanılan mevcut API bağlantıları çalışmaya devam eder.
    if (!(await branchModuleEnabled(tx, key.account_id, key.branch_id, 'POS_HUB'))) throw moduleDisabled('POS_HUB');
    if (write && await agentPaused(tx, key, write === 'ROWS')) {
      throw new HttpException({ statusCode: 423, code: 'SOURCE_PAUSED', message: MARKET_PAUSE }, 423);
    }
    const branch = await tx.branch.findUnique({
      where: { id: key.branch_id },
      select: { businessId: true, archivedAt: true, timezone: true, business: { select: { currency: true, timezone: true } } },
    });
    if (!branch || branch.archivedAt) throw new ForbiddenException({ statusCode: 403, code: 'BRANCH_ARCHIVED', message: BRANCH_CLOSED_MESSAGE[what] });
    return branch;
  }

  private async touchKey(tx: Tx, key: ResolvedKey) {
    const k = await tx.salesApiKey.findUnique({ where: { id: key.key_id }, select: { lastUsedAt: true } });
    if (!k?.lastUsedAt || Date.now() - k.lastUsedAt.getTime() > LAST_USED_EVERY_MS) {
      await tx.salesApiKey.update({ where: { id: key.key_id }, data: { lastUsedAt: new Date() } });
    }
  }

  private accepted(
    tx: Tx,
    key: ResolvedKey,
    kind: SalesSourceEventKind,
    started: number,
    r: { rows: number; created?: number; updated?: number; dryRun?: boolean; message?: string | null; agentId?: string | null },
  ) {
    return recordSourceEvent(tx, {
      accountId: key.account_id,
      sourceId: key.source_id,
      branchId: key.branch_id,
      keyId: key.key_id,
      keyPrefix: key.prefix,
      agentId: r.agentId ?? null,
      kind,
      outcome: r.dryRun ? 'DRY_RUN' : 'ACCEPTED',
      rowCount: r.rows,
      createdCount: r.created ?? 0,
      updatedCount: r.updated ?? 0,
      message: r.message ?? null,
      httpStatus: 200,
      durationMs: Date.now() - started,
    });
  }

  private writeAudit(tx: Tx, key: ResolvedKey, kind: SalesSourceEventKind, received: number, created: number, updated: number) {
    return auditExternalWrite(tx, {
      accountId: key.account_id,
      keyType: 'SALES_API_KEY',
      keyId: key.key_id,
      keyPrefix: key.prefix,
      kind,
      sourceId: key.source_id,
      branchId: key.branch_id,
      received,
      created,
      updated,
    });
  }

  async me(rawKey: string | null) {
    const key = await this.resolve(rawKey);
    return this.db.run({ accountId: key.account_id }, async (tx) => {
      const branch = await tx.branch.findUnique({ where: { id: key.branch_id }, select: { id: true, name: true, timezone: true, business: { select: { id: true, name: true, timezone: true } } } });
      if (!branch) throw new UnauthorizedException('Geçersiz kasa anahtarı.');
      const source = await tx.salesSource.findUnique({ where: { id: key.source_id }, select: { id: true, name: true, pausedAt: true, pauseReason: true, mapping: true } });
      const marketPause = await agentPaused(tx, key);
      return {
        branch: { id: branch.id, name: branch.name, timezone: branch.timezone ?? branch.business.timezone },
        business: { id: branch.business.id, name: branch.business.name },
        source: { id: key.source_id, name: source?.name ?? '', paused: marketPause || !!source?.pausedAt, pauseReason: marketPause ? MARKET_PAUSE : source?.pauseReason ?? null, hasMapping: !!source?.mapping },
        heartbeatSeconds: AGENT_HEARTBEAT_SECONDS,
        serverTime: new Date().toISOString(),
      };
    });
  }

  async push(rawKey: string | null, body: unknown, dryRunParam?: string) {
    const dryRun = wantsDryRun(dryRunParam);
    return this.guarded(rawKey, { kind: 'PUSH', rows: countOf(body, 'sales'), pausable: !dryRun }, async (key, started) => {
      const dto = await validateBody(PushSalesDto, body);
      return this.db.run(
        { accountId: key.account_id },
        async (tx) => {
          const branch = await this.assertWritable(tx, key, ['SALES'], 'satış', dryRun ? undefined : 'PUSH');
          const sales = dto.sales.map((s) => normalizePush(s, key.branch_id));
          if (dryRun) {
            const existing = await existingIds(tx, key.source_id, sales.map((s) => s.externalId));
            const unique = new Set(sales.map((s) => s.externalId));
            const wouldUpdate = [...unique].filter((id) => existing.has(id)).length;
            await this.accepted(tx, key, 'PUSH', started, { rows: dto.sales.length, created: unique.size - wouldUpdate, updated: wouldUpdate, dryRun: true });
            return { received: dto.sales.length, dryRun: true, created: unique.size - wouldUpdate, updated: wouldUpdate };
          }
          const { watch, ...result } = await upsert(tx, { accountId: key.account_id, businessId: branch.businessId, sourceId: key.source_id, currency: branch.business.currency }, sales);
          await notifySuspicious(tx, this.notifications, key.account_id, watch);
          await this.touchKey(tx, key);
          await this.accepted(tx, key, 'PUSH', started, { rows: dto.sales.length, created: result.created, updated: result.updated });
          await this.writeAudit(tx, key, 'PUSH', dto.sales.length, result.created, result.updated);
          return { received: dto.sales.length, ...result };
        },
        { timeoutMs: PUSH_TIMEOUT_MS },
      );
    });
  }

  /** Ürün fiyatı değişiklikleri (38. aşama): aynı kayıt ikinci kez gelirse atlanır. */
  async pushPriceChanges(rawKey: string | null, body: unknown, dryRunParam?: string) {
    const dryRun = wantsDryRun(dryRunParam);
    return this.guarded(rawKey, { kind: 'PRICE_CHANGES', rows: countOf(body, 'priceChanges'), pausable: !dryRun }, async (key, started) => {
      const dto = await validateBody(PushPriceChangesDto, body);
      return this.db.run({ accountId: key.account_id }, async (tx) => {
        const branch = await this.assertWritable(tx, key, ['SALES'], 'kayıt', dryRun ? undefined : 'PRICE_CHANGES');
        if (dryRun) {
          await this.accepted(tx, key, 'PRICE_CHANGES', started, { rows: dto.priceChanges.length, dryRun: true });
          return { received: dto.priceChanges.length, dryRun: true, saved: 0 };
        }
        const saved = await insertPriceChanges(
          tx,
          { accountId: key.account_id, businessId: branch.businessId, branchId: key.branch_id, sourceId: key.source_id },
          dto.priceChanges.map((c) => ({
            externalId: c.externalId.trim(),
            productName: c.product.trim(),
            productCode: trimmed(c.code),
            category: trimmed(c.category),
            oldPrice: kurus(c.oldPrice),
            newPrice: kurus(c.newPrice),
            reason: trimmed(c.reason),
            changedById: trimmed(c.changedBy?.id),
            changedByName: trimmed(c.changedBy?.name),
            changedAt: new Date(c.changedAt),
          })),
        );
        await this.accepted(tx, key, 'PRICE_CHANGES', started, { rows: dto.priceChanges.length, created: saved });
        await this.writeAudit(tx, key, 'PRICE_CHANGES', dto.priceChanges.length, saved, 0);
        return { received: dto.priceChanges.length, saved };
      });
    });
  }

  /** Kasanın gün sonu (Z) raporları: aynı gün ve Z no tekrar gelirse güncellenir. */
  async pushZReports(rawKey: string | null, body: unknown, dryRunParam?: string) {
    const dryRun = wantsDryRun(dryRunParam);
    return this.guarded(rawKey, { kind: 'Z_REPORTS', rows: countOf(body, 'zReports'), pausable: !dryRun }, async (key, started) => {
      const dto = await validateBody(PushZReportsDto, body);
      return this.db.run({ accountId: key.account_id }, async (tx) => {
        const branch = await this.assertWritable(tx, key, ['SALES', 'POS_HUB'], 'rapor', dryRun ? undefined : 'Z_REPORTS');
        const site = await tx.branch.findUniqueOrThrow({ where: { id: key.branch_id }, select: { timezone: true, business: { select: { timezone: true } } } });
        const last = lastCloseDay(site.timezone ?? site.business.timezone);
        for (const z of dto.zReports) {
          const d = new Date(`${z.businessDate}T00:00:00.000Z`);
          if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== z.businessDate || z.businessDate > last) {
            throw new BadRequestException({ statusCode: 400, code: 'BAD_DATE', message: tmsg('Geçersiz gün: {gun}', { gun: z.businessDate }) });
          }
        }
        if (dryRun) {
          await this.accepted(tx, key, 'Z_REPORTS', started, { rows: dto.zReports.length, dryRun: true });
          return { received: dto.zReports.length, dryRun: true, saved: 0 };
        }
        let saved = 0;
        for (const z of dto.zReports) {
          await upsertDayClose(tx, {
            accountId: key.account_id,
            businessId: branch.businessId,
            branchId: key.branch_id,
            sourceId: key.source_id,
            businessDate: z.businessDate,
            zNo: z.zNo?.trim() || null,
            total: Math.round(z.total * 100),
            receiptCount: z.receiptCount ?? null,
            cashTotal: z.cashTotal === undefined ? null : Math.round(z.cashTotal * 100),
            cardTotal: z.cardTotal === undefined ? null : Math.round(z.cardTotal * 100),
            origin: 'PUSH',
          });
          saved++;
        }
        await this.accepted(tx, key, 'Z_REPORTS', started, { rows: dto.zReports.length, created: saved });
        await this.writeAudit(tx, key, 'Z_REPORTS', dto.zReports.length, saved, 0);
        return { received: dto.zReports.length, saved };
      });
    });
  }

  /**
   * Yerel ajanın klasörden okuduğu tablo (CSV): kaynakta kayıtlı sütun
   * eşlemesiyle (src/sales/mapping.ts) fişe çevrilir. Aynı fiş yeniden
   * gelirse güncellenir.
   */
  async pushRows(rawKey: string | null, body: unknown, dryRunParam?: string) {
    const dryRun = wantsDryRun(dryRunParam);
    const rows = Math.max(0, countOf(body, 'rows') - 1);
    return this.guarded(rawKey, { kind: 'ROWS', rows, pausable: !dryRun }, async (key, started) => {
      const dto = await validateBody(AgentRowsDto, body);
      const problem = tableProblem(dto.rows);
      if (problem) throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: problem });
      return this.db.run(
        { accountId: key.account_id },
        async (tx) => {
          const branch = await this.assertWritable(tx, key, ['SALES'], 'satış', dryRun ? undefined : 'ROWS');
          const source = await tx.salesSource.findUnique({ where: { id: key.source_id }, select: { mapping: true } });
          const mapping = parseMapping(source?.mapping);
          if (!mapping) throw new BadRequestException({ statusCode: 400, code: 'MAPPING_MISSING', message: 'Bu kaynak için sütun eşlemesi kaydedilmemiş.' });
          const table = dto.rows as Cell[][];
          const headers = (table[0] ?? []).map((h) => (h === null || h === undefined ? '' : String(h)));
          const problems = mappingProblems(mapping, headers, true);
          if (problems.length) throw new BadRequestException({ statusCode: 400, code: 'MAPPING_INVALID', message: problems[0], problems });
          const result = mapRows(table, mapping, {
            fixedBranchId: key.branch_id,
            branches: [{ id: key.branch_id, name: '', timezone: branch.timezone ?? branch.business.timezone }],
          });
          const note = result.errors.length ? `${result.errors.length} satır okunamadı (ilki: ${result.errors[0].row}. satır, ${result.errors[0].message})` : null;
          const errors = result.errors.slice(0, 50);
          if (dryRun) {
            const existing = await existingIds(tx, key.source_id, result.sales.map((s) => s.externalId));
            const updated = new Set(result.sales.filter((s) => existing.has(s.externalId)).map((s) => s.externalId)).size;
            const unique = new Set(result.sales.map((s) => s.externalId)).size;
            await this.accepted(tx, key, 'ROWS', started, { rows: result.rowCount, created: unique - updated, updated, dryRun: true, message: note });
            return { fileName: dto.fileName, dryRun: true, rowCount: result.rowCount, receipts: result.sales.length, created: unique - updated, updated, errors };
          }
          const written = result.sales.length
            ? await upsert(tx, { accountId: key.account_id, businessId: branch.businessId, sourceId: key.source_id, currency: branch.business.currency }, result.sales)
            : { created: 0, updated: 0, watch: { createdIds: [], cancelledIds: [] } };
          await notifySuspicious(tx, this.notifications, key.account_id, written.watch);
          await this.touchKey(tx, key);
          await this.accepted(tx, key, 'ROWS', started, { rows: result.rowCount, created: written.created, updated: written.updated, message: note });
          await this.writeAudit(tx, key, 'ROWS', result.sales.length, written.created, written.updated);
          return { fileName: dto.fileName, rowCount: result.rowCount, receipts: result.sales.length, created: written.created, updated: written.updated, errors };
        },
        { timeoutMs: PUSH_TIMEOUT_MS },
      );
    });
  }

  /**
   * Yerel ajanın kalp atışı: ajan kaydı açılır ya da güncellenir. Duraklatılmış
   * kaynakta da kabul edilir; yanıt ajana durumu söyler (ajan kuyrukta bekletir).
   */
  async heartbeat(rawKey: string | null, body: unknown) {
    return this.guarded(rawKey, { kind: 'HEARTBEAT', rows: 0, pausable: false }, async (key, started) => {
      const dto = await validateBody(AgentHeartbeatDto, body);
      return this.db.run({ accountId: key.account_id }, async (tx) => {
        await this.assertWritable(tx, key, ['SALES'], 'ajan bildirimi');
        const now = new Date();
        const prev = await tx.posAgent.findUnique({ where: { keyId_instanceId: { keyId: key.key_id, instanceId: dto.instanceId } } });
        const lastError = dto.lastError ? `${dto.lastErrorCode ? `[${dto.lastErrorCode}] ` : ''}${dto.lastError}`.slice(0, 500) : null;
        const data = {
          name: dto.name?.trim() || prev?.name || dto.hostname?.trim() || 'Yerel ajan',
          version: dto.version ?? null,
          hostname: dto.hostname ?? null,
          platform: dto.platform ?? null,
          adapter: dto.adapter ?? null,
          lastHeartbeatAt: now,
          lastReadAt: dto.lastReadAt ? new Date(dto.lastReadAt) : (prev?.lastReadAt ?? null),
          lastSentAt: dto.lastSentAt ? new Date(dto.lastSentAt) : (prev?.lastSentAt ?? null),
          queueLength: dto.queueLength ?? 0,
          lastError,
          details: (dto.details ?? undefined) as Prisma.InputJsonValue | undefined,
          downNotifiedAt: null,
        };
        const agent = prev
          ? await tx.posAgent.update({ where: { id: prev.id }, data })
          : await tx.posAgent.create({ data: { ...data, accountId: key.account_id, sourceId: key.source_id, branchId: key.branch_id, keyId: key.key_id, instanceId: dto.instanceId } });
        // u-merkez F12: koptu sonrası ilk sinyal açık arızayı kapatır (kesinti süresi ölçülür).
        if (prev?.downNotifiedAt) await closeAgentFaults(tx, prev.id, now, 'RECOVERED');
        // Her kalp atışı satır açmaz: yeni ajan, hata durumu değişimi, uzun sessizlik sonrası dönüş ya da 15 dakikada bir.
        const quietFor = prev?.lastHeartbeatAt ? now.getTime() - prev.lastHeartbeatAt.getTime() : Infinity;
        const lastLogged = await tx.salesSourceEvent.findFirst({
          where: { agentId: agent.id, kind: 'HEARTBEAT' },
          orderBy: { createdAt: 'desc' },
          select: { createdAt: true },
        });
        const changed = !prev || (prev.lastError ?? null) !== lastError || quietFor > 5 * AGENT_HEARTBEAT_SECONDS * 1000;
        if (changed || !lastLogged || now.getTime() - lastLogged.createdAt.getTime() >= HEARTBEAT_EVENT_EVERY_MS) {
          await this.accepted(tx, key, 'HEARTBEAT', started, {
            rows: dto.queueLength ?? 0,
            agentId: agent.id,
            message: !prev ? `Yeni ajan: ${agent.name}${dto.version ? ` (${dto.version})` : ''}` : lastError ? `Ajan hatası: ${lastError}` : null,
          });
        }
        await this.touchKey(tx, key);
        const source = await tx.salesSource.findUnique({ where: { id: key.source_id }, select: { name: true, pausedAt: true, pauseReason: true } });
        const marketPause = await agentPaused(tx, key, true);
        return {
          agentId: agent.id,
          paused: marketPause || !!source?.pausedAt,
          pauseReason: marketPause ? MARKET_PAUSE : source?.pauseReason ?? null,
          sourceName: source?.name ?? '',
          heartbeatSeconds: AGENT_HEARTBEAT_SECONDS,
          serverTime: now.toISOString(),
        };
      });
    });
  }
}

@Controller('integrations/sales')
@Public()
export class SalesIngestController {
  constructor(private readonly ingest: SalesIngestService) {}

  @Get('me')
  @RateLimit(...LIMITS.salesPush)
  me(@Req() req: Request) {
    return this.ingest.me(bearer(req));
  }

  /** Gövde serviste doğrulanır (ret nedeni olay günlüğüne yazılsın diye). `?dryRun=1`: yazmadan dener. */
  @Post()
  @HttpCode(200)
  @RateLimit(...LIMITS.salesPush)
  push(@Req() req: Request, @Body() body: unknown, @Query('dryRun') dryRun?: string) {
    return this.ingest.push(bearer(req), body, dryRun);
  }

  /** Ürün fiyatı değişiklikleri (38. aşama). */
  @Post('price-changes')
  @HttpCode(200)
  @RateLimit(...LIMITS.salesPush)
  pushPriceChanges(@Req() req: Request, @Body() body: unknown, @Query('dryRun') dryRun?: string) {
    return this.ingest.pushPriceChanges(bearer(req), body, dryRun);
  }

  /** Gün sonu (Z) raporları — kasa bağlantı merkezi modülü açıksa. */
  @Post('z-reports')
  @HttpCode(200)
  @RateLimit(...LIMITS.salesPush)
  pushZ(@Req() req: Request, @Body() body: unknown, @Query('dryRun') dryRun?: string) {
    return this.ingest.pushZReports(bearer(req), body, dryRun);
  }

  /** Yerel ajan: klasörden okunan tablo, kaynağın sütun eşlemesiyle (52. aşama). */
  @Post('rows')
  @HttpCode(200)
  @RateLimit(...LIMITS.salesPush)
  pushRows(@Req() req: Request, @Body() body: unknown, @Query('dryRun') dryRun?: string) {
    return this.ingest.pushRows(bearer(req), body, dryRun);
  }

  /** Yerel ajanın kalp atışı (52. aşama). */
  @Post('heartbeat')
  @HttpCode(200)
  @RateLimit(...LIMITS.salesPush)
  heartbeat(@Req() req: Request, @Body() body: unknown) {
    return this.ingest.heartbeat(bearer(req), body);
  }
}
