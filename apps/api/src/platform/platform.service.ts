import { currentPortal, isTeamEmail } from './portal';
/**
 * Platform yöneticisi (süper yönetici) işlemleri: bütün hesapları görme ve
 * destek işlemleri.
 *
 * Güvenlik:
 *  - Hesaplar arası listeler yalnızca veritabanındaki `platform_*`
 *    fonksiyonlarıyla okunur. Fonksiyonlar oturumdaki kişinin etkin platform
 *    yöneticisi olduğunu kendileri denetler (değilse 42501). Uygulama rolü
 *    satır düzeyi güvenliği aşamaz; aşılan tek yer bu dar fonksiyonlardır.
 *  - Tek bir hesabın ayrıntısı ve o hesaptaki işlemler normal hesap
 *    bağlamıyla (`run({ accountId })`) yapılır: o hesabın dışına çıkamaz.
 *  - Her okuma ve her işlem platform işlem kaydına yazılır; hesabı etkileyen
 *    işlemler ayrıca hesabın kendi işlem kaydına "Destek ekibi" olarak düşer.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit, AUDIT_ACTIONS, AuditAction } from '../audit/audit';
import { AuditTrailQueryDto, AuditTrailService } from '../audit/audit-trail.service';
import { effectiveAccountState } from '../billing/account-state';
import { BillingNoticeService } from '../billing/billing-notice.service';
import { BillingService } from '../billing/billing.service';
import { InvoiceService } from '../billing/invoice.service';
import { PrismaService, Tx } from '../db/prisma.service';
import type { PlatformAuditQuery, UpdateStaffDto } from './dto';
import { PlatformActor } from './decorators';
import { PLATFORM_ACTIONS, PlatformAction, platformAudit } from './platform-audit';
import { emailText, loginTypeOf } from '../members/login-type';

/** Aynı kişinin aynı hesabın işlem geçmişini yeniden açması bu süre içinde tek kayıt sayılır. */
const TRAIL_AUDIT_WINDOW_MS = 30 * 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function page(limit?: number, offset?: number) {
  return { lim: Math.min(Math.max(limit ?? 50, 1), 200), off: Math.max(offset ?? 0, 0) };
}

/** Postgres bigint → number. */
function num(v: unknown): number {
  return typeof v === 'bigint' ? Number(v) : Number(v ?? 0);
}

/** Satırlardan `total_count` sütununu ayırır. */
function paged<T extends { total_count?: unknown }>(rows: T[], lim: number, off: number) {
  const total = rows.length ? num(rows[0].total_count) : 0;
  return {
    items: rows.map(({ total_count: _t, ...rest }) => rest),
    total,
    limit: lim,
    offset: off,
  };
}

/** Veritabanı fonksiyonunun "yönetici değil" hatası → 403. */
function mapDbError(e: unknown): never {
  const msg = String((e as { message?: string })?.message ?? '');
  if (msg.includes('platform_admin_required')) throw new ForbiddenException('Bu alan yalnızca platform yöneticileri içindir.');
  throw e;
}

@Injectable()
export class PlatformService {
  /** Şimdiki an; testler değiştirir. */
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    private readonly notices: BillingNoticeService,
    private readonly invoices: InvoiceService,
    private readonly billing: BillingService,
    private readonly trail: AuditTrailService,
  ) {}

  /** Yönetici bağlamında (hesap seçmeden) okuma; okuma da kayda geçer. */
  private async read<T>(
    actor: PlatformActor,
    action: PlatformAction,
    meta: Record<string, unknown>,
    fn: (tx: Tx) => Promise<T>,
  ): Promise<T> {
    try {
      return await this.db.run({ userId: actor.userId }, async (tx) => {
        const out = await fn(tx);
        await platformAudit(tx, actor.userId, { action, meta });
        return out;
      });
    } catch (e) {
      mapDbError(e);
    }
  }

  staff(actor: PlatformActor) {
    return this.read(actor, 'staff.listed', {}, async (tx) => ({
      items: await tx.$queryRaw(Prisma.sql`SELECT * FROM platform_staff_list()`),
    }));
  }

  saveStaff(actor: PlatformActor, userId: string | null, dto: UpdateStaffDto, email?: string) {
    if (currentPortal() === 'hq' && !userId && !isTeamEmail(email ?? '')) {
      throw new BadRequestException('Ekip hesabı için doğrulanmış bir @roofpos.com adresi gerekli.');
    }
    if (!dto.role && typeof dto.disabled !== 'boolean' && !dto.revokeSessions) {
      throw new BadRequestException('Rol, erişim durumu veya oturum iptali seçin.');
    }
    return this.db.run({ userId: actor.userId }, async (tx) => {
      const [row] = await tx.$queryRaw<{ id: string | null }[]>(Prisma.sql`
        SELECT platform_staff_save(${email?.toLowerCase() ?? null}::text, ${userId}::uuid,
          ${dto.role ?? null}::text, ${dto.disabled ?? null}::boolean) AS id
      `);
      if (!row?.id) {
        throw new ConflictException(userId ? 'Personel bulunamadı veya şirket sahibi değiştirilemez.'
          : 'Doğrulanmış bir e-posta gerekli. Mevcut personel için listedeki kaydı düzenleyin.');
      }
      await platformAudit(tx, actor.userId, {
        action: userId ? 'staff.updated' : 'staff.created', targetType: 'user', targetId: row.id,
        meta: { role: dto.role ?? null, disabled: dto.disabled ?? null, sessionsRevoked: !!userId },
      });
      return { ok: true };
    });
  }

  overview(actor: PlatformActor) {
    const now = this.now();
    return this.read(actor, 'overview.viewed', {}, async (tx) => {
      const [row] = await tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`SELECT * FROM platform_overview(${now}::timestamp)`);
      const out: Record<string, number> = {};
      for (const [k, v] of Object.entries(row ?? {})) out[k] = num(v);
      if (actor.role === 'SUPPORT') {
        delete out.failed_payments_7d;
        delete out.invoices_attention;
        delete out.notices_failed;
      }
      if (actor.role === 'OPERATIONS') delete out.active_views;
      return out;
    });
  }

  listAccounts(actor: PlatformActor, q: { q?: string; filter?: string; limit?: number; offset?: number }) {
    const now = this.now();
    const { lim, off } = page(q.limit, q.offset);
    const search = q.q?.trim() ? q.q.trim() : null;
    const filter = q.filter ?? 'all';
    if (actor.role === 'SUPPORT' && ['past_due', 'active', 'at_capacity'].includes(filter)) {
      throw new ForbiddenException('Bu filtre için müşteri operasyon yetkisi gerekir.');
    }
    // Arama terimi TCKN, VKN ya da e-posta içerebilir. İşlem kaydına ham değer yazılmaz.
    return this.read(actor, 'accounts.listed', { searched: !!search, filter, offset: off }, async (tx) => {
      const rows = await tx.$queryRaw<Record<string, unknown>[]>(
        Prisma.sql`SELECT * FROM platform_accounts(${search}::text, ${filter}::text, ${now}::timestamp, ${lim}::int, ${off}::int)`,
      );
      const out = paged(rows as { total_count?: unknown }[], lim, off);
      const ids = (out.items as Record<string, unknown>[]).map((r) => r.id as string);
      const models = new Map(
        ids.length
          ? (await tx.$queryRaw<{ id: string; business_model: string }[]>(
              Prisma.sql`SELECT * FROM platform_account_models(${ids}::uuid[])`,
            )).map((m) => [m.id, m.business_model])
          : [],
      );
      const free = new Map(
        ids.length
          ? (await tx.$queryRaw<{ id: string; free_access_from: Date | null; free_access_until: Date }[]>(
              Prisma.sql`SELECT * FROM platform_account_free_until(${ids}::uuid[])`,
            )).map((f) => [f.id, f])
          : [],
      );
      return {
        ...out,
        items: (out.items as Record<string, unknown>[]).map((r) => ({
          ...r,
          business_model: models.get(r.id as string) ?? 'SINGLE',
          effective: effectiveAccountState(
            {
              status: r.status as string,
              trialEndsAt: (r.trial_ends_at as Date | null) ?? null,
              accessEndsAt: (r.access_ends_at as Date | null) ?? null,
              trialDeniedReason: (r.trial_denied_reason as string | null) ?? null,
              deletionScheduledFor: (r.deletion_scheduled_for as Date | null) ?? null,
              freeAccessFrom: free.get(r.id as string)?.free_access_from ?? null,
              freeAccessUntil: free.get(r.id as string)?.free_access_until ?? null,
            },
            now,
          ),
        })),
      };
    });
  }

  listPayments(actor: PlatformActor, q: { status?: string; limit?: number; offset?: number }) {
    const { lim, off } = page(q.limit, q.offset);
    const status = q.status ?? 'failed';
    return this.read(actor, 'payments.listed', { status, offset: off }, async (tx) =>
      paged(
        await tx.$queryRaw<{ total_count?: unknown }[]>(Prisma.sql`SELECT * FROM platform_payments(${status}::text, ${lim}::int, ${off}::int)`),
        lim,
        off,
      ),
    );
  }

  async listInvoices(actor: PlatformActor, q: { filter?: string; limit?: number; offset?: number }) {
    const { lim, off } = page(q.limit, q.offset);
    const filter = q.filter ?? 'attention';
    const out = await this.read(actor, 'invoices.listed', { filter, offset: off }, async (tx) =>
      paged(
        await tx.$queryRaw<{ total_count?: unknown }[]>(Prisma.sql`SELECT * FROM platform_invoices(${filter}::text, ${lim}::int, ${off}::int)`),
        lim,
        off,
      ),
    );
    return { ...out, providerEnabled: this.invoices.providerEnabled };
  }

  listNotices(actor: PlatformActor, q: { filter?: string; limit?: number; offset?: number }) {
    const { lim, off } = page(q.limit, q.offset);
    const filter = q.filter ?? 'failed';
    return this.read(actor, 'notices.listed', { filter, offset: off }, async (tx) =>
      paged(
        await tx.$queryRaw<{ total_count?: unknown }[]>(Prisma.sql`SELECT * FROM platform_failed_notices(${filter}::text, ${lim}::int, ${off}::int)`),
        lim,
        off,
      ),
    );
  }

  /** Platform işlem kaydı (yeniden eskiye). */
  listAudit(actor: PlatformActor, q: PlatformAuditQuery) {
    if ((q.beforeId && !q.before) || (q.since && q.until && Date.parse(q.since) >= Date.parse(q.until)))
      throw new BadRequestException('Kayıt tarih aralığı veya sayfa bilgisi geçersiz.');
    const limit = Math.min(Math.max(q.limit ?? 50, 1), 200);
    return this.read(actor, 'audit.listed', { accountId: q.accountId ?? null }, async (tx) => {
      const rows = await tx.platformAuditLog.findMany({
        where: {
          ...(q.accountId ? { accountId: q.accountId } : {}),
          ...(q.action ? { action: q.action } : {}),
          ...(q.actorId ? { actorUserId: q.actorId } : {}),
          ...(q.targetId ? { targetId: q.targetId } : {}),
          createdAt: { gte: q.since ? new Date(q.since) : undefined, lt: q.until ? new Date(q.until) : undefined },
          ...(q.before ? { OR: [
            { createdAt: { lt: new Date(q.before) } },
            ...(q.beforeId ? [{ createdAt: new Date(q.before), id: { lt: q.beforeId } }] : []),
          ] } : {}),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
      });
      const more = rows.length > limit;
      if (more) rows.pop();
      const ids = [...new Set(rows.map((r) => r.actorUserId).filter((x): x is string => !!x))];
      const users = ids.length ? await tx.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true, email: true } }) : [];
      const byId = new Map(users.map((u) => [u.id, u]));
      // İşletme adları tek toplu sorguyla (hesaplar kiracı yalıtımlı; yönetici fonksiyonundan).
      const accountIds = [...new Set([q.accountId, ...rows.map((r) => r.accountId)].filter((x): x is string => !!x))];
      const names = new Map(
        (accountIds.length
          ? await tx.$queryRaw<{ account_id: string; account_name: string }[]>(
              Prisma.sql`SELECT account_id, account_name FROM platform_account_names(${accountIds}::uuid[])`,
            )
          : []
        ).map((a) => [a.account_id, a.account_name]),
      );
      return {
        account: q.accountId ? { id: q.accountId, name: names.get(q.accountId) ?? null } : null,
        items: rows.map((r) => ({
          id: r.id,
          action: r.action,
          label: (PLATFORM_ACTIONS as Record<string, string>)[r.action] ?? r.action,
          accountId: r.accountId,
          accountName: r.accountId ? (names.get(r.accountId) ?? null) : null,
          targetType: r.targetType,
          targetId: r.targetId,
          reason: r.reason,
          meta: r.meta,
          ip: r.ip,
          actor: (r.actorUserId && byId.get(r.actorUserId)) || { id: r.actorUserId, fullName: r.actorUserId ? 'Silinmiş kişi' : 'Sunucu', email: null },
          createdAt: r.createdAt,
        })),
        nextBefore: more ? rows[limit - 1].createdAt : null,
        nextBeforeId: more ? rows[limit - 1].id : null,
        actions: q.before ? undefined : PLATFORM_ACTIONS,
      };
    });
  }

  /**
   * Müşterinin kendi işlem geçmişi (çalışanlarının kaydı), yalnız okunur.
   * Sorgu, müşteri panelindeki işlem geçmişi servisinden ve seçilen hesabın
   * bağlamında koşar (hesap sayfasıyla aynı yalıtım yolu); erişim yalnız
   * hesap kapsamında AUDIT_VIEW taşır. İlk sayfa isteği platform kaydına
   * düşer; aynı kişi aynı hesabı TRAIL_AUDIT_WINDOW_MS içinde yeniden açarsa yinelenmez.
   */
  async accountAuditTrail(actor: PlatformActor, accountId: string, q: AuditTrailQueryDto) {
    if (!UUID.test(accountId)) throw new NotFoundException('Hesap bulunamadı.');
    const since = new Date(this.now().getTime() - TRAIL_AUDIT_WINDOW_MS);
    try {
      await this.db.run({ userId: actor.userId }, async (tx) => {
        const [known] = await tx.$queryRaw<{ account_id: string }[]>(
          Prisma.sql`SELECT account_id FROM platform_account_names(ARRAY[${accountId}]::uuid[])`,
        );
        if (!known) throw new NotFoundException('Hesap bulunamadı.');
        if (q.before) return;
        const recent = await tx.platformAuditLog.findFirst({
          where: { actorUserId: actor.userId, accountId, action: 'account.audit_trail_viewed', createdAt: { gte: since } },
          select: { id: true },
        });
        if (!recent) {
          await platformAudit(tx, actor.userId, {
            action: 'account.audit_trail_viewed', accountId, targetType: 'account', targetId: accountId,
          });
        }
      });
    } catch (e) {
      if (e instanceof NotFoundException) throw e;
      mapDbError(e);
    }
    const access = new Access({
      userId: actor.userId, accountId, membershipId: '', roleId: '', isOwner: false,
      permissions: [{ permission: 'AUDIT_VIEW', scope: 'ACCOUNT' }], unitBusinessIds: [], unitBranches: [],
    });
    const out = await this.trail.list(access, q);
    return { ...out, actions: q.before ? undefined : AUDIT_ACTIONS };
  }

  /** Tek hesabın ayrıntısı: işletmeler, şubeler, sahipler, abonelik, son ödemeler, faturalar, e-postalar. */
  async account(actor: PlatformActor, accountId: string) {
    if (!UUID.test(accountId)) throw new NotFoundException('Hesap bulunamadı.');
    const now = this.now();
    const data = await this.db.run({ accountId, userId: actor.userId }, async (tx) => {
      const account = await tx.account.findUnique({ where: { id: accountId } });
      if (!account) return null;
      const [businesses, branches, members, subscription, billingProfile, payments, invoices, notices, audits, views] = await Promise.all([
        tx.business.findMany({ select: { id: true, name: true, archivedAt: true, createdAt: true }, orderBy: { createdAt: 'asc' } }),
        tx.branch.findMany({ select: { id: true, name: true, businessId: true, archivedAt: true, createdAt: true }, orderBy: { createdAt: 'asc' } }),
        tx.membership.findMany({
          where: { status: 'ACTIVE' },
          select: {
            id: true,
            createdAt: true,
            role: { select: { name: true, isOwner: true } },
            user: { select: { id: true, fullName: true, email: true, phone: true, emailVerifiedAt: true, tillAccountId: true, marketingEmailsAt: true } },
          },
          orderBy: { createdAt: 'asc' },
          take: 200,
        }),
        actor.role === 'SUPPORT' ? null : tx.subscription.findUnique({
          where: { accountId },
          select: {
            status: true,
            period: true,
            branchLimit: true,
            nextBranchLimit: true,
            nextPeriod: true,
            currentPeriodStart: true,
            currentPeriodEnd: true,
            cancelAtPeriodEnd: true,
            canceledAt: true,
            lastRenewalAttemptAt: true,
            provider: true,
            paymentMethodLabel: true,
          },
        }),
        actor.role === 'SUPPORT' ? null : tx.billingProfile.findUnique({ where: { accountId } }),
        actor.role === 'SUPPORT' ? [] : tx.payment.findMany({
          orderBy: { createdAt: 'desc' },
          take: 20,
          select: { id: true, kind: true, status: true, totalKurus: true, currency: true, branchCount: true, period: true, failureReason: true, createdAt: true },
        }),
        actor.role === 'SUPPORT' ? [] : tx.invoice.findMany({
          orderBy: { createdAt: 'desc' },
          take: 20,
          select: { id: true, status: true, provider: true, number: true, documentType: true, issuedAt: true, totalKurus: true, attempts: true, nextAttemptAt: true, lastError: true, createdAt: true },
        }),
        actor.role === 'SUPPORT' ? [] : tx.billingNotice.findMany({
          orderBy: { createdAt: 'desc' },
          take: 20,
          select: { id: true, kind: true, sentAt: true, recipientCount: true, attempts: true, lastError: true, releaseAt: true, createdAt: true },
        }),
        actor.role !== 'ADMIN' ? [] : tx.platformAuditLog.findMany({ where: { accountId }, orderBy: { createdAt: 'desc' }, take: 20 }),
        actor.role === 'OPERATIONS' ? [] : tx.platformViewSession.findMany({ where: { accountId }, orderBy: { startedAt: 'desc' }, take: 10 }),
      ]);
      await platformAudit(tx, actor.userId, { action: 'account.viewed', accountId, targetType: 'account', targetId: accountId });
      return { account, businesses, branches, members, subscription, billingProfile, payments, invoices, notices, audits, views };
    });
    if (!data) throw new NotFoundException('Hesap bulunamadı.');
    const { account, members, ...rest } = data;
    return {
      account: { ...account, effective: effectiveAccountState(account, now) },
      members: members.map((m) => ({
        id: m.id,
        userId: m.user.id,
        fullName: m.user.fullName,
        loginType: loginTypeOf(m.user),
        email: emailText(m.user.email),
        phone: m.user.phone,
        emailVerified: !!m.user.emailVerifiedAt,
        marketingEmails: !!m.user.marketingEmailsAt,
        role: m.role.name,
        isOwner: m.role.isOwner,
        createdAt: m.createdAt,
      })),
      ...rest,
      audits: rest.audits.map((r) => ({ ...r, label: (PLATFORM_ACTIONS as Record<string, string>)[r.action] ?? r.action })),
      providerEnabled: actor.role !== 'SUPPORT' && this.invoices.providerEnabled,
    };
  }

  /** Hesabı kilitleyip işlemi yapar; hesap ve platform kaydına yazar. */
  private async onAccount<T>(
    actor: PlatformActor,
    accountId: string,
    fn: (tx: Tx, account: NonNullable<Awaited<ReturnType<Tx['account']['findUnique']>>>) => Promise<T>,
  ): Promise<T> {
    if (!UUID.test(accountId)) throw new NotFoundException('Hesap bulunamadı.');
    return this.db.run({ accountId, userId: actor.userId }, async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM accounts WHERE id = ${accountId}::uuid FOR UPDATE`);
      const account = await tx.account.findUnique({ where: { id: accountId } });
      if (!account) throw new NotFoundException('Hesap bulunamadı.');
      return fn(tx, account);
    });
  }

  /** Hesabın kendi işlem kaydına "Destek ekibi" olarak düşen satır. */
  private tenantAudit(tx: Tx, accountId: string, action: AuditAction, entityId: string | null, meta: Record<string, unknown> = {}) {
    return audit(tx, { accountId, userId: null }, { action, entityType: 'account', entityId, meta: { ...meta, platform: true } });
  }

  /** Deneme süresini uzatır (1–30 gün). Yalnızca abone olmamış, deneme hesabında. */
  extendTrial(actor: PlatformActor, accountId: string, days: number, reason: string) {
    if (!Number.isInteger(days) || days < 1 || days > 30) throw new BadRequestException('Gün sayısı 1 ile 30 arasında olmalı.');
    const now = this.now();
    return this.onAccount(actor, accountId, async (tx, account) => {
      if (account.status !== 'TRIAL') {
        throw new ConflictException('Yalnızca deneme hesabının süresi uzatılabilir (hesap abone, askıda ya da elle salt okunur).');
      }
      if (account.deletionScheduledFor) throw new ConflictException('Hesap kapatılıyor; önce sahibin kapatmayı geri alması gerekir.');
      const from = account.trialEndsAt && account.trialEndsAt.getTime() > now.getTime() ? account.trialEndsAt : now;
      const trialEndsAt = new Date(from.getTime() + days * 86_400_000);
      await tx.account.update({ where: { id: accountId }, data: { trialEndsAt, trialDeniedReason: null } });
      const meta = {
        days,
        previousTrialEndsAt: account.trialEndsAt?.toISOString() ?? null,
        trialEndsAt: trialEndsAt.toISOString(),
        ...(account.trialDeniedReason ? { clearedTrialDeniedReason: account.trialDeniedReason } : {}),
      };
      await platformAudit(tx, actor.userId, { action: 'account.trial_extended', accountId, targetType: 'account', targetId: accountId, reason, meta });
      await this.tenantAudit(tx, accountId, 'platform.trial_extended', accountId, { days, trialEndsAt: meta.trialEndsAt });
      return { trialEndsAt };
    });
  }

  /** Hesabı askıya alır (yalnızca ADMIN). Askıdaki hesaba kimse giremez, yenileme ödemesi çekilmez. */
  suspend(actor: PlatformActor, accountId: string, reason: string) {
    const now = this.now();
    return this.onAccount(actor, accountId, async (tx, account) => {
      if (account.status === 'SUSPENDED') throw new ConflictException('Hesap zaten askıda.');
      await tx.account.update({ where: { id: accountId }, data: { status: 'SUSPENDED', suspendedAt: now, suspendedReason: reason } });
      await platformAudit(tx, actor.userId, {
        action: 'account.suspended',
        accountId,
        targetType: 'account',
        targetId: accountId,
        reason,
        meta: { previousStatus: account.status },
      });
      await this.tenantAudit(tx, accountId, 'platform.suspended', accountId);
      return { status: 'SUSPENDED' as const, suspendedAt: now };
    });
  }

  /** Askıyı kaldırır (yalnızca ADMIN). Aboneliği olan hesap ACTIVE, olmayan TRIAL'a döner. */
  restore(actor: PlatformActor, accountId: string, reason: string) {
    return this.onAccount(actor, accountId, async (tx, account) => {
      if (account.status !== 'SUSPENDED') throw new ConflictException('Hesap askıda değil.');
      const sub = await tx.subscription.findUnique({ where: { accountId }, select: { id: true } });
      const status = sub ? 'ACTIVE' : 'TRIAL';
      await tx.account.update({ where: { id: accountId }, data: { status, suspendedAt: null, suspendedReason: null } });
      await platformAudit(tx, actor.userId, {
        action: 'account.restored',
        accountId,
        targetType: 'account',
        targetId: accountId,
        reason,
        meta: { status, suspendedAt: account.suspendedAt?.toISOString() ?? null },
      });
      await this.tenantAudit(tx, accountId, 'platform.restored', accountId, { status });
      return { status, effective: effectiveAccountState({ ...account, status }, this.now()) };
    });
  }

  /** Gönderilemeyen abonelik e-postasını yeniden kuyruğa alır ve hemen gönderir. */
  async resendNotice(actor: PlatformActor, accountId: string, noticeId: string, reason: string) {
    if (!UUID.test(noticeId)) throw new NotFoundException('E-posta kaydı bulunamadı.');
    const now = this.now();
    await this.onAccount(actor, accountId, async (tx) => {
      const n = await tx.billingNotice.findUnique({ where: { id: noticeId } });
      if (!n) throw new NotFoundException('E-posta kaydı bulunamadı.');
      const delivered = n.sentAt && (n.recipientCount ?? 0) > 0;
      if (delivered) throw new ConflictException('Bu e-posta zaten gönderildi.');
      await tx.billingNotice.update({
        where: { id: noticeId },
        data: { sentAt: null, recipientCount: null, attempts: 0, releaseAt: now, ignoreQuietHours: true },
      });
      await platformAudit(tx, actor.userId, {
        action: 'notice.resent',
        accountId,
        targetType: 'billing_notice',
        targetId: noticeId,
        reason,
        meta: { kind: n.kind, previousAttempts: n.attempts, previousError: n.lastError },
      });
      await this.tenantAudit(tx, accountId, 'platform.notice_resent', noticeId, { kind: n.kind });
    });
    await this.notices.sendPending(accountId, now);
    const after = await this.db.run({ accountId, userId: actor.userId }, (tx) =>
      tx.billingNotice.findUnique({ where: { id: noticeId }, select: { sentAt: true, recipientCount: true, lastError: true, attempts: true } }),
    );
    return { ...after, delivered: !!after?.sentAt && (after.recipientCount ?? 0) > 0 };
  }

  /** Kesilemeyen faturayı entegratörle hemen yeniden dener. */
  async retryInvoice(actor: PlatformActor, accountId: string, invoiceId: string, reason: string) {
    if (!UUID.test(invoiceId)) throw new NotFoundException('Fatura bulunamadı.');
    if (!this.invoices.providerEnabled) {
      throw new ConflictException('e-Arşiv entegratörü bağlı değil. Faturayı entegratör panelinden elle kesip burada "kesildi" olarak işaretleyin.');
    }
    await this.onAccount(actor, accountId, async (tx) => {
      const inv = await tx.invoice.findUnique({ where: { id: invoiceId }, select: { status: true, attempts: true, lastError: true } });
      if (!inv) throw new NotFoundException('Fatura bulunamadı.');
      if (inv.status === 'ISSUED') throw new ConflictException('Fatura zaten kesildi.');
      await platformAudit(tx, actor.userId, {
        action: 'invoice.retried',
        accountId,
        targetType: 'invoice',
        targetId: invoiceId,
        reason,
        meta: { previousStatus: inv.status, previousAttempts: inv.attempts, previousError: inv.lastError },
      });
      await this.tenantAudit(tx, accountId, 'platform.invoice_retried', invoiceId);
    });
    const result = await this.invoices.retryNow(accountId, invoiceId, this.now());
    if (result === 'busy') throw new ConflictException('Fatura şu an kesilmeye çalışılıyor; birkaç dakika sonra bakın.');
    if (result === 'not_retryable') throw new ConflictException('Fatura zaten kesildi.');
    const after = await this.db.run({ accountId, userId: actor.userId }, (tx) =>
      tx.invoice.findUnique({ where: { id: invoiceId }, select: { status: true, number: true, lastError: true, nextAttemptAt: true, attempts: true } }),
    );
    return { result, invoice: after };
  }

  /**
   * Kayıtlı karttan çekimi sonuçsuz kalan ödemeyi kapatır. Yönetici sonucu
   * sağlayıcı panelinden doğrular; burada yeni çekim başlatılmaz.
   */
  async settlePayment(
    actor: PlatformActor,
    accountId: string,
    paymentId: string,
    body: { outcome: 'SUCCEEDED' | 'FAILED'; providerPaymentId?: string; reason: string },
  ) {
    if (!UUID.test(accountId)) throw new NotFoundException('Hesap bulunamadı.');
    if (!UUID.test(paymentId)) throw new NotFoundException('Ödeme bulunamadı.');
    if (body.outcome === 'SUCCEEDED' && !body.providerPaymentId) throw new BadRequestException('Sağlayıcı ödeme numarası gerekli.');
    const result = body.outcome === 'SUCCEEDED'
      ? { ok: true as const, providerRef: body.providerPaymentId! }
      : { ok: false as const, providerRef: `manual:${paymentId}`, reason: 'Ödeme sağlayıcıda gerçekleşmedi.' };
    const status = await this.billing.settleSavedCharge(accountId, paymentId, result, this.now(), { actorUserId: actor.userId, record: async (tx, payment) => {
      await platformAudit(tx, actor.userId, {
        action: 'payment.settled',
        accountId,
        targetType: 'payment',
        targetId: paymentId,
        reason: body.reason,
        meta: { outcome: body.outcome, kind: payment.kind, totalKurus: payment.totalKurus, createdAt: payment.createdAt.toISOString(), providerPaymentId: body.providerPaymentId ?? null },
      });
      await this.tenantAudit(tx, accountId, 'platform.payment_settled', paymentId, { outcome: body.outcome, kind: payment.kind });
    } });
    return { status };
  }

  /** Entegratör panelinden elle kesilen faturayı "kesildi" olarak işaretler. */
  markInvoiceIssued(
    actor: PlatformActor,
    accountId: string,
    invoiceId: string,
    body: { number: string; documentType: 'E_ARSIV' | 'E_FATURA'; issuedAt?: string; reason: string },
  ) {
    if (!UUID.test(invoiceId)) throw new NotFoundException('Fatura bulunamadı.');
    const issuedAt = body.issuedAt ? new Date(body.issuedAt) : this.now();
    if (issuedAt.getTime() > this.now().getTime() + 86_400_000) throw new BadRequestException('Fatura tarihi ileride olamaz.');
    return this.onAccount(actor, accountId, async (tx) => {
      const inv = await tx.invoice.findUnique({ where: { id: invoiceId }, select: { status: true } });
      if (!inv) throw new NotFoundException('Fatura bulunamadı.');
      if (inv.status === 'ISSUED') throw new ConflictException('Fatura zaten kesildi.');
      try {
        await tx.invoice.update({
          where: { id: invoiceId },
          data: { status: 'ISSUED', number: body.number, documentType: body.documentType, issuedAt, nextAttemptAt: null, lastError: null },
        });
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('Bu fatura numarası başka bir faturada kayıtlı.');
        throw e;
      }
      await platformAudit(tx, actor.userId, {
        action: 'invoice.marked_issued',
        accountId,
        targetType: 'invoice',
        targetId: invoiceId,
        reason: body.reason,
        meta: { number: body.number, documentType: body.documentType, previousStatus: inv.status },
      });
      await this.tenantAudit(tx, accountId, 'platform.invoice_marked_issued', invoiceId, { number: body.number });
      return { status: 'ISSUED' as const, number: body.number, documentType: body.documentType, issuedAt };
    });
  }
}
