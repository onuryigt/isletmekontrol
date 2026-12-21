/**
 * M22 ve M11: QR misafir menüsünde ve kioskta kategori görünürlüğü ve yolu.
 * Kategori kendisi ya da üst kategorilerinden biri o kanalda kapalıysa
 * (`showOnQr` / `showOnKiosk` false) kategori ve bütün alt kategorilerindeki
 * ürünler listelenmez ve siparişte reddedilir.
 */
import type { Tx } from '../../db/prisma.service';
import { ancestors } from '../menu-tree';

export type MenuChannel = 'QR' | 'KIOSK';

export interface VisibilityCategory {
  id: string;
  parentId: string | null;
  name: string;
  showOnQr: boolean;
  showOnKiosk: boolean;
  archivedAt?: Date | null;
  /** Kategori adının çevirileri (misafir menüsü aramasında). */
  nameI18n?: unknown;
}

const shown = (c: VisibilityCategory, channel: MenuChannel) => (channel === 'KIOSK' ? c.showOnKiosk : c.showOnQr);

/** Kanalda gizli kategoriler (kendisi ya da herhangi bir atası kapalı). */
export function hiddenCategoryIds(cats: readonly VisibilityCategory[], channel: MenuChannel): Set<string> {
  const out = new Set<string>();
  for (const c of cats) {
    if (!shown(c, channel) || ancestors(cats, c.id).some((a) => !shown(a, channel))) out.add(c.id);
  }
  return out;
}

/** Ürün bu kanalda kategorisi yüzünden gizli mi? */
export const hiddenByCategory = (hidden: ReadonlySet<string>, categoryId: string | null | undefined) => !!categoryId && hidden.has(categoryId);

/** Kategori zincirindeki her adın çevirileri (kökten yaprağa; çevirisi olmayan boş nesne). */
export function categoryNameTranslations(cats: readonly VisibilityCategory[], id: string | null | undefined, of: (v: unknown) => Record<string, string>): Record<string, string>[] {
  if (!id) return [];
  const self = cats.find((c) => c.id === id);
  return self ? [...ancestors(cats, id), self].map((c) => of(c.nameI18n)) : [];
}

/** Kategori zincirinin adları (kökten yaprağa). */
export function categoryNames(cats: readonly VisibilityCategory[], id: string | null | undefined): string[] {
  if (!id) return [];
  const self = cats.find((c) => c.id === id);
  return self ? [...ancestors(cats, id), self].map((c) => c.name) : [];
}

export function loadVisibilityCategories(tx: Tx, businessId: string): Promise<VisibilityCategory[]> {
  return tx.posMenuCategory.findMany({
    where: { businessId },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    select: { id: true, parentId: true, name: true, nameI18n: true, showOnQr: true, showOnKiosk: true, archivedAt: true },
  });
}
