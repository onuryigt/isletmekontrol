import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import type { Tx } from '../../db/prisma.service';
import { inBranchOrder } from '../branch-order/branch-order';
import { byItem } from '../catalog-rows';
import { effectivePrice } from '../catalog.service';
import { branchListPrices } from '../price-lists/price-lists';
import { i18nOf } from '../catalog-extras';
import type { BranchScope } from '../delivery/settings';
import { settings } from '../delivery/settings';
import { menuToken } from './menu';
import { contentOf, rankIn } from './channel-content';
import { priceSourceOf } from './price-source';
import { appUrl } from '../../mail/mail';
import { categoryParents, hasWindow, viewAllows, windowText, type MenuView } from './menu-rules';
import { branchSlugs, setSlug, slugUrl, suggestSlug } from './menu-slug';
import type { QrViewDto } from './menu-admin.dto';

async function actorName(tx: Tx, access: Access) {
  const me = await tx.membership.findUnique({ where: { id: access.membershipId }, select: { user: { select: { fullName: true } } } });
  return me?.user.fullName ?? null;
}

/** Görünüme girebilecek ürünler: satışta, açık fiyatsız ve QR'da gizlenmemiş. Fiyat ve stok katalogdan gelir. */
async function menuRows(tx: Tx, s: BranchScope) {
  const { qr } = await settings(tx, s);
  const hidden = new Set(qr.products.filter(p => p.hidden).map(p => p.itemId));
  const rows = await tx.posMenuItem.findMany({
    where: { businessId: s.businessId, active: true, archivedAt: null, openPrice: false },
    select: { id: true, name: true, menuCategoryId: true },
  });
  return rows.filter(r => !hidden.has(r.id));
}

function counts(view: Pick<MenuView, 'categoryIds' | 'itemIds'>, rows: { id: string; menuCategoryId: string | null }[], parents: Map<string, string | null>) {
  const items = rows.filter(r => viewAllows(view, r, parents));
  return { itemCount: items.length, categoryCount: new Set(items.map(i => i.menuCategoryId ?? '-')).size };
}

export async function qrMenuOverview(tx: Tx, s: BranchScope) {
  const [views, rows, parents, categories, areas, tables, slugs, branch] = await Promise.all([
    tx.posQrMenuView.findMany({ where: { accountId: s.accountId, branchId: s.branchId, archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }),
    menuRows(tx, s),
    categoryParents(tx, s.businessId),
    tx.posMenuCategory.findMany({ where: { businessId: s.businessId, archivedAt: null }, select: { id: true, name: true, parentId: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
    tx.posArea.findMany({ where: { branchId: s.branchId, archivedAt: null }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    tx.posTable.findMany({ where: { branchId: s.branchId, archivedAt: null, area: { archivedAt: null } }, select: { id: true, name: true, areaId: true }, orderBy: { name: 'asc' } }),
    branchSlugs(tx, s),
    tx.branch.findFirst({ where: { id: s.branchId }, select: { name: true } }),
  ]);
  return {
    baseUrl: appUrl() + '/menu/',
    suggestion: suggestSlug(branch?.name ?? ''),
    branchUrl: appUrl() + '/menu#' + menuToken({ accountId: s.accountId, branchId: s.branchId, tableId: null }),
    slugs, categories, areas, tables,
    items: rows.map(r => ({ id: r.id, name: r.name, categoryId: r.menuCategoryId })),
    views: views.map(v => ({
      id: v.id, name: v.name, active: v.active, categoryIds: v.categoryIds, itemIds: v.itemIds, areaIds: v.areaIds, tableIds: v.tableIds,
      startTime: v.startTime, endTime: v.endTime, days: v.days, sortOrder: v.sortOrder, updatedAt: v.updatedAt, updatedByName: v.updatedByName,
      hours: hasWindow({ from: v.startTime, to: v.endTime, days: v.days }) ? windowText({ from: v.startTime, to: v.endTime, days: v.days }) : null,
      slug: slugs.find(x => x.active && x.viewId === v.id)?.slug ?? null,
      ...counts(v, rows, parents),
    })),
  };
}

async function checkView(tx: Tx, s: BranchScope, dto: QrViewDto) {
  const uniq = <T,>(ids: T[]) => [...new Set(ids)];
  const data = { ...dto, categoryIds: uniq(dto.categoryIds), itemIds: uniq(dto.itemIds), areaIds: uniq(dto.areaIds), tableIds: uniq(dto.tableIds), days: uniq(dto.days).sort((x, y) => x - y) };
  if (!!data.startTime !== !!data.endTime || (data.startTime && data.startTime === data.endTime)) {
    throw new BadRequestException('Başlangıç ve bitiş saatini birlikte ve farklı girin; ya da ikisini de boş bırakın.');
  }
  const [cats, items, areas, tables] = await Promise.all([
    tx.posMenuCategory.count({ where: { businessId: s.businessId, id: { in: data.categoryIds } } }),
    tx.posMenuItem.count({ where: { businessId: s.businessId, id: { in: data.itemIds } } }),
    tx.posArea.count({ where: { branchId: s.branchId, id: { in: data.areaIds } } }),
    tx.posTable.count({ where: { branchId: s.branchId, id: { in: data.tableIds } } }),
  ]);
  if (cats !== data.categoryIds.length || items !== data.itemIds.length) throw new BadRequestException('Seçilen kategori ya da ürün bu işletmede yok.');
  if (areas !== data.areaIds.length || tables !== data.tableIds.length) throw new BadRequestException('Seçilen bölüm ya da masa bu şubede yok.');
  return { ...data, startTime: data.startTime || null, endTime: data.endTime || null, sortOrder: data.sortOrder ?? 0 };
}

export async function createView(tx: Tx, s: BranchScope, access: Access, dto: QrViewDto) {
  const data = await checkView(tx, s, dto);
  const row = await tx.posQrMenuView.create({ data: { ...data, accountId: s.accountId, branchId: s.branchId, updatedByName: await actorName(tx, access) } });
  await audit(tx, access, { action: 'pos.qr_view_created', entityType: 'PosQrMenuView', entityId: row.id, meta: { branchId: s.branchId, name: row.name } });
  return { id: row.id };
}

async function findView(tx: Tx, s: BranchScope, id: string) {
  const row = await tx.posQrMenuView.findFirst({ where: { id, accountId: s.accountId, branchId: s.branchId, archivedAt: null } });
  if (!row) throw new NotFoundException('Menü görünümü bulunamadı.');
  return row;
}

export async function updateView(tx: Tx, s: BranchScope, access: Access, id: string, dto: QrViewDto) {
  const old = await findView(tx, s, id);
  const data = await checkView(tx, s, dto);
  await tx.posQrMenuView.update({ where: { id }, data: { ...data, updatedByName: await actorName(tx, access) } });
  const changed = (Object.keys(data) as (keyof typeof data)[]).filter(k => JSON.stringify(data[k]) !== JSON.stringify((old as Record<string, unknown>)[k]));
  await audit(tx, access, { action: 'pos.qr_view_updated', entityType: 'PosQrMenuView', entityId: id, meta: { branchId: s.branchId, name: data.name, changed } });
  return { id };
}

/** Kaldırılan görünümün adresi de emekliye ayrılır (eski adres yönlendirecek hedef bulamaz, bulunamadı döner). */
export async function archiveView(tx: Tx, s: BranchScope, access: Access, id: string) {
  const row = await findView(tx, s, id);
  await tx.posQrMenuView.update({ where: { id }, data: { archivedAt: new Date(), active: false } });
  await tx.posQrMenuSlug.updateMany({ where: { accountId: s.accountId, viewId: id, retiredAt: null }, data: { retiredAt: new Date() } });
  await audit(tx, access, { action: 'pos.qr_view_archived', entityType: 'PosQrMenuView', entityId: id, meta: { branchId: s.branchId, name: row.name } });
  return { ok: true };
}

export async function changeSlug(tx: Tx, s: BranchScope, access: Access, viewId: string | null, slug: string | null) {
  const result = await setSlug(tx, s, viewId, slug);
  if (result.slug !== null || result.previous !== null) {
    await audit(tx, access, { action: 'pos.qr_slug_changed', entityType: 'Branch', entityId: s.branchId, meta: { viewId, slug: result.slug, previous: result.previous } });
  }
  return { slug: result.slug, url: result.slug ? slugUrl(result.slug) : null, previous: result.previous };
}

export type PrintOptions = { lang: string; description: boolean; allergens: boolean; calories: boolean; qr: boolean; viewId?: string };

const OTHER: Record<string, string> = { tr: 'Diğer', en: 'Other', de: 'Weitere', fr: 'Autres', ar: 'أخرى' };

/** Basılı menünün verisi: QR menünün fiyatı, QR menüdeki sıra/açıklama/alerjen, seçilen dil. */
export async function printedMenu(tx: Tx, s: BranchScope, opts: PrintOptions) {
  const { qr } = await settings(tx, s);
  const view = opts.viewId ? await findView(tx, s, opts.viewId) : null;
  const parents = await categoryParents(tx, s.businessId);
  const [central, prices, channel, categories, branch, slug] = await Promise.all([
    tx.posMenuItem.findMany({
      where: { businessId: s.businessId, active: true, archivedAt: null, openPrice: false },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    }),
    tx.posMenuItemPrice.findMany({ where: { branchId: s.branchId }, select: { itemId: true, price: true, available: true } }),
    tx.posChannelPrice.findMany({ where: { branchId: s.branchId, channel: priceSourceOf({ qr }, 'QR'), target: { startsWith: 'item:' } }, select: { target: true, price: true } }),
    tx.posMenuCategory.findMany({ where: { businessId: s.businessId, archivedAt: null }, select: { id: true, name: true, nameI18n: true, sortOrder: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
    tx.branch.findFirst({ where: { id: s.branchId }, select: { name: true, business: { select: { name: true } } } }),
    tx.posQrMenuSlug.findFirst({ where: { accountId: s.accountId, branchId: s.branchId, viewId: view?.id ?? null, retiredAt: null } }),
  ]);
  const rows = await inBranchOrder(tx, s.branchId, central);
  const listed = await branchListPrices(tx, s.branchId);
  const lang = opts.lang;
  const local = (name: string, names: unknown) => lang === 'tr' ? name : ((i18nOf(names) as Record<string, string>)[lang] || name);
  const groups = new Map<string, { name: string; items: { name: string; price: number; description?: string; allergens?: string; calories?: number; hours?: string }[] }>();
  const order = new Map(categories.map((c, i) => [c.id, i]));
  const pricesOf = byItem(prices);
  const channelPrice = new Map(channel.map((p) => [p.target, p.price]));
  const sorted = rows.map(r => ({ r, meta: qr.products.find(p => p.itemId === r.id) }))
    .filter(({ r, meta }) => !meta?.hidden && effectivePrice(r, pricesOf(r.id)[0]).available && viewAllows(view, r, parents))
    .sort((a, b) => (order.get(a.r.menuCategoryId ?? '') ?? 1e6) - (order.get(b.r.menuCategoryId ?? '') ?? 1e6) || rankIn(a.meta, 'QR', a.r.sortOrder) - rankIn(b.meta, 'QR', b.r.sortOrder));
  for (const { r, meta } of sorted) {
    const cat = categories.find(c => c.id === r.menuCategoryId);
    const key = cat?.id ?? '-';
    const group = groups.get(key) ?? { name: cat ? local(cat.name, cat.nameI18n) : (OTHER[lang] ?? OTHER.en), items: [] };
    const content = contentOf(meta, 'QR');
    group.items.push({
      name: content.name ? local(content.name, content.names) : local(r.name, r.nameI18n), price: channelPrice.get('item:' + r.id) ?? listed.get(r.id) ?? effectivePrice(r, pricesOf(r.id)[0]).price,
      description: opts.description ? meta?.description || undefined : undefined,
      allergens: opts.allergens ? meta?.allergens || undefined : undefined,
      calories: opts.calories ? meta?.calories ?? undefined : undefined,
      hours: hasWindow(meta) ? windowText(meta!) : undefined,
    });
    groups.set(key, group);
  }
  const link = slug ? slugUrl(slug.slug) : appUrl() + '/menu#' + menuToken({ accountId: s.accountId, branchId: s.branchId, tableId: null });
  return {
    title: branch?.business.name ?? '', subtitle: [branch?.name, view?.name].filter(Boolean).join(' · '),
    groups: [...groups.values()], qrUrl: opts.qr ? link : null, lang,
  };
}
