import { t } from '../../../i18n';
import type { MenuAdmin, MenuItem } from '../../../lib/pos';

type Owner = { item?: MenuItem; groupId?: string; source: string };

export function barcodeIndex(menu: MenuAdmin) {
  const index = new Map<string, Owner[]>();
  const add = (code: string | null, owner: Owner) => {
    if (!code) return;
    const owners = index.get(code) ?? [];
    owners.push(owner);
    index.set(code, owners);
  };
  const groups = new Map<string, MenuItem[]>();
  for (const item of menu.items) {
    if (item.archived) continue;
    add(item.barcode, { item, source: t('Ana') });
    for (const code of item.barcodes ?? []) add(code, { item, source: t('Ek') });
    for (const id of item.optionGroupIds ?? []) {
      const linked = groups.get(id) ?? [];
      linked.push(item);
      groups.set(id, linked);
    }
  }
  for (const p of menu.portions ?? []) {
    const items = (groups.get(p.groupId) ?? []).filter(i => !i.optionGroupHidden?.[p.groupId]?.includes(p.id));
    const owner = { groupId: p.groupId, source: t('Porsiyon · {ad}', { ad: p.name }) };
    if (!items.length) add(p.barcode, owner);
    for (const item of items) add(p.barcode, { item, ...owner });
  }
  return index;
}

export function matchBarcodes(index: ReturnType<typeof barcodeIndex>, input: string) {
  const codes = input.split(/[\s,;|]+/).filter(Boolean);
  const counts: Record<string, number> = {};
  const missing = new Set<string>(), ambiguous = new Set<string>();
  for (const code of codes) {
    const owners = index.get(code) ?? [];
    if (owners.length > 1) ambiguous.add(code);
    else if (!owners[0]?.item) missing.add(code);
    else {
      const { id } = owners[0].item;
      counts[id] = (counts[id] ?? 0) + 1;
    }
  }
  return { total: codes.length, counts, missing: [...missing], ambiguous: [...ambiguous] };
}

/** Önce ürün, ardından satış kategorisi ve (derin ağaçta) en yakın tanımlı üst kategori. */
export function labelDefaults(menu: MenuAdmin) {
  const cats = new Map(menu.categories.map(c => [c.id, c]));
  const fromCategory = (id: string | null | undefined): boolean | null | undefined => {
    const seen = new Set<string>();
    for (let c = cats.get(id ?? ''); c && !seen.has(c.id); c = cats.get(c.parentId ?? '')) {
      if (c.printLabel != null) return c.printLabel;
      seen.add(c.id);
    }
    return undefined;
  };
  return menu.items.filter(i => !i.archived && (i.printLabel ?? fromCategory(i.menuCategoryId)));
}
