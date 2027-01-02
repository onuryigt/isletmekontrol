import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService, Tx } from '../db/prisma.service';
import { appUrl, MAIL_SENDER, MailSender } from '../mail/mail';
import { getModule } from '../modules/modules';
import {
  accessEndedMail,
  cardExpiringMail,
  paymentFailedMail,
  receiptMail,
  ReceiptInvoice,
  trialEndingMail,
} from '../mail/billing-templates';
import { RenderedMail } from '../mail/templates';
import { NotificationsService } from '../notifications/notifications.service';
import { personalWindow, quietDecision } from '../notifications/quiet';
import { BILLING_PRICING } from './branch-limit';
import { InvoiceService } from './invoice.service';
import {
  AccessEndedData,
  BillingNoticeKindKey,
  CardExpiringData,
  IN_APP_KIND,
  inAppText,
  NoticeSpec,
  PaymentFailedData,
  ReceiptData,
  scheduledNotices,
  TrialEndingData,
} from './notices';
import { PAYMENT_PROVIDER, PaymentProvider } from './payment-provider';
import { PricingConfig } from './pricing';
import { type Lang } from '../i18n/dictionary';
import { accountLanguage, recipientLanguages } from '../i18n/language';

/** Gönderilemeyen e-posta bu kadar sonra tekrar denenir. */
const RETRY_MS = 30 * 60_000;
/** Bu kadar denemeden sonra vazgeçilir (günlükte kalır). */
export const NOTICE_MAX_ATTEMPTS = 5;
/** Bir turda bir hesap için en fazla bu kadar e-posta işlenir. */
const BATCH = 20;
export const BILLING_PAGE_LINK = '/panel/abonelik';

interface Recipient {
  email: string;
  name: string;
  /** Alıcının dili: sahip için üyelikte seçtiği, fatura adresi için hesabın varsayılanı. */
  lang: Lang;
}

/**
 * Abonelik e-postaları. Her e-posta önce `billing_notices` tablosuna
 * yazılır (hesap + tür + tekil anahtar başına bir kez), sonra gönderilir.
 * Böylece zamanlayıcı her saat çalışsa da, iki sunucu aynı anda çalışsa
 * da aynı e-posta iki kez gitmez; gönderilemeyen e-posta tekrar denenir.
 *
 * Alıcılar: hesap sahiplerinin doğrulanmış e-postaları ve fatura
 * bilgisindeki e-posta (aynı adres bir kez). Bunlar işlem e-postasıdır;
 * bildirim ayarlarından kapatılamaz. Zamanlanmış olanlar (deneme bitiyor,
 * kart süresi) sahibin sessiz saatlerinde bekletilir; kişinin o an yaptığı
 * işlemin makbuzu hemen gider.
 */
@Injectable()
export class BillingNoticeService {
  private readonly logger = new Logger('BillingNotice');
  /** Şimdiki an; testler değiştirir. */
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
    @Inject(PAYMENT_PROVIDER) private readonly payments: PaymentProvider,
    @Inject(BILLING_PRICING) private readonly pricing: PricingConfig,
    private readonly notifications: NotificationsService,
    private readonly invoices: InvoiceService,
  ) {}

  /**
   * Bildirimi kuyruğa yazar. Aynı anahtarla daha önce yazılmışsa bir şey
   * yapmaz ve false döner. Yeni yazıldıysa sahiplere zil bildirimi de
   * düşer (makbuz hariç).
   */
  async enqueue(tx: Tx, accountId: string, spec: NoticeSpec, opts: { ignoreQuietHours?: boolean; now?: Date } = {}): Promise<boolean> {
    const now = opts.now ?? this.now();
    const r = await tx.billingNotice.createMany({
      data: [
        {
          accountId,
          kind: spec.kind,
          dedupeKey: spec.dedupeKey,
          data: spec.data as unknown as Prisma.InputJsonValue,
          ignoreQuietHours: !!opts.ignoreQuietHours,
          releaseAt: now,
          createdAt: now,
        },
      ],
      skipDuplicates: true,
    });
    if (r.count === 0) return false;
    const kind = IN_APP_KIND[spec.kind];
    if (kind && inAppText(spec)) {
      const owners = await tx.membership.findMany({ where: { status: 'ACTIVE', role: { isOwner: true } }, select: { id: true } });
      await this.notifications.notifyLocalized(tx, accountId, {
        kind,
        title: (lang) => inAppText(spec, lang)!.title,
        body: (lang) => inAppText(spec, lang)!.body,
        link: BILLING_PAGE_LINK,
        entityType: 'ACCOUNT',
        entityId: accountId,
        recipients: owners.map((o) => o.id),
      });
    }
    return true;
  }

  /** Başarılı ödemenin makbuzu: fatura denendikten sonra çağrılır, numarası e-postaya girer. */
  async receipt(accountId: string, paymentId: string, opts: { immediate: boolean }) {
    try {
      const now = this.now();
      const data: ReceiptData = { paymentId };
      await this.db.run({ accountId }, (tx) =>
        this.enqueue(tx, accountId, { kind: 'RECEIPT', dedupeKey: paymentId, data }, { ignoreQuietHours: opts.immediate, now }),
      );
      await this.sendPending(accountId, now);
    } catch (e) {
      this.logger.error(`Makbuz e-postası hazırlanamadı: ödeme ${paymentId} (${(e as Error).message}).`);
    }
  }

  /** Zamana bağlı bildirimleri (deneme bitiyor, salt okunur oldu, kart süresi) kuyruğa yazar. */
  async scan(accountId: string, now = this.now()): Promise<number> {
    return this.db.run({ accountId }, async (tx) => {
      const account = await tx.account.findUnique({ where: { id: accountId } });
      if (!account) return 0;
      const subscription = await tx.subscription.findUnique({ where: { accountId } });
      let added = 0;
      for (const spec of scheduledNotices(account, subscription, now)) {
        if (await this.enqueue(tx, accountId, spec, { now })) added++;
      }
      return added;
    });
  }

  /**
   * Zamanı gelen bildirimleri gönderir. Önce satır "gönderildi" diye
   * işaretlenir (iki sunucu aynı satırı göndermesin); gönderim tamamen
   * başarısız olursa işaret geri alınıp 30 dakika sonra tekrar denenir.
   */
  async sendPending(accountId: string, now = this.now()) {
    const result = { sent: 0, deferred: 0, failed: 0 };
    const ctx = await this.db.run({ accountId }, async (tx) => {
      const owners = await tx.membership.findMany({
        where: { status: 'ACTIVE', role: { isOwner: true } },
        select: { userId: true, user: { select: { fullName: true, email: true, emailVerifiedAt: true } }, notificationPref: true },
      });
      return {
        due: await tx.billingNotice.findMany({
          where: { sentAt: null, releaseAt: { lte: now } },
          orderBy: { createdAt: 'asc' },
          take: BATCH,
        }),
        account: await tx.account.findUnique({ where: { id: accountId }, select: { name: true } }),
        owners,
        profile: await tx.billingProfile.findUnique({ where: { accountId }, select: { name: true, email: true } }),
        ownerLangs: await recipientLanguages(tx, accountId, owners.map((o) => o.userId)),
        accountLang: await accountLanguage(tx, accountId),
      };
    });
    if (!ctx.due.length || !ctx.account) return result;

    const recipients = new Map<string, Recipient>();
    for (const o of ctx.owners) {
      if (o.user.emailVerifiedAt && o.user.email) recipients.set(o.user.email.toLowerCase(), { email: o.user.email, name: o.user.fullName, lang: ctx.ownerLangs.get(o.userId) ?? 'tr' });
    }
    if (ctx.profile?.email && !recipients.has(ctx.profile.email.toLowerCase())) {
      recipients.set(ctx.profile.email.toLowerCase(), { email: ctx.profile.email, name: ctx.profile.name, lang: ctx.accountLang });
    }
    const quiet = quietDecision(
      now,
      ctx.owners.map((o) => personalWindow(o.notificationPref)),
    );

    for (const n of ctx.due) {
      if (!n.ignoreQuietHours && quiet.quiet) {
        await this.db.run({ accountId }, (tx) =>
          tx.billingNotice.updateMany({ where: { id: n.id, sentAt: null }, data: { releaseAt: quiet.releaseAt } }),
        );
        result.deferred++;
        continue;
      }
      const claimed = await this.db.run({ accountId }, (tx) =>
        tx.billingNotice.updateMany({ where: { id: n.id, sentAt: null }, data: { sentAt: now, attempts: { increment: 1 } } }),
      );
      if (claimed.count === 0) continue;

      let render: ((r: Recipient) => RenderedMail) | null;
      try {
        render = await this.renderer(accountId, ctx.account.name, n.kind as BillingNoticeKindKey, n.data as unknown);
      } catch (e) {
        render = null;
        this.logger.error(`Abonelik e-postası hazırlanamadı (${n.kind}, ${n.id}): ${(e as Error).message}`);
      }
      if (!render) {
        await this.db.run({ accountId }, (tx) => tx.billingNotice.update({ where: { id: n.id }, data: { recipientCount: 0, lastError: 'İçerik hazırlanamadı.' } }));
        continue;
      }

      let delivered = 0;
      let lastError: string | null = null;
      for (const r of recipients.values()) {
        try {
          const m = render(r);
          await this.mail.send({ to: r.email, subject: m.subject, text: m.text, html: m.html });
          delivered++;
        } catch (e) {
          lastError = (e as Error).message.slice(0, 500);
        }
      }
      if (delivered > 0 || recipients.size === 0) {
        await this.db.run({ accountId }, (tx) =>
          tx.billingNotice.update({ where: { id: n.id }, data: { recipientCount: delivered, lastError } }),
        );
        result.sent++;
        continue;
      }
      result.failed++;
      const giveUp = n.attempts + 1 >= NOTICE_MAX_ATTEMPTS;
      if (giveUp) this.logger.error(`Abonelik e-postası ${NOTICE_MAX_ATTEMPTS} denemede gönderilemedi, vazgeçildi (${n.kind}, ${n.id}): ${lastError}`);
      await this.db.run({ accountId }, (tx) =>
        tx.billingNotice.update({
          where: { id: n.id },
          data: giveUp
            ? { recipientCount: 0, lastError }
            : { sentAt: null, lastError, releaseAt: new Date(now.getTime() + RETRY_MS) },
        }),
      );
    }
    return result;
  }

  /** Zamanlayıcı turu: zamanı gelen bildirimler, fatura tekrar denemeleri, gönderim. */
  async runAll(now = this.now()) {
    const rows = await this.db.run({}, (tx) =>
      tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT billing_job_account_ids AS id FROM billing_job_account_ids(${now.toISOString()}::timestamp)`,
      ),
    );
    const total = { accounts: rows.length, queued: 0, sent: 0, deferred: 0, failed: 0, invoices: 0 };
    for (const { id } of rows) {
      try {
        total.queued += await this.scan(id, now);
        total.invoices += (await this.invoices.retryDue(id, now)).issued;
        const r = await this.sendPending(id, now);
        total.sent += r.sent;
        total.deferred += r.deferred;
        total.failed += r.failed;
      } catch (e) {
        this.logger.error(`Abonelik işleri çalışmadı (${id}): ${(e as Error).message}`);
      }
    }
    return total;
  }

  /** Bildirim türüne göre kişiye özel e-postayı üreten işlev. */
  private async renderer(
    accountId: string,
    accountName: string,
    kind: BillingNoticeKindKey,
    data: unknown,
  ): Promise<((r: Recipient) => RenderedMail) | null> {
    const link = `${appUrl()}${BILLING_PAGE_LINK}`;
    switch (kind) {
      case 'RECEIPT': {
        const { paymentId } = data as ReceiptData;
        const rows = await this.db.run({ accountId }, async (tx) => ({
          payment: await tx.payment.findUnique({ where: { id: paymentId }, include: { invoice: true } }),
          subscription: await tx.subscription.findUnique({ where: { accountId }, select: { paymentMethodLabel: true } }),
        }));
        const p = rows.payment;
        if (!p || p.status !== 'SUCCEEDED') return null;
        const inv = p.invoice;
        const invoice: ReceiptInvoice =
          inv?.status === 'ISSUED' && inv.number && inv.documentType
            ? { status: 'ISSUED', number: inv.number, documentType: inv.documentType }
            : inv?.status === 'MANUAL'
              ? { status: 'MANUAL' }
              : { status: 'PENDING' };
        const vatPercent = p.netKurus > 0 ? Math.round((p.taxKurus / p.netKurus) * 100) : this.pricing.vatPercent;
        return (r) =>
          receiptMail({
            name: r.name,
            accountName,
            description: inv?.description ?? paymentDescription(p),
            periodStart: p.periodStart,
            periodEnd: p.periodEnd,
            netKurus: p.netKurus,
            taxKurus: p.taxKurus,
            totalKurus: p.totalKurus,
            vatPercent,
            paidAt: p.updatedAt,
            // Kart sonradan değişmiş olabilir: çekilen kart ödemede yazılıdır, eski ödemelerde boştur.
            methodLabel: p.methodLabel ?? rows.subscription?.paymentMethodLabel ?? null,
            invoice,
            testMode: p.provider === this.payments.key ? this.payments.testMode : p.provider === 'fake',
            link,
          }, r.lang);
      }
      case 'PAYMENT_FAILED': {
        const d = data as PaymentFailedData;
        return (r) =>
          paymentFailedMail({
            name: r.name,
            accountName,
            reason: d.reason,
            totalKurus: d.totalKurus,
            accessEndsAt: d.accessEndsAt ? new Date(d.accessEndsAt) : null,
            retryHours: d.retryHours,
            link,
          }, r.lang);
      }
      case 'TRIAL_ENDING': {
        const d = data as TrialEndingData;
        return (r) => trialEndingMail({ name: r.name, accountName, trialEndsAt: new Date(d.trialEndsAt), daysLeft: d.daysLeft, link }, r.lang);
      }
      case 'ACCESS_ENDED': {
        const d = data as AccessEndedData;
        return (r) => accessEndedMail({ name: r.name, accountName, reason: d.reason, link }, r.lang);
      }
      case 'CARD_EXPIRING': {
        const d = data as CardExpiringData;
        return (r) => cardExpiringMail({ name: r.name, accountName, label: d.label, expiresAt: new Date(d.expiresAt), link, final: d.final }, r.lang);
      }
      default:
        return null;
    }
  }
}

/** Ödeme kaydından makbuz/fatura açıklaması. */
export function paymentDescription(p: { kind: string; branchCount: number; period: string; modules?: string[]; aiCredits?: number | null }): string {
  if (p.kind === 'AI_CREDITS') return `Yapay zekâ kredisi: ${(p.aiCredits ?? 0).toLocaleString('tr-TR')} kredi`;
  const mods = (p.modules ?? []).map((k) => getModule(k)?.label ?? k);
  const withModules = mods.length ? ` + ${mods.join(', ')}` : '';
  if (p.kind === 'UPGRADE') return `Abonelik farkı (${p.branchCount} şube${withModules})`;
  return `Abonelik ${p.kind === 'RENEWAL' ? 'yenileme' : 'başlangıç'}: ${p.branchCount} şube, ${p.period === 'MONTHLY' ? 'aylık' : 'yıllık'}${withModules}`;
}
