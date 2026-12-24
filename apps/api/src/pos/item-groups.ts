/** Ürün ile seçim grubu bağının ortak kuralları (ürün formu, toplu düzenleme, grup düzenlemesi, stoktan seçenek). */
import { BadRequestException } from '@nestjs/common';

import { tmsg } from '../i18n/msg';

/** Bir ürüne bağlanabilecek en çok seçim grubu. */
export const ITEM_GROUP_MAX = 30;

/** Grup ekleyen işlem sınırı aşamaz. Sınırı önceden aşmış üründen grup çıkarmak serbesttir. */
export function assertGroupLimit(name: string, before: number, after: number) {
  if (after > ITEM_GROUP_MAX && after > before) {
    throw new BadRequestException({ statusCode: 400, code: 'POS_GROUP_LIMIT', message: tmsg('{name}: bir üründe en çok {max} seçim grubu olabilir.', { name, max: ITEM_GROUP_MAX }) });
  }
}
