/** Ürün ile seçim grubu bağının ortak kuralları (ürün formu, toplu düzenleme, grup düzenlemesi, stoktan seçenek). */
import { BadRequestException } from '@nestjs/common';

import { tmsg } from '../i18n/msg';

/** Bir ürüne bağlanabilecek en çok seçim grubu. */
export const ITEM_GROUP_MAX = 30;

/** En az ve en çok seçimin üst değeri (grupta ve ürün bağında). */
export const GROUP_SELECT_MAX = 50;

/** Boy çarpanının üst değeri. */
export const MULTIPLIER_MAX = 20;

type Limits = { minSelect: number | null; maxSelect: number | null };
type Rules = { kind: string; minSelect: number; maxSelect: number | null };

/** Grubun bu üründe geçerli kuralları: üründe boş bırakılan sınır grubunkidir. Porsiyonda her zaman tek seçim vardır. */
export function rulesInItem<T extends Rules>(g: T, link: Partial<Limits> | undefined): T {
  if (!link || g.kind === 'PORTION') return g;
  return { ...g, minSelect: link.minSelect ?? g.minSelect, maxSelect: link.maxSelect ?? g.maxSelect };
}

export const hasLimits = (l: Partial<Limits>) => l.minSelect != null || l.maxSelect != null;

/** { grup: { minSelect, maxSelect } }: yalnız ürüne özgü sınırı olan gruplar. */
export const limitsOf = (links: (Limits & { groupId: string })[]) => Object.fromEntries(links.filter(hasLimits).map((l) => [l.groupId, { minSelect: l.minSelect, maxSelect: l.maxSelect }]));

/** Grup ekleyen işlem sınırı aşamaz. Sınırı önceden aşmış üründen grup çıkarmak serbesttir. */
export function assertGroupLimit(name: string, before: number, after: number) {
  if (after > ITEM_GROUP_MAX && after > before) {
    throw new BadRequestException({ statusCode: 400, code: 'POS_GROUP_LIMIT', message: tmsg('{name}: bir üründe en çok {max} seçim grubu olabilir.', { name, max: ITEM_GROUP_MAX }) });
  }
}
