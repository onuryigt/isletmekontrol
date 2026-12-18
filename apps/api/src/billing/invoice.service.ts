import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { PrismaService } from '../db/prisma.service';
import { BILLING_PRICING } from './branch-limit';
import { billingDefaults, openSeller } from './market-billing';
import { openConnectionSecret, sealConnectionSecret } from '../pos-hub/secret';
import { buildInvoiceDraft, InvoiceDataError } from './invoice-draft';
import { InvoiceIssuer, PaidInvoice } from './invoice-issuer';
import { INVOICE_PROVIDER, INVOICE_SELLER, InvoiceProvider, InvoiceProviderError, InvoiceSeller } from './invoice-provider';
import { PricingConfig } from './pricing';

/** Tekrar denemeler arası bekleme (deneme sayısına göre). */
const BACKOFF_MS = [15, 60, 4 * 60, 12 * 60, 24 * 60, 24 * 60, 24 * 60].map((m) => m * 60_000);
export const INVOICE_MAX_ATTEMPTS = BACKOFF_MS.length + 1;
/** Bir deneme sürerken başka sunucu aynı faturayı denemesin diye ayrılan süre. */
const LEASE_MS = 10 * 60_000;

type Buyer = NonNullable<PaidInvoice['buyer']>;

/**
 * Fatura kaydı ve kesimi. Her başarılı ödeme için bir kayıt açılır
 * (ödeme başına tekil). Entegratör bağlıysa hemen kesilmeye çalışılır;
 * geçici hatada (ağ, bakım) artan aralıklarla tekrar denenir, veri
 * hatasında (eksik vergi numarası gibi) durur ve günlüğe "elle bakın" yazar.
 * Kesim anındaki alıcı bilgisi kayda yazılır: fatura bilgisi sonradan
 * değişse de tekrar deneme aynı bilgiyle kesilir.
 */
@Injectable()
export class InvoiceService implements InvoiceIssuer {
  readonly key: string;
  private readonly logger = new Logger('Invoice');

  constructor(
    private readonly db: PrismaService,
    @Inject(INVOICE_PROVIDER) private readonly provider: InvoiceProvider,
    @Inject(INVOICE_SELLER) private readonly seller: InvoiceSeller,
    @Inject(BILLING_PRICING) private readonly pricing: PricingConfig,
  ) {
    this.key = provider.key;
  }

  /** Fatura kancası: ödeme başarıyla alındı. Hata fırlatmaz (ödemeyi etkilemez). */
  async issue(paid: PaidInvoice, now = new Date()): Promise<void> {
    try {
      const row = await this.ensureRecord(paid, now);
      if (row.status === 'MANUAL') {
        this.logger.warn(
          `Fatura elle kesilmeli: ödeme ${paid.paymentId}, ${(paid.totalKurus / 100).toFixed(2)} ${paid.currency} (KDV ${(paid.taxKurus / 100).toFixed(2)}). Entegratör bağlı değil.`,
        );
        return;
      }
      if (row.status !== 'ISSUED') await this.attempt(paid.accountId, row.id, now);
    } catch (e) {
      this.logger.error(`Fatura kaydı açılamadı: ödeme ${paid.paymentId} (${(e as Error).message}).`);
    }
  }

  private async ensureRecord(paid: PaidInvoice, now: Date) {
    const run = () =>
      this.db.run({ accountId: paid.accountId }, async (tx) => {
        const existing = await tx.invoice.findUnique({ where: { paymentId: paid.paymentId } });
        if (existing) return existing;
        const { sellerSealed } = await billingDefaults(tx);
        const seller = sellerSealed ? openSeller(sellerSealed) : this.seller;
        return tx.invoice.create({
          data: {
            accountId: paid.accountId,
            paymentId: paid.paymentId,
            status: this.provider.enabled ? 'PENDING' : 'MANUAL',
            provider: this.provider.key,
            ettn: randomUUID(),
            description: paid.description,
            netKurus: paid.netKurus,
            taxKurus: paid.taxKurus,
            totalKurus: paid.totalKurus,
            currency: paid.currency,
            buyer: paid.buyer ?? Prisma.JsonNull,
            sellerSealed: sealConnectionSecret('invoice:seller:' + paid.paymentId, seller),
            nextAttemptAt: this.provider.enabled ? now : null,
          },
        });
      });
    try {
      return await run();
    } catch (e) {
      // Aynı ödeme için eşzamanlı ikinci çağrı: kaydı açan diğeri.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return run();
      throw e;
    }
  }

  /** Zamanı gelen faturaları tekrar dener (zamanlayıcı çağırır). */
  async retryDue(accountId: string, now = new Date()) {
    const due = await this.db.run({ accountId }, (tx) =>
      tx.invoice.findMany({
        where: { status: { in: ['PENDING', 'FAILED'] }, nextAttemptAt: { lte: now } },
        select: { id: true },
        orderBy: { createdAt: 'asc' },
        take: 20,
      }),
    );
    let issued = 0;
    for (const { id } of due) if (await this.attempt(accountId, id, now)) issued++;
    return { due: due.length, issued };
  }

  /** Entegratör bağlı mı (destek paneli "yeniden dene" düğmesi için). */
  get providerEnabled(): boolean {
    return this.provider.enabled;
  }

  /**
   * Destek ekibinin elle tetiklediği yeni deneme: deneme sayacı sıfırlanır ve
   * fatura hemen kesilmeye çalışılır. Entegratör bağlı değilse yapılamaz
   * (fatura elle kesilip panelden "kesildi" olarak işaretlenir).
   * Sonuç: 'issued' kesildi, 'failed' yine kesilemedi, 'busy' şu an başka bir
   * deneme sürüyor, 'not_retryable' fatura zaten kesilmiş.
   */
  async retryNow(accountId: string, invoiceId: string, now = new Date()): Promise<'issued' | 'failed' | 'busy' | 'not_retryable'> {
    const reset = await this.db.run({ accountId }, async (tx) => {
      const row = await tx.invoice.findUnique({ where: { id: invoiceId }, select: { status: true, nextAttemptAt: true } });
      if (!row || row.status === 'ISSUED') return 'not_retryable' as const;
      // Kiralanmış (şu an denenen) fatura: dokunma.
      if (row.status === 'PENDING' && row.nextAttemptAt && row.nextAttemptAt.getTime() > now.getTime()) return 'busy' as const;
      await tx.invoice.update({
        where: { id: invoiceId },
        data: { status: 'FAILED', attempts: 0, nextAttemptAt: now, provider: this.provider.key },
      });
      return 'ok' as const;
    });
    if (reset !== 'ok') return reset;
    return (await this.attempt(accountId, invoiceId, now)) ? 'issued' : 'failed';
  }

  /** Bir faturayı keser. Kesildiyse true. */
  private async attempt(accountId: string, invoiceId: string, now: Date): Promise<boolean> {
    // Kiralama: aynı anda başka bir sunucu aynı faturayı denemesin.
    const claimed = await this.db.run({ accountId }, async (tx) => {
      const r = await tx.invoice.updateMany({
        where: { id: invoiceId, status: { in: ['PENDING', 'FAILED'] }, nextAttemptAt: { lte: now } },
        data: { nextAttemptAt: new Date(now.getTime() + LEASE_MS), attempts: { increment: 1 } },
      });
      if (r.count === 0) return null;
      return tx.invoice.findUnique({ where: { id: invoiceId }, include: { payment: true } });
    });
    if (!claimed) return false;
    const p = claimed.payment;
    const buyer = (claimed.buyer ?? null) as Buyer | null;
    const paid: PaidInvoice = {
      accountId,
      paymentId: p.id,
      kind: p.kind as PaidInvoice['kind'],
      description: claimed.description,
      netKurus: claimed.netKurus,
      taxKurus: claimed.taxKurus,
      totalKurus: claimed.totalKurus,
      currency: claimed.currency,
      periodStart: p.periodStart,
      periodEnd: p.periodEnd,
      paidAt: p.updatedAt,
      paymentProvider: p.provider,
      providerRef: p.providerRef,
      buyer,
    };
    try {
      if (!buyer) throw new InvoiceDataError('Fatura bilgisi yok.');
      const taxpayer = await this.provider.checkTaxpayer(buyer.taxId.trim());
      const seller = claimed.sellerSealed
        ? openConnectionSecret<InvoiceSeller>('invoice:seller:' + p.id, claimed.sellerSealed)
        : this.seller;
      const draft = buildInvoiceDraft(paid, { ettn: claimed.ettn, seller, taxpayer, vatPercent: this.pricing.vatPercent, now });
      const issued = await this.provider.issue(draft);
      await this.db.run({ accountId }, (tx) =>
        tx.invoice.update({
          where: { id: invoiceId },
          data: {
            status: 'ISSUED',
            number: issued.number,
            documentType: issued.documentType,
            issuedAt: issued.issuedAt,
            nextAttemptAt: null,
            lastError: null,
          },
        }),
      );
      this.logger.log(`Fatura kesildi: ${issued.number} (ödeme ${p.id}).`);
      return true;
    } catch (e) {
      const retryable = e instanceof InvoiceProviderError ? e.retryable : !(e instanceof InvoiceDataError);
      const attempts = claimed.attempts;
      const wait = retryable && attempts < INVOICE_MAX_ATTEMPTS ? BACKOFF_MS[Math.min(attempts - 1, BACKOFF_MS.length - 1)] : null;
      const message = (e as Error).message.slice(0, 300);
      await this.db.run({ accountId }, (tx) =>
        tx.invoice.update({
          where: { id: invoiceId },
          data: { status: 'FAILED', lastError: message, nextAttemptAt: wait === null ? null : new Date(now.getTime() + wait) },
        }),
      );
      if (wait === null) {
        this.logger.error(`Fatura kesilemedi, elle bakın: ödeme ${p.id}, ${attempts}. deneme (${message}).`);
      } else {
        this.logger.warn(`Fatura kesilemedi, tekrar denenecek: ödeme ${p.id}, ${attempts}. deneme (${message}).`);
      }
      return false;
    }
  }
}
