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
import { installmentPreview, installmentsFor } from './installments';

import { Access } from '../access/access';
import { PrismaService, Tx } from '../db/prisma.service';
import { currentRequestMeta } from '../db/request-context';
import { appUrl } from '../mail/mail';
import { claimTrial, denyTrial, normalizeTaxId } from '../trial/trial';
import { accessEndsAt, effectiveAccountState } from './account-state';
import { BILLING_PRICING, branchLimitOf, countActiveBranches } from './branch-limit';
import { billableGrants, freeCreditKurus, freeUntil, withFreeCredit } from './free-grants';
import { assertCurrentTariff, assertOnSale, marketTariff, purchaseTariff } from './market-tariff';
import { billingDefaults } from './market-billing';
import { applyCoupon } from './coupons';
import { BillingProfileDto, CheckoutDto, type TariffRevision } from './dto';
import { BillingNoticeService, paymentDescription } from './billing-notice.service';
import { INVOICE_ISSUER, InvoiceIssuer } from './invoice-issuer';
import {
  Buyer,
  ChargeResult,
  CheckoutRequest,
  PAYMENT_PROVIDER,
  PaymentEvent,
  PaymentProvider,
  PaymentsDisabledError,
} from './payment-provider';
import { getModule, isStandardModule, MODULES, ModuleKey, normalizeModuleSelection, paidModules } from '../modules/modules';
import { walletLock } from '../ai/ai-ledger';
import { creditPeriod } from '../ai/credits';
import { findPack, packTotals } from '../ai/credit-packs';
import { nextInvoicePreview } from './next-invoice';
import { modulePriceKurus, addPeriod, BillingAmountError, BillingPeriodKey, PricingConfig, quote, upgradeNetKurus, vatOf } from './pricing';
import { tmsg } from '../i18n/msg';
import { customerUrl } from '../platform/portal';

const DAY = 86_400_000;
/** Başarısız yenileme en erken bu kadar sonra tekrar denenir. */
const RENEWAL_RETRY_MS = 12 * 60 * 60 * 1000;
/** Sahibin "Şimdi tekrar dene" düğmesi en sık bu aralıkla çalışır. */
const MANUAL_RETRY_MS = 60_000;
const CARD_PAGE_MS = 30 * 60_000;
/** Bir hesapta saklanabilen kart sayısı (kullanılan dahil). */
const MAX_CARDS = 5;
/** Kart sayfası açıkken saklanan bir kart seçildi: sayfa artık kartı değiştiremez, tutarı iade edilir. `pendingPayment` de buna bakar. */
const CARD_SUPERSEDED = 'Doğrulama bitmeden başka bir kart seçildi. Kart eklenmedi. Doğrulama tutarı için iade talep edilir.';
/** Bu süreden eski sonuçsuz çekim sağlayıcıya sorulur (çekim isteğinin kendisi bu sürede biter). */
const STUCK_AFTER_MS = 10 * 60_000;

/**
 * Ödeme sağlayıcısının sonucu POST ettiği API adresi. Varsayılan: web
 * adresi + `/api` (Caddy API'yi bu önek altında sunar).
 */
export function apiPublicUrl(env: NodeJS.ProcessEnv = process.env) {
  return (env.API_PUBLIC_URL || `${appUrl(env)}/api`).replace(/\/+$/, '');
}

type FinishOutcome = { ok: true; kind: PaymentKindKey; newly: boolean } | { ok: false; reason: string; kind: PaymentKindKey; newly: boolean; pending?: boolean };
type PaymentKindKey = 'NEW' | 'RENEWAL' | 'UPGRADE' | 'CARD_UPDATE' | 'AI_CREDITS';
/** Sağlayıcının kendi sayfasında ödenen (bildirimle ya da dönüşle sonuçlanan) ödeme türleri. */
const CHECKOUT_KINDS: PaymentKindKey[] = ['NEW', 'CARD_UPDATE', 'AI_CREDITS'];
/** Kredi satın alma dönüşünde açılan panel sayfası. */
const AI_CREDITS_PAGE = '/panel/yapay-zeka?sekme=kredi';

/** Abonelikte kayıtlı ek modüller (bilinmeyen eski anahtarlar ve artık standart olanlar atlanır). */
function storedModules(keys: readonly string[]): ModuleKey[] {
  return paidModules(keys);
}

/** Yenilemede geçerli olacak modüller. */
function renewalModules(sub: { modules: string[]; nextModules: string[]; nextModulesSet: boolean }): ModuleKey[] {
  return storedModules(sub.nextModulesSet ? sub.nextModules : sub.modules);
}

function assertConsent(consent: TariffRevision, subscription: {updatedAt: Date}, total = 0) {
  if ((consent.subscriptionRevision !== undefined && consent.subscriptionRevision !== subscription.updatedAt.getTime())
    || (consent.maximumChargeKurus !== undefined && total > consent.maximumChargeKurus)) {
    throw new ConflictException('Abonelik veya dönem farkı değişti. Yeni tutarı kontrol edip yeniden onaylayın.');
  }
}

function moduleNames(keys: readonly string[]): string {
  return keys.map((k) => getModule(k)?.label ?? k).join(', ');
}

/** Satın alınan modülleri hesapta açar (satın alınca kendiliğinden çalışsın). */
export async function switchOnModules(tx: Tx, accountId: string, keys: readonly ModuleKey[], userId: string | null) {
  for (const module of keys) {
    // Grant first-time access, but never reverse an explicit AI opt-out (including during a trial).
    if (module === 'AI') {
      await tx.accountModule.createMany({
        data: [{ accountId, module, enabled: true, updatedById: userId }],
        skipDuplicates: true,
      });
      continue;
    }
    await tx.accountModule.upsert({
      where: { accountId_module: { accountId, module } },
      create: { accountId, module, enabled: true, updatedById: userId },
      update: { enabled: true },
    });
  }
}

/** Dönem içi fark; ücretsiz süreye denk gelen bölüm hem eski hem yeni paketten düşülür. */
async function upgradeWithFree(tx: Tx, accountId: string, pricing: PricingConfig, args: Parameters<typeof upgradeNetKurus>[1]): Promise<number> {
  const net = upgradeNetKurus(pricing, args);
  if (net === 0) return 0;
  const { grants, branchIds } = await billableGrants(tx, accountId, args.now);
  const credit = (branches: number, modules: readonly string[] = []) =>
    freeCreditKurus(pricing, { grants, branchIds, branches, modules, period: args.period, periodStart: args.periodStart, periodEnd: args.periodEnd, from: args.now });
  return Math.max(0, net - (credit(args.toBranches, args.toModules) - credit(args.fromBranches, args.fromModules)));
}

/** Ödenmiş ya da denemedeki durum. Ücretsiz süreyle çalışan hesap abone olabilir, paketini değiştiremez. */
const paidState = (account: Parameters<typeof effectiveAccountState>[0], now: Date) => effectiveAccountState({ ...account, freeAccessUntil: null }, now);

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
    @Inject(INVOICE_ISSUER) private readonly invoices: InvoiceIssuer,
    private readonly notices: BillingNoticeService,
  ) {}

  /** Herkese açık fiyat bilgisi (fiyat sayfası ve abonelik ekranı). */
  async plans() {
    const { pricing: c, revision, closed } = await this.db.run({}, tx => marketTariff(tx, this.pricing));
    return {
      marketRevision: revision,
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
      modules: MODULES.map((m) => ({
        key: m.key,
        label: m.label,
        description: m.description,
        requires: [...m.requires],
        monthlyPerBranchKurus: modulePriceKurus(c, m.key),
        standard: isStandardModule(m.key),
        open: !closed.includes(m.key),
      })),
    };
  }

  async quote(branches: number, period: BillingPeriodKey, modules: readonly string[] = []) {
    this.assertBranchRange(branches);
    const selected = this.assertModules(modules);
    const { pricing, revision } = await this.db.run({}, tx => marketTariff(tx, this.pricing));
    // Also used to preview an existing subscription with grandfathered items.
    const q = quote(pricing, branches, period, selected);
    return { ...q, marketRevision: revision, yearlyFreeMonths: pricing.yearlyFreeMonths, installments: installmentPreview(period, q.totalKurus) };
  }

  async discountQuote(access: Access, dto: CheckoutDto) {
    this.assertBranchRange(dto.branches);
    const modules = this.assertModules(dto.modules ?? []);
    if (!dto.couponCode) throw new BadRequestException('İndirim kodu gerekli.');
    const code = dto.couponCode.toUpperCase();
    return this.db.run(access, async tx => {
      const tariff = await marketTariff(tx, this.pricing);
      assertOnSale(tariff, modules);
      const q = quote(tariff.pricing, dto.branches, dto.period, modules);
      return applyCoupon(tx, access.accountId, code, q, tariff.pricing);
    });
  }

  private assertModules(modules: readonly string[]): ModuleKey[] {
    const r = normalizeModuleSelection(modules);
    if (!r.ok) throw new BadRequestException(r.message);
    return r.modules;
  }

  private assertBranchRange(branches: number) {
    if (!Number.isInteger(branches) || branches < 1 || branches > this.pricing.maxBranches) {
      throw new BadRequestException(tmsg('Şube sayısı 1 ile {max} arasında olmalı.', { max: this.pricing.maxBranches }));
    }
  }

  /** Abonelik ekranının bütün verisi. */
  async overview(access: Access, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const account = await tx.account.findUniqueOrThrow({
        where: { id: access.accountId },
        select: { id: true, name: true, status: true, trialEndsAt: true, accessEndsAt: true, trialDeniedReason: true, deletionScheduledFor: true, freeAccessFrom: true, freeAccessUntil: true, freeGrantsUntil: true },
      });
      const subscription = await tx.subscription.findUnique({ where: { accountId: access.accountId } });
      const profile = await tx.billingProfile.findUnique({ where: { accountId: access.accountId } });
      const payments = await tx.payment.findMany({ orderBy: { createdAt: 'desc' }, take: 24, include: { invoice: true } });
      const activeBranches = await countActiveBranches(tx);
      const branchLimit = await branchLimitOf(tx, access.accountId, this.pricing);
      const state = effectiveAccountState(account, now);
      const usableCard = subscription?.provider === this.provider.key && !!subscription?.paymentMethodRef;
      let renewal: Awaited<ReturnType<typeof withFreeCredit>> | null = null;
      let renewalError: string | undefined;
      if (subscription && !subscription.cancelAtPeriodEnd) {
        try {
          const { pricing } = await marketTariff(tx, this.pricing);
          const period = subscription.nextPeriod ?? subscription.period;
          const branches = Math.max(subscription.nextBranchLimit ?? subscription.branchLimit, activeBranches, 1);
          const from = subscription.currentPeriodEnd;
          renewal = await withFreeCredit(tx, access.accountId, pricing, quote(pricing, branches, period, renewalModules(subscription)), from, addPeriod(from, period));
        } catch (error) {
          // Eski bir plan yeni fiyatlarla sınırı aşsa da kullanıcı hesabını
          // görebilmeli ve daha küçük bir plana geçebilmeli.
          if (!(error instanceof BillingAmountError)) throw error;
          renewalError = error.message;
        }
      }
      const cards = await tx.billingCard.findMany({
        where: { accountId: access.accountId, provider: this.provider.key },
        select: { id: true, label: true, expiresAt: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      });
      return {
        checkoutOpen: (await billingDefaults(tx)).checkoutOpen,
        account: { ...account, status: state.status, reason: state.reason ?? null, storedStatus: account.status },
        trialDaysLeft:
          account.status === 'TRIAL' && account.trialEndsAt
            ? Math.max(0, Math.ceil((account.trialEndsAt.getTime() - now.getTime()) / DAY))
            : null,
        subscription: subscription && {
          status: subscription.status,
          /** Ödenmiş dönem bitti; hesap açıksa yalnız ücretsiz süreyle açıktır. */
          ended: paidState(account, now).status === 'READ_ONLY',
          period: subscription.period,
          branchLimit: subscription.branchLimit,
          nextBranchLimit: subscription.nextBranchLimit,
          nextPeriod: subscription.nextPeriod,
          modules: storedModules(subscription.modules),
          nextModules: subscription.nextModulesSet ? storedModules(subscription.nextModules) : null,
          currentPeriodStart: subscription.currentPeriodStart,
          currentPeriodEnd: subscription.currentPeriodEnd,
          cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
          paymentMethodLabel: usableCard ? subscription.paymentMethodLabel || 'Kayıtlı kart' : null,
          paymentMethodExpiresAt: usableCard ? subscription.paymentMethodExpiresAt : null,
        },
        /** Saklanan öteki kartlar; kullanılan kart `subscription` içindedir. */
        cards: cards.map((c) => ({ ...c, label: c.label || 'Kayıtlı kart' })),
        renewal,
        renewalError,
        /** Platformun tanımladığı, süren ya da başlayacak ücretsiz süreler. */
        freeGrants: (!account.freeGrantsUntil || account.freeGrantsUntil <= now ? [] :
          await tx.accountFreeGrant.findMany({
            where: { accountId: access.accountId, revokedAt: null, endsAt: { gt: now } },
            select: { id: true, module: true, startsAt: true, endsAt: true, branch: { select: { name: true } } },
            orderBy: [{ startsAt: 'asc' }, { createdAt: 'asc' }],
          })
        ).map(({ branch, ...g }) => ({ ...g, branchName: branch?.name ?? null })),
        /** Sonraki fatura: yenileme kalemleri, bekleyen değişiklikler, önceki ödemeye göre fark, dönemdeki tek seferlik ödemeler. */
        nextInvoice:
          renewal && subscription
            ? nextInvoicePreview(
                renewal,
                {
                  branchLimit: subscription.branchLimit,
                  period: subscription.period,
                  modules: storedModules(subscription.modules),
                  currentPeriodStart: subscription.currentPeriodStart,
                  currentPeriodEnd: subscription.currentPeriodEnd,
                },
                payments,
                (key) => getModule(key)?.label ?? key,
              )
            : null,
        branches: { active: activeBranches, limit: branchLimit },
        profile,
        payments: payments.map((p) => ({
          id: p.id,
          kind: p.kind,
          status: p.status,
          period: p.period,
          branchCount: p.branchCount,
          modules: storedModules(p.modules),
          discountKurus: p.discountKurus,
          couponCode: p.couponCode,
          netKurus: p.netKurus,
          taxKurus: p.taxKurus,
          totalKurus: p.totalKurus,
          currency: p.currency,
          periodStart: p.periodStart,
          periodEnd: p.periodEnd,
          failureReason: p.failureReason,
          refundedAt: p.refundedAt,
          aiCredits: p.aiCredits,
          createdAt: p.createdAt,
          invoice: p.invoice && {
            status: p.invoice.status,
            number: p.invoice.number,
            documentType: p.invoice.documentType,
            issuedAt: p.invoice.issuedAt,
          },
        })),
        provider: {
          key: this.provider.key,
          enabled: this.provider.enabled,
          testMode: this.provider.testMode,
          cardUpdate: this.provider.enabled && !!this.provider.cancelCharge,
          cardCheckKurus: this.provider.cardCheckKurus ?? null,
          maxCards: MAX_CARDS,
        },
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
   * ediyorsa ücretli dönem deneme bitince, ücretsiz süre varsa o bitince
   * başlar (kalan günler kaybolmaz).
   */
  async checkout(access: Access, branches: number, period: BillingPeriodKey, now = new Date(), moduleKeys: readonly string[] = [], couponCode?: string, expectedTotalKurus?: number) {
    this.assertBranchRange(branches);
    const modules = this.assertModules(moduleKeys);
    if (!this.provider.enabled) throw new ServiceUnavailableException('Ödeme altyapısı henüz bağlanmadı.');

    const prepared = await this.db.run(access, async (tx) => {
      await lockAccount(tx, access.accountId);
      const account = await tx.account.findUniqueOrThrow({ where: { id: access.accountId } });
      if (account.deletionScheduledFor) throw new ConflictException('Hesap kapatılıyor; önce kapatma talebini geri alın.');
      const state = paidState(account, now);
      if (state.status === 'SUSPENDED') throw new ConflictException('Hesap askıda; destekle iletişime geçin.');
      if (state.status === 'ACTIVE') {
        throw new ConflictException('Aboneliğiniz zaten etkin. Şube sayısını ya da dönemi abonelik ekranından değiştirebilirsiniz.');
      }
      // A timeout is not proof of rejection, with or without a coupon.
      const pending = await pendingPayment(tx, now);
      if (pending) return { pending } as const;
      if (!(await billingDefaults(tx)).checkoutOpen) throw new ConflictException('Yeni abonelik alımı geçici olarak kapalı.');
      const profile = await tx.billingProfile.findUnique({ where: { accountId: access.accountId } });
      if (!profile) throw new BadRequestException('Önce fatura bilgilerini doldurun.');
      const active = await countActiveBranches(tx);
      if (branches < active) {
        throw new BadRequestException(tmsg('Hesapta {active} etkin şube var. En az {active} şube seçin ya da fazla şubeleri arşivleyin.', { active }));
      }
      const trialEnd = account.status === 'TRIAL' && account.trialEndsAt && account.trialEndsAt.getTime() > now.getTime() ? account.trialEndsAt : now;
      // Bütün şubelere tanımlı ücretsiz standart süre de kaybolmaz: ücretli dönem o bitince başlar.
      const start = await freeUntil(tx, access.accountId, trialEnd);
      const end = addPeriod(start, period);
      const tariff = await purchaseTariff(tx, this.pricing);
      assertOnSale(tariff, modules);
      const original = quote(tariff.pricing, branches, period, modules);
      const code = couponCode?.toUpperCase();
      const q = code ? await applyCoupon(tx, access.accountId, code, original, tariff.pricing)
        : { ...original, discountKurus: 0 };
      if ((code || tariff.revision > 0 || expectedTotalKurus !== undefined) && expectedTotalKurus !== q.totalKurus) {
        throw new ConflictException('Ödeme tutarı değişti. Tutarı yeniden kontrol edin.');
      }
      const previous = await tx.subscription.findUnique({ where: { accountId: access.accountId }, select: { paymentMethodRef: true, provider: true } });
      const id = randomUUID();
      await tx.payment.create({
        data: {
          id,
          accountId: access.accountId,
          kind: 'NEW',
          couponCode: code ?? null,
          discountKurus: q.discountKurus,
          status: 'PENDING',
          provider: this.provider.key,
          providerRef: `pending:${id}`,
          period,
          branchCount: branches,
          modules,
          netKurus: q.netKurus,
          taxKurus: q.taxKurus,
          totalKurus: q.totalKurus,
          periodStart: start,
          periodEnd: end,
          createdById: access.userId,
        },
      });
      return { pending: null, paymentId: id, total: q.totalKurus, buyer: toBuyer(profile), methodRef: previous?.provider === this.provider.key ? previous.paymentMethodRef : null };
    });

    if (prepared.pending !== null) {
      const p = prepared.pending;
      if (p.kind === 'NEW' && p.createdAt.getTime() <= now.getTime() - 30 * 60_000 &&
          this.provider.retrieveCheckout && p.provider === this.provider.key && !p.providerRef.startsWith('pending:')) {
        // Do not hold the account lock across a provider lookup. Settlement
        // locks it again and is idempotent against an arriving webhook.
        const event = await this.provider.retrieveCheckout(p.providerRef).catch(() => null);
        if (event && event !== 'PENDING' && event.accountId === access.accountId && event.reference === p.id &&
            event.providerRef === p.providerRef && (!event.result.ok || event.amountKurus === p.totalKurus)) {
          await this.settle(access.accountId, p.id, event.result, now, event.amountKurus);
          throw new ConflictException('Önceki ödeme sonuçlandı. Yeni ödeme başlatılmadı. Sayfayı yenileyip ödeme geçmişini kontrol edin.');
        }
      }
      throw new ConflictException(PENDING_MESSAGE);
    }

    const res = await this.runCheckout(access.accountId, prepared.paymentId, {
      description: `Abonelik: ${branches} şube, ${period === 'MONTHLY' ? 'aylık' : 'yıllık'}${modules.length ? ` + ${moduleNames(modules)}` : ''}`,
      totalKurus: prepared.total,
      installments: installmentsFor(period, prepared.total),
      buyer: prepared.buyer,
      paymentMethodRef: prepared.methodRef,
    }, now);
    return res.status === 'REDIRECT' ? res : { status: 'ACTIVE' as const };
  }

  /**
   * Yapay zekâ kredisi paketi satın alma. Abonelikten bağımsız tek seferlik
   * ödemedir: sağlayıcının ödeme sayfasında (kayıtlı kart varsa sağlayıcı
   * onu da sunar) ödenir; ödeme alınınca kredi bakiyeye yazılır, fatura ve
   * makbuz abonelik ödemeleriyle aynı yoldan çıkar. Kendi anahtarıyla
   * çalışan hesabın kontrolü çağıran serviste yapılır.
   */
  async buyAiCredits(access: Access, packKey: string, expectedTotalKurus?: number, now = new Date()) {
    const pack = findPack(packKey);
    if (!pack) throw new BadRequestException('Kredi paketi bulunamadı.');
    if (!this.provider.enabled) throw new ServiceUnavailableException('Ödeme altyapısı henüz bağlanmadı.');
    const totals = packTotals(pack, this.pricing.vatPercent);
    if (expectedTotalKurus !== undefined && expectedTotalKurus !== totals.totalKurus) {
      throw new ConflictException('Paket tutarı değişti. Tutarı yeniden kontrol edin.');
    }
    const prepared = await this.db.run(access, async (tx) => {
      await lockAccount(tx, access.accountId);
      const account = await tx.account.findUniqueOrThrow({ where: { id: access.accountId } });
      if (account.deletionScheduledFor) throw new ConflictException('Hesap kapatılıyor; kredi satın alınamaz.');
      const state = effectiveAccountState(account, now);
      if (state.status === 'SUSPENDED') throw new ConflictException('Hesap askıda; destekle iletişime geçin.');
      // Yarım kalan kredi ödeme sayfası yarım saat içinde ikinci kez açılmaz (çift çekim olmasın).
      const open = await tx.payment.findFirst({
        where: { kind: 'AI_CREDITS', status: 'PENDING', createdAt: { gt: new Date(now.getTime() - CARD_PAGE_MS) } },
        select: { id: true },
      });
      if (open) throw new ConflictException('Tamamlanmamış bir kredi ödemesi var. Birkaç dakika sonra tekrar deneyin.');
      const profile = await tx.billingProfile.findUnique({ where: { accountId: access.accountId } });
      if (!profile) throw new BadRequestException('Önce abonelik sayfasında fatura bilgilerini doldurun.');
      const sub = await tx.subscription.findUnique({ where: { accountId: access.accountId }, select: { period: true, branchLimit: true, paymentMethodRef: true, provider: true } });
      const id = randomUUID();
      await tx.payment.create({
        data: {
          id,
          accountId: access.accountId,
          kind: 'AI_CREDITS',
          status: 'PENDING',
          provider: this.provider.key,
          providerRef: `pending:${id}`,
          period: sub?.period ?? 'MONTHLY',
          branchCount: Math.max(1, sub?.branchLimit ?? 1),
          modules: [],
          netKurus: totals.netKurus,
          taxKurus: totals.taxKurus,
          totalKurus: totals.totalKurus,
          periodStart: now,
          periodEnd: now,
          aiCredits: totals.totalCredits,
          aiPack: pack.key,
          createdById: access.userId,
        },
      });
      return { paymentId: id, buyer: toBuyer(profile), methodRef: sub?.provider === this.provider.key ? sub.paymentMethodRef : null };
    });
    const res = await this.runCheckout(access.accountId, prepared.paymentId, {
      description: `Yapay zekâ kredisi: ${totals.totalCredits.toLocaleString('tr-TR')} kredi`,
      totalKurus: totals.totalKurus,
      buyer: prepared.buyer,
      paymentMethodRef: prepared.methodRef,
    }, now, AI_CREDITS_PAGE);
    return res.status === 'REDIRECT'
      ? { status: 'REDIRECT' as const, redirectUrl: res.redirectUrl, paymentId: prepared.paymentId }
      : { status: 'DONE' as const, paymentId: prepared.paymentId, credits: totals.totalCredits };
  }

  /** Kredi paketi satın alma geçmişi (fatura durumuyla). */
  aiCreditPurchases(access: Access) {
    return this.db.run(access, async (tx) => {
      const rows = await tx.payment.findMany({ where: { kind: 'AI_CREDITS' }, orderBy: { createdAt: 'desc' }, take: 50, include: { invoice: true } });
      return rows.map((p) => ({
        id: p.id,
        pack: p.aiPack,
        credits: p.aiCredits ?? 0,
        status: p.status,
        netKurus: p.netKurus,
        taxKurus: p.taxKurus,
        totalKurus: p.totalKurus,
        failureReason: p.failureReason,
        createdAt: p.createdAt,
        invoice: p.invoice && { status: p.invoice.status, number: p.invoice.number, documentType: p.invoice.documentType, issuedAt: p.invoice.issuedAt },
      }));
    });
  }

  /** Paket fiyatları için KDV oranı ve sağlayıcı durumu. */
  aiCreditTerms() {
    return { vatPercent: this.pricing.vatPercent, provider: { enabled: this.provider.enabled, testMode: this.provider.testMode } };
  }

  /**
   * Sağlayıcının ödeme sayfasını açar (ya da test sağlayıcısında hemen
   * sonuçlandırır). Bekleyen ödeme kaydı önceden yazılmış olmalı.
   */
  private async runCheckout(
    accountId: string,
    paymentId: string,
    req: Pick<CheckoutRequest, 'description' | 'totalKurus' | 'buyer' | 'paymentMethodRef' | 'installments'>,
    now: Date,
    returnPath = '/panel/abonelik',
  ): Promise<{ status: 'REDIRECT'; redirectUrl: string } | { status: 'DONE' }> {
    let result;
    try {
      result = await this.provider.startCheckout({
        ...req,
        accountId,
        reference: paymentId,
        currency: 'TRY',
        returnUrl: `${customerUrl()}${returnPath}`,
        // Dönüş isteği sağlayıcıdan gelir; ödemenin başladığı adres yolun sonunda taşınır.
        callbackUrl: `${apiPublicUrl()}/billing/return/${this.provider.key}${currentRequestMeta().roofHost ? '/roof' : ''}`,
        buyerIp: currentRequestMeta().ip,
      });
    } catch (e) {
      await this.markFailed(accountId, paymentId, e instanceof PaymentsDisabledError ? e.message : 'Ödeme sağlayıcısına ulaşılamadı.');
      if (e instanceof PaymentsDisabledError) throw new ServiceUnavailableException(e.message);
      this.logger.error(`Ödeme başlatılamadı: ${(e as Error).message}`);
      throw new ServiceUnavailableException('Ödeme sağlayıcısına ulaşılamadı. Biraz sonra tekrar deneyin.');
    }

    if (result.kind === 'redirect') {
      const ref = result.providerRef;
      const changed = await this.db.run({ accountId }, (tx) => tx.payment.updateMany({
        where: { id: paymentId, status: 'PENDING', providerRef: `pending:${paymentId}` }, data: { providerRef: ref },
      }));
      if (!changed.count) throw new ConflictException('Ödeme durumu değişti. Ödeme geçmişini kontrol edin.');
      return { status: 'REDIRECT', redirectUrl: result.url };
    }
    const outcome = await this.settle(accountId, paymentId, result.result, now);
    if (!outcome.ok) throw paymentRequired(outcome.reason, { code: 'PAYMENT_FAILED' });
    return { status: 'DONE' };
  }

  private async markFailed(accountId: string, paymentId: string, reason: string) {
    await this.db.run({ accountId }, (tx) =>
      tx.payment.updateMany({ where: { id: paymentId, status: 'PENDING', providerRef: `pending:${paymentId}` }, data: { status: 'FAILED', failureReason: reason } }),
    );
  }

  /**
   * Bekleyen ödemenin sonucunu işler, sonra kaydedilmiş sonuca göre dış
   * işleri yapar (kart doğrulama iadesi, fatura). Aynı ödeme ikinci kez
   * işlenmez; dış işler yalnızca ilk işlemede yapılır.
   */
  private async settle(accountId: string, paymentId: string, result: ChargeResult, now: Date, amountKurus?: number): Promise<FinishOutcome> {
    const outcome = await this.finishPayment(accountId, paymentId, result, now, amountKurus);
    if (outcome.newly) await this.afterPayment(accountId, paymentId, outcome.kind, now);
    if (outcome.newly && outcome.kind === 'CARD_UPDATE' && outcome.ok) {
      await this.renewWithNewCard(accountId, now);
    }
    return outcome;
  }

  /** Kullanılan kart değişince bekleyen yenileme hemen denenir; bekleyen yoksa null. */
  private async renewWithNewCard(accountId: string, now: Date) {
    const sub = await this.db.run({ accountId }, (tx) => tx.subscription.findUnique({ where: { accountId }, select: { status: true } }));
    if (sub?.status !== 'PAST_DUE') return null;
    let r: 'RENEWED' | 'FAILED' | 'SKIPPED' | 'ERROR' = await this.renewAccount(accountId, now, { force: true }).catch((e) => {
      this.logger.error(`Kart değişince yenileme yapılamadı (${accountId}): ${(e as Error).message}`);
      return 'SKIPPED' as const;
    });
    // Sonucu bekleyen bir çekim varsa para alınmış olabilir: "denenemedi" denmez.
    if (r === 'SKIPPED' && (await this.db.run({ accountId }, (tx) => pendingPayment(tx, now)))) r = 'ERROR';
    this.logger.log(`Kart değişti, bekleyen yenileme: ${r}`);
    return r;
  }

  /**
   * Kullanılan kart değişmeden önce çağrılır: eskisi saklanan kartlara geçer,
   * yeni kart o listedeyse oradan çıkar. Hesap kilitli olmalı.
   */
  private async keepCurrentCard(tx: Tx, accountId: string, provider: string, nextRef: string | null) {
    const old = await tx.subscription.findUnique({
      where: { accountId },
      select: { provider: true, paymentMethodRef: true, paymentMethodLabel: true, paymentMethodExpiresAt: true },
    });
    if (old?.paymentMethodRef && old.provider === provider && old.paymentMethodRef !== nextRef) {
      await tx.billingCard.createMany({
        data: [{ accountId, provider, ref: old.paymentMethodRef, label: old.paymentMethodLabel, expiresAt: old.paymentMethodExpiresAt }],
        skipDuplicates: true,
      });
    }
    if (nextRef) await tx.billingCard.deleteMany({ where: { accountId, provider, ref: nextRef } });
  }

  /** Ödeme sonucunun dış işleri: hata olursa günlüğe yazılır, sonuç değişmez. */
  private async afterPayment(accountId: string, paymentId: string, kind: PaymentKindKey, now: Date) {
    const payment = await this.db.run({ accountId }, (tx) => tx.payment.findUnique({ where: { id: paymentId } }));
    if (!payment || payment.status !== 'SUCCEEDED') return;
    if (kind === 'CARD_UPDATE') {
      if (!this.provider.cancelCharge || payment.refundedAt) return;
      try {
        const refunded = await this.provider.cancelCharge(payment.providerRef, { accountId, reference: paymentId, ip: currentRequestMeta().ip });
        if (refunded) {
          await this.db.run({ accountId }, (tx) => tx.payment.update({ where: { id: paymentId }, data: { refundedAt: now } }));
        } else {
          this.logger.error(`Kart doğrulama tutarı iade edilemedi: ödeme ${paymentId}. Sağlayıcı panelinden elle iade edin.`);
        }
      } catch (e) {
        this.logger.error(`Kart doğrulama tutarı iade edilemedi: ödeme ${paymentId} (${(e as Error).message}). Sağlayıcı panelinden elle iade edin.`);
      }
      return;
    }
    await this.afterSuccess(accountId, paymentId, { immediate: true });
  }

  /**
   * Başarılı ödemenin dış işleri: önce fatura denenir, sonra makbuz
   * e-postası gider (fatura kesildiyse numarasıyla). Kişinin o an yaptığı
   * işlemde makbuz hemen, zamanlayıcının yenilemesinde sessiz saat
   * dışında gider.
   */
  private async afterSuccess(accountId: string, paymentId: string, opts: { immediate: boolean }) {
    await this.issueInvoice(accountId, paymentId);
    await this.notices.receipt(accountId, paymentId, opts);
  }

  /** Başarılı ödeme için fatura kancası. */
  private async issueInvoice(accountId: string, paymentId: string) {
    try {
      const data = await this.db.run({ accountId }, async (tx) => ({
        payment: await tx.payment.findUnique({ where: { id: paymentId } }),
        profile: await tx.billingProfile.findUnique({ where: { accountId } }),
      }));
      const p = data.payment;
      if (!p || p.status !== 'SUCCEEDED' || p.kind === 'CARD_UPDATE') return;
      const pr = data.profile;
      await this.invoices.issue({
        accountId,
        paymentId,
        kind: p.kind,
        description: paymentDescription(p),
        netKurus: p.netKurus,
        taxKurus: p.taxKurus,
        totalKurus: p.totalKurus,
        currency: p.currency,
        periodStart: p.periodStart,
        periodEnd: p.periodEnd,
        paidAt: p.updatedAt,
        providerRef: p.providerRef,
        paymentProvider: p.provider,
        buyer: pr && {
          partyType: pr.partyType,
          name: pr.name,
          taxId: pr.taxId,
          taxOffice: pr.taxOffice,
          address: pr.address,
          district: pr.district,
          city: pr.city,
          postalCode: pr.postalCode,
          email: pr.email,
        },
      });
    } catch (e) {
      this.logger.error(`Fatura kancası çalışmadı: ödeme ${paymentId} (${(e as Error).message}).`);
    }
  }

  /**
   * Bekleyen bir ödemenin sonucunu kaydeder (eşzamanlı sonuç, dönüş ya da
   * bildirim). Aynı ödeme ikinci kez işlenmez (`newly: false`).
   */
  private async finishPayment(accountId: string, paymentId: string, result: ChargeResult, now: Date, amountKurus?: number): Promise<FinishOutcome> {
    return this.db.run({ accountId }, async (tx) => {
      await lockAccount(tx, accountId);
      const payment = await tx.payment.findUnique({ where: { id: paymentId } });
      if (!payment) throw new NotFoundException('Ödeme bulunamadı.');
      const kind = payment.kind as PaymentKindKey;
      if (payment.status !== 'PENDING') {
        return payment.status === 'SUCCEEDED' && !(kind === 'CARD_UPDATE' && payment.failureReason)
          ? { ok: true as const, kind, newly: false }
          : { ok: false as const, kind, newly: false, reason: payment.failureReason ?? 'Ödeme alınamadı.' };
      }
      if (!result.ok) {
        await tx.payment.update({
          where: { id: paymentId },
          data: { status: 'FAILED', providerRef: result.providerRef, failureReason: result.reason },
        });
        return { ok: false as const, kind, newly: true, reason: result.reason };
      }
      if (amountKurus !== undefined && amountKurus !== payment.totalKurus) {
        // Beklenmeyen tutar çekildi: abonelik açılmaz, elle incelenmeli.
        this.logger.error(`Ödeme ${paymentId}: sağlayıcı ${amountKurus} kuruş bildirdi, beklenen ${payment.totalKurus}. Elle inceleyin.`);
        await tx.payment.update({
          where: { id: paymentId },
          // A charge may already exist. Keep the checkout token for reconciliation.
          data: { failureReason: 'Ödeme tutarı beklenenden farklı. Destekle iletişime geçin.' },
        });
        return { ok: false as const, kind, newly: false, pending: true, reason: PENDING_MESSAGE };
      }
      await tx.payment.update({ where: { id: paymentId }, data: {
        status: 'SUCCEEDED', providerRef: result.providerRef, failureReason: null,
        ...(kind !== 'CARD_UPDATE' && result.paymentMethodLabel ? { methodLabel: result.paymentMethodLabel } : {}),
      } });
      if (kind === 'AI_CREDITS') {
        // Ödeme alındı: kredi aynı işlemde bakiyeye yazılır (ödeme başına bir kez).
        await walletLock(tx, accountId);
        await tx.aiCreditEntry.createMany({
          data: [{
            accountId,
            kind: 'PURCHASE',
            amount: payment.aiCredits ?? 0,
            period: creditPeriod(now),
            uniqueKey: `purchase:${paymentId}`,
            note: `Kredi paketi (${payment.aiPack ?? '-'}): ödeme ${paymentId.slice(0, 8)}`,
            createdAt: now,
          }],
          skipDuplicates: true,
        });
        return { ok: true as const, kind, newly: true };
      }
      if (kind === 'CARD_UPDATE') {
        // Once a replacement page can be issued, the previous page must never
        // replace a more recent card or trigger an automatic past-due charge.
        // Keep the successful verification payment so afterPayment refunds it.
        const superseded = payment.failureReason === CARD_SUPERSEDED;
        if (superseded || payment.createdAt.getTime() <= now.getTime() - CARD_PAGE_MS) {
          const reason = superseded ? CARD_SUPERSEDED : 'Kart doğrulama süresi doldu. Kart değiştirilmedi. Doğrulama tutarı için iade talep edilir.';
          await tx.payment.update({ where: { id: paymentId }, data: { failureReason: reason } });
          return { ok: false as const, kind, newly: true, reason };
        }
        if (!result.paymentMethodRef) {
          await tx.payment.update({ where: { id: paymentId }, data: { failureReason: 'Kart kaydedilmedi; tutar iade edilir.' } });
          return {
            ok: false as const,
            kind,
            newly: true,
            reason: 'Kart kaydedilemedi. Ödeme sayfasında kartı kaydetme seçeneğini işaretleyip tekrar deneyin. Çekilen tutar iade edilir.',
          };
        }
        await this.keepCurrentCard(tx, accountId, payment.provider, result.paymentMethodRef);
        await tx.subscription.update({
          where: { accountId },
          data: {
            paymentMethodRef: result.paymentMethodRef,
            paymentMethodLabel: result.paymentMethodLabel ?? null,
            paymentMethodExpiresAt: result.paymentMethodExpiresAt ?? null,
            provider: payment.provider,
          },
        });
        return { ok: true as const, kind, newly: true };
      }
      if (payment.kind === 'NEW') {
        // A checkout can complete long after the account was suspended or closed.
        // Record the paid period without reversing the intervening access decision.
        const account = await tx.account.findUniqueOrThrow({ where: { id: accountId },
          select: { status: true, deletionScheduledFor: true, closureRequestedAt: true } });
        const closing = !!account.deletionScheduledFor;
        const renewal = {
          status: closing ? 'CANCELED' as const : 'ACTIVE' as const,
          cancelAtPeriodEnd: closing,
          canceledAt: closing ? account.closureRequestedAt ?? now : null,
          // A new checkout without a saved token does not authorize the old card.
          paymentMethodRef: result.paymentMethodRef ?? null,
          paymentMethodLabel: result.paymentMethodRef ? result.paymentMethodLabel ?? null : null,
          paymentMethodExpiresAt: result.paymentMethodRef ? result.paymentMethodExpiresAt ?? null : null,
        };
        // Ödeme sırasında dönem başlangıcı geçmişte kaldıysa (ör. sağlayıcı sayfasında beklendi) şimdiden başlat.
        let start = payment.periodStart;
        let end = payment.periodEnd;
        if (start.getTime() < now.getTime() - DAY) {
          start = now;
          end = addPeriod(now, payment.period);
        }
        await this.keepCurrentCard(tx, accountId, payment.provider, result.paymentMethodRef ?? null);
        await tx.subscription.upsert({
          where: { accountId },
          create: {
            accountId,
            ...renewal,
            period: payment.period,
            branchLimit: payment.branchCount,
            modules: storedModules(payment.modules),
            currentPeriodStart: start,
            currentPeriodEnd: end,
            provider: payment.provider,
          },
          update: {
            ...renewal,
            period: payment.period,
            branchLimit: payment.branchCount,
            nextBranchLimit: null,
            nextPeriod: null,
            modules: storedModules(payment.modules),
            nextModules: [],
            nextModulesSet: false,
            currentPeriodStart: start,
            currentPeriodEnd: end,
            lastRenewalAttemptAt: null,
            provider: payment.provider,
          },
        });
        await tx.account.update({
          where: { id: accountId },
          data: {
            status: account.status === 'SUSPENDED' ? 'SUSPENDED' : 'ACTIVE',
            accessEndsAt: accessEndsAt(end, { graceDays: this.pricing.graceDays, canceled: closing }),
          },
        });
        await switchOnModules(tx, accountId, storedModules(payment.modules), payment.createdById);
      }
      return { ok: true as const, kind, newly: true };
    });
  }

  /** Bildirimin ait olduğu ödeme kaydı: bizim kimliğimizle ya da sağlayıcı anahtarıyla. */
  private async findEventPayment(event: PaymentEvent) {
    return this.db.run({ accountId: event.accountId }, async (tx) => {
      const p = event.reference
        ? await tx.payment.findUnique({ where: { id: event.reference } })
        : await tx.payment.findUnique({ where: { provider_providerRef: { provider: this.provider.key, providerRef: event.providerRef } } });
      if (!p || p.provider !== this.provider.key || p.accountId !== event.accountId) return null;
      // A direct saved-card notification is not confirmation of a checkout form.
      if (p.status === 'PENDING' && CHECKOUT_KINDS.includes(p.kind as PaymentKindKey) &&
          !p.providerRef.startsWith('pending:') && p.providerRef !== event.providerRef) return null;
      return p;
    });
  }

  /**
   * Sağlayıcı bildirimi. Ödeme sayfasında yapılan ödemeleri (ilk ödeme, kart
   * değiştirme) sonuçlandırır. Kayıtlı karttan çekimlerin sonucu zaten
   * eşzamanlı alınır; bildirim yalnızca kayıtla çelişiyorsa uyarı yazar.
   */
  async handleEvent(providerKey: string, headers: Record<string, string | string[] | undefined>, body: unknown, now = new Date()) {
    if (providerKey !== this.provider.key) throw new NotFoundException();
    let event: PaymentEvent | 'IGNORED' | null;
    try {
      event = await this.provider.parseEvent(headers, body);
    } catch (e) {
      // Sağlayıcıya sorulamadı: hata dönülür, sağlayıcı bildirimi tekrar gönderir.
      this.logger.error(`Bildirim işlenemedi: ${(e as Error).message}`);
      throw new ServiceUnavailableException('Bildirim şu anda işlenemedi.');
    }
    if (event === 'IGNORED') return { received: true };
    if (!event) throw new BadRequestException('Bildirim doğrulanamadı.');
    const payment = await this.findEventPayment(event);
    if (!payment) throw new NotFoundException('Ödeme bulunamadı.');
    if (!CHECKOUT_KINDS.includes(payment.kind as PaymentKindKey)) {
      if (payment.status === 'PENDING') {
        this.logger.warn(`Ödeme ${payment.id} için bildirim ulaştı. Kayıt beklemede kalırsa sağlayıcı sonucunu kontrol edin.`);
      }
      if (event.result.ok && payment.status === 'FAILED') {
        this.logger.error(`Ödeme ${payment.id} sağlayıcıda başarılı görünüyor ama kayıtta başarısız. Elle inceleyin (iade ya da dönem uzatma).`);
      }
      return { received: true };
    }
    if (event.result.ok && payment.status === 'FAILED') {
      this.logger.error(`Ödeme ${payment.id} sağlayıcıda başarılı görünüyor ama kayıtta başarısız. Elle inceleyin (iade ya da dönem uzatma).`);
      return { received: true };
    }
    await this.settle(event.accountId, payment.id, event.result, now, event.amountKurus);
    return { received: true };
  }

  /**
   * Sağlayıcının ödeme sayfasından dönüş (tarayıcı POST eder). Sonuç
   * sağlayıcıya sorularak doğrulanır; kullanıcı abonelik sayfasına sonucu
   * gösteren bir adresle yönlendirilir. `roof`: ödeme bir roofpos.com
   * adresinden başladı. Hedef iki sabit adresten biridir; istekten ad alınmaz.
   */
  async handleReturn(providerKey: string, body: unknown, now = new Date(), roof = false): Promise<string> {
    if (providerKey !== this.provider.key || !this.provider.completeReturn) throw new NotFoundException();
    const site = customerUrl(roof);
    const page = `${site}/panel/abonelik`;
    let outcome;
    try {
      outcome = await this.provider.completeReturn(body);
    } catch (e) {
      this.logger.error(`Ödeme dönüşü işlenemedi: ${(e as Error).message}`);
      return `${page}?odeme=hata`;
    }
    if (outcome === 'PENDING') return `${page}?odeme=bekliyor`;
    if (!outcome) return `${page}?odeme=hata`;
    const payment = await this.findEventPayment(outcome);
    if (!payment || !CHECKOUT_KINDS.includes(payment.kind as PaymentKindKey)) return `${page}?odeme=hata`;
    if (payment.kind === 'AI_CREDITS') {
      const aiPage = `${site}${AI_CREDITS_PAGE}`;
      if (outcome.result.ok && payment.status === 'FAILED') {
        this.logger.error(`Ödeme ${payment.id} sağlayıcıda başarılı görünüyor ama kayıtta başarısız. Elle inceleyin.`);
        return `${aiPage}&odeme=hata`;
      }
      const r = await this.settle(outcome.accountId, payment.id, outcome.result, now, outcome.amountKurus);
      if (!r.ok && r.pending) return `${aiPage}&odeme=bekliyor`;
      return `${aiPage}&odeme=${r.ok ? 'basarili' : 'basarisiz'}`;
    }
    const islem = payment.kind === 'CARD_UPDATE' ? '&islem=kart' : '';
    if (outcome.result.ok && payment.status === 'FAILED') {
      this.logger.error(`Ödeme ${payment.id} sağlayıcıda başarılı görünüyor ama kayıtta başarısız. Elle inceleyin.`);
      return `${page}?odeme=hata${islem}`;
    }
    const r = await this.settle(outcome.accountId, payment.id, outcome.result, now, outcome.amountKurus);
    if (!r.ok && r.pending) return `${page}?odeme=bekliyor${islem}`;
    return `${page}?odeme=${r.ok ? 'basarili' : 'basarisiz'}${islem}`;
  }

  /**
   * Yeni kart ekler ve kullanılan kart yapar; eski kart saklanır. Sağlayıcının ödeme sayfasında küçük bir
   * doğrulama tutarı çekilir, kart saklanır ve tutar hemen iade edilir.
   * Abonelik "ödeme alınamadı" durumundaysa yeni kartla yenileme hemen denenir.
   */
  async updateCard(access: Access, now = new Date()) {
    if (!this.provider.enabled || !this.provider.cancelCharge) {
      throw new ServiceUnavailableException('Kart değiştirme bu ödeme sisteminde henüz yok.');
    }
    const amount = this.provider.cardCheckKurus ?? 100;
    const prepared = await this.db.run(access, async (tx) => {
      await lockAccount(tx, access.accountId);
      const { subscription } = await this.requirePaid(tx, access.accountId, now);
      if (await pendingPayment(tx, now)) throw new ConflictException(PENDING_MESSAGE);
      const profile = await tx.billingProfile.findUnique({ where: { accountId: access.accountId } });
      if (!profile) throw new BadRequestException('Önce fatura bilgilerini doldurun.');
      const current = subscription.provider === this.provider.key && subscription.paymentMethodRef ? 1 : 0;
      if (current + (await tx.billingCard.count({ where: { accountId: access.accountId, provider: this.provider.key } })) >= MAX_CARDS) {
        throw new BadRequestException(tmsg('En fazla {n} kart saklanabilir. Önce kullanmadığınız bir kartı silin.', { n: MAX_CARDS }));
      }
      const id = randomUUID();
      await tx.payment.create({
        data: {
          id,
          accountId: access.accountId,
          kind: 'CARD_UPDATE',
          status: 'PENDING',
          provider: this.provider.key,
          providerRef: `pending:${id}`,
          period: subscription.period,
          branchCount: subscription.branchLimit,
          netKurus: amount,
          taxKurus: 0,
          totalKurus: amount,
          periodStart: now,
          periodEnd: now,
          createdById: access.userId,
        },
      });
      return { paymentId: id, buyer: toBuyer(profile), methodRef: subscription.provider === this.provider.key ? subscription.paymentMethodRef : null };
    });
    const res = await this.runCheckout(access.accountId, prepared.paymentId, {
      description: 'Kart doğrulama (tutar hemen iade edilir)',
      totalKurus: amount,
      buyer: prepared.buyer,
      paymentMethodRef: prepared.methodRef,
    }, now);
    return res.status === 'REDIRECT' ? res : { status: 'UPDATED' as const };
  }

  /** Saklanan bir kartı kullanılan kart yapar. Bekleyen yenileme varsa bu kartla hemen denenir. */
  async useCard(access: Access, id: string, now = new Date()) {
    await this.db.run(access, async (tx) => {
      await lockAccount(tx, access.accountId);
      await this.requirePaid(tx, access.accountId, now);
      const card = await this.cardOf(tx, access.accountId, id);
      if (card.expiresAt && card.expiresAt.getTime() <= now.getTime()) throw new BadRequestException('Bu kartın süresi dolmuş.');
      // Son seçim geçerlidir: açık kalan kart ekleme sayfası sonradan kartı değiştirip ondan çekim yapmasın.
      await tx.payment.updateMany({ where: { kind: 'CARD_UPDATE', status: 'PENDING' }, data: { failureReason: CARD_SUPERSEDED } });
      await this.keepCurrentCard(tx, access.accountId, card.provider, card.ref);
      await tx.subscription.update({
        where: { accountId: access.accountId },
        data: { provider: card.provider, paymentMethodRef: card.ref, paymentMethodLabel: card.label, paymentMethodExpiresAt: card.expiresAt },
      });
    });
    return { renewal: await this.renewWithNewCard(access.accountId, now) };
  }

  /** Kullanılmayan kartı siler. Kullanılan kart bu listede olmadığı için silinemez. */
  async removeCard(access: Access, id: string) {
    const ref = await this.db.run(access, async (tx) => {
      await lockAccount(tx, access.accountId);
      const card = await this.cardOf(tx, access.accountId, id);
      await tx.billingCard.delete({ where: { id: card.id } });
      return card.ref;
    });
    // Anahtar bizde kalmadı: sağlayıcı silemese de bu karttan artık çekim yapılamaz.
    const removed = await this.provider.deletePaymentMethod?.(ref).catch((e) => {
      this.logger.error(`Silinen kart sağlayıcıdan kaldırılamadı (${access.accountId}): ${(e as Error).message}`);
      return true;
    });
    if (removed === false) this.logger.error(`Silinen kart sağlayıcıdan kaldırılamadı (${access.accountId}).`);
  }

  private async cardOf(tx: Tx, accountId: string, id: string) {
    const card = await tx.billingCard.findFirst({ where: { id, accountId, provider: this.provider.key } });
    if (!card) throw new NotFoundException('Kart bulunamadı.');
    return card;
  }

  /** "Ödeme alınamadı" durumundaki aboneliği sahibin isteğiyle hemen yeniden dener. */
  async retryNow(access: Access, now = new Date()) {
    await this.db.run(access, async (tx) => {
      const { subscription } = await this.requirePaid(tx, access.accountId, now);
      if (subscription.status !== 'PAST_DUE') throw new ConflictException('Bekleyen bir yenileme ödemesi yok.');
      if (subscription.lastRenewalAttemptAt && now.getTime() - subscription.lastRenewalAttemptAt.getTime() < MANUAL_RETRY_MS) {
        throw new ConflictException('Ödeme az önce denendi. Bir dakika sonra tekrar deneyin.');
      }
    });
    const r = await this.renewAccount(access.accountId, now, { force: true });
    if (r === 'RENEWED') return { status: 'ACTIVE' as const };
    if (r === 'SKIPPED') throw new ConflictException('Yenileme şu anda denenemiyor.');
    const last = await this.db.run(access, (tx) =>
      tx.payment.findFirst({ where: { kind: 'RENEWAL' }, orderBy: { createdAt: 'desc' }, select: { failureReason: true } }),
    );
    throw paymentRequired(last?.failureReason ?? 'Ödeme alınamadı.', { code: 'PAYMENT_FAILED' });
  }

  /** A non-binding upper limit. Reprice under the account lock before charging.
   * Modules being removed remain active until renewal and cannot reduce today's charge. */
  async previewUpgrade(access: Access, selection: number | readonly string[], revision?: number, now = new Date()) {
    if (typeof selection === 'number') this.assertBranchRange(selection);
    return this.db.run(access, async tx => {
      const { subscription: s } = await this.requirePaid(tx, access.accountId, now);
      const tariff = await marketTariff(tx, this.pricing);
      assertCurrentTariff(tariff, revision);
      const current = storedModules(s.modules);
      const added = typeof selection === 'number' ? [] : this.assertModules(selection).filter(k => !current.includes(k));
      assertOnSale(tariff, added);
      const net = await upgradeWithFree(tx, access.accountId, tariff.pricing, {
        fromBranches: s.branchLimit, toBranches: typeof selection === 'number' ? Math.max(s.branchLimit, selection) : s.branchLimit,
        fromModules: current, toModules: [...current, ...added], period: s.period,
        periodStart: s.currentPeriodStart, periodEnd: s.currentPeriodEnd, now,
      });
      return { marketRevision: tariff.revision, subscriptionRevision: s.updatedAt.getTime(),
        maximumChargeKurus: net + vatOf(tariff.pricing, net) };
    });
  }

  /**
   * Şube sayısını değiştirir. Artırma hemen geçerli olur, dönemin kalanı
   * için fark kayıtlı ödeme yönteminden çekilir. Azaltma bir sonraki
   * yenilemede geçerli olur.
   */
  async changeBranches(access: Access, branches: number, now = new Date(), marketRevision?: number, consent: TariffRevision = {}) {
    this.assertBranchRange(branches);
    const prep = await this.db.run(access, async (tx) => {
      await lockAccount(tx, access.accountId);
      const { subscription } = await this.requirePaid(tx, access.accountId, now);
      assertConsent(consent, subscription);
      if (await pendingPayment(tx, now)) throw new ConflictException(PENDING_MESSAGE);
      const active = await countActiveBranches(tx);
      if (branches < active) {
        throw new BadRequestException(tmsg('Hesapta {active} etkin şube var. Azaltmadan önce fazla şubeleri arşivleyin.', { active }));
      }
      if (branches <= subscription.branchLimit) {
        quote((await purchaseTariff(tx, this.pricing)).pricing, branches, subscription.nextPeriod ?? subscription.period, renewalModules(subscription));
        const next = branches === subscription.branchLimit ? null : branches;
        await tx.subscription.update({ where: { accountId: access.accountId }, data: { nextBranchLimit: next } });
        return { done: true as const, scheduled: next !== null };
      }
      const current = storedModules(subscription.modules);
      const tariff = await purchaseTariff(tx, this.pricing);
      assertCurrentTariff(tariff, marketRevision);
      if (subscription.nextPeriod || subscription.nextModulesSet) {
        quote(tariff.pricing, branches, subscription.nextPeriod ?? subscription.period, renewalModules(subscription));
      }
      const net = await upgradeWithFree(tx, access.accountId, tariff.pricing, {
        fromBranches: subscription.branchLimit,
        toBranches: branches,
        fromModules: current,
        toModules: current,
        period: subscription.period,
        periodStart: subscription.currentPeriodStart,
        periodEnd: subscription.currentPeriodEnd,
        now,
      });
      assertConsent(consent, subscription, net + vatOf(tariff.pricing, net));
      if (net === 0) {
        await tx.subscription.update({ where: { accountId: access.accountId }, data: { branchLimit: branches, nextBranchLimit: null } });
        return { done: true as const, scheduled: false };
      }
      if (!subscription.paymentMethodRef || subscription.provider !== this.provider.key) throw new BadRequestException('Kayıtlı ödeme yöntemi yok.');
      const profile = await tx.billingProfile.findUnique({ where: { accountId: access.accountId } });
      if (!profile) throw new BadRequestException('Önce fatura bilgilerini doldurun.');
      const tax = vatOf(tariff.pricing, net);
      const id = randomUUID();
      await tx.payment.create({
        data: {
          id,
          accountId: access.accountId,
          kind: 'UPGRADE',
          methodLabel: subscription.paymentMethodLabel,
          status: 'PENDING',
          provider: this.provider.key,
          providerRef: `pending:${id}`,
          period: subscription.period,
          branchCount: branches,
          modules: current,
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
    await this.afterSuccess(access.accountId, prep.paymentId, { immediate: true });
    return { status: 'UPDATED' as const, chargedKurus: prep.total };
  }

  /**
   * Abonelikteki modülleri değiştirir. Eklenen modül hemen açılır ve
   * dönemin kalanı için farkı kayıtlı ödeme yönteminden çekilir. Çıkarılan
   * modül dönem sonuna kadar çalışır, bir sonraki yenilemede düşer.
   * Ekleme ve çıkarma birlikte istenirse önce ekleme yapılır, çıkarma
   * yenilemeye planlanır.
   */
  async changeModules(access: Access, moduleKeys: readonly string[], now = new Date(), marketRevision?: number, consent: TariffRevision = {}) {
    const target = this.assertModules(moduleKeys);
    const prep = await this.db.run(access, async (tx) => {
      await lockAccount(tx, access.accountId);
      const { subscription } = await this.requirePaid(tx, access.accountId, now);
      if (await pendingPayment(tx, now)) throw new ConflictException(PENDING_MESSAGE);
      assertConsent(consent, subscription);
      const current = storedModules(subscription.modules);
      const added = target.filter((m) => !current.includes(m));
      const removed = current.filter((m) => !target.includes(m));
      // Bu dönem geçerli liste: mevcut + eklenenler. Çıkarılanlar yenilemeye kalır.
      const nowModules = MODULES.map((m) => m.key).filter((k) => current.includes(k) || added.includes(k));
      const schedule = {
        nextModules: removed.length ? target : [],
        nextModulesSet: removed.length > 0,
      };
      if (!added.length) {
        const count = Math.max(subscription.nextBranchLimit ?? subscription.branchLimit, await countActiveBranches(tx), 1);
        quote((await purchaseTariff(tx, this.pricing)).pricing, count, subscription.nextPeriod ?? subscription.period, target);
        await tx.subscription.update({ where: { accountId: access.accountId }, data: schedule });
        return { done: true as const, scheduled: removed.length > 0, removed, added };
      }
      const tariff = await purchaseTariff(tx, this.pricing);
      assertCurrentTariff(tariff, marketRevision);
      assertOnSale(tariff, added);
      if (subscription.nextPeriod) {
        const nextBranches = Math.max(subscription.nextBranchLimit ?? subscription.branchLimit, await countActiveBranches(tx), 1);
        quote(tariff.pricing, nextBranches, subscription.nextPeriod, target);
      }
      const net = await upgradeWithFree(tx, access.accountId, tariff.pricing, {
        fromBranches: subscription.branchLimit,
        toBranches: subscription.branchLimit,
        fromModules: current,
        toModules: nowModules,
        period: subscription.period,
        periodStart: subscription.currentPeriodStart,
        periodEnd: subscription.currentPeriodEnd,
        now,
      });
      assertConsent(consent, subscription, net + vatOf(tariff.pricing, net));
      if (net === 0) {
        await tx.subscription.update({ where: { accountId: access.accountId }, data: { modules: nowModules, ...schedule } });
        await switchOnModules(tx, access.accountId, added, access.userId);
        return { done: true as const, scheduled: removed.length > 0, removed, added };
      }
      if (!subscription.paymentMethodRef || subscription.provider !== this.provider.key) throw new BadRequestException('Kayıtlı ödeme yöntemi yok.');
      const profile = await tx.billingProfile.findUnique({ where: { accountId: access.accountId } });
      if (!profile) throw new BadRequestException('Önce fatura bilgilerini doldurun.');
      const tax = vatOf(tariff.pricing, net);
      const id = randomUUID();
      await tx.payment.create({
        data: {
          id,
          accountId: access.accountId,
          kind: 'UPGRADE',
          methodLabel: subscription.paymentMethodLabel,
          status: 'PENDING',
          provider: this.provider.key,
          providerRef: `pending:${id}`,
          period: subscription.period,
          branchCount: subscription.branchLimit,
          modules: nowModules,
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
        nowModules,
        schedule,
        removed,
        added,
      };
    });
    if (prep.done) {
      return { status: prep.scheduled && !prep.added.length ? ('SCHEDULED' as const) : ('UPDATED' as const), added: prep.added, removedAtRenewal: prep.removed };
    }

    const result = await this.chargeSafely(prep.methodRef, {
      accountId: access.accountId,
      reference: prep.paymentId,
      description: `Modül ekleme: ${moduleNames(prep.added)}`,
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
      await tx.subscription.update({ where: { accountId: access.accountId }, data: { modules: prep.nowModules, ...prep.schedule } });
      await switchOnModules(tx, access.accountId, prep.added, access.userId);
      return true;
    });
    if (!ok) throw paymentRequired(result.ok ? '' : result.reason, { code: 'PAYMENT_FAILED' });
    await this.afterSuccess(access.accountId, prep.paymentId, { immediate: true });
    return { status: 'UPDATED' as const, chargedKurus: prep.total, added: prep.added, removedAtRenewal: prep.removed };
  }

  /** Dönem (aylık/yıllık) değişikliği bir sonraki yenilemede geçerli olur. */
  async changePeriod(access: Access, period: BillingPeriodKey, now = new Date()) {
    return this.db.run(access, async (tx) => {
      await lockAccount(tx, access.accountId);
      const { subscription } = await this.requirePaid(tx, access.accountId, now);
      if (await pendingPayment(tx, now)) throw new ConflictException(PENDING_MESSAGE);
      const nextPeriod = period === subscription.period ? null : period;
      const nextBranches = Math.max(subscription.nextBranchLimit ?? subscription.branchLimit, await countActiveBranches(tx), 1);
      quote((await purchaseTariff(tx, this.pricing)).pricing, nextBranches, nextPeriod ?? subscription.period, renewalModules(subscription));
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
      const count = Math.max(subscription.nextBranchLimit ?? subscription.branchLimit, await countActiveBranches(tx), 1);
      quote((await purchaseTariff(tx, this.pricing)).pricing, count, subscription.nextPeriod ?? subscription.period, renewalModules(subscription));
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
    const state = paidState(account, now);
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
      // No definitive refusal. Keep the pre-written PENDING row so retries
      // and renewal jobs cannot charge the same account a second time.
      this.logger.error(`Ödeme ${req.reference} sonucu belirsiz. Sağlayıcı kaydıyla uzlaştırın.`);
      throw new ServiceUnavailableException(PENDING_MESSAGE);
    }
  }

  /**
   * Bir hesabın aboneliğini, dönemi bitmişse yeniler. Zamanlayıcı çağırır.
   * Başarısız olursa abonelik "ödeme bekliyor" olur; ek süre bitene kadar
   * tekrar denenir, sonra hesap salt okunura düşer.
   */
  async renewAccount(accountId: string, now = new Date(), opts: { force?: boolean } = {}): Promise<'RENEWED' | 'FAILED' | 'SKIPPED'> {
    const retryGap = opts.force ? MANUAL_RETRY_MS : RENEWAL_RETRY_MS;
    const prep = await this.db.run({ accountId }, async (tx) => {
      await lockAccount(tx, accountId);
      const account = await tx.account.findUnique({ where: { id: accountId } });
      const sub = await tx.subscription.findUnique({ where: { accountId } });
      if (!account || !sub || account.deletionScheduledFor || sub.cancelAtPeriodEnd || account.status !== 'ACTIVE') return null;
      if (sub.currentPeriodEnd.getTime() > now.getTime()) return null;
      if (account.accessEndsAt && account.accessEndsAt.getTime() <= now.getTime()) return null;
      if (sub.lastRenewalAttemptAt && now.getTime() - sub.lastRenewalAttemptAt.getTime() < retryGap) return null;
      if (await pendingPayment(tx, now)) return null;
      await tx.subscription.update({ where: { accountId }, data: { lastRenewalAttemptAt: now } });
      const profile = await tx.billingProfile.findUnique({ where: { accountId } });
      const active = await countActiveBranches(tx);
      const branches = Math.max(sub.nextBranchLimit ?? sub.branchLimit, active, 1);
      const period = sub.nextPeriod ?? sub.period;
      const modules = renewalModules(sub);
      const { pricing } = await purchaseTariff(tx, this.pricing);
      const start = sub.currentPeriodEnd;
      const end = addPeriod(start, period);
      const q = await withFreeCredit(tx, accountId, pricing, quote(pricing, branches, period, modules), start, end);
      if (q.discountKurus > 0 && q.totalKurus === 0) {
        // Dönemin tamamı ücretsiz: ödeme kaydı ve çekim olmadan dönem ilerler.
        await tx.subscription.update({
          where: { accountId },
          data: {
            status: 'ACTIVE', period, branchLimit: branches, nextBranchLimit: null, nextPeriod: null, modules, nextModules: [], nextModulesSet: false,
            currentPeriodStart: start, currentPeriodEnd: end, lastRenewalAttemptAt: null,
          },
        });
        await tx.account.update({ where: { id: accountId }, data: { accessEndsAt: accessEndsAt(end, { graceDays: this.pricing.graceDays, canceled: false }) } });
        return 'FREE' as const;
      }
      const id = randomUUID();
      await tx.payment.create({
        data: {
          id,
          accountId,
          kind: 'RENEWAL',
          methodLabel: sub.provider === this.provider.key ? sub.paymentMethodLabel : null,
          status: 'PENDING',
          provider: this.provider.key,
          providerRef: `pending:${id}`,
          period,
          branchCount: branches,
          modules,
          discountKurus: q.discountKurus,
          netKurus: q.netKurus,
          taxKurus: q.taxKurus,
          totalKurus: q.totalKurus,
          periodStart: start,
          periodEnd: end,
        },
      });
      return { id, q, start, end, branches, period, modules, methodRef: sub.provider === this.provider.key ? sub.paymentMethodRef : null, profile, previousStatus: sub.status };
    });
    if (!prep) return 'SKIPPED';
    if (prep === 'FREE') return 'RENEWED';

    const result: ChargeResult =
      prep.methodRef && prep.profile
        ? await this.chargeSafely(prep.methodRef, {
            accountId,
            reference: prep.id,
            description: `Abonelik yenileme: ${prep.branches} şube, ${prep.period === 'MONTHLY' ? 'aylık' : 'yıllık'}${prep.modules.length ? ` + ${moduleNames(prep.modules)}` : ''}`,
            totalKurus: prep.q.totalKurus,
            currency: 'TRY',
            buyer: toBuyer(prep.profile),
          })
        : { ok: false, providerRef: `error:${prep.id}`, reason: 'Kayıtlı ödeme yöntemi ya da fatura bilgisi yok.' };

    const outcome = await this.db.run({ accountId }, async (tx) => {
      await lockAccount(tx, accountId);
      // Do not lose a cancellation made while the provider was processing.
      // If a charge already succeeded, credit exactly that period, with no grace.
      const latest = await tx.subscription.findUniqueOrThrow({ where: { accountId }, select: { cancelAtPeriodEnd: true } });
      if (!result.ok) {
        await tx.payment.update({ where: { id: prep.id }, data: { status: 'FAILED', providerRef: result.providerRef, failureReason: result.reason } });
        if (latest.cancelAtPeriodEnd) return 'FAILED' as const;
        await tx.subscription.update({ where: { accountId }, data: { status: 'PAST_DUE' } });
        if (prep.previousStatus !== 'PAST_DUE') {
          // İlk başarısız denemede bir kez haber verilir; tekrar denemeler sessizdir.
          const account = await tx.account.findUnique({ where: { id: accountId }, select: { accessEndsAt: true } });
          await this.notices.enqueue(
            tx,
            accountId,
            {
              kind: 'PAYMENT_FAILED',
              dedupeKey: `period:${prep.start.toISOString()}`,
              data: {
                reason: result.reason,
                totalKurus: prep.q.totalKurus,
                accessEndsAt: account?.accessEndsAt?.toISOString() ?? null,
                retryHours: RENEWAL_RETRY_MS / 3_600_000,
              },
            },
            { ignoreQuietHours: !!opts.force, now },
          );
        }
        return 'FAILED' as const;
      }
      await tx.payment.update({ where: { id: prep.id }, data: { status: 'SUCCEEDED', providerRef: result.providerRef } });
      await tx.subscription.update({
        where: { accountId },
        data: {
          status: latest.cancelAtPeriodEnd ? 'CANCELED' : 'ACTIVE',
          period: prep.period,
          branchLimit: prep.branches,
          nextBranchLimit: null,
          nextPeriod: null,
          modules: prep.modules,
          nextModules: [],
          nextModulesSet: false,
          currentPeriodStart: prep.start,
          currentPeriodEnd: prep.end,
          lastRenewalAttemptAt: null,
        },
      });
      await tx.account.update({
        where: { id: accountId },
        data: { accessEndsAt: accessEndsAt(prep.end, { graceDays: this.pricing.graceDays, canceled: latest.cancelAtPeriodEnd }) },
      });
      return 'RENEWED' as const;
    });
    if (outcome === 'RENEWED') await this.afterSuccess(accountId, prep.id, { immediate: !!opts.force });
    else await this.notices.sendPending(accountId, now).catch((e) => this.logger.error(`Ödeme e-postası gönderilemedi (${accountId}): ${(e as Error).message}`));
    return outcome;
  }

  /**
   * Kayıtlı karttan çekimi sonuçsuz kalmış ödemeyi (yenileme, yükseltme)
   * kesin sonuçla kapatır. Sonuç sağlayıcı sorgusundan ya da destek ekibinin
   * sağlayıcı panelinde yaptığı kontrolden gelir. `record` aynı işlemde
   * işlem kaydı yazmak içindir.
   */
  async settleSavedCharge(
    accountId: string,
    paymentId: string,
    result: ChargeResult,
    now = new Date(),
    opts: { actorUserId?: string; record?: (tx: Tx, payment: { kind: string; totalKurus: number; createdAt: Date }) => Promise<void> } = {},
  ): Promise<'SUCCEEDED' | 'FAILED'> {
    const { record } = opts;
    const outcome = await this.db.run({ accountId, ...(opts.actorUserId ? { userId: opts.actorUserId } : {}) }, async (tx) => {
      await lockAccount(tx, accountId);
      const p = await tx.payment.findUnique({ where: { id: paymentId } });
      if (!p || p.accountId !== accountId) throw new NotFoundException('Ödeme bulunamadı.');
      if (p.status !== 'PENDING') throw new ConflictException('Bu ödeme zaten sonuçlandı.');
      if ((p.kind !== 'RENEWAL' && p.kind !== 'UPGRADE') || p.providerRef !== `pending:${p.id}`) {
        throw new ConflictException('Bu ödeme ödeme sayfasında yapıldı. Sonucunu sağlayıcı bildirir.');
      }
      const sub = await tx.subscription.findUnique({ where: { accountId } });
      if (!sub) throw new ConflictException('Hesabın aboneliği yok.');
      if (!result.ok) {
        await tx.payment.update({ where: { id: p.id }, data: { status: 'FAILED', providerRef: result.providerRef, failureReason: result.reason } });
        if (p.kind === 'RENEWAL') {
          // Çekim yapılmadı: bir sonraki yenileme turu beklemeden yeniden dener.
          await tx.subscription.update({
            where: { accountId },
            data: { lastRenewalAttemptAt: null, ...(sub.cancelAtPeriodEnd ? {} : { status: 'PAST_DUE' as const }) },
          });
        }
        await record?.(tx, p);
        return 'FAILED' as const;
      }
      if (p.kind === 'RENEWAL' && sub.currentPeriodEnd.getTime() !== p.periodStart.getTime()) {
        throw new ConflictException('Abonelik dönemi bu ödemeden sonra değişti. Tutarı sağlayıcı panelinden iade edin ve ödemeyi çekilmedi olarak işaretleyin.');
      }
      try {
        await tx.payment.update({ where: { id: p.id }, data: { status: 'SUCCEEDED', providerRef: result.providerRef, failureReason: null } });
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('Bu sağlayıcı ödeme numarası başka bir ödemede kayıtlı.');
        throw e;
      }
      if (p.kind === 'RENEWAL') {
        await tx.subscription.update({
          where: { accountId },
          data: {
            status: sub.cancelAtPeriodEnd ? 'CANCELED' : 'ACTIVE',
            period: p.period,
            branchLimit: p.branchCount,
            nextBranchLimit: null,
            nextPeriod: null,
            modules: storedModules(p.modules),
            nextModules: [],
            nextModulesSet: false,
            currentPeriodStart: p.periodStart,
            currentPeriodEnd: p.periodEnd,
            lastRenewalAttemptAt: null,
          },
        });
        await tx.account.update({
          where: { id: accountId },
          data: { accessEndsAt: accessEndsAt(p.periodEnd, { graceDays: this.pricing.graceDays, canceled: sub.cancelAtPeriodEnd }) },
        });
      } else {
        // Yükseltme: ödenen şube sayısı ve modüller açılır. O sırada istenen
        // modül çıkarma planı kayıtta tutulmadığı için uygulanmaz.
        const current = storedModules(sub.modules);
        const added = storedModules(p.modules).filter((m) => !current.includes(m));
        await tx.subscription.update({
          where: { accountId },
          data: {
            ...(p.branchCount > sub.branchLimit ? { branchLimit: p.branchCount, nextBranchLimit: null } : {}),
            ...(added.length ? { modules: MODULES.map((m) => m.key).filter((k) => current.includes(k) || added.includes(k)) } : {}),
          },
        });
        if (added.length) await switchOnModules(tx, accountId, added, p.createdById);
      }
      await record?.(tx, p);
      return 'SUCCEEDED' as const;
    });
    if (outcome === 'SUCCEEDED') await this.afterSuccess(accountId, paymentId, { immediate: false });
    else await this.notices.sendPending(accountId, now).catch((e) => this.logger.error(`Ödeme e-postası gönderilemedi (${accountId}): ${(e as Error).message}`));
    return outcome;
  }

  /**
   * Sonuçsuz kalan kayıtlı kart çekimlerini sağlayıcıya sorar. Kesin sonuç
   * gelen ödeme kapatılır; sonuç bilinmiyorsa kayıt beklemede kalır ve destek
   * ekibi elle sonuçlandırır. Yeni çekim başlatmaz.
   */
  async reconcileStuckPayments(now = new Date()) {
    const results: Record<string, 'SUCCEEDED' | 'FAILED' | 'UNKNOWN' | 'ERROR'> = {};
    if (!this.provider.lookupCharge) return results;
    const rows = await this.db.run({}, (tx) =>
      tx.$queryRaw<{ account_id: string; id: string }[]>(
        Prisma.sql`SELECT account_id, id FROM billing_stuck_payments(${new Date(now.getTime() - STUCK_AFTER_MS).toISOString()}::timestamp)`,
      ),
    );
    for (const { account_id: accountId, id } of rows) {
      try {
        const p = await this.db.run({ accountId }, (tx) => tx.payment.findUnique({ where: { id }, select: { status: true, provider: true, totalKurus: true } }));
        if (!p || p.status !== 'PENDING' || p.provider !== this.provider.key) continue;
        const result = await this.provider.lookupCharge({ accountId, reference: id, totalKurus: p.totalKurus, currency: 'TRY' });
        results[id] = result === 'UNKNOWN' ? 'UNKNOWN' : await this.settleSavedCharge(accountId, id, result, now);
        if (result !== 'UNKNOWN') this.logger.log(`Bekleyen ödeme ${id} sağlayıcı sonucuyla kapatıldı: ${results[id]}.`);
      } catch (e) {
        this.logger.error(`Bekleyen ödeme ${id} uzlaştırılamadı: ${(e as Error).message}`);
        results[id] = 'ERROR';
      }
    }
    return results;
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

const PENDING_MESSAGE = tmsg('Tamamlanmamış bir ödeme var. Tekrar ödeme yapmayın. Sonuç görünmüyorsa destekle iletişime geçin.');

/** Call inside the account lock. A card-verification page can be abandoned.
 * Unresolved subscription charges must never be duplicated based on age. */
function pendingPayment(tx: Tx, now: Date) {
  return tx.payment.findFirst({
    where: { status: 'PENDING', OR: [
      { kind: { notIn: ['CARD_UPDATE', 'AI_CREDITS'] } },
      { kind: 'CARD_UPDATE', createdAt: { gt: new Date(now.getTime() - CARD_PAGE_MS) }, OR: [{ failureReason: null }, { failureReason: { not: CARD_SUPERSEDED } }] },
    ] },
    select: { id: true, kind: true, createdAt: true, provider: true, providerRef: true, totalKurus: true },
    orderBy: { createdAt: 'asc' },
  });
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
