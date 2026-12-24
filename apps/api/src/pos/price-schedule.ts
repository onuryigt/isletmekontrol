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
 * `appliedAt` boşken satır kilidiyle sahiplenilir. Yazma `price-writer.ts`tedir.
 */
import type { PosMenuPriceSchedule } from '@prisma/client';

import { idList } from '../db/id-list';
import type { Tx } from '../db/prisma.service';
import { PriceActor, pricedItems, PriceWriter } from './price-writer';

type Due = Pick<PosMenuPriceSchedule, 'id' | 'itemId' | 'branchId' | 'channel' | 'price' | 'reason' | 'effectiveFrom' | 'createdById' | 'createdByName'>;

export const scheduleReason = (reason: string | null) => (reason ? `İleri tarihli fiyat: ${reason}` : 'İleri tarihli fiyat');

/**
 * İşletmede zamanı gelmiş ileri tarihli fiyatları uygular; uygulanan sayısını döner.
 * Kasa menüsü de bunu bekler: binlerce kayıt birkaç sorguda uygulanır.
 */
export async function applyDuePrices(tx: Tx, accountId: string, businessId: string, now = new Date()): Promise<number> {
  const where = { businessId, appliedAt: null, cancelledAt: null, effectiveFrom: { lte: now } };
  if (!(await tx.posMenuPriceSchedule.findFirst({ where, select: { id: true } }))) return 0;
  // Sahiplen: aynı anda gelen ikinci istek satır kilidinde bekler, sonra boş bulur. Kilit sırası sabittir.
  // Aynı anda şube fiyatı önce: varsayılan fiyat o şubeye ayrıca yazılmaz.
  // Kimlikler tek dizi değişkeniyle gider: kayıt sayısı sorgunun değişken sınırını (32.767) aşabilir.
  const due = await tx.$queryRaw<Due[]>`
    SELECT id::text AS id, item_id::text AS "itemId", branch_id::text AS "branchId", channel, price, reason, effective_from AS "effectiveFrom", created_by_id::text AS "createdById", created_by_name AS "createdByName"
    FROM pos_menu_price_schedules
    WHERE account_id = ${accountId}::uuid AND business_id = ${businessId}::uuid AND applied_at IS NULL AND cancelled_at IS NULL AND effective_from <= ${now}::timestamp
    ORDER BY effective_from, branch_id NULLS LAST, created_at, id FOR UPDATE`;
  if (!due.length) return 0;
  await tx.$executeRaw`UPDATE pos_menu_price_schedules s SET applied_at = ${now}::timestamp FROM ${idList(due.map((s) => s.id))} WHERE s.id = w.id AND s.account_id = ${accountId}::uuid`;
  const items = await pricedItems(tx, { accountId, businessId }, due.map((s) => s.itemId));
  const open = new Set((await tx.branch.findMany({ where: { businessId, archivedAt: null }, select: { id: true } })).map((b) => b.id));
  const w = await PriceWriter.open(tx, { accountId, businessId }, due.flatMap((s) => (s.channel && s.branchId ? [{ itemId: s.itemId, branchId: s.branchId }] : [])));
  let n = 0;
  for (const s of due) {
    const item = items.get(s.itemId);
    if (!item || item.archivedAt) continue;
    // Kanal fiyatında şube zorunlu; kapanmış şubeye fiyat yazılmaz.
    if (s.branchId ? !open.has(s.branchId) : s.channel) continue;
    const a: PriceActor = { accountId, businessId, changedById: s.createdById, changedByName: s.createdByName };
    const note = { reason: scheduleReason(s.reason), at: s.effectiveFrom, tag: `sch-${s.id}`,
      // Aynı kişinin aynı ana, aynı nedenle yazdığı fiyatlar tek iştir.
      work: { scheduled: true, reason: s.reason, batch: `at:${s.effectiveFrom.toISOString()}:${s.createdById ?? s.createdByName ?? ''}:${s.reason ?? ''}` } };
    // menu2: kanal fiyatı şubenin ürün fiyatına dokunmaz.
    if (s.channel) w.setChannel(a, item, s.branchId!, s.channel, s.price, note);
    else if (s.branchId) w.setBranch(a, item, s.branchId, s.price, note);
    else w.setDefault(a, item, s.price, note);
    n += 1;
  }
  await w.flush();
  return n;
}
