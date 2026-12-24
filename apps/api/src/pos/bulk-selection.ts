/**
 * Toplu işlemde seçilen ürünler: ya kimlik listesi ya da bir kategori (alt
 * kategorileriyle, arşivdekiler hariç). Seçimdeki tek ürün bile bu işletmede
 * yoksa hiçbirine dokunmadan 404 döner.
 */
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Access } from '../access/access';
import { idList } from '../db/id-list';
import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { descendants } from './menu-tree';

const PERM = 'POS_MANAGE';

export interface ItemSelection {
  businessId: string;
  ids?: string[];
  categoryId?: string;
}

export async function openBusiness(tx: Tx, businessId: string) {
  const b = await tx.business.findFirst({ where: { id: businessId, archivedAt: null }, select: { id: true, name: true } });
  if (!b) throw new NotFoundException('İşletme bulunamadı.');
  return b;
}

/** İşletmenin açık şubesi; başka işletmenin şubesi 404, yetki dışı şube 403. */
export async function openBranch(tx: Tx, access: Access, businessId: string, branchId: string) {
  const b = await tx.branch.findFirst({ where: { id: branchId, businessId, archivedAt: null }, select: { id: true, name: true, businessId: true } });
  if (!b) throw new NotFoundException('Şube bulunamadı.');
  if (!access.coversBranch(PERM, b)) throw new ForbiddenException('Bu şubenin fiyatlarını değiştirme yetkiniz yok.');
  return b;
}

export async function selectedIds(tx: Tx, accountId: string, s: ItemSelection): Promise<string[]> {
  if (!!s.ids?.length === !!s.categoryId) throw new BadRequestException({ statusCode: 400, code: 'POS_BULK_SELECTION', message: tmsg('Ürünleri ya da bir kategoriyi seçin.') });
  if (s.categoryId) {
    const cats = await tx.posMenuCategory.findMany({ where: { businessId: s.businessId }, select: { id: true, parentId: true, name: true } });
    if (!cats.some((c) => c.id === s.categoryId)) throw new NotFoundException('Kategori bulunamadı.');
    const tree = [s.categoryId, ...descendants(cats, s.categoryId).map((c) => c.id)];
    return (await tx.posMenuItem.findMany({ where: { businessId: s.businessId, archivedAt: null, menuCategoryId: { in: tree } }, select: { id: true } })).map((i) => i.id);
  }
  const ids = [...new Set(s.ids)];
  const [{ n }] = await tx.$queryRaw<{ n: number }[]>(Prisma.sql`
    SELECT count(*)::int AS n FROM ${idList(ids)} JOIN pos_menu_items i ON i.id = w.id
    WHERE i.account_id = ${accountId}::uuid AND i.business_id = ${s.businessId}::uuid`);
  if (n !== ids.length) throw new NotFoundException('Seçili ürünlerden bazıları bulunamadı; sayfayı yenileyip yeniden deneyin.');
  return ids;
}

/** Ekrandaki ön izleme eskidiyse yazmadan durur: onaylanan sayı ile yazılan sayı hep aynıdır. */
export function assertExpected(expected: number | undefined, changed: number) {
  if (expected === undefined || expected === changed) return;
  throw new ConflictException({ statusCode: 409, code: 'POS_BULK_STALE', expected, changed, message: tmsg('Katalog ön izlemeden sonra değişti; ön izlemeyi yenileyip yeniden onaylayın.') });
}
