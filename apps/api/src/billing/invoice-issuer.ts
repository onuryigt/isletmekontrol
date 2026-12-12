/**
 * Fatura kesme kancası. Ödeme başarıyla alındığında (ilk ödeme, yenileme,
 * şube artırma) çağrılır; kart doğrulama tutarı (iade edilir) için çağrılmaz.
 *
 * E-fatura / e-arşiv entegratörü henüz seçilmedi. Seçilince bu arayüzü
 * uygulayan bir sınıf yazılıp `invoiceIssuerFromEnv` içine bağlanır. O zamana
 * kadar `log` sürücüsü yalnızca "fatura kesilmeli" diye günlüğe yazar
 * (kişisel veri yazmaz: ödeme kimliği ve tutar).
 */
import { Logger } from '@nestjs/common';

export const INVOICE_ISSUER = Symbol('INVOICE_ISSUER');

export interface PaidInvoice {
  accountId: string;
  paymentId: string;
  kind: 'NEW' | 'RENEWAL' | 'UPGRADE';
  description: string;
  netKurus: number;
  taxKurus: number;
  totalKurus: number;
  currency: string;
  periodStart: Date;
  periodEnd: Date;
  paidAt: Date;
  /** Sağlayıcının işlem numarası. */
  providerRef: string;
  buyer: {
    partyType: 'INDIVIDUAL' | 'CORPORATE';
    name: string;
    taxId: string;
    taxOffice: string | null;
    address: string;
    district: string | null;
    city: string;
    postalCode: string | null;
    email: string;
  } | null;
}

export interface InvoiceIssuer {
  readonly key: string;
  issue(invoice: PaidInvoice): Promise<void>;
}

/** Entegratör yok: fatura elle kesilmeli diye günlüğe yazar. */
export class LogInvoiceIssuer implements InvoiceIssuer {
  readonly key = 'log';
  readonly issued: PaidInvoice[] = [];
  private readonly logger = new Logger('Invoice');

  async issue(invoice: PaidInvoice) {
    this.issued.push(invoice);
    this.logger.log(
      `Fatura kesilmeli: ödeme ${invoice.paymentId}, ${(invoice.totalKurus / 100).toFixed(2)} ${invoice.currency} (KDV ${(invoice.taxKurus / 100).toFixed(2)}). E-fatura entegratörü bağlı değil.`,
    );
    // Bellekte sınırsız büyümesin (yalnızca testte okunur).
    if (this.issued.length > 100) this.issued.shift();
  }
}

export function invoiceIssuerFromEnv(env: NodeJS.ProcessEnv = process.env): InvoiceIssuer {
  const driver = env.INVOICE_DRIVER ?? 'log';
  if (driver === 'log') return new LogInvoiceIssuer();
  throw new Error(`Bilinmeyen INVOICE_DRIVER: ${driver} (şimdilik yalnızca log).`);
}
