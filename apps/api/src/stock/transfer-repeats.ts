/**
 * Sevkiyatta tekrar eden eksik ve hasar: aynı ürün aynı depodan aynı şubeye
 * giderken kaç sevkiyatın kaçında eksik ya da hasarlı geldi. Öteki şubelere
 * giden sevkiyatlar sorunun gönderende mi yolda mı olduğunu gösterir. Sorunsuz
 * satırlar tek tek okunmaz, veritabanında sayılır.
 */
export interface ReceivedLine {
  transferId: string;
  day: string;
  productId: string;
  sourceWarehouseId: string;
  sourceBranchId: string;
  targetBranchId: string;
  /** Kaynak kartın stok birimiyle. */
  sent: number;
  short: number;
  damaged: number;
  /** Kayıp (kuruş); maliyeti görmeyene ya da fiyatı bilinmeyene boş. */
  loss: number | null;
  /** Teslim alanın seçtiği neden. */
  reason?: string | null;
}

/** Bir ürünün bir depodan bir şubeye giden bütün sevkiyatları; `shown*` seçili süzgece girenler. */
export interface RouteTotal {
  productId: string;
  sourceWarehouseId: string;
  sourceBranchId: string;
  targetBranchId: string;
  shipments: number;
  shownShipments: number;
  shownSent: number;
}

export type Origin =
  /** Aynı depodan öteki şubelere de eksik gidiyor. */
  | 'SOURCE'
  /** Öteki şubelere tam gidiyor. */
  | 'ROUTE';

export interface TransferRepeat {
  productId: string;
  sourceWarehouseId: string;
  targetBranchId: string;
  shipments: number;
  badShipments: number;
  shortShipments: number;
  damagedShipments: number;
  sent: number;
  short: number;
  damaged: number;
  loss: number | null;
  /** En çok seçilen neden; hiç seçilmediyse boş. */
  reason: string | null;
  lastDay: string;
  lastTransferId: string;
  origin: Origin | null;
  others: { shipments: number; badShipments: number };
}

const r4 = (n: number) => Math.round(n * 10_000) / 10_000;

function mostly(reasons: (string | null | undefined)[]): string | null {
  const count = new Map<string, number>();
  for (const r of reasons) if (r) count.set(r, (count.get(r) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
}

/** `lines`: yalnız eksik ya da hasarlı satırlar. `shown`: ekranda seçili süzgece giren sevkiyat; ötekiler yalnız kıyasa girer. */
export function transferRepeats(lines: ReceivedLine[], totals: RouteTotal[], shown: (l: ReceivedLine) => boolean = () => true): TransferRepeat[] {
  // Bir ürün aynı sevkiyatta iki satırda (iki parti) olabilir: tek sevkiyat sayılır.
  const ships = new Map<string, ReceivedLine & { show: boolean }>();
  for (const l of lines) {
    const key = `${l.productId}|${l.transferId}`;
    const s = ships.get(key);
    if (!s) ships.set(key, { ...l, show: shown(l) });
    else Object.assign(s, { sent: s.sent + l.sent, short: s.short + l.short, damaged: s.damaged + l.damaged, loss: s.loss === null || l.loss === null ? null : s.loss + l.loss, reason: s.reason ?? l.reason });
  }
  const bySource = new Map<string, Map<string, (ReceivedLine & { show: boolean })[]>>();
  for (const s of ships.values()) {
    const k = `${s.productId}|${s.sourceWarehouseId}`;
    const targets = bySource.get(k) ?? bySource.set(k, new Map()).get(k)!;
    (targets.get(s.targetBranchId) ?? targets.set(s.targetBranchId, []).get(s.targetBranchId)!).push(s);
  }
  const routes = new Map<string, RouteTotal[]>();
  for (const r of totals) {
    const k = `${r.productId}|${r.sourceWarehouseId}`;
    (routes.get(k) ?? routes.set(k, []).get(k)!).push(r);
  }
  const out: TransferRepeat[] = [];
  for (const [key, targets] of bySource) {
    for (const [target, all] of targets) {
      // Depo süzgecinde şubenin başka deposuna gelenler ne listelenir ne sayılır.
      const bad = all.filter((s) => s.show);
      if (bad.length < 2) continue;
      const mine = routes.get(key)?.find((r) => r.targetBranchId === target);
      if (!mine) continue;
      // Aynı şubenin depoları arasındaki aktarım "öteki şube" değildir.
      const rest = routes.get(key)!.filter((r) => r.targetBranchId !== target && r.targetBranchId !== r.sourceBranchId);
      const others = { shipments: rest.reduce((n, r) => n + r.shipments, 0), badShipments: rest.reduce((n, r) => n + (targets.get(r.targetBranchId)?.length ?? 0), 0) };
      const rate = bad.length / mine.shownShipments;
      // İki sevkiyattan azına bakıp taraf söylenmez.
      const origin: Origin | null = others.shipments < 2 ? null : others.badShipments / others.shipments >= rate / 2 ? 'SOURCE' : others.badShipments === 0 ? 'ROUTE' : null;
      // Satırlar yeniden eskiye gelir: aynı günde ilk olan en yenisidir.
      const last = bad.reduce((a, b) => (b.day > a.day ? b : a));
      const sum = (f: (s: ReceivedLine) => number) => r4(bad.reduce((n, s) => n + f(s), 0));
      out.push({
        productId: last.productId,
        sourceWarehouseId: last.sourceWarehouseId,
        targetBranchId: target,
        shipments: mine.shownShipments,
        badShipments: bad.length,
        shortShipments: bad.filter((s) => s.short > 0).length,
        damagedShipments: bad.filter((s) => s.damaged > 0).length,
        sent: r4(mine.shownSent),
        short: sum((s) => s.short),
        damaged: sum((s) => s.damaged),
        loss: bad.some((s) => s.loss === null) ? null : Math.round(sum((s) => s.loss!)),
        reason: mostly(bad.map((s) => s.reason)),
        lastDay: last.day,
        lastTransferId: last.transferId,
        origin,
        others,
      });
    }
  }
  return out.sort((a, b) => (b.loss ?? 0) - (a.loss ?? 0) || b.badShipments - a.badShipments || b.lastDay.localeCompare(a.lastDay) || a.productId.localeCompare(b.productId));
}
