/**
 * M22 ve M11: QR misafir menüsünde, kioskta ve üye uygulamasında kategori görünürlüğü ve yolu.
 * Kategori kendisi ya da üst kategorilerinden biri o kanalda kapalıysa
 * (`showOnQr` / `showOnKiosk` / `showOnApp` false) kategori ve bütün alt kategorilerindeki
 * ürünler listelenmez ve siparişte reddedilir.
 */
import type { Tx } from '../../db/prisma.service';
import type { QrItemDto } from '../delivery/delivery.dto';
import { ancestors } from '../menu-tree';
import { windowOpen, windowText, type TimeWindow } from './menu-rules';

export type MenuChannel = 'QR' | 'KIOSK' | 'APP';

export interface VisibilityCategory {
  id: string;
  parentId: string | null;
  name: string;
  showOnQr: boolean;
  showOnKiosk: boolean;
  /** Boşsa uygulama QR menü ayarını izler. */
  showOnApp?: boolean | null;
  archivedAt?: Date | null;
  imageKey?: string | null;
  /** Kategori adının çevirileri (misafir menüsü aramasında). */
  nameI18n?: unknown;
  /** M10: QR ve kioskta görünme saatleri ("SS:DD"; ikisi de doluysa geçerli). */
  visibleFrom?: string | null;
  visibleTo?: string | null;
}

const shown = (c: VisibilityCategory, channel: MenuChannel) => (channel === 'KIOSK' ? c.showOnKiosk : channel === 'APP' ? c.showOnApp ?? c.showOnQr : c.showOnQr);

/** Şubenin menü ayarında ürün bu yüzde gizli mi (uygulama kendi seçimini, yoksa QR menününkini kullanır). */
export const itemHidden = (meta: Pick<QrItemDto, 'hidden' | 'showOnApp'> | undefined, channel: MenuChannel) =>
  channel === 'APP' && meta?.showOnApp != null ? !meta.showOnApp : !!meta?.hidden;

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
    select: { id: true, parentId: true, name: true, nameI18n: true, showOnQr: true, showOnKiosk: true, showOnApp: true, archivedAt: true, imageKey: true, visibleFrom: true, visibleTo: true },
  });
}

/** M10: kategorinin (ya da üst kategorilerinden birinin) saat aralığı; kökten yaprağa ilk kapalı aralık. */
export function categoryWindow(c: Pick<VisibilityCategory, 'visibleFrom' | 'visibleTo'>): TimeWindow | null {
  return c.visibleFrom && c.visibleTo && c.visibleFrom !== c.visibleTo ? { from: c.visibleFrom, to: c.visibleTo } : null;
}

/**
 * M10: ürün kategorisi yüzünden şu an saat dışında mı? Saat dışındaysa
 * misafire gösterilecek aralık metni ("07:00–11:00"), değilse null. Ürün
 * listede kalır (ne zaman sipariş edilebileceği yazar) ama sepete girmez.
 */
export function categoryClosedText(cats: readonly VisibilityCategory[], categoryId: string | null | undefined, now: Date, timezone: string): string | null {
  if (!categoryId) return null;
  const self = cats.find((c) => c.id === categoryId);
  if (!self) return null;
  for (const c of [...ancestors(cats, categoryId), self]) {
    const w = categoryWindow(c);
    if (w && !windowOpen(w, now, timezone)) return windowText(w);
  }
  return null;
}
