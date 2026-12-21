/**
 * Fatura kesme kancası. Ödeme başarıyla alındığında (ilk ödeme, yenileme,
 * şube artırma) çağrılır; kart doğrulama tutarı (iade edilir) için çağrılmaz.
 *
 * Uygulaması `InvoiceService`: ödeme başına bir fatura kaydı açar ve
 * entegratöre (`INVOICE_DRIVER`, bkz. invoice-provider.ts) gönderir.
 * Entegratör bağlı değilse kayıt "elle kesilmeli" olarak kalır.
 */
export const INVOICE_ISSUER = Symbol('INVOICE_ISSUER');

export interface PaidInvoice {
  accountId: string;
  paymentId: string;
  kind: 'NEW' | 'RENEWAL' | 'UPGRADE' | 'AI_CREDITS';
  description: string;
  netKurus: number;
  taxKurus: number;
  totalKurus: number;
  currency: string;
  periodStart: Date;
  periodEnd: Date;
  paidAt: Date;
  /** Ödeme sağlayıcısı (ör. iyzico): e-Arşivde "ödeme aracısı" olarak yazılır. */
  paymentProvider: string;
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
