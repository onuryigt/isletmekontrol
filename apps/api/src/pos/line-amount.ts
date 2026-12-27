/** Satır tutarının sınırları: aşan istek 500 yerine açık hata alır. */
import { BadRequestException } from '@nestjs/common';

import { tmsg } from '../i18n/msg';
import { isCustomItem } from './custom-item';
import { lineTotal, MAX_AMOUNT } from './money';

/** Fiyatı elle yazılan üründe satır en çok 1.000.000 ₺: fazladan basılan sıfırlar ciroya girmesin. */
export const MAX_CUSTOM_LINE = 100_000_000;

export function fits(amount: number, max = MAX_AMOUNT) {
  if (amount > max) throw new BadRequestException({ statusCode: 400, code: 'POS_AMOUNT_TOO_LARGE', message: tmsg('Tutar çok büyük; adedi ya da fiyatı düşürün.') });
  return amount;
}

export const amountOf = (unitPrice: number, quantity: number, line: { productKey?: string | null } = {}) => fits(lineTotal(unitPrice, quantity), isCustomItem(line) ? MAX_CUSTOM_LINE : MAX_AMOUNT);
