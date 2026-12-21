/**
 * menu2: seçim grubunu satış kategorisinden doldurma.
 *
 * Grubun kaynak kategorisi (`PosOptionGroup.sourceCategoryId`) doluysa, o
 * kategoride DOĞRUDAN duran (alt kategoriler dahil değil), etkin, arşivde
 * olmayan her ürün (menü ürünü hariç) için grupta bir seçenek bulunur:
 *
 * - Seçeneğin adı ve diğer dillerdeki adı ürünü izler (elle değiştirilemez).
 * - Ek fiyat ilk oluşturmada 0'dır; sonradan girilen fiyat, varsayılan ve
 *   açık/kapalı durumu eşitlemede korunur.
 * - Kategoriden çıkan, kapatılan ya da arşivlenen ürünün seçeneği arşivlenir
 *   (silinmez; geçmiş adisyonlar adı kaybetmez); ürün geri gelirse aynı
 *   seçenek (fiyatıyla) yeniden açılır.
 * - Elle eklenmiş seçeneklere (kaynak ürünü boş) dokunulmaz. Elle seçenekle
 *   aynı adı taşıyan ürün için seçenek açılmaz, "atlandı" olarak bildirilir.
 *
 * Eşitleme kalıcıdır (seçenek satırı yazılır), çünkü adisyon satırı, tükendi
 * işareti, ürün bazında gizleme ve stok reçetesi bağı seçeneği kimliği ve
 * satış anahtarıyla anar; okuma anında uydurulan seçeneğin kimliği olmaz.
 * Grup kaydında, "Şimdi eşitle" ile ve satış tanımı ya da grup listesi
 * okunurken (yalnız fark varsa) çalışır. Salt okunur oturumda yazılamadığı
 * için okuma anında bellekte düzeltilir (çıkan ürünün seçeneği gizlenir, ad
 * ürünün adına çekilir); yeni ürünün seçeneği ilk yazılabilir okumada açılır.
 */
import type { Prisma } from '@prisma/client';

import { audit } from '../audit/audit';
import type { Tx } from '../db/prisma.service';
import { currentRequestMeta } from '../db/request-context';
import { normKey } from '../sales/parse';

/** Yeni seçeneğin satış anahtarı: grup ve seçenek adından, ad değişse de sabit kalır. */
export function optionSaleKey(groupName: string, optionName: string): string {
  return `o:${normKey(groupName)}:${normKey(optionName)}`.slice(0, 200);
}

export interface SourceItem {
  id: string;
  name: string;
  nameI18n: unknown;
}

export interface SourceOptionRow {
  id: string;
  name: string;
  nameI18n: unknown;
  sourceItemId: string | null;
  archivedAt: Date | null;
}

export interface SourcePlan {
  create: SourceItem[];
  /** Arşivden geri açılacak seçenekler (ürün kategoriye döndü). */
  restore: { id: string; item: SourceItem }[];
  /** Adı ürünün adına çekilecek seçenekler. */
  rename: { id: string; item: SourceItem }[];
  archive: string[];
  /** Elle seçenekle (ya da başka ürünle) aynı adı taşıdığı için seçeneği açılmayan ürün adları. */
  skipped: string[];
}

const sameI18n = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Kategorinin ürünleri ile grubun seçenekleri arasındaki fark (saf hesap). */
export function planSourceSync(items: SourceItem[], options: SourceOptionRow[]): SourcePlan {
  const plan: SourcePlan = { create: [], restore: [], rename: [], archive: [], skipped: [] };
  const eligible = new Set(items.map((i) => i.id));
  // Elle seçeneklerin adları: aynı adlı ürün için seçenek açılmaz (grupta ad tekil).
  const taken = new Set(options.filter((o) => !o.sourceItemId && !o.archivedAt).map((o) => normKey(o.name)));
  const bySource = new Map<string, SourceOptionRow[]>();
  for (const o of options) if (o.sourceItemId) bySource.set(o.sourceItemId, [...(bySource.get(o.sourceItemId) ?? []), o]);
  for (const item of items) {
    const rows = bySource.get(item.id) ?? [];
    const live = rows.find((o) => !o.archivedAt);
    const target = live ?? rows[0];
    const key = normKey(item.name);
    if (taken.has(key)) {
      plan.skipped.push(item.name);
      if (live) plan.archive.push(live.id);
      continue;
    }
    taken.add(key);
    if (!target) plan.create.push(item);
    else if (!live) plan.restore.push({ id: target.id, item });
    else if (live.name !== item.name || !sameI18n(live.nameI18n, item.nameI18n)) plan.rename.push({ id: live.id, item });
    // Aynı ürüne bağlı fazladan açık seçenek (eşzamanlı yazımdan) arşivlenir.
    for (const extra of rows) if (extra !== target && !extra.archivedAt) plan.archive.push(extra.id);
  }
  for (const o of options) if (o.sourceItemId && !o.archivedAt && !eligible.has(o.sourceItemId) && !plan.archive.includes(o.id)) plan.archive.push(o.id);
  return plan;
}

export const planChanges = (p: SourcePlan) => p.create.length + p.restore.length + p.rename.length + p.archive.length;

/** Kaynak kategorideki seçenek olabilecek ürünler (yalnız o kategori; alt kategoriler değil). */
export function sourceItems(tx: Tx, businessId: string, categoryIds: string[]) {
  return tx.posMenuItem.findMany({
    where: { businessId, menuCategoryId: { in: categoryIds }, kind: 'ITEM', archivedAt: null, active: true },
    select: { id: true, name: true, nameI18n: true, menuCategoryId: true },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
  });
}

export interface SyncResult {
  created: number;
  restored: number;
  renamed: number;
  archived: number;
  skipped: string[];
}

/**
 * Grubu kaynak kategorisiyle eşitler (grup başına kilitli; aynı anda iki
 * eşitleme aynı ürüne iki seçenek açmaz). Kaynağı boş grupta hiçbir şey yapmaz.
 * `actor` verilirse ya da değişiklik olursa denetim kaydı yazılır.
 */
export async function syncSourceGroup(tx: Tx, groupId: string, actor: { accountId: string; userId?: string | null } | null, auto = false): Promise<SyncResult> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-option-source:' + groupId}, 0))`;
  const g = await tx.posOptionGroup.findUnique({ where: { id: groupId }, select: { id: true, accountId: true, businessId: true, name: true, sourceCategoryId: true } });
  const empty: SyncResult = { created: 0, restored: 0, renamed: 0, archived: 0, skipped: [] };
  if (!g?.sourceCategoryId) return empty;
  const [items, options] = await Promise.all([
    sourceItems(tx, g.businessId, [g.sourceCategoryId]),
    tx.posOption.findMany({ where: { groupId }, select: { id: true, name: true, nameI18n: true, sourceItemId: true, archivedAt: true, sortOrder: true }, orderBy: [{ archivedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }] }),
  ]);
  const plan = planSourceSync(items, options);
  const i18n = (v: unknown) => (v ?? null) as Prisma.InputJsonValue;
  const now = new Date();
  if (plan.archive.length) await tx.posOption.updateMany({ where: { id: { in: plan.archive } }, data: { archivedAt: now } });
  for (const r of plan.restore) await tx.posOption.update({ where: { id: r.id }, data: { archivedAt: null, name: r.item.name, nameI18n: i18n(r.item.nameI18n) } });
  for (const r of plan.rename) await tx.posOption.update({ where: { id: r.id }, data: { name: r.item.name, nameI18n: i18n(r.item.nameI18n) } });
  let sort = options.reduce((m, o) => Math.max(m, o.sortOrder), -1);
  for (const item of plan.create) {
    sort += 1;
    await tx.posOption.create({
      data: { accountId: g.accountId, groupId, name: item.name, nameI18n: i18n(item.nameI18n), priceDelta: 0, isDefault: false, active: true, saleKey: optionSaleKey(g.name, item.name), sortOrder: sort, sourceItemId: item.id },
    });
  }
  const result: SyncResult = { created: plan.create.length, restored: plan.restore.length, renamed: plan.rename.length, archived: plan.archive.length, skipped: plan.skipped };
  if (planChanges(plan) || actor) {
    await audit(tx, actor ?? { accountId: g.accountId }, {
      action: 'pos.option_group_source_synced',
      entityType: 'PosOptionGroup',
      entityId: groupId,
      meta: { name: g.name, categoryId: g.sourceCategoryId, ...result, skipped: plan.skipped.slice(0, 20), ...(auto ? { auto: true } : {}) },
    });
  }
  return result;
}

type LiveGroup = { id: string; sourceCategoryId: string | null; options: { id: string; name: string; nameI18n: Prisma.JsonValue | null; sourceItemId: string | null; active: boolean }[] };

/**
 * Okuma anında tutarlılık: kaynaklı gruplarda fark varsa yazılabilir
 * oturumda eşitler (`true` döner; çağıran yeniden okumalı), salt okunurda
 * grupların seçeneklerini bellekte düzeltir.
 */
export async function refreshSourceGroups(tx: Tx, businessId: string, groups: LiveGroup[]): Promise<boolean> {
  const sourced = groups.filter((g) => g.sourceCategoryId);
  if (!sourced.length) return false;
  const items = await sourceItems(tx, businessId, [...new Set(sourced.map((g) => g.sourceCategoryId!))]);
  const drifted = new Map<string, { items: SourceItem[]; plan: SourcePlan }>();
  for (const g of sourced) {
    if (drifted.has(g.id)) continue;
    const mine = items.filter((i) => i.menuCategoryId === g.sourceCategoryId);
    const plan = planSourceSync(mine, g.options.map((o) => ({ ...o, archivedAt: null })));
    // Yalnız atlanan (aynı adlı elle seçenek) fark sayılmaz; her okumada yazmayalım.
    if (planChanges(plan)) drifted.set(g.id, { items: mine, plan });
  }
  if (!drifted.size) return false;
  if (!currentRequestMeta().readOnly) {
    for (const id of drifted.keys()) await syncSourceGroup(tx, id, null, true);
    return true;
  }
  for (const g of sourced) {
    const d = drifted.get(g.id);
    if (!d) continue;
    const gone = new Set(d.plan.archive);
    const names = new Map(d.plan.rename.map((r) => [r.id, r.item]));
    g.options = g.options.filter((o) => !gone.has(o.id)).map((o) => (names.has(o.id) ? { ...o, name: names.get(o.id)!.name, nameI18n: (names.get(o.id)!.nameI18n ?? null) as Prisma.JsonValue } : o));
  }
  return false;
}
