/**
 * Yapay zekâ ile belgeden okuma sürücüsü (56. aşama, `INVOICE_READER_DRIVER=ai`).
 *
 * 55. aşamanın `InvoiceReader` arayüzüne yapay zekâ sağlayıcısını bağlar:
 * fotoğraf ya da PDF sağlayıcıya gider, dönen alanlar burada doğrulanıp
 * taslak faturaya çevrilir. Kredi `AiService.spendFor` ile düşülür: hesapta
 * Yapay zekâ asistanı modülü açık, ayarlarda "fatura okuma" açık, kredi ve
 * kişi sınırı yeterli olmalı. Okunamayan belge kredi harcamaz.
 *
 * Sürücü hiçbir şey kaydetmez; taslak forma dolar, kullanıcı onaylayınca
 * kaydedilir (55. aşamanın kuralı aynen geçerli).
 */
import type { Access } from '../../access/access';
import type { AiService } from '../../ai/ai.service';
import type { AiProvider } from '../../ai/provider';
import { InvoiceReader, InvoiceReaderError, InvoiceReaderInput } from './invoice-reader';
import type { InvoiceDraft, InvoiceDraftLine } from './ubl';

const MAX_LINES = 200;

const str = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const t = String(v).trim();
  return t ? t.slice(0, max) : null;
};

const num = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};

/** Yalnız geçerli bir takvim günü (YYYY-AA-GG); 30 Şubat gibi taşan gün atılır. */
const isoDay = (v: unknown): string | null => {
  const t = typeof v === 'string' ? v.trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return null;
  const d = new Date(`${t}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === t ? t : null;
};

/**
 * Sağlayıcının döndüğü serbest JSON'u taslak faturaya çevirir. Bilinmeyen
 * alanlar atılır, tutarlar kuruş olarak tam sayıya yuvarlanır, eksik ya da
 * hatalı satırlar uyarıyla atlanır. Hiç satır kalmazsa okunamadı sayılır.
 */
export function draftFromAiData(data: unknown): InvoiceDraft {
  if (!data || typeof data !== 'object') throw new InvoiceReaderError('Belgede fatura bilgisi bulunamadı.');
  const d = data as Record<string, unknown>;
  const warnings: string[] = [];
  const rawLines = Array.isArray(d.lines) ? d.lines : [];
  const lines: InvoiceDraftLine[] = [];
  let skipped = 0;
  for (const raw of rawLines.slice(0, MAX_LINES)) {
    const l = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const productName = str(l.productName ?? l.name, 200);
    const quantity = num(l.quantity);
    const unitPrice = num(l.unitPrice);
    if (!productName || quantity === null || quantity <= 0 || unitPrice === null || unitPrice < 0) {
      skipped += 1;
      continue;
    }
    const vat = num(l.vatRate);
    lines.push({
      productName,
      quantity: Math.round(quantity * 1000) / 1000,
      unit: str(l.unit, 20) ?? 'Adet',
      unitPrice: Math.round(unitPrice),
      vatRate: vat !== null && vat >= 0 && vat <= 100 ? Math.round(vat) : 0,
      vatIncluded: l.vatIncluded === true,
      discount: Math.max(0, Math.round(num(l.discount) ?? 0)),
      barcode: str(l.barcode, 64),
      sellerCode: str(l.sellerCode, 64),
    });
  }
  if (!lines.length) throw new InvoiceReaderError('Belgede okunabilen kalem bulunamadı. Daha net bir fotoğraf deneyin ya da kalemleri elle girin.');
  if (rawLines.length > MAX_LINES) warnings.push(`Belgede ${rawLines.length} kalem var; ilk ${MAX_LINES} kalem aktarıldı.`);
  if (skipped) warnings.push(`${skipped} kalem eksik bilgi yüzünden atlandı; belgeyle karşılaştırın.`);
  const expected = num(d.expectedTotal);
  warnings.push('Kalemler yapay zekâ ile okundu; kaydetmeden önce tutarları belgeyle karşılaştırın.');
  return {
    documentNo: str(d.documentNo, 40),
    documentDate: isoDay(d.documentDate),
    dueDate: isoDay(d.dueDate),
    supplierName: str(d.supplierName, 200),
    supplierTaxId: str(d.supplierTaxId, 11),
    isReturn: d.isReturn === true,
    lines,
    expectedTotal: expected !== null && expected >= 0 ? Math.round(expected) : null,
    rounding: 0,
    discount: Math.max(0, Math.round(num(d.discount) ?? 0)),
    warnings,
  };
}

export class AiInvoiceReader implements InvoiceReader {
  readonly driver = 'ai';

  constructor(
    private readonly ai: Pick<AiService, 'spendFor' | 'invoiceReadStatus'>,
    private readonly provider: AiProvider,
  ) {}

  get enabled(): boolean {
    return this.provider.available;
  }

  /** Hesaba göre durum: modül, ayar ve kredi. */
  statusFor(access: Access) {
    return this.ai.invoiceReadStatus(access);
  }

  async read(input: InvoiceReaderInput): Promise<InvoiceDraft> {
    if (!input.access) throw new InvoiceReaderError('Okuma yapan kişi belirlenemedi.');
    const { result, credits } = await this.ai.spendFor(input.access, 'INVOICE_READ', async (model, provider) => {
      // Hesabın kendi anahtarı etkinse `provider` odur; yoksa platform sağlayıcısı.
      const out = await provider.readDocument({ model: model.key, kind: 'INVOICE', fileName: input.fileName, mimeType: input.mimeType, bytes: input.bytes });
      // Okunamazsa burada hata fırlar ve kredi düşülmez.
      return { result: draftFromAiData(out.data), inputUnits: out.inputUnits, outputUnits: out.outputUnits };
    });
    return { ...result, warnings: [...result.warnings, `Bu okuma ${credits} yapay zekâ kredisi harcadı.`] };
  }
}
