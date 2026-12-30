/**
 * POS-2 geriye dönük (Kardo çizelgesi 1.B, d1c): Seçenekler sayfasının
 * adresli durumu (tür sekmesi `tur=`, arşiv `arsiv=1`, ad sıralaması
 * `sirala=`), seçim grubu ve menü bölümü detay adresleri, malzeme sorgusu.
 */
import { useQuery } from '@tanstack/react-query';

import { categoryPath, flattenTree, type TreeCategory } from './menuTree';
import type { OptionRecipes, OptionSourceSync } from './pos';
import { type GroupTab, POS_PATHS } from './posPanel';
import { useSession } from './session';
import { t } from '../i18n';

/** Seçim grubu detay sayfası. */
export const optionGroupPath = (id: string) => `${POS_PATHS.options}/${id}`;
/** Menü bölümü detay sayfası. */
export const setSlotPath = (id: string) => `${POS_PATHS.options}/bolum/${id}`;
/** Menü bileşenleri raporu (bölüm adıyla süzülü). */
export const setComponentsReportPath = (q: string) => `/panel/satis-raporlari/set-components?q=${encodeURIComponent(q)}`;
/** Seçim grubu satışları raporu (grupla süzülü). */
export const optionSalesReportPath = (groupId: string) => `/panel/satis-raporlari/option-sales?optionGroups=${groupId}`;

/** Tür sekmesinin adresteki adı. */
export const GROUP_TAB_PARAM: Record<'all' | GroupTab, string | null> = { all: null, required: 'zorunlu', optional: 'istege-bagli', portion: 'porsiyon' };

export function groupTabFromParam(v: string | null): 'all' | GroupTab {
  const hit = (Object.entries(GROUP_TAB_PARAM) as ['all' | GroupTab, string | null][]).find(([, p]) => p && p === v);
  return hit ? hit[0] : 'all';
}

/** Ad sütunu sıralaması: yok (elle sıra, varsayılan), artan, azalan. */
export type NameSort = 'manual' | 'asc' | 'desc';

export function nameSortFromParam(v: string | null): NameSort {
  return v === 'ad' ? 'asc' : v === 'ad-azalan' ? 'desc' : 'manual';
}

export const NAME_SORT_PARAM: Record<NameSort, string | null> = { manual: null, asc: 'ad', desc: 'ad-azalan' };

/** Başlığa her tıklamada: elle sıra → A→Z → Z→A → elle sıra. */
export const nextNameSort = (s: NameSort): NameSort => (s === 'manual' ? 'asc' : s === 'asc' ? 'desc' : 'manual');

/** Türkçe harf sırasıyla ada göre (elle sırada liste olduğu gibi kalır). */
export function sortByName<T>(list: readonly T[], sort: NameSort, name: (x: T) => string): T[] {
  if (sort === 'manual') return [...list];
  const out = [...list].sort((a, b) => name(a).localeCompare(name(b), 'tr', { sensitivity: 'base', numeric: true }));
  return sort === 'desc' ? out.reverse() : out;
}

/** Hazır notların A→Z sırası (kimlikler); zaten sıralıysa null. */
export function alphabeticalOrder<T extends { id: string; text: string }>(notes: readonly T[]): string[] | null {
  const sorted = sortByName(notes, 'asc', (n) => n.text).map((n) => n.id);
  return sorted.every((id, i) => id === notes[i]?.id) ? null : sorted;
}

const COPY_NAME_MAX = 60;
const nameKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr');
/** Kopya için önerilen ad: en çok 60 karakter, "(kopya)" eki hiç kesilmez; `taken` içindeki adlarla çakışırsa "(kopya 2)" diye sürer. */
export function copyName(name: string, taken: readonly string[] = []): string {
  const used = new Set(taken.map(nameKey));
  for (let i = 1; ; i++) {
    const suffix = i === 1 ? ' (kopya)' : ` (kopya ${i})`;
    const out = name.trim().slice(0, COPY_NAME_MAX - suffix.length).trimEnd() + suffix;
    if (!used.has(nameKey(out))) return out;
  }
}

function useAccountGet<T>(name: string, path: string | null) {
  const { api, accountId } = useSession();
  return useQuery({ queryKey: [name, accountId, path], queryFn: () => api.get<T>(path!), enabled: !!accountId && !!path, retry: false });
}

/** Detay adresindeki kimliğin işletmesi (grup ya da bölüm). */
export const useOptionOwner = (id: string | undefined) => useAccountGet<{ kind: 'group' | 'slot'; businessId: string }>('pos-option-owner', id ? `/pos/option-owner/${id}` : null);

/** Seçeneklerin malzemeleri. */
export const useOptionRecipes = (groupId: string | undefined) => useAccountGet<OptionRecipes>('pos-option-recipes', groupId ? `/pos/option-groups/${groupId}/recipes` : null);
export const POS_RECIPES_INVALIDATE = ['pos-option-recipes', 'pos-option-groups', 'pos-stock-options'];

// ---- menu2: seçim grubunu kategoriden doldurma ----

type SourceCategory = TreeCategory & { archived: boolean };
type SourceMenuItem = { id: string; name: string; kind: string; archived: boolean; active: boolean; menuCategoryId: string | null };

/** Kaynak kategori seçenekleri: ağaç sırasıyla, tam yoluyla ("Ana › Alt"). Arşivli kategori yalnız seçiliyse görünür. */
export function sourceCategoryChoices(categories: readonly SourceCategory[], current?: string | null): { id: string; label: string; depth: number }[] {
  return flattenTree(categories)
    .filter(({ category: c }) => !c.archived || c.id === current)
    .map(({ category: c, depth }) => ({ id: c.id, label: categoryPath(categories, c.id) + (c.archived ? t(' (arşivde)') : ''), depth }));
}

/** Liste rozeti: "Kategoriden: Ana › Alt". */
export function sourceBadgeLabel(categories: readonly TreeCategory[], id: string): string {
  return t('Kategoriden: {ad}', { ad: categoryPath(categories, id) || t('bulunamadı') });
}

/**
 * Kategorinin seçenek olacak ürünleri (sunucudaki eşitlemeyle aynı kural):
 * yalnız o kategoride doğrudan duran (alt kategoriler değil), etkin,
 * arşivde olmayan, menü ürünü olmayan ürünler.
 */
export function sourceItemsOf<T extends SourceMenuItem>(items: readonly T[], categoryId: string): T[] {
  return items.filter((i) => i.menuCategoryId === categoryId && i.kind !== 'SET' && !i.archived && i.active);
}

/** Eşitleme sonucunun kısa özeti. */
export function syncSummary(r: OptionSourceSync): string {
  const parts = [
    r.created ? t('{created} seçenek eklendi', { created: r.created }) : '',
    r.restored ? t('{restored} seçenek yeniden açıldı', { restored: r.restored }) : '',
    r.renamed ? t('{renamed} seçeneğin adı güncellendi', { renamed: r.renamed }) : '',
    r.archived ? t('{archived} seçenek arşivlendi', { archived: r.archived }) : '',
  ].filter(Boolean);
  const head = parts.length ? parts.join(', ') + '.' : t('Seçenekler kategoriyle zaten aynı.');
  return r.skipped.length ? t('{head} Elle seçenekle aynı adı taşıdığı için atlanan: {liste}.', { head, liste: r.skipped.join(', ') }) : head;
}
