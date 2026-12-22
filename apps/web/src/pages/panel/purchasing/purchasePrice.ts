import { numberFormat } from '../../../i18n';
import { kurusOf } from '../stock/common';

/** Sipariş kuruşta altı, TL'de sekiz ondalık basamak saklayabilir. */
export function purchasePriceInput(value: number | null) {
  if (value == null) return '';
  const [whole, fraction] = (value / 100).toFixed(8).split('.');
  return whole + ',' + fraction.replace(/0+$/, '').padEnd(2, '0');
}

export function purchasePriceText(value: number | null) {
  if (value == null) return '–';
  return numberFormat({ style: 'currency', currency: 'TRY', minimumFractionDigits: 2, maximumFractionDigits: 8 }).format(value / 100);
}

/** null siparişteki tam değeri korur. Yeni fiyat yalnız tam kuruş olabilir. */
export function receiptPrice(original: number | null, input: string): number | null | undefined {
  const text = input.trim();
  if (original == null || !text || text === purchasePriceInput(original)) return null;
  const entered = kurusOf(text);
  if (entered === null) return undefined;
  return entered === original ? null : entered;
}
