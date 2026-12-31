/**
 * Depodaki mal bütün taleplere yetmiyorsa kime ne kadar gitmeli
 * (docs/sozlesme/talep-paylasimi.md). Onaylanmış talepler ayrılır; kalan mal,
 * bekleyen talepler arasında şubelerin stoğu aynı gün biterek dağıtılır.
 * Yalnız okur; karar onay ekranında verilir.
 */
import type { StockProductRequestLine } from '@prisma/client';

import type { Access } from '../access/access';
import type { Tx } from '../db/prisma.service';
import { convertQuantity, type Dec, dec, ZERO } from './stock';
import { type StockBranch, unitMap, visibleBranches } from './stock-common';
import { dailyUseByPair } from './stock-lot-leftover';
import { lineRemaining } from './stock-request-shipments';

const STOCK_READERS = ['STOCK_VIEW', 'STOCK_ENTRY', 'STOCK_MANAGE', 'STOCK_TRANSFER'] as const;
/** Tedarik eden şube de bu maldan satıyorsa kendine en çok bu kadar günlük ayırır. */
export const KEEP_DAYS = 7;

export interface Claim {
  id: string;
  asked: number;
  /** Elinde duran ve yolda olan. */
  stock: number;
  /** Günlük kullanım; bilinmiyorsa ya da kullanmıyorsa null. */
  perDay: number | null;
}

/** Pay adımı: koli katı, adetli üründe 1, ötekinde dağıtılan miktarın üç hanesi (12 kg için 0,1 kg). */
export function shareStep(free: number, pack: number | null, whole: boolean): number {
  if (pack && pack > 0 && free >= pack) return pack;
  if (whole) return 1;
  return Math.max(0.0001, 10 ** (Math.floor(Math.log10(Math.max(free, 0.0001))) - 2));
}

/**
 * Hızı bilinen şubeler aynı güne kadar yetecek biçimde doldurulur (önce ilk
 * bitecek olan). Hızı bilinmeyen, istediği miktarın payını alır. Kimse
 * istediğinden çoğunu almaz, toplam eldekini aşmaz.
 */
export function shareOut(free: number, claims: Claim[], step: number): Map<string, number> {
  const out = new Map(claims.map((c) => [c.id, 0]));
  const asked = claims.reduce((s, c) => s + c.asked, 0);
  if (!(free > 0) || !(asked > 0)) return out;
  if (asked <= free) return new Map(claims.map((c) => [c.id, c.asked]));
  const paced = claims.filter((c) => c.perDay);
  for (const c of claims) if (!c.perDay) out.set(c.id, (free * c.asked) / asked);
  const want = paced.reduce((s, c) => s + c.asked, 0);
  const pool = Math.min(want, free - [...out.values()].reduce((s, v) => s + v, 0));
  const give = (c: Claim, days: number) => Math.min(c.asked, Math.max(0, days * c.perDay! - c.stock));
  let low = 0;
  let high = Math.max(0, ...paced.map((c) => (c.stock + c.asked) / c.perDay!));
  for (let i = 0; i < 60; i++) {
    const mid = (low + high) / 2;
    if (paced.reduce((s, c) => s + give(c, mid), 0) > pool) high = mid;
    else low = mid;
  }
  for (const c of paced) out.set(c.id, give(c, low));
  // Aşağı yuvarlanır; artan, adım adım en erken bitecek olana gider.
  const tiny = step * 1e-6;
  for (const c of claims) {
    const v = out.get(c.id)!;
    out.set(c.id, v >= c.asked - tiny ? c.asked : Math.floor((v + tiny) / step) * step);
  }
  let rest = free - [...out.values()].reduce((s, v) => s + v, 0);
  const rank = (c: Claim) => (c.perDay ? (c.stock + out.get(c.id)!) / c.perDay : (out.get(c.id)! / c.asked) * (high || 1));
  for (;;) {
    const next = claims
      .map((c) => ({ c, add: Math.min(step, c.asked - out.get(c.id)!) }))
      .filter((x) => x.add > tiny && x.add <= rest + tiny)
      .sort((a, b) => rank(a.c) - rank(b.c))[0];
    if (!next) break;
    out.set(next.c.id, out.get(next.c.id)! + next.add);
    rest -= next.add;
  }
  return new Map([...out].map(([id, v]) => [id, Math.round(v * 10_000) / 10_000]));
}

const r1 = (n: number) => Math.round(n * 10) / 10;

export interface ShareTarget {
  supplyWarehouseId: string;
  supplyBranchId: string;
  productIds: string[];
}

/** Yalnız yetmeyen ürünler döner. */
export async function requestShares(tx: Tx, access: Access, t: ShareTarget) {
  const requests = await tx.stockProductRequest.findMany({
    where: { supplyBranchId: t.supplyBranchId, supplyWarehouseId: t.supplyWarehouseId, status: { in: ['PENDING', 'APPROVED', 'PARTIAL'] } },
    select: { id: true, documentNo: true, status: true, branchId: true, businessId: true, supplyBusinessId: true, neededDate: true },
    orderBy: [{ createdAt: 'asc' }, { documentNo: 'asc' }],
  });
  if (!requests.some((r) => r.status === 'PENDING')) return [];
  const lines = await tx.stockProductRequestLine.findMany({ where: { requestId: { in: requests.map((r) => r.id) }, productId: { in: t.productIds } }, orderBy: { sortOrder: 'asc' } });
  const productIds = [...new Set(lines.map((l) => l.productId))];
  if (!productIds.length) return [];
  const branchIds = [...new Set([t.supplyBranchId, ...requests.map((r) => r.branchId)])];
  const [cards, units, names, levels, blocked, moving, readable] = await Promise.all([
    tx.stockProduct.findMany({ where: { id: { in: productIds } }, select: { id: true, name: true, unitId: true, requestPackQuantity: true } }),
    unitMap(tx),
    tx.branch.findMany({ where: { id: { in: branchIds } }, select: { id: true, name: true } }),
    tx.stockLevel.findMany({ where: { productId: { in: productIds }, warehouse: { branchId: { in: branchIds } } }, select: { productId: true, warehouseId: true, quantity: true, warehouse: { select: { branchId: true } } } }),
    tx.stockLot.findMany({ where: { warehouseId: t.supplyWarehouseId, productId: { in: productIds }, remaining: { gt: 0 }, OR: [{ recallId: { not: null } }, { quarantinedAt: { not: null } }] }, select: { productId: true, remaining: true } }),
    tx.stockTransferLine.findMany({
      where: { OR: [{ productId: { in: productIds }, transfer: { status: 'PREPARING', sourceWarehouseId: t.supplyWarehouseId } }, { targetProductId: { in: productIds }, transfer: { status: { in: ['PREPARING', 'IN_TRANSIT'] }, targetBranchId: { in: branchIds } } }] },
      select: { productId: true, targetProductId: true, baseQuantity: true, targetQuantity: true, transfer: { select: { status: true, sourceWarehouseId: true, sourceBranchId: true, targetBranchId: true } } },
    }),
    visibleBranches(tx, access, STOCK_READERS, {}),
  ]);
  const seen = new Map<string, StockBranch>(readable.map((b) => [b.id, b]));
  const nameOf = new Map(names.map((b) => [b.id, b.name]));
  // Tedarik eden şubenin öteki şubelere gönderdiği, kendi kullanımı değildir.
  // Başka işletmenin kartı ayrıdır; hızı yalnız aynı işletmenin gördüğümüz şubesi için bilinir.
  const supplyBusiness = requests[0].supplyBusinessId;
  const known = branchIds.flatMap((id) => (seen.get(id)?.businessId === supplyBusiness ? [seen.get(id)!] : []));
  const use = await dailyUseByPair(tx, known.flatMap((b) => productIds.map((productId) => ({ branchId: b.id, productId, businessId: b.businessId, tz: b.tz }))), undefined, true);

  return cards.flatMap((card) => {
    const to = units.get(card.unitId)!;
    const base = (l: StockProductRequestLine, q: Dec) => convertQuantity(q, units.get(l.unitId)!, to);
    const mine = lines.filter((l) => l.productId === card.id);
    const sum = (list: Dec[]) => list.reduce((s, v) => s.add(v), ZERO);
    const reqLines = (id: string) => mine.filter((l) => l.requestId === id);
    const onHand = sum(levels.filter((l) => l.productId === card.id && l.warehouseId === t.supplyWarehouseId).map((l) => l.quantity));
    const reserved = sum([
      ...requests.filter((r) => r.status !== 'PENDING').flatMap((r) => reqLines(r.id).map((l) => base(l, lineRemaining(l)))),
      ...moving.filter((m) => m.productId === card.id && m.transfer.status === 'PREPARING' && m.transfer.sourceWarehouseId === t.supplyWarehouseId).map((m) => m.baseQuantity),
    ]);
    const free = Number(onHand.sub(sum(blocked.filter((b) => b.productId === card.id).map((b) => b.remaining))).sub(reserved));
    const pending = requests.filter((r) => r.status === 'PENDING' && reqLines(r.id).length).map((r) => ({ r, asked: Number(sum(reqLines(r.id).map((l) => base(l, l.quantity)))) }));
    const asked = pending.reduce((s, p) => s + p.asked, 0);
    if (!pending.length || asked <= free) return [];

    const paceOf = (branchId: string) => use.get(`${branchId}|${card.id}`) || null;
    /** Şubedeki bütün depolar ve yoldaki; tedarik deposunun kendisi sayılmaz. */
    const stockOf = (branchId: string) =>
      Math.max(0, Number(sum(levels.filter((l) => l.productId === card.id && l.warehouse.branchId === branchId && l.warehouseId !== t.supplyWarehouseId).map((l) => l.quantity)))) +
      Number(sum(moving.filter((m) => m.targetProductId === card.id && m.transfer.targetBranchId === branchId && m.transfer.sourceBranchId !== branchId).map((m) => m.targetQuantity)));
    const branches = [...new Set(pending.map((p) => p.r.branchId))];
    const claims: Claim[] = branches.map((id) => ({ id, asked: pending.filter((p) => p.r.branchId === id).reduce((s, p) => s + p.asked, 0), stock: paceOf(id) ? stockOf(id) : 0, perDay: paceOf(id) }));
    const own = paceOf(t.supplyBranchId);
    if (own && !branches.includes(t.supplyBranchId)) {
      const stock = stockOf(t.supplyBranchId);
      const need = own * KEEP_DAYS - stock;
      if (need > 0) claims.push({ id: t.supplyBranchId, asked: need, stock, perDay: own });
    }
    const pack = card.requestPackQuantity ? Number(card.requestPackQuantity) : null;
    const given = shareOut(Math.max(0, free), claims, shareStep(free, pack, to.family === 'PIECE'));
    const row = (c: Claim) => ({
      branchId: c.id,
      branchName: nameOf.get(c.id) ?? '',
      quantity: given.get(c.id)!,
      perDay: c.perDay,
      daysNow: c.perDay && r1(c.stock / c.perDay),
      daysAfter: c.perDay && r1((c.stock + given.get(c.id)!) / c.perDay),
    });
    const kept = claims.find((c) => !branches.includes(c.id));
    return [{
      productId: card.id,
      productName: card.name,
      unit: to.abbreviation,
      /** Ayrılan ve kullanılamayan düşüldükten sonra dağıtılabilecek. */
      free: Math.max(0, free),
      reserved: Number(reserved),
      asked,
      packQuantity: pack,
      keep: kept ? row(kept) : null,
      branches: claims.filter((c) => c !== kept).map((c) => {
        // Şubenin payı kendi taleplerine eskiden yeniye dağıtılır.
        let left = dec(given.get(c.id)!);
        return {
          ...row(c),
          asked: c.asked,
          hidden: !seen.has(c.id),
          requests: pending.filter((p) => p.r.branchId === c.id).map((p) => ({
            id: p.r.id,
            documentNo: p.r.documentNo,
            asked: p.asked,
            lines: reqLines(p.r.id).map((l) => {
              const need = base(l, l.quantity);
              const part = need.lte(left) ? need : left;
              left = left.sub(part);
              // Satırın kendi birimiyle; istenenden çok yazılmaz.
              return { lineId: l.id, quantity: Number(part.eq(need) ? l.quantity : convertQuantity(part, to, units.get(l.unitId)!)) };
            }),
          })),
        };
      }).sort((a, b) => (a.daysNow ?? Infinity) - (b.daysNow ?? Infinity) || a.branchName.localeCompare(b.branchName, 'tr')),
    }];
  });
}
