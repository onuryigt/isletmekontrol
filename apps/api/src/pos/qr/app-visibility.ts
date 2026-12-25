import type { Tx } from '../../db/prisma.service';
import type { QrItemDto } from '../delivery/delivery.dto';
import { hiddenByCategory, hiddenCategoryIds, itemHidden, loadVisibilityCategories } from './visibility';

/**
 * Üye uygulamasında gösterilmeyen ürünlerin adları (öneri listesi satıştaki adla çalışır):
 * kategorisi uygulamada kapalı ya da menüsü yayında olan bütün şubelerde gizlenmiş ürün.
 */
export async function appHiddenNames(tx: Tx, businessId: string, names: string[]) {
  const items = names.length ? await tx.posMenuItem.findMany({ where: { businessId, archivedAt: null, name: { in: names } }, select: { id: true, name: true, menuCategoryId: true } }) : [];
  if (!items.length) return new Set<string>();
  const cats = hiddenCategoryIds(await loadVisibilityCategories(tx, businessId), 'APP');
  // Menü satırları binlerce olabilir: yalnız sorulan ürünlerinki okunur.
  const menus = (await tx.$queryRaw<{ products: QrItemDto[] | null }[]>`
    SELECT (SELECT jsonb_agg(p) FROM jsonb_array_elements(s.settings->'qr'->'products') p WHERE p->>'itemId' = ANY(${items.map((i) => i.id)})) AS products
    FROM pos_delivery_settings s JOIN branches b ON b.id = s.branch_id
    WHERE b.business_id = ${businessId}::uuid AND b.archived_at IS NULL AND s.settings->'qr'->'published' = 'true'::jsonb`)
    .map((r) => new Map((r.products ?? []).map((p) => [p.itemId, p])));
  const shown = new Set(items.filter((i) => !hiddenByCategory(cats, i.menuCategoryId) && !(menus.length && menus.every((m) => itemHidden(m.get(i.id), 'APP')))).map((i) => i.name));
  return new Set(items.map((i) => i.name).filter((n) => !shown.has(n)));
}
