/**
 * Belgeden okuma (55. aşama): fotoğraf ya da PDF faturadan taslak fatura.
 *
 * Uygulama yalnızca `InvoiceReader` arayüzünü bilir; sürücüyü
 * `INVOICE_READER_DRIVER` seçer:
 *  - `none` : okuyucu bağlı değil (varsayılan). Formdaki düğme "okuyucu
 *             bağlı değil" der.
 *  - `fake` : yalnızca testler: dosyadan bağımsız, sabit bir taslak döner.
 *  - `ai`   : yapay zekâ sağlayıcısıyla okur (56. aşama, `ai-invoice-reader.ts`);
 *             `AI_DRIVER` tanımlı, hesapta Yapay zekâ asistanı modülü açık
 *             olmalı, her okuma kredi harcar.
 *
 * Okuyucunun döndüğü taslak hiçbir şey kaydetmez, kullanıcı formda
 * onaylayınca kaydedilir. e-Fatura XML'i sürücüye gitmez, her zaman
 * yerel UBL-TR okuyucusuyla okunur.
 */
import type { Access } from '../../access/access';
import type { InvoiceReadStatus } from '../../ai/ai.service';
import type { InvoiceDraft } from './ubl';

export interface InvoiceReaderInput {
  fileName: string;
  mimeType: string;
  bytes: Buffer;
  /** Okumayı yapan kişi (kredi düşen sürücüler için). */
  access?: Access;
  /** Kişinin seçtiği model; yoksa ayardaki sıra. */
  model?: string;
}

export interface InvoiceReader {
  readonly driver: string;
  readonly enabled: boolean;
  /** Okur; okuyamazsa kullanıcıya gösterilecek mesajla `InvoiceReaderError`. */
  read(input: InvoiceReaderInput): Promise<InvoiceDraft>;
  /** Hesaba ve kişiye göre durum (ör. modül kapalı); yoksa `enabled` geçer. */
  statusFor?(access: Access): Promise<InvoiceReadStatus>;
}

export const INVOICE_READER = Symbol('INVOICE_READER');

export class InvoiceReaderError extends Error {}

export class DisabledInvoiceReader implements InvoiceReader {
  readonly driver = 'none';
  readonly enabled = false;
  async read(): Promise<InvoiceDraft> {
    throw new InvoiceReaderError('Belge okuyucu bağlı değil.');
  }
}

/** Test sürücüsü: sabit bir taslak döner. */
export class FakeInvoiceReader implements InvoiceReader {
  readonly driver = 'fake';
  readonly enabled = true;
  calls = 0;
  async read(input: InvoiceReaderInput): Promise<InvoiceDraft> {
    this.calls += 1;
    if (!input.bytes.length) throw new InvoiceReaderError('Dosya boş.');
    return {
      documentNo: 'OKU2027000000001',
      documentDate: null,
      dueDate: null,
      supplierName: 'Okunan Tedarikçi',
      supplierTaxId: null,
      isReturn: false,
      lines: [
        { productName: 'Domates', quantity: 5, unit: 'Kg', unitPrice: 4_000, vatRate: 1, vatIncluded: false, discount: 0 },
        { productName: 'Salatalık', quantity: 3, unit: 'Kg', unitPrice: 3_000, vatRate: 1, vatIncluded: false, discount: 0 },
      ],
      expectedTotal: null,
      rounding: 0,
      discount: 0,
      warnings: ['Okunan bilgileri kontrol edin; kaydetmeden önce hiçbir şey yazılmaz.'],
    };
  }
}

export function invoiceReaderFromEnv(env: NodeJS.ProcessEnv = process.env, ai?: () => InvoiceReader): InvoiceReader {
  const d = (env.INVOICE_READER_DRIVER ?? 'none').trim().toLowerCase();
  if (d === 'none' || d === '') return new DisabledInvoiceReader();
  if (d === 'fake') return new FakeInvoiceReader();
  if (d === 'ai') {
    if (!ai) throw new Error('INVOICE_READER_DRIVER=ai için yapay zekâ sağlayıcısı bağlanmadı.');
    return ai();
  }
  throw new Error(`INVOICE_READER_DRIVER tanınmadı: ${d} (none, fake ya da ai).`);
}
