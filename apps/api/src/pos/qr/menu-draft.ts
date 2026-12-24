/**
 * QR menü taslağı: içerik değişikliği yayımlanana kadar misafire, siparişe ve
 * kioska geçmez. Yayımlama tek işlemdir; değiştirdiği içeriği saklar ve geri
 * alınabilir. Menü yayında mı, sipariş alıyor mu gibi işletim anahtarları
 * taslağa girmez, bugünkü uçtan hemen geçer.
 */
import { isDeepStrictEqual } from 'node:util';
import { ConflictException, NotFoundException } from '@nestjs/common';
import type { PosQrMenuVersion } from '@prisma/client';
import type { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import type { Tx } from '../../db/prisma.service';
import { actorName } from '../../finance/finance-common';
import type { MenuContentDto, MenuDto } from '../delivery/delivery.dto';
import { checkMenuContent, json, mergeMenu, saveSettings, settings, type BranchScope } from '../delivery/settings';
import { loadMenuDefs } from '../option-defs';
import type { PublishDraftDto, SaveDraftDto, UndoPublishDto } from './menu-draft.dto';

const CONTENT_KEYS = [
  'color', 'theme', 'logo', 'cover', 'slides', 'wifi', 'wifiQr', 'social', 'instagram', 'facebook', 'website', 'reviews',
  'showRequestPrice', 'suggestions', 'priceSource', 'products',
] as const satisfies readonly (keyof MenuContentDto)[];
/** Şubede saklanan son yayın sayısı. */
const KEEP = 20;
const conflict = (code: string, message: string) => new ConflictException({ statusCode: 409, code, message });

/** Kayıtlı ayarın yalnız içerik alanları (JSON'da göründüğü biçimde). */
export const menuContent = (qr: MenuContentDto) => json(Object.fromEntries(CONTENT_KEYS.map((k) => [k, qr[k]]))) as unknown as MenuContentDto;
/** İçeriği değiştirir, işletim anahtarlarını olduğu gibi bırakır. */
export function withContent(qr: MenuDto, content: MenuContentDto): MenuDto {
  const rest: Record<string, unknown> = { ...qr };
  for (const k of CONTENT_KEYS) delete rest[k];
  return { ...rest, ...content } as unknown as MenuDto;
}
const same = (a: unknown, b: unknown) => isDeepStrictEqual(json(a), json(b));
const saved = (v: unknown) => v as MenuContentDto;

/** Değişen alanlar ve değişen, eklenen ya da çıkan ürün satırları. */
function difference(from: MenuContentDto, to: MenuContentDto) {
  const rows = (c: MenuContentDto) => new Map(c.products.map((p) => [p.itemId, p]));
  const a = rows(from), b = rows(to);
  return {
    fields: CONTENT_KEYS.filter((k) => k !== 'products' && !isDeepStrictEqual(from[k], to[k])),
    itemIds: [...new Set([...a.keys(), ...b.keys()])].filter((id) => !isDeepStrictEqual(a.get(id), b.get(id))),
  };
}
const openDraft = (tx: Tx, s: BranchScope) => tx.posQrMenuVersion.findFirst({ where: { accountId: s.accountId, branchId: s.branchId, status: 'DRAFT' } });
const lastPublished = (tx: Tx, s: BranchScope) => tx.posQrMenuVersion.findFirst({ where: { accountId: s.accountId, branchId: s.branchId, status: 'PUBLISHED' }, orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }] });

function draftView(d: PosQrMenuVersion, live: MenuContentDto) {
  const content = saved(d.content);
  return { revision: d.revision, content, changes: difference(live, content), stale: !same(d.base, live), updatedAt: d.updatedAt, updatedByName: d.updatedByName };
}

export async function readDraft(tx: Tx, s: BranchScope) {
  const live = menuContent((await settings(tx, s)).qr);
  const draft = await openDraft(tx, s);
  const last = await lastPublished(tx, s);
  const history = await tx.posQrMenuVersion.findMany({
    where: { accountId: s.accountId, branchId: s.branchId, status: { not: 'DRAFT' } }, orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }], take: KEEP,
    select: { id: true, status: true, publishedAt: true, publishedByName: true, undoneAt: true, undoneByName: true },
  });
  return {
    live, draft: draft && draftView(draft, live),
    history: history.map((h) => ({ ...h, canUndo: h.id === last?.id })),
  };
}

export async function saveDraft(tx: Tx, s: BranchScope, access: Access, dto: SaveDraftDto) {
  // Yayın ve ayar değişikliğiyle aynı şube kilidi.
  const { qr } = await settings(tx, s, true);
  const live = menuContent(qr);
  const old = await openDraft(tx, s);
  if ((old?.revision ?? null) !== dto.revision) throw conflict('QR_DRAFT_CHANGED', 'Taslak başka bir ekranda değişti. Yenileyip tekrar deneyin.');
  checkMenuContent(s, dto.content, await loadMenuDefs(tx, s.businessId, s.branchId, null));
  const content = menuContent(mergeMenu((old ? saved(old.content) : live) as MenuDto, dto.content as MenuDto));
  const updatedByName = await actorName(tx, access);
  const row = old
    ? await tx.posQrMenuVersion.update({ where: { id: old.id }, data: { content: json(content), revision: { increment: 1 }, updatedByName } })
    : await tx.posQrMenuVersion.create({ data: { accountId: s.accountId, branchId: s.branchId, content: json(content), base: json(live), updatedByName } });
  return draftView(row, live);
}

export async function discardDraft(tx: Tx, s: BranchScope, access: Access) {
  await settings(tx, s, true);
  const { count } = await tx.posQrMenuVersion.deleteMany({ where: { accountId: s.accountId, branchId: s.branchId, status: 'DRAFT' } });
  if (count) await audit(tx, access, { action: 'pos.qr_menu_draft_discarded', entityType: 'Branch', entityId: s.branchId });
  return { ok: true };
}

/** Bu arada silinen ürünün satırı menüye taşınmaz. */
async function alive(tx: Tx, s: BranchScope, content: MenuContentDto) {
  const { items } = await loadMenuDefs(tx, s.businessId, s.branchId, null);
  return { ...content, products: content.products.filter((p) => items.has(p.itemId)) };
}

export async function publishDraft(tx: Tx, s: BranchScope, access: Access, dto: PublishDraftDto) {
  const cfg = await settings(tx, s, true);
  const draft = await openDraft(tx, s);
  if (!draft) throw new NotFoundException('Yayımlanacak taslak yok.');
  if (draft.revision !== dto.revision) throw conflict('QR_DRAFT_CHANGED', 'Taslak başka bir ekranda değişti. Yenileyip tekrar deneyin.');
  const live = menuContent(cfg.qr);
  if (!dto.force && !same(draft.base, live)) throw conflict('QR_MENU_CHANGED', 'Yayındaki menü bu arada değişti. Yine de devam ederseniz o değişiklikler silinir.');
  const content = menuContent(await alive(tx, s, saved(draft.content)));
  cfg.qr = withContent(cfg.qr, content);
  await saveSettings(tx, s, cfg);
  const publishedByName = await actorName(tx, access);
  await tx.posQrMenuVersion.update({ where: { id: draft.id }, data: { status: 'PUBLISHED', content: json(content), base: json(live), publishedAt: new Date(), publishedByName } });
  const old = await tx.posQrMenuVersion.findMany({ where: { accountId: s.accountId, branchId: s.branchId, status: { not: 'DRAFT' } }, orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }], skip: KEEP, select: { id: true } });
  if (old.length) await tx.posQrMenuVersion.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
  const { fields, itemIds } = difference(live, content);
  await audit(tx, access, { action: 'pos.qr_menu_published', entityType: 'Branch', entityId: s.branchId, meta: { versionId: draft.id, fields, items: itemIds.length } });
  return readDraft(tx, s);
}

/** Son yayını geri alır; içeriği taslak olur (açık taslak varsa o korunur). */
export async function undoPublish(tx: Tx, s: BranchScope, access: Access, dto: UndoPublishDto) {
  const cfg = await settings(tx, s, true);
  const last = await lastPublished(tx, s);
  if (!last || last.id !== dto.id) throw conflict('QR_PUBLISH_NOT_LAST', 'Yalnız en son yayın geri alınabilir.');
  const live = menuContent(cfg.qr);
  if (!dto.force && !same(last.content, live)) throw conflict('QR_MENU_CHANGED', 'Yayındaki menü bu arada değişti. Yine de devam ederseniz o değişiklikler silinir.');
  const content = menuContent(await alive(tx, s, saved(last.base)));
  cfg.qr = withContent(cfg.qr, content);
  await saveSettings(tx, s, cfg);
  const undoneByName = await actorName(tx, access);
  await tx.posQrMenuVersion.update({ where: { id: last.id }, data: { status: 'UNDONE', undoneAt: new Date(), undoneByName } });
  const draft = await openDraft(tx, s);
  if (!draft) await tx.posQrMenuVersion.create({ data: { accountId: s.accountId, branchId: s.branchId, content: json(last.content), base: json(content), updatedByName: undoneByName } });
  // Açık taslak geri alınan yayının üstüne açılmışsa temeli de geri gelen menüdür.
  else if (same(draft.base, live)) await tx.posQrMenuVersion.update({ where: { id: draft.id }, data: { base: json(content), revision: { increment: 1 } } });
  await audit(tx, access, { action: 'pos.qr_menu_unpublished', entityType: 'Branch', entityId: s.branchId, meta: { versionId: last.id } });
  return readDraft(tx, s);
}

/** Ön izleme için taslak içeriği; taslak yoksa yayındaki içerik. */
export async function draftContent(tx: Tx, s: BranchScope) {
  const draft = await openDraft(tx, s);
  return draft ? saved(draft.content) : menuContent((await settings(tx, s)).qr);
}
