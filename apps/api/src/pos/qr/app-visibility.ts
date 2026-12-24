import type { Tx } from '../../db/prisma.service';
import type { Settings } from '../delivery/settings';
import { hiddenByCategory, hiddenCategoryIds, itemHidden, loadVisibilityCategories } from './visibility';

/**
 * Üye uygulamasında gösterilmeyen ürünlerin adları (öneri listesi satıştaki adla çalışır):
 * kategorisi uygulamada kapalı ya da menüsü yayında olan bütün şubelerde gizlenmiş ürün.
 */
export async function appHiddenNames(tx: Tx, businessId: string, names: string[]) {
  const items = names.length ? await tx.posMenuItem.findMany({ where: { businessId, archivedAt: null, name: { in: names } }, select: { id: true, name: true, menuCategoryId: true } }) : [];
  if (!items.length) return new Set<string>();
  const cats = hiddenCategoryIds(await loadVisibilityCategories(tx, businessId), 'APP');
  const menus = (await tx.posDeliverySettings.findMany({ where: { branch: { businessId, archivedAt: null } }, select: { settings: true } }))
    .map((r) => (r.settings as unknown as Settings).qr).filter((qr) => qr?.published)
    .map((qr) => new Map(qr.products.map((p) => [p.itemId, p])));
  const shown = new Set(items.filter((i) => !hiddenByCategory(cats, i.menuCategoryId) && !(menus.length && menus.every((m) => itemHidden(m.get(i.id), 'APP')))).map((i) => i.name));
  return new Set(items.map((i) => i.name).filter((n) => !shown.has(n)));
}
