import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { Access } from '../access/access';
import { PrismaService, Tx } from '../db/prisma.service';
import { appUrl } from '../mail/mail';
import { claimTrial, denyTrial, normalizeTaxId } from '../trial/trial';
import { accessEndsAt, effectiveAccountState } from './account-state';
import { BILLING_PRICING, branchLimitOf, countActiveBranches } from './branch-limit';
import { BillingProfileDto } from './dto';
import {
  Buyer,
  ChargeResult,
  PAYMENT_PROVIDER,
  PaymentProvider,
  PaymentsDisabledError,
} from './payment-provider';
import { addPeriod, BillingPeriodKey, PricingConfig, quote, upgradeNetKurus, vatOf } from './pricing';

const DAY = 86_400_000;
/** Başarısız yenileme en erken bu kadar sonra tekrar denenir. */
const RENEWAL_RETRY_MS = 12 * 60 * 60 * 1000;

function paymentRequired(message: string, extra: Record<string, unknown> = {}) {
  return new HttpException({ statusCode: HttpStatus.PAYMENT_REQUIRED, message, ...extra }, HttpStatus.PAYMENT_REQUIRED);
}

/**
 * Abonelik: deneme, ilk ödeme, şube sayısı ve dönem değişikliği, iptal,
 * yenileme. Her iş hesabın kendi bağlamında (satır düzeyi güvenlik altında)
 * yapılır. Ödeme sağlayıcısına yapılan çağrı veritabanı işleminin DIŞINDA
 * yapılır; önce "bekliyor" kaydı yazılır, sonuç gelince işlenir.
 */
@Injectable()
export class BillingService {
  private readonly logger = new Logger('Billing');

  constructor(
    private readonly db: PrismaService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    @Inject(BILLING_PRICING) private readonly pricing: PricingConfig,
  ) {}

  /** Herkese açık fiyat bilgisi (fiyat sayfası ve abonelik ekranı). */
  plans() {
    const c = this.pricing;
    return {
      currency: c.currency,
      vatPercent: c.vatPercent,
      trialDays: c.trialDays,
      trialBranchLimit: c.trialBranchLimit,
      graceDays: c.graceDays,
      yearlyFreeMonths: c.yearlyFreeMonths,
      maxBranches: c.maxBranches,
      tiers: [
        { fromBranch: 1, toBranch: 1, monthlyPerBranchKurus: c.singleBranchMonthlyKurus },
        ...(c.multiBranchUpTo >= 2
          ? [{ fromBranch: 2, toBranch: c.multiBranchUpTo, monthlyPerBranchKurus: c.multiBranchMonthlyKurus }]
          : []),
        { fromBranch: c.multiBranchUpTo + 1, toBranch: null, monthlyPerBranchKurus: c.extraBranchMonthlyKurus },
      ],
      examples: [1, 3, 10].map((n) => ({ monthly: quote(c, n, 'MONTHLY'), yearly: quote(c, n, 'YEARLY') })),
    };
  }

  quote(branches: number, period: BillingPeriodKey) {
    this.assertBranchRange(branches);
    return quote(this.pricing, branches, period);
  }

  private assertBranchRange(branches: number) {
    if (!Number.isInteger(branches) || branches < 1 || branches > this.pricing.maxBranches) {
      throw new BadRequestException(`Şube sayısı 1 ile ${this.pricing.maxBranches} arasında olmalı.`);
    }
  }

  /** Abonelik ekranının bütün verisi. */
  async overview(access: Access, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const account = await tx.account.findUniqueOrThrow({
        where: { id: access.accountId },
        select: { id: true, name: true, status: true, trialEndsAt: true, accessEndsAt: true, trialDeniedReason: true, deletionScheduledFor: true },
      });
      const subscription = await tx.subscription.findUnique({ where: { accountId: access.accountId } });
      const profile = await tx.billingProfile.findUnique({ where: { accountId: access.accountId } });
      const payments = await tx.payment.findMany({ orderBy: { createdAt: 'desc' }, take: 24 });
      const activeBranches = await countActiveBranches(tx);
      const branchLimit = await branchLimitOf(tx, access.accountId, this.pricing);
      const state = effectiveAccountState(account, now);
      const renewal =
        subscription && !subscription.cancelAtPeriodEnd
          ? quote(
              this.pricing,
              Math.max(subscription.nextBranchLimit ?? subscription.branchLimit, activeBranches, 1),
              subscription.nextPeriod ?? subscription.period,
            )
          : null;
      return {
        account: { ...account, status: state.status, reason: state.reason ?? null, storedStatus: account.status },
        trialDaysLeft:
          account.status === 'TRIAL' && account.trialEndsAt
            ? Math.max(0, Math.ceil((account.trialEndsAt.getTime() - now.getTime()) / DAY))
            : null,
        subscription: subscription && {
          status: subscription.status,
          period: subscription.period,
          branchLimit: subscription.branchLimit,
          nextBranchLimit: subscription.nextBranchLimit,
          nextPeriod: subscription.nextPeriod,
          currentPeriodStart: subscription.currentPeriodStart,
          currentPeriodEnd: subscription.currentPeriodEnd,
          cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
          paymentMethodLabel: subscription.paymentMethodLabel,
        },
        renewal,
        branches: { active: activeBranches, limit: branchLimit },
        profile,
        payments: payments.map((p) => ({
          id: p.id,
          kind: p.kind,
          status: p.status,
          period: p.period,
          branchCount: p.branchCount,
          netKurus: p.netKurus,
          taxKurus: p.taxKurus,
          totalKurus: p.totalKurus,
          currency: p.currency,
          periodStart: p.periodStart,
          periodEnd: p.periodEnd,
          failureReason: p.failureReason,
          createdAt: p.createdAt,
        })),
        provider: { key: this.provider.key, enabled: this.provider.enabled, testMode: this.provider.testMode },
      };
    });
  }

  async saveProfile(access: Access, dto: BillingProfileDto) {
    validateTaxId(dto.partyType, dto.taxId);
    if (dto.partyType === 'CORPORATE' && !dto.taxOffice) {
      throw new BadRequestException('Kurumsal fatura için vergi dairesi gerekli.');
    }
    const data = {
      partyType: dto.partyType,
      name: dto.name,
      taxId: dto.taxId,
      taxOffice: dto.taxOffice ?? null,
      address: dto.address,
      district: dto.district ?? null,
      city: dto.city,
      postalCode: dto.postalCode ?? null,
      email: dto.email,
      phone: dto.phone ?? null,
    };
    return this.db.run(access, async (tx) => {
      const profile = await tx.billingProfile.upsert({
        where: { accountId: access.accountId },
        create: { accountId: access.accountId, ...data },
        update: data,
      });
      // Vergi numarası başına bir deneme. Bu numara başka bir hesapta deneme
      // kullandıysa ve bu hesap hâlâ ödemesiz denemedeyse deneme burada biter.
      const denied = await claimTrial(tx, access.accountId, [{ kind: 'TAX_ID', value: normalizeTaxId(dto.taxId) }]);
      if (denied) {
        const now = new Date();
        const account = await tx.account.findUniqueOrThrow({ where: { id: access.accountId } });
        const subscription = await tx.subscription.findUnique({ where: { accountId: access.accountId } });
        if (!subscription && effectiveAccountState(account, now).status === 'TRIAL') {
          await denyTrial(tx, access.accountId, denied, now);
        }
      }
      return profile;
    });
  }

  /**
   * İlk ödeme ya da süresi bitmiş aboneliği yeniden başlatma. Deneme devam
   * ediyorsa ücretli dönem deneme bitince başlar (kalan deneme günleri
   * kaybolmaz).
   */
  async checkout(access: Access, branches: number, period: BillingPeriodKey, now = new Date()) {
    this.assertBranchRange(branches);
    if (!this.provider.enabled) throw new ServiceUnavailableException('Ödeme altyapısı henüz bağlanmadı.');

    const prepared = await this.db.run(access, async (tx) => {
      await lockAccount(tx, access.accountId);
      const account = await tx.account.findUniqueOrThrow({ where: { id: access.accountId } });
      if (account.deletionScheduledFor) throw new ConflictException('Hesap kapatılıyor; önce kapatma talebini geri alın.');
      const state = effectiveAccountState(account, now);
      if (state.status === 'SUSPENDED') throw new ConflictException('Hesap askıda; destekle iletişime geçin.');
      if (state.status === 'ACTIVE') {
        throw new ConflictException('Aboneliğiniz zaten etkin. Şube sayısını ya da dönemi abonelik ekranından değiştirebilirsiniz.');
      }
      const pending = await tx.payment.findFirst({
        where: { status: 'PENDING', createdAt: { gt: new Date(now.getTime() - 30 * 60_000) } },
      });
      if (pending) throw new ConflictException('Tamamlanmamış bir ödeme var. Birkaç dakika sonra tekrar deneyin.');
      const profile = await tx.billingProfile.findUnique({ where: { accountId: access.accountId } });
      if (!profile) throw new BadRequestException('Önce fatura bilgilerini doldurun.');
      const active = await countActiveBranches(tx);
      if (branches < active) {
        throw new BadRequestException(`Hesapta ${active} etkin şube var. En az ${active} şube seçin ya da fazla şubeleri arşivleyin.`);
      }
      const start =
        account.status === 'TRIAL' && account.trialEndsAt && account.trialEndsAt.getTime() > now.getTime()
          ? account.trialEndsAt
          : now;
      const end = addPeriod(start, period);
      const q = quote(this.pricing, branches, period);
      const id = randomUUID();
      await tx.payment.create({
        data: {
          id,
          accountId: access.accountId,
          kind: 'NEW',
          status: 'PENDING',
          provider: this.provider.key,
          providerRef: `pending:${id}`,
          period,
          branchCount: branches,
          netKurus: q.netKurus,
          taxKurus: q.taxKurus,
          totalKurus: q.totalKurus,
          periodStart: start,
          periodEnd: end,
          createdById: access.userId,
        },
      });
      return { paymentId: id, total: q.totalKurus, buyer: toBuyer(profile) };
    });

    let result;
    try {
      result = await this.provider.startCheckout({
        accountId: access.accountId,
        reference: prepared.paymentId,
        description: `Abonelik: ${branches} şube, ${period === 'MONTHLY' ? 'aylık' : 'yıllık'}`,
        totalKurus: prepared.total,
        currency: 'TRY',
        buyer: prepared.buyer,
        returnUrl: `${appUrl()}/panel/abonelik`,
      });
    } catch (e) {
      await this.markFailed(access.accountId, prepared.paymentId, e instanceof PaymentsDisabledError ? e.message : 'Ödeme sağlayıcısına ulaşılamadı.');
      if (e instanceof PaymentsDisabledError) throw new ServiceUnavailableException(e.message);
      this.logger.error(`Ödeme başlatılamadı: ${(e as Error).message}`);
      throw new ServiceUnavailableException('Ödeme sağlayıcısına ulaşılamadı. Biraz sonra tekrar deneyin.');
    }

    if (result.kind === 'redirect') {
      await this.db.run({ accountId: access.accountId }, (tx) =>
        tx.payment.update({ where: { id: prepared.paymentId }, data: { providerRef: result.providerRef } }),
      );
      return { status: 'REDIRECT' as const, redirectUrl: result.url };
    }
    const outcome = await this.finishPayment(access.accountId, prepared.paymentId, result.result, now);
    if (!outcome.ok) throw paymentRequired(outcome.reason, { code: 'PAYMENT_FAILED' });
    return { status: 'ACTIVE' as const };
  }

  private async markFailed(accountId: string, paymentId: string, reason: string) {
    await this.db.run({ accountId }, (tx) =>
      tx.payment.update({ where: { id: paymentId }, data: { status: 'FAILED', failureReason: reason } }),
    );
  }

  /**
   * Bekleyen bir ödemenin sonucunu işler (eşzamanlı sonuç ya da bildirim).
   * Aynı ödeme ikinci kez işlenmez.
   */
  private async finishPayment(accountId: string, paymentId: string, result: ChargeResult, now: Date) {
    return this.db.run({ accountId }, async (tx) => {
      await lockAccount(tx, accountId);
      const payment = await tx.payment.findUnique({ where: { id: paymentId } });
      if (!payment) throw new NotFoundException('Ödeme bulunamadı.');
      if (payment.status !== 'PENDING') {
        return payment.status === 'SUCCEEDED' ? { ok: true as const } : { ok: false as const, reason: payment.failureReason ?? 'Ödeme alınamadı.' };
      }
      if (!result.ok) {
        await tx.payment.update({
          where: { id: paymentId },
          data: { status: 'FAILED', providerRef: result.providerRef, failureReason: result.reason },
        });
        return { ok: false as const, reason: result.reason };
      }
      await tx.payment.update({ where: { id: paymentId }, data: { status: 'SUCCEEDED', providerRef: result.providerRef } });
      if (payment.kind === 'NEW') {
        // Ödeme sırasında dönem başlangıcı geçmişte kaldıysa (ör. sağlayıcı sayfasında beklendi) şimdiden başlat.
        let start = payment.periodStart;
        let end = payment.periodEnd;
        if (start.getTime() < now.getTime() - DAY) {
          start = now;
          end = addPeriod(now, payment.period);
        }
        await tx.subscription.upsert({
          where: { accountId },
          create: {
            accountId,
            status: 'ACTIVE',
            period: payment.period,
            branchLimit: payment.branchCount,
            currentPeriodStart: start,
            currentPeriodEnd: end,
            provider: payment.provider,
            paymentMethodRef: result.paymentMethodRef ?? null,
            paymentMethodLabel: result.paymentMethodLabel ?? null,
          },
          update: {
            status: 'ACTIVE',
            period: payment.period,
            branchLimit: payment.branchCount,
            nextBranchLimit: null,
            nextPeriod: null,
            currentPeriodStart: start,
            currentPeriodEnd: end,
            cancelAtPeriodEnd: false,
            canceledAt: null,
            lastRenewalAttemptAt: null,
            provider: payment.provider,
            ...(result.paymentMethodRef
              ? { paymentMethodRef: result.paymentMethodRef, paymentMethodLabel: result.paymentMethodLabel ?? null }
              : {}),
          },
        });
        await tx.account.update({
          where: { id: accountId },
          data: { status: 'ACTIVE', accessEndsAt: accessEndsAt(end, { graceDays: this.pricing.graceDays, canceled: false }) },
        });
      }
      return { ok: true as const };
    });
  }

  /** Sağlayıcı bildirimi (sağlayıcı sayfasında tamamlanan ödemeler). */
  async handleEvent(providerKey: string, headers: Record<string, string | string[] | undefined>, body: unknown, now = new Date()) {
    if (providerKey !== this.provider.key) throw new NotFoundException();
    const event = this.provider.parseEvent(headers, body);
    if (!event) throw new BadRequestException('Bildirim doğrulanamadı.');
    const payment = await this.db.run({ accountId: event.accountId }, (tx) =>
      tx.payment.findUnique({ where: { provider_providerRef: { provider: this.provider.key, providerRef: event.providerRef } } }),
    );
    if (!payment) throw new NotFoundException('Ödeme bulunamadı.');
    await this.finishPayment(event.accountId, payment.id, event.result, now);
    return { received: true };
  }

  /**
   * Şube sayısını değiştirir. Artırma hemen geçerli olur, dönemin kalanı
   * için fark kayıtlı ödeme yönteminden çekilir. Azaltma bir sonraki
   * yenilemede geçerli olur.
   */
  async changeBranches(access: Access, branches: number, now = new Date()) {
    this.assertBranchRange(branches);
    const prep = await this.db.run(access, async (tx) => {
      await lockAccount(tx, access.accountId);
      const { subscription } = await this.requirePaid(tx, access.accountId, now);
      const active = await countActiveBranches(tx);
      if (branches < active) {
        throw new BadRequestException(`Hesapta ${active} etkin şube var. Azaltmadan önce fazla şubeleri arşivleyin.`);
      }
      if (branches <= subscription.branchLimit) {
        const next = branches === subscription.branchLimit ? null : branches;
        await tx.subscription.update({ where: { accountId: access.accountId }, data: { nextBranchLimit: next } });
        return { done: true as const, scheduled: next !== null };
      }
      const net = upgradeNetKurus(this.pricing, {
        fromBranches: subscription.branchLimit,
        toBranches: branches,
        period: subscription.period,
        periodStart: subscription.currentPeriodStart,
        periodEnd: subscription.currentPeriodEnd,
        now,
      });
      if (net === 0) {
        await tx.subscription.update({ where: { accountId: access.accountId }, data: { branchLimit: branches, nextBranchLimit: null } });
        return { done: true as const, scheduled: false };
      }
      if (!subscription.paymentMethodRef) throw new BadRequestException('Kayıtlı ödeme yöntemi yok.');
      const profile = await tx.billingProfile.findUnique({ where: { accountId: access.accountId } });
      if (!profile) throw new BadRequestException('Önce fatura bilgilerini doldurun.');
      const tax = vatOf(this.pricing, net);
      const id = randomUUID();
      await tx.payment.create({
        data: {
          id,
          accountId: access.accountId,
          kind: 'UPGRADE',
          status: 'PENDING',
          provider: this.provider.key,
          providerRef: `pending:${id}`,
          period: subscription.period,
          branchCount: branches,
          netKurus: net,
          taxKurus: tax,
          totalKurus: net + tax,
          periodStart: now,
          periodEnd: subscription.currentPeriodEnd,
          createdById: access.userId,
        },
      });
      return {
        done: false as const,
        paymentId: id,
        total: net + tax,
        methodRef: subscription.paymentMethodRef,
        buyer: toBuyer(profile),
        from: subscription.branchLimit,
      };
    });
    if (prep.done) return { status: prep.scheduled ? ('SCHEDULED' as const) : ('UPDATED' as const) };

    const result = await this.chargeSafely(prep.methodRef, {
      accountId: access.accountId,
      reference: prep.paymentId,
      description: `Şube artırma: ${prep.from} → ${branches}`,
      totalKurus: prep.total,
      currency: 'TRY',
      buyer: prep.buyer,
    });
    const ok = await this.db.run(access, async (tx) => {
      await lockAccount(tx, access.accountId);
      if (!result.ok) {
        await tx.payment.update({
          where: { id: prep.paymentId },
          data: { status: 'FAILED', providerRef: result.providerRef, failureReason: result.reason },
        });
        return false;
      }
      await tx.payment.update({ where: { id: prep.paymentId }, data: { status: 'SUCCEEDED', providerRef: result.providerRef } });
      await tx.subscription.update({ where: { accountId: access.accountId }, data: { branchLimit: branches, nextBranchLimit: null } });
      return true;
    });
    if (!ok) throw paymentRequired(result.ok ? '' : result.reason, { code: 'PAYMENT_FAILED' });
    return { status: 'UPDATED' as const, chargedKurus: prep.total };
  }

  /** Dönem (aylık/yıllık) değişikliği bir sonraki yenilemede geçerli olur. */
  async changePeriod(access: Access, period: BillingPeriodKey, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const { subscription } = await this.requirePaid(tx, access.accountId, now);
      const nextPeriod = period === subscription.period ? null : period;
      await tx.subscription.update({ where: { accountId: access.accountId }, data: { nextPeriod } });
      return { status: nextPeriod ? ('SCHEDULED' as const) : ('UPDATED' as const) };
    });
  }

  /** İptal: dönem sonuna kadar kullanılır, sonra yenilenmez ve hesap salt okunur olur. */
  async cancel(access: Access, now = new Date()) {
    return this.db.run(access, async (tx) => {
      await lockAccount(tx, access.accountId);
      const { subscription } = await this.requirePaid(tx, access.accountId, now);
      if (subscription.cancelAtPeriodEnd) return { status: 'CANCELED' as const, endsAt: subscription.currentPeriodEnd };
      await tx.subscription.update({
        where: { accountId: access.accountId },
        data: { cancelAtPeriodEnd: true, canceledAt: now, status: 'CANCELED' },
      });
      await tx.account.update({
        where: { id: access.accountId },
        data: { accessEndsAt: accessEndsAt(subscription.currentPeriodEnd, { graceDays: this.pricing.graceDays, canceled: true }) },
      });
      return { status: 'CANCELED' as const, endsAt: subscription.currentPeriodEnd };
    });
  }

  /** İptali geri alır (dönem bitmeden). */
  async resume(access: Access, now = new Date()) {
    return this.db.run(access, async (tx) => {
      await lockAccount(tx, access.accountId);
      const { subscription } = await this.requirePaid(tx, access.accountId, now);
      if (!subscription.cancelAtPeriodEnd) return { status: 'ACTIVE' as const };
      if (subscription.currentPeriodEnd.getTime() <= now.getTime()) {
        throw new ConflictException('Dönem bitti; yeniden abone olun.');
      }
      await tx.subscription.update({
        where: { accountId: access.accountId },
        data: { cancelAtPeriodEnd: false, canceledAt: null, status: 'ACTIVE' },
      });
      await tx.account.update({
        where: { id: access.accountId },
        data: { accessEndsAt: accessEndsAt(subscription.currentPeriodEnd, { graceDays: this.pricing.graceDays, canceled: false }) },
      });
      return { status: 'ACTIVE' as const };
    });
  }

  private async requirePaid(tx: Tx, accountId: string, now: Date) {
    const account = await tx.account.findUniqueOrThrow({ where: { id: accountId } });
    if (account.deletionScheduledFor) throw new ConflictException('Hesap kapatılıyor; önce kapatma talebini geri alın.');
    const subscription = await tx.subscription.findUnique({ where: { accountId } });
    const state = effectiveAccountState(account, now);
    if (!subscription || state.status !== 'ACTIVE') {
      throw new ConflictException('Etkin bir ücretli abonelik yok. Önce abone olun.');
    }
    return { account, subscription };
  }

  private async chargeSafely(methodRef: string, req: Parameters<PaymentProvider['chargeSaved']>[1]): Promise<ChargeResult> {
    try {
      return await this.provider.chargeSaved(methodRef, req);
    } catch (e) {
      if (e instanceof PaymentsDisabledError) return { ok: false, providerRef: `error:${req.reference}`, reason: e.message };
      this.logger.error(`Çekim yapılamadı: ${(e as Error).message}`);
      return { ok: false, providerRef: `error:${req.reference}`, reason: 'Ödeme sağlayıcısına ulaşılamadı.' };
    }
  }

  /**
   * Bir hesabın aboneliğini, dönemi bitmişse yeniler. Zamanlayıcı çağırır.
   * Başarısız olursa abonelik "ödeme bekliyor" olur; ek süre bitene kadar
   * tekrar denenir, sonra hesap salt okunura düşer.
   */
  async renewAccount(accountId: string, now = new Date()): Promise<'RENEWED' | 'FAILED' | 'SKIPPED'> {
    const prep = await this.db.run({ accountId }, async (tx) => {
      await lockAccount(tx, accountId);
      const account = await tx.account.findUnique({ where: { id: accountId } });
      const sub = await tx.subscription.findUnique({ where: { accountId } });
      if (!account || !sub || sub.cancelAtPeriodEnd || account.status !== 'ACTIVE') return null;
      if (sub.currentPeriodEnd.getTime() > now.getTime()) return null;
      if (account.accessEndsAt && account.accessEndsAt.getTime() <= now.getTime()) return null;
      if (sub.lastRenewalAttemptAt && now.getTime() - sub.lastRenewalAttemptAt.getTime() < RENEWAL_RETRY_MS) return null;
      await tx.subscription.update({ where: { accountId }, data: { lastRenewalAttemptAt: now } });
      const profile = await tx.billingProfile.findUnique({ where: { accountId } });
      const active = await countActiveBranches(tx);
      const branches = Math.max(sub.nextBranchLimit ?? sub.branchLimit, active, 1);
      const period = sub.nextPeriod ?? sub.period;
      const q = quote(this.pricing, branches, period);
      const start = sub.currentPeriodEnd;
      const end = addPeriod(start, period);
      const id = randomUUID();
      await tx.payment.create({
        data: {
          id,
          accountId,
          kind: 'RENEWAL',
          status: 'PENDING',
          provider: this.provider.key,
          providerRef: `pending:${id}`,
          period,
          branchCount: branches,
          netKurus: q.netKurus,
          taxKurus: q.taxKurus,
          totalKurus: q.totalKurus,
          periodStart: start,
          periodEnd: end,
        },
      });
      return { id, q, start, end, branches, period, methodRef: sub.paymentMethodRef, profile };
    });
    if (!prep) return 'SKIPPED';

    const result: ChargeResult =
      prep.methodRef && prep.profile
        ? await this.chargeSafely(prep.methodRef, {
            accountId,
            reference: prep.id,
            description: `Abonelik yenileme: ${prep.branches} şube, ${prep.period === 'MONTHLY' ? 'aylık' : 'yıllık'}`,
            totalKurus: prep.q.totalKurus,
            currency: 'TRY',
            buyer: toBuyer(prep.profile),
          })
        : { ok: false, providerRef: `error:${prep.id}`, reason: 'Kayıtlı ödeme yöntemi ya da fatura bilgisi yok.' };

    return this.db.run({ accountId }, async (tx) => {
      await lockAccount(tx, accountId);
      if (!result.ok) {
        await tx.payment.update({ where: { id: prep.id }, data: { status: 'FAILED', providerRef: result.providerRef, failureReason: result.reason } });
        await tx.subscription.update({ where: { accountId }, data: { status: 'PAST_DUE' } });
        return 'FAILED' as const;
      }
      await tx.payment.update({ where: { id: prep.id }, data: { status: 'SUCCEEDED', providerRef: result.providerRef } });
      await tx.subscription.update({
        where: { accountId },
        data: {
          status: 'ACTIVE',
          period: prep.period,
          branchLimit: prep.branches,
          nextBranchLimit: null,
          nextPeriod: null,
          currentPeriodStart: prep.start,
          currentPeriodEnd: prep.end,
          lastRenewalAttemptAt: null,
        },
      });
      await tx.account.update({
        where: { id: accountId },
        data: { accessEndsAt: accessEndsAt(prep.end, { graceDays: this.pricing.graceDays, canceled: false }) },
      });
      return 'RENEWED' as const;
    });
  }

  /** Yenileme zamanı gelen bütün hesaplar. */
  async runDueRenewals(now = new Date()) {
    const rows = await this.db.run({}, (tx) =>
      tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT billing_due_account_ids AS id FROM billing_due_account_ids(${now.toISOString()}::timestamp, ${new Date(now.getTime() - RENEWAL_RETRY_MS).toISOString()}::timestamp)`,
      ),
    );
    const results: Record<string, string> = {};
    for (const { id } of rows) {
      try {
        results[id] = await this.renewAccount(id, now);
      } catch (e) {
        this.logger.error(`Yenileme hatası (${id}): ${(e as Error).message}`);
        results[id] = 'ERROR';
      }
    }
    return results;
  }
}

async function lockAccount(tx: Tx, accountId: string) {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM accounts WHERE id = ${accountId}::uuid FOR UPDATE`);
}

function toBuyer(p: { name: string; email: string; taxId: string; address: string; city: string; phone: string | null }): Buyer {
  return { name: p.name, email: p.email, taxId: p.taxId, address: p.address, city: p.city, phone: p.phone };
}

/** VKN 10 hane, T.C. kimlik numarası 11 hane ve resmi sağlama kuralına uygun olmalı. */
export function validateTaxId(partyType: 'INDIVIDUAL' | 'CORPORATE', taxId: string) {
  if (partyType === 'CORPORATE') {
    if (!/^\d{10}$/.test(taxId)) throw new BadRequestException('Vergi kimlik numarası 10 haneli olmalı.');
    return;
  }
  if (!isValidTckn(taxId)) throw new BadRequestException('T.C. kimlik numarası geçerli değil.');
}

export function isValidTckn(v: string): boolean {
  if (!/^[1-9]\d{10}$/.test(v)) return false;
  const d = v.split('').map(Number);
  const odd = d[0] + d[2] + d[4] + d[6] + d[8];
  const even = d[1] + d[3] + d[5] + d[7];
  const d10 = (((odd * 7 - even) % 10) + 10) % 10;
  const d11 = d.slice(0, 10).reduce((a, b) => a + b, 0) % 10;
  return d[9] === d10 && d[10] === d11;
}
