/**
 * Panel menüsünün davranışı (kabuk): açılır gruplar, hatırlanan açık gruplar,
 * etkin sayfanın grubunu bulma, menü içi süzgeç, "Yeni" etiketi ve komut
 * paletinin "Son açılanlar" listesi. Görünümden bağımsız, saf işlevler.
 */
import { fold, matchScore } from './shellIndex';

export interface MenuItemLike {
  to: string;
  label: string;
  keywords?: string;
  end?: boolean;
  /** Grup içindeki alt başlık (ör. "Planlama", "Mesai"). */
  section?: string;
  /** Bu tarihe (dahil, YYYY-AA-GG) kadar "Yeni" etiketiyle görünür. */
  newUntil?: string;
  /** Tek satırlık açıklama (yoksa `navDescriptions.ts`). */
  desc?: string;
}

export interface MenuGroupLike<T extends MenuItemLike = MenuItemLike> {
  /** Kalıcı anahtar: dil değişse de aynı kalır, açık grup bununla saklanır. */
  id?: string;
  label: string;
  items: T[];
  /** Hep açık, daraltılamaz (ör. Genel). */
  pinned?: boolean;
}

export const groupKey = (g: { id?: string; label: string }) => g.id ?? g.label;

/**
 * Sayfa bu menü öğesine mi ait (alt sayfalar dahil, `end` öğeleri yalnız tam
 * adreste). Adresinde sorgu olan öğe (ör. `?sekme=gunluk-hesap`) yalnız o
 * sorgu değerleri adreste de varsa eşleşir; böylece aynı sayfanın sekmeleri
 * ayrı menü satırı olabilir.
 */
export function itemMatches(item: Pick<MenuItemLike, 'to' | 'end'>, pathname: string, search = ''): boolean {
  const path = pathname.replace(/\/+$/, '') || '/';
  const [to, query] = item.to.split('?') as [string, string | undefined];
  if (query) {
    const want = new URLSearchParams(query);
    const have = new URLSearchParams(search);
    for (const [k, v] of want) if (have.get(k) !== v) return false;
    return path === to;
  }
  if (path === to) return true;
  if (item.end || to === '/panel') return false;
  return path.startsWith(`${to}/`);
}

/** Etkin sayfanın menü öğesi: en uzun eşleşen yol kazanır (sorgulu öğe sorgusuzdan önce gelir). */
export function activeItem<T extends MenuItemLike, G extends MenuGroupLike<T>>(groups: G[], pathname: string, search = ''): { group: G; item: T } | undefined {
  let best: { group: G; item: T } | undefined;
  for (const group of groups) {
    for (const item of group.items) {
      if (!itemMatches(item, pathname, search)) continue;
      if (!best || item.to.length > best.item.to.length) best = { group, item };
    }
  }
  return best;
}

/** "Yeni" etiketi bugün hâlâ geçerli mi (yerel tarihle, son gün dahil). */
export function isNew(item: Pick<MenuItemLike, 'newUntil'>, now = new Date()): boolean {
  if (!item.newUntil) return false;
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  return today <= item.newUntil;
}

/**
 * Menü içi süzgeç: ad, grup, alt başlık ve eş anlamlı sözcüklerde Türkçe
 * harflere duyarsız arar. Eşleşmeyen grup düşer; grup adı tutarsa grubun
 * hepsi kalır.
 */
export function filterMenu<T extends MenuItemLike, G extends MenuGroupLike<T>>(groups: G[], q: string, extraKeywords: Record<string, string> = {}): G[] {
  const term = fold(q);
  if (!term) return groups;
  return groups
    .map((g) => {
      if (fold(g.label).split(' ').some((w) => w.startsWith(term))) return g;
      const items = g.items.filter((i) => matchScore({ label: i.label, group: i.section ?? '', keywords: [i.keywords, extraKeywords[i.to]].filter(Boolean).join(' ') }, q) > 0);
      return { ...g, items };
    })
    .filter((g) => g.items.length > 0);
}

/** Grubu alt başlıklarına böler (sıra korunur; alt başlığı olmayanlar başta). */
export function sectionsOf<T extends MenuItemLike>(items: T[]): { section?: string; items: T[] }[] {
  const out: { section?: string; items: T[] }[] = [];
  for (const item of items) {
    const last = out[out.length - 1];
    if (last && last.section === item.section) last.items.push(item);
    else {
      const same = out.find((s) => s.section === item.section);
      if (same) same.items.push(item);
      else out.push({ section: item.section, items: [item] });
    }
  }
  return out;
}

const openKey = (scope: string) => `panel.menu.acik.${scope}`;

/** Saklanan açık gruplar; hiç saklanmamışsa `null`. */
export function readOpenGroups(scope: string): string[] | null {
  try {
    const raw = localStorage.getItem(openKey(scope));
    if (raw == null) return null;
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string').slice(0, 50) : null;
  } catch {
    return null;
  }
}

export function writeOpenGroups(scope: string, open: string[]): void {
  try {
    localStorage.setItem(openKey(scope), JSON.stringify(open));
  } catch {
    /* Depolama kapalıysa bu sekmede geçerli kalır. */
  }
}

/** Açık gruplar: saklanan seçim + etkin sayfanın grubu (her zaman açık). */
export function initialOpen(stored: string[] | null, active: string | undefined): string[] {
  const base = stored ?? [];
  return active && !base.includes(active) ? [...base, active] : base;
}

const recentKey = (scope: string) => `panel.son-sayfalar.${scope}`;
export const RECENT_LIMIT = 6;

export function readRecent(scope: string): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(recentKey(scope)) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string' && x.startsWith('/panel')).slice(0, RECENT_LIMIT) : [];
  } catch {
    return [];
  }
}

/** Ziyaret edilen menü sayfasını listenin başına alır (tekrarsız, en çok 6). */
export function pushRecent(scope: string, to: string): string[] {
  const next = [to, ...readRecent(scope).filter((x) => x !== to)].slice(0, RECENT_LIMIT);
  try {
    localStorage.setItem(recentKey(scope), JSON.stringify(next));
  } catch {
    /* Depolama kapalı. */
  }
  return next;
}
