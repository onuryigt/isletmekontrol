/**
 * Menü kategori ağacı için saf yardımcılar (M11). Kök kategori 1. seviyedir;
 * ağaç en çok `MAX_CATEGORY_DEPTH` seviye olabilir. Bütün işlevler döngüye
 * karşı korumalıdır (bozuk veride sonsuz döngüye girmez).
 *
 * Web karşılığı: apps/web/src/lib/menuTree.ts (aynı adlar ve davranış).
 */
import { tmsg } from '../i18n/msg';

/** Ağaçtaki en çok seviye (kök = 1). */
export const MAX_CATEGORY_DEPTH = 5;

/** Kategori yolunda seviyeler arası ayraç (ekranda). */
export const PATH_SEPARATOR = ' › ';

export interface TreeCategory {
  id: string;
  parentId: string | null;
  name: string;
}

const byId = <T extends TreeCategory>(cats: readonly T[]) => new Map(cats.map((c) => [c.id, c]));

/** Kökten başlayarak üst kategoriler (kendisi hariç; en yakın üst en sonda). */
export function ancestors<T extends TreeCategory>(cats: readonly T[], id: string): T[] {
  const map = byId(cats);
  const out: T[] = [];
  const seen = new Set<string>([id]);
  let cur = map.get(id)?.parentId ?? null;
  while (cur && !seen.has(cur)) {
    const c = map.get(cur);
    if (!c) break;
    seen.add(cur);
    out.unshift(c);
    cur = c.parentId;
  }
  return out;
}

/** Kategorinin seviyesi (kök = 1). Bilinmeyen kategori 0. */
export function depthOf(cats: readonly TreeCategory[], id: string): number {
  if (!cats.some((c) => c.id === id)) return 0;
  return ancestors(cats, id).length + 1;
}

/** Bütün alt kategoriler (kendisi hariç), derinlik öncelikli, girdi sırasını koruyarak. */
export function descendants<T extends TreeCategory>(cats: readonly T[], id: string): T[] {
  const out: T[] = [];
  const seen = new Set<string>([id]);
  const walk = (pid: string) => {
    for (const c of cats) {
      if (c.parentId !== pid || seen.has(c.id)) continue;
      seen.add(c.id);
      out.push(c);
      walk(c.id);
    }
  };
  walk(id);
  return out;
}

/** Kategorinin kendisiyle birlikte alt ağacının yüksekliği (yaprak = 1). */
export function subtreeHeight(cats: readonly TreeCategory[], id: string): number {
  const seen = new Set<string>();
  const h = (pid: string): number => {
    if (seen.has(pid)) return 0;
    seen.add(pid);
    let max = 0;
    for (const c of cats) if (c.parentId === pid) max = Math.max(max, h(c.id));
    return max + 1;
  };
  return h(id);
}

/** Tam yol: "Ana › Alt › Alt2". */
export function categoryPath(cats: readonly TreeCategory[], id: string, separator: string = PATH_SEPARATOR): string {
  const self = cats.find((c) => c.id === id);
  if (!self) return '';
  return [...ancestors(cats, id), self].map((c) => c.name).join(separator);
}

/**
 * `id` kategorisini (yeni kategori için null) `parentId` altına koymak
 * kurallara uyuyor mu? Uymuyorsa Türkçe hata metni, uyuyorsa null.
 */
export function moveError(cats: readonly TreeCategory[], id: string | null, parentId: string | null, max: number = MAX_CATEGORY_DEPTH): string | null {
  if (!parentId) return null;
  if (id && parentId === id) return tmsg('Kategori kendisinin alt kategorisi olamaz.');
  const parent = cats.find((c) => c.id === parentId);
  if (!parent) return tmsg('Üst kategori bulunamadı.');
  if (id && descendants(cats, id).some((c) => c.id === parentId)) {
    return tmsg('"{name}" bu kategorinin alt kategorisi; kategori kendi alt ağacına taşınamaz.', { name: parent.name });
  }
  const height = id ? subtreeHeight(cats, id) : 1;
  const depth = depthOf(cats, parentId) + height;
  if (depth > max) {
    return height > 1
      ? tmsg('Bu taşımayla alt kategoriler {depth}. seviyeye iner; kategori ağacı en çok {max} seviye olabilir.', { depth, max })
      : tmsg('"{path}" altına kategori açılamaz; kategori ağacı en çok {max} seviye olabilir.', { path: categoryPath(cats, parentId), max });
  }
  return null;
}

/**
 * Kategorinin geçerli varsayılan servis sırası (M23): kendisinde yoksa en
 * yakın üst kategorininki. Hiçbirinde yoksa null.
 */
export function inheritedCourseNo(cats: readonly (TreeCategory & { courseNo?: number | null })[], id: string | null | undefined): number | null {
  if (!id) return null;
  const self = cats.find((c) => c.id === id);
  if (!self) return null;
  for (const c of [self, ...ancestors(cats, id).reverse()]) if (c.courseNo != null) return c.courseNo;
  return null;
}

/** Ürünün geçerli servis sırası: üründe varsa o, yoksa kategoriden (üst kategoriler dahil). */
export function effectiveCourseNo(cats: readonly (TreeCategory & { courseNo?: number | null })[], item: { courseNo?: number | null; menuCategoryId?: string | null }): number | null {
  return item.courseNo ?? inheritedCourseNo(cats, item.menuCategoryId);
}

/** Ağacı ekran sırasıyla düzleştirir (üst, ardından alt kategorileri), seviyeyle. */
export function flattenTree<T extends TreeCategory>(cats: readonly T[]): { category: T; depth: number }[] {
  const ids = new Set(cats.map((c) => c.id));
  const out: { category: T; depth: number }[] = [];
  const seen = new Set<string>();
  const walk = (pid: string | null, depth: number) => {
    for (const c of cats) {
      const p = c.parentId && ids.has(c.parentId) ? c.parentId : null;
      if (p !== pid || seen.has(c.id)) continue;
      seen.add(c.id);
      out.push({ category: c, depth });
      walk(c.id, depth + 1);
    }
  };
  walk(null, 1);
  // Döngüde kalan (köke ulaşmayan) kategoriler sona, kök gibi.
  for (const c of cats) if (!seen.has(c.id)) out.push({ category: c, depth: 1 });
  return out;
}
