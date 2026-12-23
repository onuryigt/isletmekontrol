import { numberFormat } from '../../../i18n';

export function countMoney(value: number, currency?: string | null) {
  const code = currency === undefined ? 'TRY' : currency;
  const opts = code && /^[A-Z]{3}$/.test(code) ? { style: 'currency' as const, currency: code } : {};
  return numberFormat({ ...opts, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value / 100);
}
