/**
 * Muhasebe programına aktarım: ayar, eşleme, önizleme, elle ve saatlik aktarım.
 *
 * Her kapalı adisyon (ve her iadesi) muhasebeye en çok bir kez başarıyla gider:
 * `pos_accounting_transfers` satırı (hesap, adisyon, sıra) tekildir; adisyon
 * satırı kilitlenip önceki kayıt okunduktan sonra gönderilir. Başarısız kayıt
 * sonraki saatte yeniden denenir (en çok MAX_AUTO_ATTEMPTS; elle her zaman).
 */
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PosAccountingSettings, Prisma } from '@prisma/client';

import { localClock } from '../../common/clock';
import type { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import { PrismaService, Tx } from '../../db/prisma.service';
import { tmsg } from '../../i18n/msg';
import { openConnectionSecret, sealConnectionSecret } from '../../pos-hub/secret';
import type { BranchScope } from '../delivery/settings';
import { linesOf, lockTicket, ticket, Ticket } from '../edocument/documents';
import { deliveryMethods } from '../edocument/fiscal.dto';
import { AccountingMappingsDto, AccountingSettingsDto } from './accounting.dto';
import { accountingDriver, fakeAccountingEnabled, TransferDocument } from './drivers';
import {
  autoBlockers, buildItems, MappingRule, MAX_AUTO_ATTEMPTS, methodKey, MethodRow, missingMappings, ruleProblem, shouldRetry, TenderIn,
  transferKey, TransferType, TargetKind,
} from './transfer-logic';
import { ensurePaymentMethods } from '../payment-methods.service';
import { replyText } from '../../i18n/label-text';

type Trigger = 'AUTO' | 'MANUAL';
type Candidate = { ticketId: string; seq: number };
const RUN_LIMIT = 300;
/** Gitmeyenler listesinde bir seferde dönen satır. */
const FAILED_LIMIT = 200;
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const sealContext = (accountId: string, branchId: string) => `${accountId}:accounting:${branchId}`;
const today = (s: BranchScope) => localClock(new Date(), s.timezone).day;

/** Yerel günün başlangıcı (işletme saat dilimi). */
export function dayStart(date: string, timeZone: string) {
  const guess = new Date(date + 'T00:00:00Z');
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(guess).map((p) => [p.type, p.value]));
  const local = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return new Date(guess.getTime() - (local - guess.getTime()));
}

/** `methodId` yalnız fişsiz iadededir: bağlı ödeme yoktur. */
type RefundPart = { paymentId?: string; methodId?: string; kind?: string; name?: string; amount?: number; status?: string };

/** Adisyonun satış (seq 0) ya da iade (seq n) tahsilatları. */
export function tendersOf(t: Ticket, seq: number): { tenders: TenderIn[]; pending: boolean } | null {
  const byPayment = (id?: string) => t.payments.find((p) => p.id === id);
  if (seq === 0) {
    return { pending: false, tenders: t.payments.map((p) => ({ methodKey: methodKey(p), name: p.name, amount: p.amount, partyId: p.partyId ?? t.partyId ?? null })) };
  }
  const refund = t.refunds.find((r) => r.seq === seq);
  if (!refund) return null;
  const parts = (refund.payments as unknown as RefundPart[]) ?? [];
  return {
    pending: parts.some((p) => p.status !== 'SUCCESS'),
    tenders: parts.map((p) => {
      const pay = byPayment(p.paymentId);
      return {
        methodKey: pay ? methodKey(pay) : p.methodId ?? 'kind-' + (p.kind ?? 'OTHER'),
        name: pay?.name ?? p.name ?? 'Bilinmeyen yöntem',
        amount: p.amount ?? 0,
        partyId: pay?.partyId ?? t.partyId ?? null,
      };
    }),
  };
}

function vatOfTicket(t: Ticket) {
  try {
    const by = new Map<number, { rateBp: number; net: number; tax: number }>();
    for (const l of linesOf(t)) {
      const row = by.get(l.rateBp) ?? { rateBp: l.rateBp, net: 0, tax: 0 };
      row.net += l.amount;
      row.tax += l.tax;
      by.set(l.rateBp, row);
    }
    return [...by.values()].sort((a, b) => a.rateBp - b.rateBp);
  } catch {
    return [];
  }
}

@Injectable()
export class PosAccountingService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('MuhasebeAktarimi');
  private timer?: ReturnType<typeof setInterval>;
  private running = false;

  constructor(private readonly db: PrismaService) {}

  // ---- okuma ----
  async methods(tx: Tx, s: BranchScope): Promise<(MethodRow & { kind: string })[]> {
    await ensurePaymentMethods(tx, s.accountId, s.businessId);
    const rows = await tx.posPaymentMethod.findMany({ where: { businessId: s.businessId, archivedAt: null }, select: { id: true, name: true, kind: true }, orderBy: { name: 'asc' } });
    return [
      ...rows.map((m) => ({ key: m.id, name: m.name, kind: m.kind as string })),
      ...deliveryMethods.map((m) => ({ key: m.id, name: m.name, kind: 'DELIVERY' })),
    ];
  }

  async rules(tx: Tx, s: BranchScope): Promise<MappingRule[]> {
    const rows = await tx.posAccountingMapping.findMany({ where: { accountId: s.accountId, branchId: s.branchId } });
    return rows.map((r) => ({
      methodKey: r.methodKey, type: r.transferType as TransferType, targetKind: r.targetKind as TargetKind | null, targetCode: r.targetCode, targetName: r.targetName,
    }));
  }

  private settings(tx: Tx, s: BranchScope) {
    return tx.posAccountingSettings.findUnique({ where: { accountId_branchId: { accountId: s.accountId, branchId: s.branchId } } });
  }

  private settingsView(s: BranchScope, row: PosAccountingSettings | null) {
    return {
      provider: row?.provider ?? 'NONE',
      apiKeySaved: !!row?.apiKeySealed,
      autoHourly: row?.autoHourly ?? false,
      transferFrom: row ? row.transferFrom.toISOString().slice(0, 10) : today(s),
      lastTestAt: row?.lastTestAt ?? null,
      lastTestOk: row?.lastTestOk ?? null,
      lastTestMessage: row?.lastTestMessage ?? null,
      lastRunAt: row?.lastRunAt ?? null,
    };
  }

  async view(tx: Tx, s: BranchScope) {
    const row = await this.settings(tx, s);
    const methods = await this.methods(tx, s);
    const rules = await this.rules(tx, s);
    const missing = missingMappings(methods, rules);
    const runs = await tx.posAccountingRun.findMany({ where: { accountId: s.accountId, branchId: s.branchId }, orderBy: { startedAt: 'desc' }, take: 30 });
    const transfers = await tx.posAccountingTransfer.findMany({
      where: { accountId: s.accountId, branchId: s.branchId }, orderBy: { updatedAt: 'desc' }, take: 50,
      select: { id: true, ticketId: true, ticketNumber: true, seq: true, kind: true, status: true, provider: true, amount: true, items: true, externalRef: true, error: true, attempts: true, sentAt: true, updatedAt: true },
    });
    const counts = await tx.posAccountingTransfer.groupBy({ by: ['status'], where: { accountId: s.accountId, branchId: s.branchId }, _count: { _all: true } });
    // Gitmeyenler listesiyle aynı sayı: artık aktarılmayacak olan (iptal, eski gün) burada da sayılmaz.
    const [failed] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM (${await this.failedRows(tx, s)}) q`;
    const settings = this.settingsView(s, row);
    return {
      settings,
      methods,
      mappings: rules,
      missing: missing.map((m) => m.key),
      autoBlockers: autoBlockers({ provider: settings.provider, missing, lastTestOk: settings.lastTestOk }).map((x) => replyText(x)),
      runs,
      transfers,
      counts: { ...Object.fromEntries(counts.map((c) => [c.status, c._count._all])), FAILED: failed.n },
      // Dürüstlük: hiçbir gerçek muhasebe programı sürücüsü yok.
      liveDrivers: [] as string[],
      fakeAvailable: fakeAccountingEnabled(),
      maxAutoAttempts: MAX_AUTO_ATTEMPTS,
    };
  }

  // ---- ayar ----
  async saveSettings(tx: Tx, s: BranchScope, access: Access, dto: AccountingSettingsDto) {
    const prior = await this.settings(tx, s);
    if (dto.apiKey && dto.clearKey) throw new BadRequestException('Anahtarı aynı anda hem girip hem silemezsiniz.');
    const keyChanged = !!dto.apiKey || (!!dto.clearKey && !!prior?.apiKeySealed);
    const providerChanged = (prior?.provider ?? 'NONE') !== dto.provider;
    const resetTest = keyChanged || providerChanged;
    const lastTestOk = resetTest ? null : prior?.lastTestOk ?? null;
    const autoHourly = dto.provider === 'NONE' ? false : dto.autoHourly;
    if (autoHourly && !prior?.autoHourly) {
      const missing = missingMappings(await this.methods(tx, s), await this.rules(tx, s));
      const blockers = autoBlockers({ provider: dto.provider, missing, lastTestOk });
      if (blockers.length) throw new ConflictException(blockers.join(' '));
    }
    if (autoHourly && prior?.autoHourly && resetTest) {
      throw new ConflictException('Sağlayıcı ya da anahtar değişince otomatik aktarımı kapatıp bağlantıyı yeniden sınayın.');
    }
    const apiKeySealed = dto.apiKey ? sealConnectionSecret(sealContext(s.accountId, s.branchId), dto.apiKey) : dto.clearKey ? null : prior?.apiKeySealed ?? null;
    const transferFrom = dto.transferFrom ? new Date(dto.transferFrom + 'T00:00:00Z') : prior?.transferFrom ?? new Date(today(s) + 'T00:00:00Z');
    const data = {
      provider: dto.provider, apiKeySealed, autoHourly, transferFrom, updatedBy: access.userId,
      ...(resetTest ? { lastTestAt: null, lastTestOk: null, lastTestMessage: null } : {}),
    };
    const saved = await tx.posAccountingSettings.upsert({
      where: { accountId_branchId: { accountId: s.accountId, branchId: s.branchId } },
      create: { accountId: s.accountId, businessId: s.businessId, branchId: s.branchId, ...data },
      update: data,
    });
    await audit(tx, access, {
      action: 'pos.accounting_settings_changed', entityType: 'Branch', entityId: s.branchId,
      meta: { provider: dto.provider, previousProvider: prior?.provider ?? 'NONE', autoHourly, transferFrom: saved.transferFrom.toISOString().slice(0, 10) },
    });
    // Anahtarın kendisi ya da ipucu kayda yazılmaz.
    if (keyChanged) await audit(tx, access, { action: 'pos.accounting_key_changed', entityType: 'Branch', entityId: s.branchId, meta: { cleared: !dto.apiKey } });
    return this.settingsView(s, saved);
  }

  async saveMappings(tx: Tx, s: BranchScope, access: Access, dto: AccountingMappingsDto) {
    const methods = await this.methods(tx, s);
    const keys = new Set(dto.mappings.map((m) => m.methodKey));
    if (keys.size !== dto.mappings.length) throw new BadRequestException('Bir ödeme yöntemi iki kez eşlenemez.');
    for (const m of dto.mappings) {
      const method = methods.find((x) => x.key === m.methodKey);
      if (!method) throw new NotFoundException('Ödeme yöntemi bulunamadı.');
      const problem = ruleProblem({ methodKey: m.methodKey, type: m.type as TransferType, targetKind: m.targetKind as TargetKind | null, targetCode: m.targetCode });
      if (problem) throw new BadRequestException(tmsg('{yontem}: {sorun}', { yontem: method.name, sorun: problem }));
    }
    const before = await this.rules(tx, s);
    await tx.posAccountingMapping.deleteMany({ where: { accountId: s.accountId, branchId: s.branchId } });
    if (dto.mappings.length) {
      await tx.posAccountingMapping.createMany({
        data: dto.mappings.map((m) => {
          const target = m.type === 'ACCOUNT' || m.type === 'SKIP';
          return {
            accountId: s.accountId, branchId: s.branchId, methodKey: m.methodKey, transferType: m.type,
            targetKind: target ? null : m.targetKind ?? null, targetCode: target ? null : m.targetCode?.trim() ?? null, targetName: target ? null : m.targetName?.trim() || null,
          };
        }),
      });
    }
    const after = await this.rules(tx, s);
    const changed = methods.filter((m) => JSON.stringify(before.find((r) => r.methodKey === m.key) ?? null) !== JSON.stringify(after.find((r) => r.methodKey === m.key) ?? null));
    await audit(tx, access, {
      action: 'pos.accounting_mappings_changed', entityType: 'Branch', entityId: s.branchId,
      meta: { count: after.length, changed: changed.map((m) => m.name).slice(0, 50) },
    });
    const missing = missingMappings(methods, after);
    const settings = await this.settings(tx, s);
    return {
      mappings: after,
      missing: missing.map((m) => m.key),
      warning: settings?.autoHourly && missing.length
        ? 'Otomatik aktarım açık ama eşlenmemiş yöntem var: ' + missing.map((m) => m.name).join(', ') + '. Bu yöntemle ödenen adisyonlar aktarılmaz.'
        : null,
    };
  }

  private apiKey(s: { accountId: string; branchId: string }, row: PosAccountingSettings): string | null {
    if (!row.apiKeySealed) return null;
    return openConnectionSecret<string>(sealContext(s.accountId, s.branchId), row.apiKeySealed);
  }

  async test(tx: Tx, s: BranchScope, access: Access) {
    const row = await this.settings(tx, s);
    const driver = row && accountingDriver(row.provider);
    if (!row || !driver) throw new ConflictException('Önce muhasebe programını seçip kaydedin.');
    let result: { ok: boolean; message: string };
    try {
      result = driver.test(this.apiKey(s, row));
    } catch {
      result = { ok: false, message: 'Kayıtlı anahtar açılamadı; anahtarı yeniden girin.' };
    }
    await tx.posAccountingSettings.update({ where: { id: row.id }, data: { lastTestAt: new Date(), lastTestOk: result.ok, lastTestMessage: result.message } });
    await audit(tx, access, { action: 'pos.accounting_tested', entityType: 'Branch', entityId: s.branchId, meta: { provider: row.provider, ok: result.ok } });
    return { ...result, live: driver.live };
  }

  // ---- aday adisyonlar ----
  private async candidates(tx: Tx, s: BranchScope, row: PosAccountingSettings, trigger: Trigger, kind: 'SALE' | 'REFUND', limit: number): Promise<Candidate[]> {
    const manual = trigger === 'MANUAL';
    const from = dayStart(row.transferFrom.toISOString().slice(0, 10), s.timezone);
    if (kind === 'SALE') {
      const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT t.id FROM pos_tickets t
        LEFT JOIN pos_accounting_transfers x ON x.account_id = t.account_id AND x.ticket_id = t.id AND x.seq = 0
        WHERE t.account_id = ${s.accountId}::uuid AND t.branch_id = ${s.branchId}::uuid AND t.status = 'PAID'
          AND t.closed_at >= ${from}
          AND (x.id IS NULL OR (x.status = 'FAILED' AND (${manual} OR x.attempts < ${MAX_AUTO_ATTEMPTS})))
        ORDER BY t.closed_at ASC, t.id ASC LIMIT ${limit}`;
      return rows.map((r) => ({ ticketId: r.id, seq: 0 }));
    }
    const rows = await tx.$queryRaw<{ ticketId: string; seq: number }[]>`
      SELECT r.ticket_id AS "ticketId", r.seq FROM pos_refunds r
      LEFT JOIN pos_accounting_transfers s0 ON s0.account_id = r.account_id AND s0.ticket_id = r.ticket_id AND s0.seq = 0 AND s0.status = 'OK'
      LEFT JOIN pos_accounting_transfers x ON x.account_id = r.account_id AND x.ticket_id = r.ticket_id AND x.seq = r.seq
      WHERE r.account_id = ${s.accountId}::uuid AND r.branch_id = ${s.branchId}::uuid
        AND r.kind <> 'OPEN_RETURN'
        -- Fişsiz iadenin önce aktarılacak satışı yoktur; aktarımın başladığı günden sonrası gider.
        AND (s0.id IS NOT NULL OR (r.kind = 'LOOSE' AND r.created_at >= ${from}))
        AND (x.id IS NULL OR (x.status = 'FAILED' AND (${manual} OR x.attempts < ${MAX_AUTO_ATTEMPTS})))
      ORDER BY r.created_at ASC LIMIT ${limit}`;
    return rows.map((r) => ({ ticketId: r.ticketId, seq: Number(r.seq) }));
  }

  private document(t: Ticket, seq: number, built: { items: TransferDocument['items']; total: number }): TransferDocument {
    const refund = seq ? t.refunds.find((r) => r.seq === seq) : null;
    return {
      key: transferKey(t.id, seq), kind: seq ? 'REFUND' : 'SALE', ticketNumber: t.number,
      date: (refund?.createdAt ?? t.closedAt ?? t.openedAt).toISOString(), total: built.total, items: built.items,
      vat: seq ? [] : vatOfTicket(t),
    };
  }

  /** Aktarılacak kalemler; gönderim yapılmaz. */
  async preview(tx: Tx, s: BranchScope) {
    const row = await this.settings(tx, s);
    if (!row || row.provider === 'NONE') return { provider: 'NONE', items: [], refundsAfterSales: true };
    const rules = await this.rules(tx, s);
    const cands = [...await this.candidates(tx, s, row, 'MANUAL', 'SALE', 200), ...await this.candidates(tx, s, row, 'MANUAL', 'REFUND', 100)];
    const prior = await tx.posAccountingTransfer.findMany({ where: { accountId: s.accountId, branchId: s.branchId, ticketId: { in: cands.map((c) => c.ticketId) } }, select: { ticketId: true, seq: true, attempts: true, error: true } });
    const items = [];
    for (const c of cands) {
      const t = await ticket(tx, s, c.ticketId);
      const tenders = tendersOf(t, c.seq);
      if (!tenders || tenders.pending) continue;
      const built = buildItems(tenders.tenders, rules, c.seq ? -1 : 1);
      const p = prior.find((x) => x.ticketId === c.ticketId && x.seq === c.seq);
      items.push({
        ticketId: t.id, ticketNumber: t.number, seq: c.seq, kind: c.seq ? 'REFUND' : 'SALE', closedAt: t.closedAt,
        amount: built.ok ? built.total : null, items: built.ok ? built.items : [], skipped: built.ok ? built.skipped : [],
        error: built.ok ? null : built.error, attempts: p?.attempts ?? 0, lastError: p?.error ?? null,
      });
    }
    return { provider: row.provider, items, refundsAfterSales: true };
  }

  // ---- gitmeyenler ----
  /**
   * Yalnız yeniden gönderilebilecek olanlar: sonradan iptal edilen adisyon ve aktarımın
   * başladığı günden eskisi listede kalmaz; kural `candidates` ile aynıdır.
   * Kaydın günü şubenin iş günüdür: satışta adisyonun kapanışı, iadede iadenin anı.
   */
  private async failedRows(tx: Tx, s: BranchScope) {
    const row = await this.settings(tx, s);
    const from = row ? dayStart(row.transferFrom.toISOString().slice(0, 10), s.timezone) : new Date(0);
    return Prisma.sql`
      SELECT x.id, x.ticket_id, x.seq, x.kind, x.ticket_number, x.amount, x.error, x.attempts, x.provider, x.updated_at,
             COALESCE(r.created_at, t.closed_at, t.opened_at) AS at,
             to_char((COALESCE(r.created_at, t.closed_at, t.opened_at) AT TIME ZONE 'UTC') AT TIME ZONE ${s.timezone} - make_interval(mins => ${s.dayShift ?? 0}::int), 'YYYY-MM-DD') AS day
      FROM pos_accounting_transfers x
      JOIN pos_tickets t ON t.account_id = x.account_id AND t.id = x.ticket_id
      LEFT JOIN pos_refunds r ON r.account_id = x.account_id AND r.ticket_id = x.ticket_id AND r.seq = x.seq AND x.seq > 0
      WHERE x.account_id = ${s.accountId}::uuid AND x.branch_id = ${s.branchId}::uuid AND x.status = 'FAILED'
        AND CASE WHEN x.seq = 0 THEN t.status = 'PAID' AND t.closed_at >= ${from}
            ELSE r.kind <> 'OPEN_RETURN' AND (
              EXISTS (SELECT 1 FROM pos_accounting_transfers s0 WHERE s0.account_id = x.account_id AND s0.ticket_id = x.ticket_id AND s0.seq = 0 AND s0.status = 'OK')
              OR (r.kind = 'LOOSE' AND r.created_at >= ${from})) END`;
  }

  async failed(tx: Tx, s: BranchScope, day?: string) {
    const base = await this.failedRows(tx, s);
    const days = await tx.$queryRaw<{ day: string; count: number; amount: number }[]>`
      SELECT day, count(*)::int AS count, sum(amount)::float8 AS amount FROM (${base}) q GROUP BY day ORDER BY day DESC LIMIT 400`;
    const only = day ? Prisma.sql`WHERE day = ${day}` : Prisma.empty;
    const rows = await tx.$queryRaw<{
      id: string; ticketId: string; seq: number; kind: string; ticketNumber: number; amount: number; error: string | null; attempts: number; provider: string; at: Date; day: string; triedAt: Date;
    }[]>`
      SELECT id, ticket_id AS "ticketId", seq, kind, ticket_number AS "ticketNumber", amount, error, attempts, provider, at, day, updated_at AS "triedAt"
      FROM (${base}) q ${only} ORDER BY at DESC, ticket_number DESC, seq DESC LIMIT ${FAILED_LIMIT}`;
    const count = day ? days.find((d) => d.day === day)?.count ?? 0 : days.reduce((n, d) => n + d.count, 0);
    return { days, rows: rows.map((x) => ({ ...x, error: x.error && replyText(x.error) })), count, limit: FAILED_LIMIT };
  }

  /** Seçilenlerden yalnız bu şubede başarısız duranlar gider; bu arada gitmiş olan ikinci kez gitmez. */
  async resend(s: BranchScope, access: Access, items: Candidate[]) {
    const known = await this.db.run(s, async (tx) => tx.$queryRaw<Candidate[]>`
      SELECT ticket_id AS "ticketId", seq FROM (${await this.failedRows(tx, s)}) q
      WHERE (ticket_id, seq) IN (${Prisma.join(items.map((i) => Prisma.sql`(${i.ticketId}::uuid, ${i.seq}::int)`))}) ORDER BY ticket_number, seq`);
    if (!known.length) throw new ConflictException('Seçilen adisyonlar zaten aktarılmış ya da artık aktarılmıyor.');
    return this.run(s, 'MANUAL', access, known);
  }

  // ---- aktarım ----
  private async transferOne(tx: Tx, s: BranchScope, row: PosAccountingSettings, c: Candidate, runId: string, trigger: Trigger, rules: MappingRule[]) {
    await lockTicket(tx, s, c.ticketId);
    const where = { accountId_ticketId_seq: { accountId: s.accountId, ticketId: c.ticketId, seq: c.seq } };
    const prior = await tx.posAccountingTransfer.findUnique({ where });
    if (!shouldRetry(prior, trigger)) return 'SKIP' as const;
    const t = await ticket(tx, s, c.ticketId);
    if (c.seq === 0 && t.status !== 'PAID') return 'SKIP' as const;
    const tenders = tendersOf(t, c.seq);
    if (!tenders || tenders.pending) return 'SKIP' as const;
    const built = buildItems(tenders.tenders, rules, c.seq ? -1 : 1);
    let status: 'OK' | 'FAILED' = 'FAILED';
    let error: string | null = null;
    let externalRef: string | null = null;
    let items: unknown = [];
    let amount = tenders.tenders.reduce((sum, x) => sum + x.amount, 0) * (c.seq ? -1 : 1);
    if (!built.ok) error = built.error;
    else {
      const doc = this.document(t, c.seq, built);
      items = { items: built.items, skipped: built.skipped, vat: doc.vat };
      amount = built.total;
      const driver = accountingDriver(row.provider);
      let key: string | null = null;
      try {
        key = this.apiKey(s, row);
      } catch {
        error = 'Kayıtlı anahtar açılamadı; anahtarı yeniden girin.';
      }
      if (!error && driver) {
        const res = driver.send(doc, key);
        if (res.ok) { status = 'OK'; externalRef = res.ref; } else error = res.error;
      } else if (!driver) error = 'Muhasebe programı seçilmedi.';
    }
    const data = {
      status, error, externalRef, items: json(items), amount, provider: row.provider, runId, ticketNumber: t.number,
      kind: c.seq ? 'REFUND' : 'SALE', sentAt: status === 'OK' ? new Date() : null,
    };
    await tx.posAccountingTransfer.upsert({
      where,
      create: { accountId: s.accountId, branchId: s.branchId, ticketId: c.ticketId, seq: c.seq, ...data },
      update: { ...data, attempts: { increment: 1 } },
    });
    return status;
  }

  /** `only` verilirse yalnız o kayıtlar gönderilir. */
  async run(s: BranchScope, trigger: Trigger, access?: Access, only?: Candidate[]) {
    const row = await this.db.run(s, (tx) => this.settings(tx, s));
    if (!row || row.provider === 'NONE') throw new ConflictException('Önce muhasebe programını seçin.');
    const run = await this.db.run(s, async (tx) => {
      const created = await tx.posAccountingRun.create({
        data: { accountId: s.accountId, branchId: s.branchId, trigger, provider: row.provider, actorId: access?.userId ?? null },
      });
      if (access) await audit(tx, access, { action: 'pos.accounting_run_manual', entityType: 'Branch', entityId: s.branchId, meta: { provider: row.provider, runId: created.id, ...(only ? { selected: only.length } : {}) } });
      return created;
    });
    const rules = await this.db.run(s, (tx) => this.rules(tx, s));
    const counts = { total: 0, sent: 0, failed: 0 };
    const errors = new Map<string, number>();
    for (const kind of ['SALE', 'REFUND'] as const) {
      const cands = only
        ? only.filter((c) => (c.seq === 0) === (kind === 'SALE'))
        : await this.db.run(s, (tx) => this.candidates(tx, s, row, trigger, kind, RUN_LIMIT));
      for (const c of cands) {
        const status = await this.db.run(s, (tx) => this.transferOne(tx, s, row, c, run.id, trigger, rules)).catch((e: Error) => {
          this.logger.warn(`Adisyon aktarılamadı: ${e.message}`);
          return 'ERROR' as const;
        });
        if (status === 'SKIP') continue;
        counts.total++;
        if (status === 'OK') counts.sent++;
        else counts.failed++;
      }
    }
    if (counts.failed) {
      const failed = await this.db.run(s, (tx) => tx.posAccountingTransfer.findMany({ where: { accountId: s.accountId, runId: run.id, status: 'FAILED' }, select: { error: true } }));
      for (const f of failed) errors.set(f.error ?? 'Bilinmeyen hata', (errors.get(f.error ?? 'Bilinmeyen hata') ?? 0) + 1);
    }
    const message = counts.total === 0 ? 'Aktarılacak yeni adisyon yok.'
      : counts.failed ? [...errors.entries()].map(([e, n]) => `${n} kayıt: ${e}`).join(' · ').slice(0, 1000) : null;
    return this.db.run(s, async (tx) => {
      await tx.posAccountingSettings.update({ where: { id: row.id }, data: { lastRunAt: new Date() } });
      return tx.posAccountingRun.update({ where: { id: run.id }, data: { ...counts, finishedAt: new Date(), message } });
    });
  }

  // ---- zamanlayıcı ----
  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const accounts = await this.db.run({}, (tx) => tx.$queryRaw<{ accountId: string }[]>`SELECT pos_accounting_due_accounts() AS "accountId"`);
      for (const { accountId } of accounts) {
        const scopes = await this.db.run({ accountId }, async (tx) => {
          const rows = await tx.posAccountingSettings.findMany({ where: { accountId, autoHourly: true, provider: { not: 'NONE' } } });
          const branches = await tx.branch.findMany({
            where: { id: { in: rows.map((r) => r.branchId) }, archivedAt: null, business: { archivedAt: null } },
            select: { id: true, businessId: true, timezone: true, business: { select: { timezone: true } } },
          });
          return branches.map((b) => ({ accountId, branchId: b.id, businessId: b.businessId, timezone: b.timezone ?? b.business.timezone ?? 'Europe/Istanbul' }));
        });
        for (const scope of scopes) {
          await this.run(scope, 'AUTO').catch((e: Error) => this.logger.error(`Saatlik muhasebe aktarımı tamamlanamadı: ${e.message}`));
        }
      }
    } catch (e) {
      this.logger.error(`Muhasebe aktarım sırası okunamadı: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    const minutes = Number(process.env.ACCOUNTING_TRANSFER_INTERVAL_MINUTES ?? 60);
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    this.timer = setInterval(() => void this.tick(), minutes * 60_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
}
