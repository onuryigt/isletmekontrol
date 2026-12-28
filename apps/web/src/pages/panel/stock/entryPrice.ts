import { numberFormat } from '../../../i18n';

// Sunucu birim fiyatı altı ondalıklı kuruş olarak saklar.
export function fmtEntryPrice(line: { exactUnitPrice?: number | null; unitPrice: number | null }) {
  const price = line.exactUnitPrice ?? line.unitPrice;
  return price == null ? '–' : numberFormat({ style: 'currency', currency: 'TRY', minimumFractionDigits: 2, maximumFractionDigits: 8 }).format(price / 100);
}
