/**
 * POS-1b: fiyatın uygulanması ve ileri tarihli fiyat.
 *
 * İleri tarihli fiyat (`PosMenuPriceSchedule`) zamanı gelince ürünün
 * varsayılan fiyatı (şube boşsa) ya da o şubenin fiyatı olur. Ayrı bir
 * zamanlayıcı yoktur: katalog, satış paketi ve adisyon okunmadan önce
 * `applyDuePrices` zamanı gelmiş kayıtları uygular (Kardo'daki gibi elle
 * "POS'a aktar" gerekmez, terminal paketi ETag'iyle yeni fiyatı alır). Her
 * uygulama 38. aşamanın fiyat değişikliği kaydına `changedAt = effectiveFrom`
 * ile yazılır. Aynı kayıt iki terminalden aynı anda uygulanmaz: kayıt
 * `appliedAt` boşken satır kilidiyle sahiplenilir.
 */
import type { Tx } from '../db/prisma.service';
import { effectivePrice } from './catalog.service';
import { recordPriceChanges } from './sales-bridge';

export interface PriceActor {
  accountId: string;
  businessId: string;
  changedById: string | null;
  changedByName: string | null;
}

type ItemWithPrices = { id: string; name: string; code: string | null; price: number; active: boolean; archivedAt: Date | null; prices: { branchId: string; price: number | null; available: boolean }[] };

/**
 * Varsayılan fiyatı değiştirir; kendi fiyatı olmayan şubelerde geçerli fiyat
 * değiştiği için o şubelere fiyat değişikliği yazılır. `tag` kayıt kimliğini
 * tekil kılar (aynı ürün aynı anda iki kez değişmez).
 */
export async function applyDefaultPrice(tx: Tx, a: PriceActor, item: ItemWithPrices, price: number, reason: string | null, at: Date, tag: string) {
  if (item.price === price) return false;
  await tx.posMenuItem.update({ where: { id: item.id }, data: { price, ...(a.changedByName ? { updatedByName: a.changedByName } : {}) } });
  const branches = await tx.branch.findMany({ where: { businessId: a.businessId, archivedAt: null }, select: { id: true } });
  const own = new Set(item.prices.filter((p) => p.price !== null).map((p) => p.branchId));
  await recordPriceChanges(
    tx,
    a,
    branches
      .filter((b) => !own.has(b.id))
      .map((b) => ({ branchId: b.id, externalId: `pos:${item.id}:${b.id}:${tag}`, productName: item.name, productCode: item.code, category: null, oldPrice: item.price, newPrice: price, reason, changedById: a.changedById, changedByName: a.changedByName, changedAt: at })),
  );
  return true;
}

/** Bir şubenin fiyatını değiştirir (satış durumu korunur). */
export async function applyBranchPrice(tx: Tx, a: PriceActor, item: ItemWithPrices, branchId: string, price: number, reason: string | null, at: Date, tag: string) {
  const prev = item.prices.find((p) => p.branchId === branchId);
  const before = effectivePrice(item, prev);
  await tx.posMenuItemPrice.upsert({
    where: { itemId_branchId: { itemId: item.id, branchId } },
    create: { accountId: a.accountId, itemId: item.id, branchId, price, available: prev?.available ?? true, updatedByName: a.changedByName },
    update: { price, updatedByName: a.changedByName },
  });
  if (before.price === price) return false;
  await recordPriceChanges(tx, a, [
    { branchId, externalId: `pos:${item.id}:${branchId}:${tag}`, productName: item.name, productCode: item.code, category: null, oldPrice: before.price, newPrice: price, reason, changedById: a.changedById, changedByName: a.changedByName, changedAt: at },
  ]);
  return true;
}

/**
 * menu2: ürünün bir şubedeki satış kanalı fiyatını yazar (`pos_channel_prices`,
 * hedef `item:<id>`). Fiyat değiştiyse `true`.
 */
export async function applyChannelPrice(tx: Tx, accountId: string, itemId: string, branchId: string, channel: string, price: number) {
  const key = { branchId, channel, target: `item:${itemId}` };
  const prev = await tx.posChannelPrice.findUnique({ where: { branchId_channel_target: key }, select: { price: true } });
  if (prev?.price === price) return false;
  await tx.posChannelPrice.upsert({ where: { branchId_channel_target: key }, create: { accountId, ...key, price }, update: { price } });
  return true;
}

export const scheduleReason = (reason: string | null) => (reason ? `İleri tarihli fiyat: ${reason}` : 'İleri tarihli fiyat');

/** İşletmede zamanı gelmiş ileri tarihli fiyatları uygular; uygulanan sayısını döner. */
export async function applyDuePrices(tx: Tx, accountId: string, businessId: string, now = new Date()): Promise<number> {
  const due = await tx.posMenuPriceSchedule.findMany({
    where: { businessId, appliedAt: null, cancelledAt: null, effectiveFrom: { lte: now } },
    // Aynı anda şube fiyatı önce: varsayılan fiyat o şubeye ayrıca yazılmaz.
    orderBy: [{ effectiveFrom: 'asc' }, { branchId: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
    select: { id: true },
  });
  let n = 0;
  for (const { id } of due) {
    // Sahiplen: aynı anda gelen ikinci istek satır kilidinde bekler, sonra boş bulur.
    const claim = await tx.posMenuPriceSchedule.updateMany({ where: { id, appliedAt: null, cancelledAt: null }, data: { appliedAt: now } });
    if (claim.count !== 1) continue;
    const s = await tx.posMenuPriceSchedule.findUnique({ where: { id } });
    if (!s) continue;
    const item = await tx.posMenuItem.findUnique({ where: { id: s.itemId }, include: { prices: true } });
    if (!item || item.archivedAt) continue;
    const a: PriceActor = { accountId, businessId, changedById: s.createdById, changedByName: s.createdByName };
    const tag = `sch-${s.id}`;
    if (s.channel) {
      // menu2: kanal fiyatı (şube zorunlu); şubenin ürün fiyatına dokunulmaz.
      if (!s.branchId) continue;
      const branch = await tx.branch.findUnique({ where: { id: s.branchId }, select: { businessId: true, archivedAt: true } });
      if (!branch || branch.businessId !== businessId || branch.archivedAt) continue;
      await applyChannelPrice(tx, accountId, item.id, s.branchId, s.channel, s.price);
    } else if (s.branchId) {
      const branch = await tx.branch.findUnique({ where: { id: s.branchId }, select: { businessId: true, archivedAt: true } });
      if (!branch || branch.businessId !== businessId || branch.archivedAt) continue;
      await applyBranchPrice(tx, a, item, s.branchId, s.price, scheduleReason(s.reason), s.effectiveFrom, tag);
    } else {
      await applyDefaultPrice(tx, a, item, s.price, scheduleReason(s.reason), s.effectiveFrom, tag);
    }
    n += 1;
  }
  return n;
}
