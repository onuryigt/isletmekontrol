/**
 * Yalnız müşteri uygulamasında geçen indirim: ürün ya da kategori başına yüzde. Seçilen fiyat
 * kaynağının üstüne uygulanır, bu yüzden fiyat değişince indirimli fiyat da değişir. Menü, sepet hesabı ve
 * adisyona yazılan satır aynı kanal adını (`appChannelOf`) taşır; üçü ayrı tutar veremez.
 */
import { BadRequestException } from '@nestjs/common';
import type { Tx } from '../../db/prisma.service';
import type { Settings } from '../delivery/settings';
import type { MenuDefs } from '../option-defs';
import type { AppDiscountDto, AppSettings } from './app-settings.dto';
import { categoryParents } from './menu-rules';
import { priceSourceOf } from './price-source';

const PREFIX = 'APP:';

/** Uygulama siparişinin fiyat kanalı. İndirim yoksa yalnız kaynağın adıdır. */
export function appChannelOf(cfg: Pick<Settings, 'qr' | 'kiosk' | 'app'>): string {
  const source = priceSourceOf(cfg, 'APP');
  return cfg.app?.discounts?.length ? PREFIX + source : source;
}

/** `APP:TAKEAWAY` → kaynak TAKEAWAY, üstüne uygulama indirimi. */
export const splitAppChannel = (channel: string) => channel.startsWith(PREFIX) ? { source: channel.slice(PREFIX.length), app: true } : { source: channel, app: false };

/** Tanımlardaki ürün fiyatını indirir; ürün → düşülen tutar. Seçenek ve menü bölümü farkları değişmez. */
export async function applyAppDiscounts(tx: Tx, branchId: string, defs: MenuDefs): Promise<Map<string, number>> {
  const off = new Map<string, number>();
  const branch = await tx.branch.findUniqueOrThrow({ where: { id: branchId }, select: { businessId: true } });
  const [row] = await tx.$queryRaw<{ rules: AppDiscountDto[] | null }[]>`SELECT settings->'app'->'discounts' AS rules FROM pos_delivery_settings WHERE branch_id = ${branchId}::uuid`;
  if (!row?.rules?.length) return off;
  const rules = new Map(row.rules.map((r) => [r.target, r.percentBp]));
  const parents = await categoryParents(tx, branch.businessId);
  const rateOf = (itemId: string, categoryId: string | null | undefined) => {
    const own = rules.get('item:' + itemId);
    if (own !== undefined) return own;
    const seen = new Set<string>();
    for (let id = categoryId; id && !seen.has(id); id = parents.get(id)) {
      const rate = rules.get('category:' + id);
      if (rate !== undefined) return rate;
      seen.add(id);
    }
    return 0;
  };
  for (const item of defs.items.values()) {
    const amount = Math.round(item.price * rateOf(item.id, defs.rows.get(item.id)?.menuCategoryId) / 10_000);
    if (amount <= 0) continue;
    item.price -= amount;
    off.set(item.id, amount);
  }
  return off;
}

/** Hedefler bu işletmenin olmalı. Sonradan arşivlenen ürünün kayıtlı satırı (`saved`) kalabilir. */
export async function checkAppDiscounts(tx: Tx, businessId: string, rules: AppDiscountDto[], saved: AppSettings['discounts'] = []) {
  const known = new Set(saved.map((r) => r.target));
  const ids = (kind: string) => rules.filter((r) => r.target.startsWith(kind) && !known.has(r.target)).map((r) => r.target.slice(kind.length));
  const items = ids('item:'), categories = ids('category:');
  const found = (items.length ? await tx.posMenuItem.count({ where: { businessId, id: { in: items } } }) : 0)
    + (categories.length ? await tx.posMenuCategory.count({ where: { businessId, id: { in: categories } } }) : 0);
  if (found !== items.length + categories.length) throw new BadRequestException('İndirim yapılacak ürün ya da kategori bulunamadı.');
}
