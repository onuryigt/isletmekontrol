/**
 * Sevkiyatta tekrar eden eksik ve hasar: aynı ürün aynı depodan aynı şubeye
 * giderken kaç sevkiyatın kaçında eksik ya da hasarlı geldi. Öteki şubelere
 * giden sevkiyatlar sorunun gönderende mi yolda mı olduğunu gösterir.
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

/** `shown`: ekranda seçili süzgece giren yön; öteki yönler yalnız kıyasa girer. */
export function transferRepeats(lines: ReceivedLine[], shown: (l: ReceivedLine) => boolean = () => true): TransferRepeat[] {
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
  const isBad = (s: ReceivedLine) => s.short > 0 || s.damaged > 0;
  const out: TransferRepeat[] = [];
  for (const targets of bySource.values()) {
    for (const [target, all] of targets) {
      // Depo süzgecinde şubenin başka deposuna gelenler ne listelenir ne sayılır.
      const list = all.filter((s) => s.show);
      const bad = list.filter(isBad);
      if (bad.length < 2) continue;
      // Aynı şubenin depoları arasındaki aktarım "öteki şube" değildir.
      const rest = [...targets].filter(([t]) => t !== target).flatMap(([, l]) => l).filter((s) => s.targetBranchId !== s.sourceBranchId);
      const others = { shipments: rest.length, badShipments: rest.filter(isBad).length };
      const rate = bad.length / list.length;
      // İki sevkiyattan azına bakıp taraf söylenmez.
      const origin: Origin | null = others.shipments < 2 ? null : others.badShipments / others.shipments >= rate / 2 ? 'SOURCE' : others.badShipments === 0 ? 'ROUTE' : null;
      // Satırlar yeniden eskiye gelir: aynı günde ilk olan en yenisidir.
      const last = bad.reduce((a, b) => (b.day > a.day ? b : a));
      const sum = (f: (s: ReceivedLine) => number, of: ReceivedLine[] = list) => r4(of.reduce((n, s) => n + f(s), 0));
      out.push({
        productId: last.productId,
        sourceWarehouseId: last.sourceWarehouseId,
        targetBranchId: target,
        shipments: list.length,
        badShipments: bad.length,
        shortShipments: list.filter((s) => s.short > 0).length,
        damagedShipments: list.filter((s) => s.damaged > 0).length,
        sent: sum((s) => s.sent),
        short: sum((s) => s.short),
        damaged: sum((s) => s.damaged),
        loss: bad.some((s) => s.loss === null) ? null : Math.round(sum((s) => s.loss!, bad)),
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
