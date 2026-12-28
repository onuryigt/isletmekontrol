import { Body, ConflictException, Controller, ForbiddenException, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, Equals, IsArray, IsInt, IsObject, IsString, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { randomUUID } from 'node:crypto';
import type { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import { CurrentAccess, RequirePermission } from '../../common/decorators';
import { PrismaService, Tx } from '../../db/prisma.service';
import { tmsg } from '../../i18n/msg';
import { productKeyOf } from '../../sales/normalized';
import { normKey } from '../../sales/parse';
import { actorName } from '../../stock/stock-common';
import { adminScope, saveSettings, settings } from '../delivery/settings';
import { clearQrRows, recordBatch, revivable, reviveItems } from '../setup/batches';

class ApplyItemDto {
  @IsString() @Matches(/\S/) @Matches(/^[^\0]*$/) @MaxLength(120) name!: string;
  @IsString() @Matches(/\S/) @Matches(/^[^\0]*$/) @MaxLength(60) category!: string;
  @IsString() @Matches(/^[^\0]*$/) @MaxLength(300) description!: string;
  @IsInt() @Min(0) @Max(100_000_000) price!: number;
  @IsInt() @Min(0) @Max(10_000) taxRateBp!: number;
}
export class ApplyMenuDto {
  @Equals(true) confirmed!: true;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @IsObject({ each: true })
  @ValidateNested({ each: true }) @Type(() => ApplyItemDto) items!: ApplyItemDto[];
}

@Controller('pos/onboarding/:branchId')
@RequirePermission('POS_MANAGE')
export class OnboardingApplyController {
  constructor(private db: PrismaService) {}

  @Post('apply')
  apply(@CurrentAccess() access: Access, @Param('branchId', ParseUUIDPipe) branchId: string, @Body() dto: ApplyMenuDto) {
    return this.db.run(access, tx => applyMenu(tx, access, branchId, dto), { timeoutMs: 30000 });
  }
}

const key = (s: string) => normKey(s.normalize('NFC'));
export async function applyMenu(tx: Tx, access: Access, branchId: string, dto: ApplyMenuDto) {
  const scope = await adminScope(tx, access, branchId);
  const { accountId, businessId } = scope;
  if (!access.coversBusiness('POS_MANAGE', businessId)) {
    throw new ForbiddenException('Menü tüm işletmeye aittir. İşletme düzeyinde katalog yetkisi gerekli.');
  }

  // A second onboarding wizard in another branch shares this catalog; so do Excel and sample imports.
  for (const k of ['pos-product-import:', 'pos-onboarding:']) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${k + businessId},0))`;
  // Geri alınan yüklemenin ürünleri yeniden yüklenince kendi kimlikleriyle açılır; yalnız bu listedekilerin eski QR satırı kalkar.
  const back = await revivable(tx, businessId);
  await clearQrRows(tx, businessId, [...new Set(dto.items.flatMap(row => back.get(productKeyOf(row.name.trim().normalize('NFC'), null)) ?? []))], branchId);
  const cfg = await settings(tx, scope, true);
  const where = { accountId, businessId };
  const categories = await tx.posMenuCategory.findMany({
    where, select: { id: true, name: true, archivedAt: true, kind: true, showOnPos: true, productCategoryId: true, sortOrder: true },
  });
  const products = await tx.posMenuItem.findMany({ where, select: { productKey: true, name: true, sortOrder: true } });
  const previousQrCount = cfg.qr.products.length;
  const archived = new Set(back.values());
  const used = new Set(products.filter(p => !back.has(p.productKey)).flatMap(p => [p.productKey, productKeyOf(p.name.normalize('NFC'), null)]));
  const available = new Map<string, { id: string; name: string; productCategoryId: string | null } | null>();
  let catOrder = 0;
  for (const category of categories) {
    catOrder = Math.max(catOrder, category.sortOrder + 1);
    const k = key(category.name);
    const blocked = available.has(k) || category.archivedAt || category.kind !== 'MAIN' || !category.showOnPos;
    available.set(k, blocked ? null : category);
  }

  const updatedByName = await actorName(tx, access);
  const newCategories: Prisma.PosMenuCategoryCreateManyInput[] = [];
  const newItems: Prisma.PosMenuItemCreateManyInput[] = [];
  const items: { id: string; name: string; category: string }[] = [];
  // Sorunlu satırların hepsi birlikte bildirilir; kişi 150 satırlık menüde tek tek denemez.
  const refused: { row: number; reason: 'NAME' | 'CATEGORY' }[] = [];
  let order = products.reduce((max, p) => Math.max(max, p.sortOrder + 1), 0);
  for (const [idx, row] of dto.items.entries()) {
    const name = row.name.trim().normalize('NFC');
    const productKey = productKeyOf(name, null);
    if (used.has(productKey)) {
      refused.push({ row: idx + 1, reason: 'NAME' });
      continue;
    }
    used.add(productKey);
    const categoryName = row.category.trim().normalize('NFC');
    const k = key(categoryName);
    let category = available.get(k);
    if (category === null) {
      refused.push({ row: idx + 1, reason: 'CATEGORY' });
      continue;
    }
    if (!category) {
      category = { id: randomUUID(), name: categoryName, productCategoryId: null };
      available.set(k, category);
      newCategories.push({ ...where, ...category, sortOrder: catOrder++ });
    }
    const id = back.get(productKey) ?? randomUUID();
    const sortOrder = order++;
    newItems.push({ ...where, id, name, productKey, menuCategoryId: category.id, productCategoryId: category.productCategoryId,
      price: row.price, taxRateBp: row.taxRateBp, sortOrder, updatedByName });
    items.push({ id, name, category: category.name });
    const description = row.description.trim();
    if (description) cfg.qr.products.push({ itemId: id, description, rank: Math.min(sortOrder, 10000), hidden: false, allergens: '' });
  }
  if (refused.length) {
    const [{ row: satir, reason }] = refused;
    throw new ConflictException({
      statusCode: 409, code: 'POS_ONBOARDING_ROWS', rows: refused,
      message: reason === 'NAME'
        ? tmsg('{satir}. satırdaki ürün dosyada, katalogda veya arşivde zaten var. Hiçbir ürün eklenmedi.', { satir })
        : tmsg('{satir}. satırdaki kategori belirsiz veya satışa uygun değil. Farklı bir kategori seçin.', { satir }),
    });
  }
  if (cfg.qr.products.length > 1000) throw new ConflictException('QR menü açıklama sınırı aşıldı. Hiçbir ürün eklenmedi.');
  if (newCategories.length) await tx.posMenuCategory.createMany({ data: newCategories });
  await reviveItems(tx, access, businessId, newItems.filter(i => archived.has(i.id!)) as (typeof newItems[number] & { id: string })[]);
  await tx.posMenuItem.createMany({ data: newItems.filter(i => !archived.has(i.id!)) });
  if (cfg.qr.products.length !== previousQrCount) await saveSettings(tx, scope, cfg);
  await recordBatch(tx, access, { businessId, source: 'AI', itemIds: items.map(i => i.id), groupIds: newCategories.map(c => c.id!) });
  await audit(tx, access, { action: 'pos.items_imported', entityType: 'Business', entityId: businessId,
    meta: { source: 'onboarding', branchId, created: items.length, categories: newCategories.length, skipped: 0 } });
  return { items };
}
