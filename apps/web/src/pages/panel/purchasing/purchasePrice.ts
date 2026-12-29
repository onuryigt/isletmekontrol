import { numberFormat } from '../../../i18n';

/** Sipariş kuruşta altı, TL'de sekiz ondalık basamak saklayabilir. */
export function purchasePriceInput(value: number | null) {
  if (value == null) return '';
  const [whole, fraction] = (value / 100).toFixed(8).split('.');
  return whole + ',' + fraction.replace(/0+$/, '').padEnd(2, '0');
}

export function purchasePriceText(value: number | null | undefined) {
  if (value == null) return '–';
  return numberFormat({ style: 'currency', currency: 'TRY', minimumFractionDigits: 2, maximumFractionDigits: 8 }).format(value / 100);
}

/** null siparişteki tam değeri korur. Yeni fiyat yalnız tam kuruş olabilir. */
export function receiptPrice(original: number | null, input: string): number | null | undefined {
  const text = input.trim();
  if (original == null || !text) return null;
  // Nokta tek başına ondalık olabilir. Binlik noktası yalnız virgüllü yazımda geçerli.
  const normalized = /^[1-9]\d{0,2}(?:\.\d{3})+,\d+$/.test(text) ? text.replace(/\./g, '') : text;
  const match = /^(\d+)(?:[.,](\d{1,8}))?$/.exec(normalized);
  if (!match) return undefined;
  const whole = match[1].replace(/^0+(?=\d)/, '');
  const fraction = match[2] ?? '';
  const canonical = whole + ',' + fraction.replace(/0+$/, '').padEnd(2, '0');
  if (canonical === purchasePriceInput(original)) return null;
  if (fraction.length > 2) return undefined;
  const cents = Number(whole + fraction.padEnd(2, '0'));
  return Number.isSafeInteger(cents) ? cents : undefined;
}
