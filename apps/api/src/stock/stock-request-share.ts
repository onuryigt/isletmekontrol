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
  /** Elinde duran, yolda olan ve onaylanıp daha gitmemiş; hızı bilinmeyende yalnız onaylanmış olan. */
  stock: number;
  /** Günlük kullanım; bilinmiyorsa ya da kullanmıyorsa null. */
  perDay: number | null;
  /** Kendi pay adımı (koliyle isteyen şube); yazılmazsa ortak adım. */
  step?: number;
}

/** Pay adımı: koli katı, adetli üründe 1, ötekinde dağıtılan miktarın üç hanesi (12 kg için 0,1 kg). */
export function shareStep(free: number, pack: number | null, whole: boolean): number {
  if (pack && pack > 0 && free >= pack) return pack;
  if (whole) return 1;
  return Math.max(0.0001, 10 ** (Math.floor(Math.log10(Math.max(free, 0.0001))) - 2));
}

/**
 * Kesirsiz bölüşüm: bütün şubeler aynı güne kadar yetecek biçimde doldurulur
 * (önce ilk bitecek olan). Hızı bilinmeyenin isteği, önceden onaylananla birlikte
 * bir haftalık ihtiyaç sayılır; böylece herkes tek ölçüyle yarışır ve pay almayan
 * bir şubenin listede olması ötekilerin payını değiştirmez.
 */
export function rightsOf(free: number, claims: Claim[]): Map<string, number> {
  const wanted = claims.filter((c) => c.asked > 0);
  const give = (c: Claim, days: number) => Math.min(c.asked, Math.max(0, days * claimPace(c) - c.stock));
  if (!(free > 0)) return new Map(claims.map((c) => [c.id, 0]));
  if (sumOf(wanted, (c) => c.asked) <= free) return new Map(claims.map((c) => [c.id, c.asked]));
  let low = 0;
  let high = Math.max(...wanted.map((c) => (c.stock + c.asked) / claimPace(c)));
  for (let i = 0; i < 60; i++) {
    const mid = (low + high) / 2;
    if (sumOf(wanted, (c) => give(c, mid)) > free) high = mid;
    else low = mid;
  }
  return new Map(claims.map((c) => [c.id, c.asked > 0 ? give(c, low) : 0]));
}

const sumOf = (list: Claim[], f: (c: Claim) => number) => list.reduce((s, c) => s + f(c), 0);
const claimPace = (c: Claim) => c.perDay || (c.stock + c.asked) / KEEP_DAYS;

/**
 * Payları adıma oturtur. Kimse istediğinden çoğunu almaz, toplam eldekini aşmaz.
 * Adımı büyük olanlar (koliyle isteyenler) önce kendi haklarına sığan tam kolileri
 * alır; toplam haklarından artan, hakkı koliye en yakın olandan başlayarak koliye
 * tamamlanır. Son koli yukarı yuvarlanırsa öteki şubelerden biri payını
 * kaybetmemelidir. Kalan mal adetle isteyenlere yeniden bölünür.
 */
export function shareOut(free: number, claims: Claim[], step: number): Map<string, number> {
  const rights = rightsOf(free, claims);
  const asked = sumOf(claims, (c) => c.asked);
  if (!(free > 0) || !(asked > 0) || asked <= free) return rights;
  const stepOf = (c: Claim) => c.step ?? step;
  const least = Math.min(...claims.map(stepOf));
  const tiny = least * 1e-6;
  const floor = (c: Claim, v: number) => (v >= c.asked - tiny ? c.asked : Math.floor((v + tiny) / stepOf(c)) * stepOf(c));
  const coarse = claims.filter((c) => stepOf(c) > least + tiny);
  const fine = claims.filter((c) => !coarse.includes(c));

  /** Koliler belliyken adetle isteyenler: hakları yeniden bulunur, aşağı yuvarlanır. */
  const fill = (boxes: Map<string, number>) => {
    const own = rightsOf(free - sumOf(coarse, (c) => boxes.get(c.id)!), fine);
    return new Map([...boxes, ...fine.map((c): [string, number] => [c.id, floor(c, own.get(c.id)!)])]);
  };
  const boxes = new Map(coarse.map((c) => [c.id, floor(c, rights.get(c.id)!)]));
  const more = (c: Claim) => Math.min(stepOf(c), c.asked - boxes.get(c.id)!);
  const near = (c: Claim) => (rights.get(c.id)! - boxes.get(c.id)!) / stepOf(c);
  let spare = sumOf(coarse, (c) => rights.get(c.id)! - boxes.get(c.id)!);
  const queue = coarse.filter((c) => more(c) > tiny && near(c) > 1e-6).sort((a, b) => near(b) - near(a));
  for (const c of queue) {
    const add = more(c);
    if (add <= spare + tiny) boxes.set(c.id, boxes.get(c.id)! + add);
    else if (add <= 2 * spare + tiny && sumOf(coarse, (x) => boxes.get(x.id)!) + add <= free + tiny) {
      const tried = fill(new Map(boxes).set(c.id, boxes.get(c.id)! + add));
      if (fine.some((f) => rights.get(f.id)! >= stepOf(f) - tiny && tried.get(f.id)! < Math.min(stepOf(f), f.asked) - tiny)) continue;
      boxes.set(c.id, boxes.get(c.id)! + add);
    } else continue;
    spare -= add;
  }
  const out = fill(boxes);

  // Yuvarlamadan artan, adım adım en erken bitecek olana gider.
  let rest = free - sumOf(claims, (c) => out.get(c.id)!);
  for (;;) {
    const next = claims
      .map((c) => ({ c, add: Math.min(stepOf(c), c.asked - out.get(c.id)!) }))
      .filter((x) => x.add > tiny && x.add <= rest + tiny)
      .sort((a, b) => (a.c.stock + out.get(a.c.id)!) / claimPace(a.c) - (b.c.stock + out.get(b.c.id)!) / claimPace(b.c))[0];
    if (!next) break;
    out.set(next.c.id, out.get(next.c.id)! + next.add);
    rest -= next.add;
  }
  return new Map([...out].map(([id, v]) => [id, Math.round(v * 10_000) / 10_000]));
}

/** Stok birimindeki miktarın satır birimiyle karşılığı; yuvarlanınca eldekini aşmaz. */
function inUnit(quantity: Dec, unit: Parameters<typeof convertQuantity>[1], stock: Parameters<typeof convertQuantity>[1]): Dec {
  const q = convertQuantity(quantity, stock, unit);
  return convertQuantity(q, unit, stock).gt(quantity) ? q.sub('0.0001') : q;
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
    select: { id: true, documentNo: true, status: true, branchId: true, businessId: true, supplyBusinessId: true, neededDate: true, carriedFromRequestId: true, carriedFromTransferId: true },
    orderBy: [{ createdAt: 'asc' }, { documentNo: 'asc' }],
  });
  if (!requests.some((r) => r.status === 'PENDING')) return [];
  const lines = await tx.stockProductRequestLine.findMany({ where: { requestId: { in: requests.map((r) => r.id) }, productId: { in: t.productIds } }, orderBy: { sortOrder: 'asc' } });
  const productIds = [...new Set(lines.map((l) => l.productId))];
  if (!productIds.length) return [];
  /** "Sonraki sevkiyata bırak" ile kalan miktar: onaylıdır ama mal ayrılmamıştır, bekleyenlerle birlikte pay alır. */
  const waits = (r: (typeof requests)[number]) => r.status !== 'PENDING' && !!(r.carriedFromRequestId || r.carriedFromTransferId);
  const branchIds = [...new Set([t.supplyBranchId, ...requests.map((r) => r.branchId)])];
  const [cards, units, names, levels, blocked, moving, readable, coming] = await Promise.all([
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
    // Başka depodan onaylanmış, yola çıkmamış mal da şubenin beklediğidir.
    tx.stockProductRequest
      .findMany({
        where: { branchId: { in: branchIds }, status: { in: ['APPROVED', 'PARTIAL'] }, supplyBusinessId: requests[0].supplyBusinessId, supplyWarehouseId: { not: t.supplyWarehouseId }, carriedFromRequestId: null, carriedFromTransferId: null },
        select: { id: true, branchId: true, supplyBranchId: true },
      })
      .then(async (rows) => {
        const of = new Map(rows.map((r) => [r.id, r]));
        const list = rows.length ? await tx.stockProductRequestLine.findMany({ where: { requestId: { in: [...of.keys()] }, productId: { in: productIds } } }) : [];
        return list.map((line) => ({ line, request: of.get(line.requestId)! }));
      }),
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
      ...requests.filter((r) => r.status !== 'PENDING' && !waits(r)).flatMap((r) => reqLines(r.id).map((l) => base(l, lineRemaining(l)))),
      ...moving.filter((m) => m.productId === card.id && m.transfer.status === 'PREPARING' && m.transfer.sourceWarehouseId === t.supplyWarehouseId).map((m) => m.baseQuantity),
    ]);
    const free = Number(onHand.sub(sum(blocked.filter((b) => b.productId === card.id).map((b) => b.remaining))).sub(reserved));
    const pending = requests.filter((r) => r.status === 'PENDING' && reqLines(r.id).length).map((r) => ({ r, asked: Number(sum(reqLines(r.id).map((l) => base(l, l.quantity)))) }));
    const asked = pending.reduce((s, p) => s + p.asked, 0);
    const restOf = (list: typeof requests, branchId?: string) => Number(sum(list.filter((r) => !branchId || r.branchId === branchId).flatMap((r) => reqLines(r.id).map((l) => base(l, lineRemaining(l))))));
    const waiting = requests.filter(waits);
    const carried = restOf(waiting);
    if (!pending.length || asked + carried <= free) return [];

    const paceOf = (branchId: string) => use.get(`${branchId}|${card.id}`) || null;
    /** Bu depodan onaylanıp daha gitmemiş. */
    const approvedOf = (branchId: string) => restOf(requests.filter((r) => r.status !== 'PENDING' && !waits(r)), branchId);
    /** Şubedeki bütün depolar, yoldaki ve onaylanmış; tedarik deposunun kendisi sayılmaz. */
    const stockOf = (branchId: string) =>
      Math.max(0, Number(sum(levels.filter((l) => l.productId === card.id && l.warehouse.branchId === branchId && l.warehouseId !== t.supplyWarehouseId).map((l) => l.quantity)))) +
      Number(sum(moving.filter((m) => m.targetProductId === card.id && m.transfer.targetBranchId === branchId && m.transfer.sourceBranchId !== branchId).map((m) => m.targetQuantity))) +
      Number(sum(coming.filter((x) => x.line.productId === card.id && x.request.branchId === branchId && x.request.supplyBranchId !== branchId).map((x) => base(x.line, lineRemaining(x.line))))) +
      approvedOf(branchId);
    const branches = [...new Set([...pending.map((p) => p.r.branchId), ...waiting.filter((r) => reqLines(r.id).length).map((r) => r.branchId)])];
    const askedOf = (id: string) => pending.filter((p) => p.r.branchId === id).reduce((s, p) => s + p.asked, 0);
    const pack = card.requestPackQuantity ? Number(card.requestPackQuantity) : null;
    const whole = to.family === 'PIECE';
    // Adetli ürünü koliyle isteyen şubenin payı da koli katıdır; adetle isteyeninki değil. Koliyi bölmek ancak mal bir koliden azsa olur.
    const boxOf = (branchId: string) => {
      if (pack || !whole) return pack;
      const box = Math.min(...requests.filter((r) => r.branchId === branchId && (r.status === 'PENDING' || waits(r))).flatMap((r) => reqLines(r.id).map((l) => Number(convertQuantity(1, units.get(l.unitId)!, to)))));
      return box > 1 && Number.isFinite(box) ? box : null;
    };
    const claims: Claim[] = branches.map((id) => ({ id, asked: askedOf(id) + restOf(waiting, id), stock: paceOf(id) ? stockOf(id) : approvedOf(id), perDay: paceOf(id), step: shareStep(free, boxOf(id), whole) }));
    const own = paceOf(t.supplyBranchId);
    const need = own ? own * KEEP_DAYS - stockOf(t.supplyBranchId) : 0;
    // Tedarik eden şubenin kendi talebi varsa bir haftalığı ondan büyük olabilir; ikisi tek pay olur.
    const ownClaim = claims.find((c) => c.id === t.supplyBranchId);
    const ownAsked = ownClaim?.asked ?? 0;
    if (need > ownAsked) {
      if (ownClaim) ownClaim.asked = need;
      else claims.push({ id: t.supplyBranchId, asked: need, stock: stockOf(t.supplyBranchId), perDay: own, step: shareStep(free, pack, whole) });
    }
    const given = shareOut(Math.max(0, free), claims, shareStep(free, pack, whole));
    /** Payı koli katı olan şubede koli; mal bir koliden azsa boş. */
    const packOf = (id: string) => { const box = boxOf(id); return box && free >= box ? box : null; };
    const packs = new Set(branches.map(packOf));
    /** Şubenin talebine giden; tedarik eden şubede kalanı kendine ayrılır. */
    const toRequest = (c: Claim) => (c.id === t.supplyBranchId ? Math.min(given.get(c.id)!, ownAsked) : given.get(c.id)!);
    /** Payın talep satırlarına yazılışı; `placed` yazılabilen miktardır. */
    const place = (c: Claim, share: number) => {
      // Önce daha önce bırakılan miktar, sonra talepler eskiden yeniye.
      const carriedHere = restOf(waiting, c.id);
      const parts = new Map<string, number>();
      const size = (l: StockProductRequestLine) => convertQuantity(1, units.get(l.unitId)!, to);
      /** Satıra düşen; adetli üründe koli bölünmez. */
      const fit = (l: StockProductRequestLine, need: Dec, have: Dec) =>
        need.lte(have) ? need : whole && size(l).gt(1) && size(l).lte(Math.max(0, free)) ? have.div(size(l)).floor().mul(size(l)) : have;
      let left = dec(Math.max(0, share)).toDecimalPlaces(4);
      for (const l of waiting.filter((r) => r.branchId === c.id).flatMap((r) => reqLines(r.id))) left = left.sub(fit(l, base(l, lineRemaining(l)), left));
      const wants = pending.filter((p) => p.r.branchId === c.id).flatMap((p) => reqLines(p.r.id));
      // Adetli üründe önce koli satırları dolar: adet satırı her kalanı alabilir, koli alamaz.
      if (whole) wants.sort((a, b) => size(b).comparedTo(size(a)));
      for (const l of wants) {
        const need = base(l, l.quantity);
        // Hem koli hem adet isteyen şubede sığmayan miktar adet talebine geçer.
        const part = fit(l, need, left);
        left = left.sub(part);
        // Satırın kendi birimiyle; istenenden çok yazılmaz.
        parts.set(l.id, Number(part.eq(need) ? l.quantity : inUnit(part, units.get(l.unitId)!, to)));
      }
      return { carriedHere, parts, placed: whole ? dec(share).sub(left).toDecimalPlaces(4).toNumber() : share };
    };
    const spots = new Map(claims.filter((c) => branches.includes(c.id)).map((c) => [c.id, place(c, toRequest(c))]));
    if (whole) {
      // Bir şubenin satırlarına sığmayan birkaç adet, önce biten öteki şubeye gider; kimseye sığmazsa depoda kalır.
      let spare = [...spots].reduce((s, [id, x]) => s + toRequest(claims.find((c) => c.id === id)!) - x.placed, 0);
      const queue = claims.filter((c) => spots.has(c.id)).sort((a, b) => (a.stock + spots.get(a.id)!.placed) / claimPace(a) - (b.stock + spots.get(b.id)!.placed) / claimPace(b));
      for (const c of queue) {
        const limit = c.id === t.supplyBranchId ? ownAsked : c.asked;
        const had = spots.get(c.id)!.placed;
        if (spare < 1 || had >= limit) continue;
        const next = place(c, Math.min(limit, had + spare));
        if (next.placed <= had) continue;
        spots.set(c.id, next);
        spare -= next.placed - had;
      }
    }
    const row = (c: Claim, quantity: number, gets = quantity) => ({
      branchId: c.id,
      branchName: nameOf.get(c.id) ?? '',
      quantity,
      perDay: c.perDay,
      daysNow: c.perDay && r1(c.stock / c.perDay),
      daysAfter: c.perDay && r1((c.stock + gets) / c.perDay),
    });
    const mineToo = claims.find((c) => c.id === t.supplyBranchId);
    const keep = mineToo ? given.get(mineToo.id)! - toRequest(mineToo) : 0;
    return [{
      productId: card.id,
      productName: card.name,
      unit: to.abbreviation,
      /** Ayrılan ve kullanılamayan düşüldükten sonra dağıtılabilecek. */
      free: Math.max(0, free),
      reserved: Number(reserved),
      asked: asked + carried,
      /** Bütün payların katı olan koli; şubeler farklı istediyse boş (`branches[].packQuantity`). */
      packQuantity: packs.size === 1 ? [...packs][0] : null,
      keep: mineToo && need > ownAsked ? row(mineToo, dec(keep).toDecimalPlaces(4).toNumber(), keep + (spots.get(mineToo.id)?.placed ?? 0)) : null,
      branches: claims.filter((c) => branches.includes(c.id)).map((c) => {
        const { carriedHere, parts, placed } = spots.get(c.id)!;
        return {
          ...row(c, placed),
          asked: askedOf(c.id) + carriedHere,
          /** Bunun ne kadarı önceki onaydan sonraki sevkiyata bırakılmış. */
          carried: carriedHere,
          packQuantity: packOf(c.id),
          hidden: !seen.has(c.id),
          requests: pending.filter((p) => p.r.branchId === c.id).map((p) => ({
            id: p.r.id,
            documentNo: p.r.documentNo,
            asked: p.asked,
            lines: reqLines(p.r.id).map((l) => ({ lineId: l.id, quantity: parts.get(l.id)! })),
          })),
        };
      }).sort((a, b) => (a.daysNow ?? Infinity) - (b.daysNow ?? Infinity) || a.branchName.localeCompare(b.branchName, 'tr')),
    }];
  });
}
