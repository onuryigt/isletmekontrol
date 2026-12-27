import { marketPaused } from '../modules/market-runtime';
/**
 * Kasa bağlantı merkezinin arka plan işleri (34. aşama):
 *
 * - Kasadan çekme: zamanı gelen bağlantılar kasa firmasının API'sinden
 *   yeni fişleri çeker. Kasa firmasına istek veritabanı işlemi dışında
 *   yapılır; sonuç kısa bir işlemle yazılır.
 * - Tazelik: bir kaynaktan belirlenen süre boyunca veri gelmezse
 *   (şube açıkken) yöneticiye bir kez haber verilir.
 * - Z mutabakatı: girilen ya da gelen gün sonu raporu bizdeki satışla
 *   tutmuyorsa yöneticiye bir kez haber verilir.
 * - 52. aşama: her çekme olay günlüğüne yazılır; duraklatılmış kaynak
 *   çekilmez; "koptu" eşiği ve yerel ajanın kopması için ayrıca bir kez
 *   haber verilir.
 */
import { dayReopened } from '../pos/drawer/day-parts';
import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { effectiveAccountState } from '../billing/account-state';
import { businessClock, businessDayShift, recordedDayShift } from '../common/clock';
import { PrismaService, Tx } from '../db/prisma.service';
import { branchBlocks, branchModuleEnabled } from '../modules/branch-policy';
import { isModuleEnabled } from '../modules/module-state';
import { NotificationsService } from '../notifications/notifications.service';
import { memberAccesses } from '../notifications/recipients';
import { notifySuspicious } from '../sales/sale-alerts.service';
import { insertPriceChanges, upsert } from '../sales/sales-writer';
import { formatTl } from '../sales/targets';
import { getAdapter } from './adapters';
import { AdapterError, Json, PullAdapter } from './adapters/types';
import { coversSource, netForDay, upsertDayClose } from './pos-hub.service';
import { dayCloseStatus } from './reconcile';
import { openConnectionSecret, sealConnectionSecret } from './secret';
import { AGENT_DOWN_MINUTES } from './agent-status';
import { closeAgentFaults, openAgentFault } from './agent-faults';
import { recordSourceEvent } from './source-events';
import { LastRun, syncStateOf } from './sync-state';
import { tmsg } from '../i18n/msg';

const PERM = 'POS_HUB_MANAGE';
const WRITE_MS = 120_000;
const MAX_BACKOFF_MIN = 6 * 60;
/** Gelen Z raporu bu kadar dakika sonra kontrol edilir (geç gelen fişler için pay). */
const Z_CHECK_DELAY_MIN = 60;
/** Bağlantı bu kadar ardışık hata verince yöneticiye haber verilir. */
const NOTIFY_AFTER_FAILURES = 3;
/** Bu hatalar beklemekle düzelmez; ilk seferde haber verilir. */
const HARD_ERRORS = new Set(['AUTH', 'CREDITS', 'PACKAGE', 'CONFIG']);

export interface SyncOutcome {
  sourceId: string;
  status: 'OK' | 'FAILED' | 'SKIPPED' | 'BUSY';
  created?: number;
  updated?: number;
  dayCloses?: number;
  requests?: number;
  done?: boolean;
  error?: string;
}

async function pullEnabled(tx: Tx, accountId: string, branchId: string, adapter: string | null) {
  if (!await branchModuleEnabled(tx, accountId, branchId, 'POS_HUB')) return false;
  if (adapter !== 'GOPOS' && adapter !== 'KARDO') return true;
  return !await marketPaused(tx, accountId, branchId, adapter);
}

async function blockedBranches(tx: Tx, accountId: string) {
  const blocks = await branchBlocks(tx, accountId);
  return new Set(blocks.filter((row) => row.blocked.includes('POS_HUB')).map((row) => row.branchId));
}

async function recipientsForSource(tx: Tx, accountId: string, s: { businessId: string; branchId: string | null }) {
  const all = await memberAccesses(tx, accountId);
  return all.filter((a) => a.moduleEnabled('POS_HUB') && coversSource(a, s)).map((a) => a.membershipId);
}

@Injectable()
export class PosSyncService {
  private readonly logger = new Logger('PosHub');
  private readonly running = new Set<string>();
  /** Testlerde değiştirilir. */
  fetchImpl: typeof fetch = (input, init) => fetch(input, init);

  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Yöneticinin "şimdi çek" düğmesi. */
  async syncNow(access: Access, sourceId: string) {
    const src = await this.db.run(access, (tx) =>
      tx.salesSource.findUnique({ where: { id: sourceId }, select: { id: true, name: true, kind: true, businessId: true, branchId: true, archivedAt: true } }),
    );
    if (!src || src.archivedAt || !coversSource(access, src)) return null;
    const out = await this.syncSource(access.accountId, sourceId, { manual: true });
    await this.db.run(access, (tx) =>
      audit(tx, access, { action: 'pos.sync_run', entityType: 'SALES_SOURCE', entityId: sourceId, meta: { name: src.name, status: out.status, created: out.created, updated: out.updated } }),
    );
    return out;
  }

  /** Kaydedilmeden önce bağlantıyı dener (yalnızca okuma). */
  async testDraft(adapter: PullAdapter<any, any>, config: unknown, secret: unknown, timeZone: string, dayShift = 0) {
    return adapter.test({
      sourceId: '00000000-0000-0000-0000-000000000000',
      branchId: '00000000-0000-0000-0000-000000000000',
      timeZone, dayShift,
      config,
      secret,
      state: null,
      now: new Date(),
      fetch: this.fetchImpl,
      known: async () => new Map(),
    });
  }

  /** Kayıtlı bağlantıyı dener; yenilenen jeton varsa saklar. */
  async testSaved(accountId: string, sourceId: string) {
    const loaded = await this.load(accountId, sourceId);
    if (!loaded) throw new AdapterError(tmsg('Bu kaynak kasadan çekme bağlantısı değil.'), 'CONFIG');
    const { adapter, config, secret, tz } = loaded;
    const res = await adapter.test({ sourceId, branchId: loaded.branchId, timeZone: tz, dayShift: loaded.dayShift, config, secret, state: null, now: new Date(), fetch: this.fetchImpl, known: async () => new Map() });
    if (res.secret) {
      const sealed = sealConnectionSecret(sourceId, res.secret);
      await this.db.run({ accountId }, async (tx) => {
        if (await pullEnabled(tx, accountId, loaded.branchId, loaded.source.adapter)) {
          await tx.salesSource.update({ where: { id: sourceId }, data: { secretEnc: sealed } });
        }
      });
    }
    return { message: res.message, branches: res.branches ?? null, requests: res.requests };
  }

  private async load(accountId: string, sourceId: string) {
    return this.db.run({ accountId }, async (tx) => {
      const s = await tx.salesSource.findUnique({
        where: { id: sourceId },
        include: { branch: { select: { timezone: true, dayCutoffHour: true, archivedAt: true, salesTarget: { select: { openHour: true, closeHour: true } } } }, business: { select: { timezone: true, currency: true, archivedAt: true } } },
      });
      if (!s || s.archivedAt || s.kind !== 'PULL' || !s.branchId || !s.secretEnc) return null;
      if (!(await pullEnabled(tx, accountId, s.branchId, s.adapter))) return null;
      const adapter = getAdapter(s.adapter);
      if (!adapter) return null;
      const config = adapter.parseConfig(s.config);
      const secret = openConnectionSecret(s.id, s.secretEnc);
      // Kesim saati sayılmadan başlamış geçmiş aktarımı kayıtlı sınırıyla biter:
      // yolda sınır değişirse gece fişleri atlanır ya da iki kez gelir.
      const byHours = s.branch?.salesTarget ? businessDayShift(s.branch.salesTarget) : 0;
      const saved = syncStateOf(s.syncState).adapter as { dayShift?: number } | null | undefined;
      const started = !!saved && (saved.dayShift ?? 0) === byHours;
      return {
        source: s,
        adapter,
        config,
        secret,
        branchId: s.branchId,
        tz: s.branch?.timezone ?? s.business.timezone,
        dayShift: started ? byHours : recordedDayShift(s.branch?.dayCutoffHour, s.branch?.salesTarget),
        archived: !!(s.branch?.archivedAt || s.business.archivedAt),
      };
    });
  }

  async syncSource(accountId: string, sourceId: string, opts: { now?: Date; manual?: boolean } = {}): Promise<SyncOutcome> {
    if (this.running.has(sourceId)) return { sourceId, status: 'BUSY' };
    this.running.add(sourceId);
    const now = opts.now ?? new Date();
    try {
      let loaded: Awaited<ReturnType<PosSyncService['load']>>;
      try {
        loaded = await this.load(accountId, sourceId);
      } catch (e) {
        return this.fail(accountId, sourceId, now, e instanceof AdapterError ? e : new AdapterError(tmsg('Kayıtlı bağlantı bilgisi okunamadı; bağlantı bilgisini yeniden girin.'), 'CONFIG'));
      }
      if (!loaded || loaded.archived) return { sourceId, status: 'SKIPPED' };
      const { source, adapter, config, secret, tz } = loaded;
      const st = syncStateOf(source.syncState);
      if ((st.paused || source.pausedAt) && !opts.manual) return { sourceId, status: 'SKIPPED' };
      const startedAt = Date.now();

      let result;
      try {
        result = await adapter.pull({
          sourceId,
          branchId: loaded.branchId,
          timeZone: tz,
          dayShift: loaded.dayShift,
          config,
          secret,
          state: (st.adapter as Json | undefined) ?? null,
          now,
          fetch: this.fetchImpl,
          known: (ids: string[]) =>
            this.db.run({ accountId }, async (tx) => {
              const rows = await tx.sale.findMany({ where: { sourceId, externalId: { in: ids } }, select: { externalId: true, updatedAt: true } });
              return new Map(rows.map((r) => [r.externalId, r.updatedAt]));
            }),
        });
      } catch (e) {
        if (!(e instanceof AdapterError)) this.logger.error(`Kasa çekme hatası (${sourceId}): ${(e as Error).message}`);
        return this.fail(accountId, sourceId, now, e instanceof AdapterError ? e : new AdapterError(tmsg('Kasadan gelen veri işlenemedi.'), 'BAD_RESPONSE'), Date.now() - startedAt);
      }

      const res = result;
      return this.db.run(
        { accountId },
        async (tx) => {
          // Dış istek sürerken şube aktarımı kapatılmışsa imleci de ilerletme.
          if (!(await pullEnabled(tx, accountId, loaded.branchId, loaded.source.adapter))) return { sourceId, status: 'SKIPPED' as const };
          const written = res.sales.length
            ? await upsert(tx, { accountId, businessId: source.businessId, sourceId, currency: loaded!.source.business.currency }, res.sales)
            : { created: 0, updated: 0, watch: { createdIds: [], cancelledIds: [] } };
          if (adapter.key !== 'GOPOS') await notifySuspicious(tx, this.notifications, accountId, written.watch, now);
          // Fiyat değişiklikleri (38. aşama): kasa veriyorsa.
          if (res.priceChanges?.length) {
            await insertPriceChanges(tx, { accountId, businessId: source.businessId, branchId: loaded!.branchId, sourceId }, res.priceChanges);
          }
          for (const z of res.dayCloses) {
            await upsertDayClose(tx, {
              accountId,
              businessId: source.businessId,
              branchId: loaded!.branchId,
              sourceId,
              businessDate: z.businessDate,
              zNo: z.zNo,
              total: z.total,
              receiptCount: z.receiptCount,
              cashTotal: z.cashTotal,
              cardTotal: z.cardTotal,
              origin: 'PULL',
            });
          }
          const lastRun: LastRun = {
            at: now.toISOString(),
            ok: true,
            created: written.created,
            updated: written.updated,
            dayCloses: res.dayCloses.length,
            requests: res.requests,
            done: res.done,
          };
          const completed = adapter.key === 'GOPOS' && res.done;
          const next = new Date(now.getTime() + (res.done ? source.syncEveryMinutes : 1) * 60_000);
          await tx.salesSource.update({
            where: { id: sourceId },
            data: {
              syncState: { ...st, paused: completed || st.paused, adapter: res.state, lastRun } as unknown as Prisma.InputJsonValue,
              ...(res.secret ? { secretEnc: sealConnectionSecret(sourceId, res.secret) } : {}),
              lastSyncAt: now,
              lastSyncOkAt: now,
              lastSyncError: null,
              syncFailures: 0,
              nextSyncAt: completed ? null : next,
              ...(completed ? { pausedAt: now, pauseReason: 'Geçmiş satış aktarımı tamamlandı' } : {}),
            },
          });
          await recordSourceEvent(tx, {
            accountId,
            sourceId,
            branchId: loaded!.branchId,
            kind: 'PULL',
            outcome: 'ACCEPTED',
            rowCount: res.sales.length,
            createdCount: written.created,
            updatedCount: written.updated,
            message: res.dayCloses.length ? `${res.dayCloses.length} gün sonu raporu` : null,
            durationMs: Date.now() - startedAt,
          });
          return { sourceId, status: 'OK' as const, created: written.created, updated: written.updated, dayCloses: res.dayCloses.length, requests: res.requests, done: res.done };
        },
        { timeoutMs: WRITE_MS },
      );
    } finally {
      this.running.delete(sourceId);
    }
  }

  private fail(accountId: string, sourceId: string, now: Date, err: AdapterError, durationMs?: number): Promise<SyncOutcome> {
    return this.db.run({ accountId }, async (tx) => {
      const s = await tx.salesSource.findUnique({
        where: { id: sourceId },
        select: { id: true, name: true, businessId: true, adapter: true, branchId: true, syncEveryMinutes: true, syncFailures: true, syncState: true, branch: { select: { name: true } } },
      });
      if (!s) return { sourceId, status: 'FAILED' as const, error: err.message };
      if (s.branchId && !(await pullEnabled(tx, accountId, s.branchId, s.adapter))) return { sourceId, status: 'SKIPPED' as const };
      const failures = s.syncFailures + 1;
      const backoff = err.retryAfterSec ? Math.ceil(err.retryAfterSec / 60) : Math.min(s.syncEveryMinutes * 2 ** Math.min(failures, 10), MAX_BACKOFF_MIN);
      const st = syncStateOf(s.syncState);
      const lastRun: LastRun = { at: now.toISOString(), ok: false, created: 0, updated: 0, dayCloses: 0, requests: 0, done: false, error: err.message };
      await tx.salesSource.update({
        where: { id: sourceId },
        data: {
          syncFailures: failures,
          lastSyncAt: now,
          lastSyncError: err.message.slice(0, 500),
          nextSyncAt: new Date(now.getTime() + Math.max(1, backoff) * 60_000),
          syncState: { ...st, lastRun } as unknown as Prisma.InputJsonValue,
        },
      });
      await recordSourceEvent(tx, {
        accountId,
        sourceId,
        branchId: s.branchId,
        kind: 'PULL',
        outcome: 'REJECTED',
        errorCode: err.code,
        message: err.message,
        durationMs: durationMs ?? null,
      });
      const notifyNow = failures === NOTIFY_AFTER_FAILURES || (failures === 1 && HARD_ERRORS.has(err.code));
      if (notifyNow) {
        await this.notifications.notify(tx, accountId, {
          kind: 'SALES_POS_SYNC_FAILED',
          title: `${s.branch?.name ?? s.name}: kasadan satış çekilemiyor`,
          body: `"${s.name}" bağlantısı: ${err.message}`,
          entityType: 'SALES_SOURCE',
          entityId: s.id,
          branchId: s.branchId,
          link: `/panel/kasa-merkezi?kaynak=${s.id}`,
          recipients: await recipientsForSource(tx, accountId, s),
        });
      }
      return { sourceId, status: 'FAILED' as const, error: err.message };
    });
  }

  // ---------------------------------------------------------------------------
  // Zamanlayıcı
  // ---------------------------------------------------------------------------

  async runDue(now = new Date()) {
    const rows = await this.db.run({}, (tx) => tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id::text AS id FROM pos_hub_account_ids() AS id`));
    const out = { synced: [] as SyncOutcome[], stale: 0, down: 0, agentsDown: 0, zMismatches: 0 };
    for (const { id } of rows) {
      try {
        const due = await this.dueSources(id, now);
        for (const sid of due) out.synced.push(await this.syncSource(id, sid, { now }));
        const checks = await this.checkAccount(id, now);
        out.stale += checks.stale;
        out.down += checks.down;
        out.agentsDown += checks.agentsDown;
        out.zMismatches += checks.zMismatches;
      } catch (e) {
        this.logger.error(`Kasa merkezi kontrol hatası (${id}): ${(e as Error).message}`);
      }
    }
    return out;
  }

  private async accountActive(tx: Tx, accountId: string, now: Date) {
    const account = await tx.account.findUnique({ where: { id: accountId } });
    if (!account) return false;
    const state = effectiveAccountState(account, now);
    if (state.status !== 'TRIAL' && state.status !== 'ACTIVE') return false;
    return (await isModuleEnabled(tx, 'SALES')) && (await isModuleEnabled(tx, 'POS_HUB'));
  }

  private dueSources(accountId: string, now: Date) {
    return this.db.run({ accountId }, async (tx) => {
      if (!(await this.accountActive(tx, accountId, now))) return [];
      const blocked = await blockedBranches(tx, accountId);
      const rows = await tx.salesSource.findMany({
        where: { kind: 'PULL', archivedAt: null, nextSyncAt: { lte: now }, branch: { archivedAt: null }, business: { archivedAt: null } },
        select: { id: true, branchId: true, syncState: true, pausedAt: true },
        orderBy: { nextSyncAt: 'asc' },
      });
      return rows.filter((r) => r.branchId && !blocked.has(r.branchId) && !r.pausedAt && !syncStateOf(r.syncState).paused).map((r) => r.id);
    });
  }

  /** Tazelik ve Z mutabakatı uyarıları. */
  checkAccount(accountId: string, now = new Date()) {
    return this.db.run(
      { accountId },
      async (tx) => {
        const res = { stale: 0, down: 0, agentsDown: 0, zMismatches: 0 };
        if (!(await this.accountActive(tx, accountId, now))) return res;

        const blocked = await blockedBranches(tx, accountId);

        // 1) Tazelik
        const sources = await tx.salesSource.findMany({
          where: { archivedAt: null, staleAfterMinutes: { not: null }, staleNotifiedAt: null, business: { archivedAt: null } },
          include: {
            branch: { select: { name: true, timezone: true, archivedAt: true, salesTarget: { select: { openHour: true, closeHour: true } } } },
            business: { select: { timezone: true } },
          },
        });
        for (const s of sources) {
          if (s.branch?.archivedAt || (s.branchId && blocked.has(s.branchId))) continue;
          if (s.pausedAt || (s.kind === 'PULL' && syncStateOf(s.syncState).paused)) continue;
          const since = s.lastDataAt ?? s.createdAt;
          const silentMin = (now.getTime() - since.getTime()) / 60_000;
          if (silentMin <= s.staleAfterMinutes!) continue;
          // Şube kapalıyken satış gelmemesi olağandır.
          if (s.branch?.salesTarget) {
            const tz = s.branch.timezone ?? s.business.timezone;
            if (!businessClock(now, tz, s.branch.salesTarget).open) continue;
          }
          await tx.salesSource.update({ where: { id: s.id }, data: { staleNotifiedAt: now } });
          const hours = Math.round(silentMin / 60);
          await this.notifications.notify(tx, accountId, {
            kind: 'SALES_POS_STALE',
            title: `${s.branch?.name ?? s.name}: kasadan veri gelmiyor`,
            body: s.lastDataAt
              ? `"${s.name}" kaynağından ${hours >= 1 ? `${hours} saattir` : `${Math.round(silentMin)} dakikadır`} satış gelmedi. Kasa bağlantısını kontrol edin.`
              : `"${s.name}" kaynağından henüz hiç satış gelmedi. Kasa bağlantısını kontrol edin.`,
            entityType: 'SALES_SOURCE',
            entityId: s.id,
            branchId: s.branchId,
            link: `/panel/kasa-merkezi?kaynak=${s.id}`,
            recipients: await recipientsForSource(tx, accountId, s),
          });
          res.stale++;
        }

        // 1b) "Koptu" eşiği (52. aşama): gecikti uyarısından sonra ikinci, daha güçlü uyarı.
        const downs = await tx.salesSource.findMany({
          where: { archivedAt: null, pausedAt: null, downAfterMinutes: { not: null }, downNotifiedAt: null, business: { archivedAt: null } },
          include: {
            branch: { select: { name: true, timezone: true, archivedAt: true, salesTarget: { select: { openHour: true, closeHour: true } } } },
            business: { select: { timezone: true } },
          },
        });
        for (const s of downs) {
          if (s.branch?.archivedAt || (s.branchId && blocked.has(s.branchId))) continue;
          if (s.kind === 'PULL' && syncStateOf(s.syncState).paused) continue;
          const since = s.lastDataAt ?? s.createdAt;
          const silentMin = (now.getTime() - since.getTime()) / 60_000;
          if (silentMin <= s.downAfterMinutes!) continue;
          if (s.branch?.salesTarget) {
            const tz = s.branch.timezone ?? s.business.timezone;
            if (!businessClock(now, tz, s.branch.salesTarget).open) continue;
          }
          await tx.salesSource.update({ where: { id: s.id }, data: { downNotifiedAt: now, ...(s.staleNotifiedAt ? {} : { staleNotifiedAt: now }) } });
          const hours = Math.round(silentMin / 60);
          await this.notifications.notify(tx, accountId, {
            kind: 'SALES_POS_DOWN',
            title: `${s.branch?.name ?? s.name}: kasa bağlantısı koptu`,
            body: `"${s.name}" kaynağından ${hours >= 1 ? `${hours} saattir` : `${Math.round(silentMin)} dakikadır`} veri gelmiyor. Olay günlüğünde son hatayı görebilir, kaynağı geçici olarak duraklatabilirsiniz.`,
            entityType: 'SALES_SOURCE',
            entityId: s.id,
            branchId: s.branchId,
            link: `/panel/kasa-merkezi?sekme=olaylar&kaynak=${s.id}`,
            recipients: await recipientsForSource(tx, accountId, s),
          });
          res.down++;
        }

        // 1c) Yerel ajan koptu: kalp atışı belirli süredir gelmiyor.
        const agents = await tx.posAgent.findMany({
          where: {
            downNotifiedAt: null,
            lastHeartbeatAt: { lt: new Date(now.getTime() - AGENT_DOWN_MINUTES * 60_000) },
            key: { revokedAt: null },
            source: { archivedAt: null, pausedAt: null },
          },
          include: { source: { select: { id: true, name: true, businessId: true, branchId: true } }, key: { select: { branch: { select: { name: true, archivedAt: true } } } } },
        });
        for (const a of agents) {
          if (blocked.has(a.branchId)) continue;
          await tx.posAgent.update({ where: { id: a.id }, data: { downNotifiedAt: now } });
          if (a.key.branch.archivedAt) continue;
          // u-merkez F12: koptu olan ajan için arıza kaydı kendiliğinden açılır.
          await openAgentFault(tx, a, now);
          await this.notifications.notify(tx, accountId, {
            kind: 'SALES_AGENT_DOWN',
            title: `${a.key.branch.name}: yerel kasa ajanı koptu`,
            body: `"${a.name}" (${a.hostname ?? 'bilgisayar adı yok'}) ${AGENT_DOWN_MINUTES} dakikadır haber vermiyor. Kasa bilgisayarının açık ve internete bağlı olduğunu kontrol edin.`,
            entityType: 'SALES_SOURCE',
            entityId: a.sourceId,
            branchId: a.branchId,
            link: `/panel/kasa-merkezi?sekme=ajan&kaynak=${a.sourceId}`,
            recipients: await recipientsForSource(tx, accountId, { businessId: a.source.businessId, branchId: a.branchId }),
          });
          res.agentsDown++;
        }

        // 1d) u-merkez F12: anahtarı iptal edilen ajanın açık arızası kapanır (sinyal artık gelemez).
        const openFaults = await tx.posAgentFault.findMany({ where: { closedAt: null, agentId: { not: null } }, select: { agentId: true } });
        if (openFaults.length) {
          const revoked = await tx.posAgent.findMany({ where: { id: { in: openFaults.map((f) => f.agentId!) }, key: { revokedAt: { not: null } } }, select: { id: true } });
          for (const r of revoked) await closeAgentFaults(tx, r.id, now, 'KEY_REVOKED');
        }

        // 2) Z mutabakatı
        const closes = await tx.posDayClose.findMany({
          where: {
            notifiedAt: null,
            createdAt: { gt: new Date(now.getTime() - 3 * 86_400_000) },
            updatedAt: { lt: new Date(now.getTime() - Z_CHECK_DELAY_MIN * 60_000) },
          },
          select: { branchId: true, businessDate: true, sourceId: true },
        });
        const groups = new Map<string, { branchId: string; businessDate: Date; sourceId: string | null }>();
        for (const c of closes) if (!blocked.has(c.branchId)) groups.set(`${c.branchId}|${c.businessDate.toISOString()}|${c.sourceId ?? ''}`, c);
        for (const g of groups.values()) {
          const b = await tx.branch.findUnique({
            where: { id: g.branchId },
            select: { id: true, name: true, businessId: true },
          });
          const all = await tx.posDayClose.findMany({ where: { branchId: g.branchId, businessDate: g.businessDate, sourceId: g.sourceId } });
          // Yeniden açılan gün satışa devam ediyor: ikinci gün sonu alınınca birlikte bakılır.
          if (await dayReopened(tx, g.branchId, g.businessDate, all.map((a) => a.id))) continue;
          await tx.posDayClose.updateMany({ where: { id: { in: all.map((a) => a.id) } }, data: { notifiedAt: now } });
          if (!b) continue;
          const date = g.businessDate.toISOString().slice(0, 10);
          const ours = await netForDay(tx, b.id, date, g.sourceId);
          const zTotal = all.reduce((a, c) => a + c.total, 0);
          let tol = 100;
          if (g.sourceId) tol = (await tx.salesSource.findUnique({ where: { id: g.sourceId }, select: { reconcileTolerance: true } }))?.reconcileTolerance ?? 100;
          const st = dayCloseStatus(zTotal, ours.net, tol);
          if (st.status !== 'MISMATCH') continue;
          const dayLabel = new Intl.DateTimeFormat('tr-TR', { timeZone: 'UTC', day: 'numeric', month: 'long' }).format(g.businessDate);
          const accesses = await memberAccesses(tx, accountId);
          await this.notifications.notify(tx, accountId, {
            kind: 'SALES_Z_MISMATCH',
            title: `${b.name}: ${dayLabel} gün sonu tutmuyor`,
            body: `Z raporu ${formatTl(zTotal)}, kasadan gelen satış ${formatTl(ours.net)} (fark ${st.diff > 0 ? '+' : ''}${formatTl(st.diff)}).`,
            entityType: 'BRANCH',
            entityId: b.id,
            branchId: b.id,
            link: `/panel/kasa-merkezi?sekme=mutabakat&gun=${date}&sube=${b.id}`,
            recipients: accesses.filter((a) => a.moduleEnabled('POS_HUB') && a.coversBranch(PERM, { id: b.id, businessId: b.businessId })).map((a) => a.membershipId),
          });
          res.zMismatches++;
        }
        return res;
      },
      { timeoutMs: WRITE_MS },
    );
  }
}
