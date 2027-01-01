/**
 * Satış ekranında parti engeli.
 *
 * Bir şubenin satış deposunda (is_sales) bir hammaddenin geri çağrılan,
 * karantinadaki ya da son kullanma tarihi geçmiş partilerinde kalan varsa ve kullanılabilir miktar (depo bakiyesi
 * − engelli parti kalanı) sıfır ya da altındaysa, o hammaddeyi reçetesinin
 * temel satırlarında kullanan satış ürünleri (menü reçetesi → kasadaki ürün
 * anahtarı) satış ekranında sistemce "tükendi" işaretlenir: `pos_stock_outs`
 * satırı, sebep `LOT_BLOCKED`, işaretleyen "Parti engeli". Yarı mamul
 * reçetesi satışta hammaddelerine açılıyorsa engel yarı mamulden menüye taşınır.
 *
 * Eşitleme yalnız kendi koyduğu satırları siler; başka sebepli (elle konmuş)
 * işaretlere dokunmaz, elle işaretli ürüne ikinci satır da açmaz.
 *
 * Aynı satış anahtarlı seçenek birden çok menü reçetesinde tanımlıysa yalnız
 * hepsinin malzemesi engelliyken kapanır (işaret şube genelidir).
 *
 * Seçenek grubundaki satırlar (opsiyon reçeteleri) ürünü kapatmaz: aynı ürün
 * başka seçenekle satılabilir. Bunun yerine o seçenek kapanır: menü
 * reçetesindeki opsiyonun satırlarında kullanılabilir stoğu kalmayan hammadde
 * (ya da ona açılan yarı mamul) varsa, aynı satış anahtarlı (`sale_key`)
 * kasadaki seçenek (`pos_options`) şubede `pos_stock_outs.option_id` satırıyla
 * "tükendi" olur; engel kalkınca satır silinir.
 */
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { LOT_BLOCKED } from '../pos/stock-out-reasons';
import { Dec, ZERO } from './stock';
import { removeStockOuts } from '../pos/stock-out-locks';

export const LOT_BLOCK_SETTER = 'Parti engeli';

/** Engelli parti koşulu: geri çağrılmış ya da karantinada. */
export const BLOCKED_LOT_WHERE: Prisma.StockLotWhereInput = { OR: [{ recallId: { not: null } }, { quarantinedAt: { not: null } }] };

/**
 * Satış ekranı için engelli parti: geri çağrılmış, karantinada ya da son
 * kullanma tarihi geçmiş. `today`, deponun şubesinin (yoksa işletmenin) saat
 * dilimindeki bugünün UTC gece yarısıdır (son kullanma tarihi DATE olarak
 * UTC gece yarısında tutulur); tarihi bugünden önce olan parti engellidir.
 * Gün dönümünde engel `LotExpiryScheduler` ile kendiliğinden konur.
 */
export function blockedLotWhere(today: Date): Prisma.StockLotWhereInput {
  return { OR: [{ recallId: { not: null } }, { quarantinedAt: { not: null } }, { expiryDate: { lt: today } }] };
}

/** Saat dilimindeki bugünün UTC gece yarısı (DATE karşılaştırması için). */
export function localToday(timeZone: string, now = new Date()): Date {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  return new Date(`${day}T00:00:00Z`);
}

/** Depoların "bugün"ü: şubenin, yoksa işletmenin saat dilimiyle. */
async function warehouseTodays(tx: Tx, warehouseIds: string[], now = new Date()): Promise<Map<string, Date>> {
  const rows = await tx.stockWarehouse.findMany({
    where: { id: { in: warehouseIds } },
    select: { id: true, branch: { select: { timezone: true, business: { select: { timezone: true } } } } },
  });
  return new Map(rows.map((w) => [w.id, localToday(w.branch.timezone ?? w.branch.business.timezone ?? 'Europe/Istanbul', now)]));
}

export interface LotBlockScope {
  businessIds?: string[];
  branchIds?: string[];
}

export interface LotBlockResult {
  /** İşareti değişen şubeler (satış ekranına yenileme olayı gönderilir). */
  changedBranchIds: string[];
  added: number;
  removed: number;
}

/** Depo × ürün başına engelli parti kalanı. */
async function blockedSums(tx: Tx, warehouseIds: string[], productIds?: string[], now = new Date()) {
  const out = new Map<string, Dec>();
  if (!warehouseIds.length) return out;
  // Saat dilimine göre aynı "bugün"ü paylaşan depolar tek sorguda.
  const todays = await warehouseTodays(tx, warehouseIds, now);
  const byDay = new Map<number, string[]>();
  for (const id of warehouseIds) {
    const t = (todays.get(id) ?? localToday('Europe/Istanbul', now)).getTime();
    byDay.set(t, [...(byDay.get(t) ?? []), id]);
  }
  for (const [t, ids] of byDay) {
    const rows = await tx.stockLot.groupBy({
      by: ['warehouseId', 'productId'],
      where: { warehouseId: { in: ids }, remaining: { gt: 0 }, ...(productIds ? { productId: { in: productIds } } : {}), ...blockedLotWhere(new Date(t)) },
      _sum: { remaining: true },
    });
    for (const r of rows) out.set(`${r.warehouseId}|${r.productId}`, r._sum.remaining ?? ZERO);
  }
  return out;
}

/**
 * Şubelerin satış ekranı parti engellerini eşitler. Kapsam verilmezse hiçbir şey
 * yapmaz. Aynı işlem (tx) içinde çağrılır; satış ekranı olayını çağıran gönderir.
 */
export async function syncLotBlocks(tx: Tx, accountId: string, scope: LotBlockScope): Promise<LotBlockResult> {
  const result: LotBlockResult = { changedBranchIds: [], added: 0, removed: 0 };
  const where: Prisma.BranchWhereInput[] = [];
  if (scope.branchIds?.length) where.push({ id: { in: scope.branchIds } });
  if (scope.businessIds?.length) where.push({ businessId: { in: scope.businessIds } });
  if (!where.length) return result;
  const branches = await tx.branch.findMany({ where: { OR: where }, select: { id: true, businessId: true } });
  if (!branches.length) return result;
  const branchIds = branches.map((b) => b.id);

  const warehouses = await tx.stockWarehouse.findMany({ where: { branchId: { in: branchIds }, isSales: true, archivedAt: null }, select: { id: true, branchId: true } });
  const blocked = await blockedSums(tx, warehouses.map((w) => w.id));
  const existing = await tx.posStockOut.findMany({ where: { branchId: { in: branchIds }, OR: [{ menuItemId: { not: null } }, { optionId: { not: null } }] }, select: { id: true, branchId: true, menuItemId: true, optionId: true, reason: true } });
  const systemRows = existing.filter((e) => e.reason === LOT_BLOCKED);
  const markKey = (branchId: string, e: { menuItemId: string | null; optionId: string | null }) => (e.menuItemId ? `${branchId}|m|${e.menuItemId}` : `${branchId}|o|${e.optionId}`);
  if (!blocked.size && !systemRows.length) return result;

  // Şube başına kullanılabilir miktarı kalmayan hammaddeler.
  const branchOfWarehouse = new Map(warehouses.map((w) => [w.id, w.branchId]));
  const blockedKeys = [...blocked.keys()].map((k) => k.split('|') as [string, string]);
  const levels = blockedKeys.length
    ? await tx.stockLevel.findMany({ where: { OR: blockedKeys.map(([warehouseId, productId]) => ({ warehouseId, productId })) }, select: { warehouseId: true, productId: true, quantity: true } })
    : [];
  const levelOf = new Map(levels.map((l) => [`${l.warehouseId}|${l.productId}`, l.quantity]));
  const perBranch = new Map<string, Map<string, { level: Dec; blocked: Dec }>>();
  for (const [warehouseId, productId] of blockedKeys) {
    const branchId = branchOfWarehouse.get(warehouseId)!;
    const m = perBranch.get(branchId) ?? new Map<string, { level: Dec; blocked: Dec }>();
    const cur = m.get(productId) ?? { level: ZERO, blocked: ZERO };
    cur.level = cur.level.add(levelOf.get(`${warehouseId}|${productId}`) ?? ZERO);
    cur.blocked = cur.blocked.add(blocked.get(`${warehouseId}|${productId}`) ?? ZERO);
    m.set(productId, cur);
    perBranch.set(branchId, m);
  }
  const blockedProducts = new Map<string, Set<string>>();
  for (const [branchId, m] of perBranch) {
    const set = new Set([...m].filter(([, v]) => v.blocked.gt(0) && v.level.sub(v.blocked).lte(0)).map(([p]) => p));
    if (set.size) blockedProducts.set(branchId, set);
  }

  // Reçeteler: hammadde → menü ürün anahtarı (yarı mamul üzerinden de).
  const businessIds = [...new Set(branches.filter((b) => blockedProducts.has(b.id)).map((b) => b.businessId))];
  const recipes = businessIds.length
    ? await tx.stockRecipe.findMany({
        where: { businessId: { in: businessIds }, archivedAt: null, ignored: false },
        select: {
          businessId: true,
          kind: true,
          productKey: true,
          stockProductId: true,
          explodeOnSale: true,
          lines: { where: { optionId: null }, select: { productId: true } },
          options: { where: { saleKey: { not: null } }, select: { saleKey: true, lines: { select: { productId: true } } } },
        },
      })
    : [];
  const keysOf = new Map<string, Set<string>>();
  const optionKeysOf = new Map<string, Set<string>>();
  for (const b of branches) {
    const raw = blockedProducts.get(b.id);
    if (!raw) continue;
    const set = new Set(raw);
    const mine = recipes.filter((r) => r.businessId === b.businessId);
    for (let depth = 0; depth < 8; depth++) {
      let grew = false;
      for (const r of mine) {
        if (r.kind !== 'SEMI' || !r.stockProductId || !r.explodeOnSale || set.has(r.stockProductId)) continue;
        if (r.lines.some((l) => set.has(l.productId))) {
          set.add(r.stockProductId);
          grew = true;
        }
      }
      if (!grew) break;
    }
    const keys = new Set(mine.filter((r) => r.kind === 'MENU' && r.productKey && r.lines.some((l) => set.has(l.productId))).map((r) => r.productKey!));
    if (keys.size) keysOf.set(b.id, keys);
    // Seçenek kapanması şube genelidir (ürün başına değil): aynı satış anahtarlı
    // seçenek başka bir menü reçetesinde engelsiz malzemeyle tanımlıysa o üründe
    // hâlâ satılabilir, kapatılmaz. Yalnız bütün tanımları engelliyse kapanır.
    const menuOptions = mine.filter((r) => r.kind === 'MENU').flatMap((r) => r.options);
    const blockedOpt = (o: (typeof menuOptions)[number]) => o.lines.some((l) => set.has(l.productId));
    const optKeys = new Set(menuOptions.filter(blockedOpt).map((o) => o.saleKey!).filter((k) => menuOptions.every((o) => o.saleKey !== k || blockedOpt(o))));
    if (optKeys.size) optionKeysOf.set(b.id, optKeys);
  }
  const allKeys = [...new Set([...keysOf.values()].flatMap((s) => [...s]))];
  const items = allKeys.length
    ? await tx.posMenuItem.findMany({ where: { businessId: { in: businessIds }, productKey: { in: allKeys }, archivedAt: null }, select: { id: true, businessId: true, productKey: true, name: true } })
    : [];
  const allOptionKeys = [...new Set([...optionKeysOf.values()].flatMap((s) => [...s]))];
  const options = allOptionKeys.length
    ? await tx.posOption.findMany({
        where: { saleKey: { in: allOptionKeys }, archivedAt: null, group: { businessId: { in: businessIds }, archivedAt: null } },
        select: { id: true, name: true, saleKey: true, group: { select: { name: true, businessId: true } } },
      })
    : [];

  const changed = new Set<string>();
  const existingOf = new Map(existing.map((e) => [markKey(e.branchId, e), e]));
  const wanted = new Set<string>();
  const create: Prisma.PosStockOutCreateManyInput[] = [];
  for (const b of branches) {
    const keys = keysOf.get(b.id) ?? new Set<string>();
    for (const item of items) {
      if (item.businessId !== b.businessId || !keys.has(item.productKey)) continue;
      const k = markKey(b.id, { menuItemId: item.id, optionId: null });
      wanted.add(k);
      if (existingOf.has(k)) continue; // Elle ya da önceden konmuş işaret: dokunulmaz.
      create.push({ accountId, branchId: b.id, menuItemId: item.id, name: item.name, remaining: null, remainingMilli: 0, reason: LOT_BLOCKED, setByName: LOT_BLOCK_SETTER });
      changed.add(b.id);
    }
    const optKeys = optionKeysOf.get(b.id);
    if (!optKeys) continue;
    for (const opt of options) {
      if (opt.group.businessId !== b.businessId || !optKeys.has(opt.saleKey)) continue;
      const k = markKey(b.id, { menuItemId: null, optionId: opt.id });
      if (wanted.has(k)) continue;
      wanted.add(k);
      if (existingOf.has(k)) continue;
      create.push({ accountId, branchId: b.id, optionId: opt.id, name: `${opt.group.name}: ${opt.name}`, remaining: null, remainingMilli: 0, reason: LOT_BLOCKED, setByName: LOT_BLOCK_SETTER });
      changed.add(b.id);
    }
  }
  const stale = systemRows.filter((r) => !wanted.has(markKey(r.branchId, r)));
  if (stale.length) {
    result.removed = await removeStockOuts(tx, accountId, { id: { in: stale.map((r) => r.id) }, reason: LOT_BLOCKED }, 'lot');
    stale.forEach((r) => changed.add(r.branchId));
  }
  if (create.length) result.added = (await tx.posStockOut.createMany({ data: create, skipDuplicates: true })).count;
  result.changedBranchIds = [...changed];
  return result;
}

/** Şubelerdeki parti engeli işaretleri (ekranda bilgi için). */
export async function lotBlockMarks(tx: Tx, branchIds: string[]) {
  if (!branchIds.length) return [];
  return tx.posStockOut.findMany({
    where: { branchId: { in: branchIds }, reason: LOT_BLOCKED },
    select: { id: true, branchId: true, menuItemId: true, optionId: true, name: true, createdAt: true },
    orderBy: [{ name: 'asc' }],
  });
}

/**
 * Satıştan düşümde: engelli parti yüzünden kullanılabilir stoğu yetmeyen
 * hammaddeler (`consumption` işaretli; çıkış eksidir). Depo bakiyesi yetiyor
 * ama engelli parti düşülünce yetmiyorsa listeye girer.
 */
export async function lotBlockedShortfall(tx: Tx, warehouseId: string, consumption: [string, Dec][]): Promise<string[]> {
  const outgoing = consumption.filter(([, q]) => q.isNegative());
  if (!outgoing.length) return [];
  const ids = outgoing.map(([p]) => p);
  const blocked = await blockedSums(tx, [warehouseId], ids);
  if (!blocked.size) return [];
  const levels = await tx.stockLevel.findMany({ where: { warehouseId, productId: { in: ids } }, select: { productId: true, quantity: true } });
  const levelOf = new Map(levels.map((l) => [l.productId, l.quantity]));
  return outgoing
    .filter(([p, q]) => {
      const b = blocked.get(`${warehouseId}|${p}`) ?? ZERO;
      return b.gt(0) && (levelOf.get(p) ?? ZERO).sub(b).add(q).isNegative();
    })
    .map(([p]) => p);
}

/**
 * Satış düşümünden sonra: verilen depo × ürünlerde engelli parti varsa
 * eşitlenmesi gereken şubeler (düşüm kullanılabilir miktarı sıfıra indirmiş
 * ya da iade artırmış olabilir). Engelli parti yoksa satış ekranı işareti
 * değişmez; boş döner.
 */
export async function branchesNeedingLotSync(tx: Tx, touched: Map<string, Set<string>>): Promise<string[]> {
  const warehouseIds = [...touched.keys()];
  if (!warehouseIds.length) return [];
  const productIds = [...new Set([...touched.values()].flatMap((s) => [...s]))];
  if (!productIds.length) return [];
  // Aday seçimi: en ileri saat dilimindeki bugün (UTC+14) bile kapsansın; kesin hesap eşitlemede.
  const widest = new Date(Date.now() + 14 * 3_600_000);
  const hits = await tx.stockLot.findMany({
    where: { warehouseId: { in: warehouseIds }, productId: { in: productIds }, remaining: { gt: 0 }, ...blockedLotWhere(new Date(Date.UTC(widest.getUTCFullYear(), widest.getUTCMonth(), widest.getUTCDate()))) },
    select: { warehouseId: true, productId: true, branchId: true },
  });
  return [...new Set(hits.filter((h) => touched.get(h.warehouseId)?.has(h.productId)).map((h) => h.branchId))];
}
