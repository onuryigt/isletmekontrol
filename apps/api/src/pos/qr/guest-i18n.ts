import type { Tx } from '../../db/prisma.service';
import { i18nOf, type I18nNames } from '../catalog-extras';
import type { CatalogGroup, CatalogItem } from '../selection';

/**
 * Misafir menüsünde seçenek ve bileşen adlarının diğer dillerdeki karşılığı.
 * Grup ve bölüm adı/sorusu tanımla birlikte gelir (`nameI18n`, `promptI18n`);
 * seçenek adları burada tek sorguyla eklenir.
 */
export async function guestTranslations(tx: Tx, items: Iterable<CatalogItem>, rows: { id: string; nameI18n: unknown }[]) {
  const ids = new Set<string>();
  const walk = (groups: CatalogGroup[]) => groups.forEach(g => g.options.forEach(o => ids.add(o.id)));
  for (const item of items) {
    walk(item.groups);
    for (const slot of item.slots) for (const c of slot.components) walk(c.groups);
  }
  const options = new Map<string, I18nNames>();
  if (ids.size) {
    const found = await tx.posOption.findMany({ where: { id: { in: [...ids] } }, select: { id: true, nameI18n: true } });
    for (const o of found) {
      const names = i18nOf(o.nameI18n);
      if (Object.keys(names).length) options.set(o.id, names);
    }
  }
  const named = new Map<string, I18nNames>();
  for (const r of rows) {
    const names = i18nOf(r.nameI18n);
    if (Object.keys(names).length) named.set(r.id, names);
  }
  return { options, items: named };
}
