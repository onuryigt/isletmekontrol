import { isValidTckn, isValidVkn } from '../pages/panel/businessInsights';
import { tx } from '../i18n';

const messages = {
  EMPTY: tx('Vergi veya T.C. kimlik numarasını girin.'),
  NON_DIGIT: tx('Numarada yalnızca rakam, boşluk ve tire kullanın.'),
  INVALID_LENGTH: tx('Vergi numarası 10, T.C. kimlik numarası 11 haneli olmalı.'),
  TCKN_LEADING_ZERO: tx('T.C. kimlik numarası 0 ile başlayamaz.'),
  VKN_CHECKSUM: tx('Vergi numarasının denetim hanesi tutmuyor. Rakamları kontrol edin.'),
  TCKN_CHECKSUM: tx('T.C. kimlik numarasının denetim haneleri tutmuyor. Rakamları kontrol edin.'),
};

export type TaxIdReason = keyof typeof messages;

export type TaxIdResult =
  | { ok: true; kind: 'VKN' | 'TCKN'; value: string }
  | { ok: false; reason: TaxIdReason; message: string };

function invalid(reason: TaxIdReason): TaxIdResult {
  return { ok: false, reason, message: messages[reason] }; // i18n-ignore: yalnız satış ekranında (pages/pos/FiscalTools) gösterilir; o ekran kendi dil altyapısını kullanır
}

/** Cari ve fatura müşterisi için yalnız boşluk ve tireyi ayraç kabul eder. */
export function validateTaxId(input: unknown): TaxIdResult {
  const value = typeof input === 'string' ? input.replace(/[\s-]+/g, '') : '';
  if (!value) return invalid('EMPTY');
  if (/\D/.test(value)) return invalid('NON_DIGIT');

  if (value.length === 10) {
    if (!isValidVkn(value)) return invalid('VKN_CHECKSUM');
    return { ok: true, kind: 'VKN', value };
  }
  if (value.length === 11) {
    if (value[0] === '0') return invalid('TCKN_LEADING_ZERO');
    if (!isValidTckn(value)) return invalid('TCKN_CHECKSUM');
    return { ok: true, kind: 'TCKN', value };
  }
  return invalid('INVALID_LENGTH');
}
