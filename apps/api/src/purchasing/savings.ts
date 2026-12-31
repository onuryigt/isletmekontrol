/**
 * "Daha ucuza alabilirdiniz" (saf mantık): alınan malın birim maliyeti, o gün
 * başka tedarikçiden alınabilecek fiyatla kıyaslanır. İki kaynak vardır:
 *  - o gün geçerli tedarikçi fiyatı (anlaşma ya da teklif),
 *  - başka tedarikçiye son 30 günde ödenmiş en son fiyat.
 * Sonradan öğrenilen fiyat geçmişteki alışa uygulanmaz
 * (docs/sozlesme/daha-ucuza-alabilirdiniz.md).
 */
export const LOOKBACK_DAYS = 30;
/** Bu orandan küçük fark tasarruf sayılmaz. */
export const MIN_GAP = 0.01;
export const SAVING_ROWS = 20;

export interface BoughtLine {
  productId: string;
  /** Tedarikçi kartı ya da kartı yoksa yazılan ad; boşsa tedarikçi bilinmiyor. */
  supplier: string | null;
  supplierName: string;
  day: string;
  brand: string | null;
  /** Stok birimiyle miktar ve birim maliyet (kuruş). */
  quantity: number;
  cost: number;
}

export interface Alternative {
  supplier: string;
  supplierName: string;
  cost: number;
  source: 'OFFER' | 'PURCHASE';
  /** Alımda ödendiği gün; teklifte alışın günü. */
  day: string;
}

export interface SavingRow {
  productId: string;
  lines: number;
  quantity: number;
  paid: number;
  saving: number;
  /** En çok fark eden alış ve o gün en ucuz seçenek. */
  example: { supplierName: string; day: string; cost: number; alternative: Alternative };
}

export interface Savings {
  /** Kıyaslanabilen alışların tutarı ve toplam fark. */
  compared: number;
  saving: number;
  items: SavingRow[];
  rest: { count: number; saving: number };
  /** Tedarikçisi yazılmadığı için kıyaslanmayan satır. */
  unknownSupplier: number;
}

const daysBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86_400_000;
const sameBrand = (a: string | null, b: string | null) => !a || !b || a === b;

/** `history` dönemden önceki 30 günü de taşır; `lines` yalnız dönemin alışlarıdır. */
export function savings(lines: BoughtLine[], history: BoughtLine[], offersOn: (productId: string, day: string) => { supplier: string; supplierName: string; cost: number }[]): Savings {
  const past = new Map<string, BoughtLine[]>();
  for (const h of [...history].sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : a.cost - b.cost))) if (h.supplier && h.cost > 0) past.set(h.productId, [...(past.get(h.productId) ?? []), h]);
  const rows = new Map<string, SavingRow & { top: number }>();
  let compared = 0;
  let unknownSupplier = 0;
  for (const l of lines) {
    if (l.cost <= 0 || l.quantity <= 0) continue;
    if (!l.supplier) {
      unknownSupplier += 1;
      continue;
    }
    // Tedarikçi başına bir fiyat: o gün geçerli teklifi, yoksa en son ödenen.
    const options = new Map<string, Alternative>();
    for (const o of offersOn(l.productId, l.day)) if (o.supplier !== l.supplier && o.cost > 0) options.set(o.supplier, { ...o, source: 'OFFER', day: l.day });
    for (const h of past.get(l.productId) ?? []) {
      const age = daysBetween(h.day, l.day);
      if (age < 0 || age > LOOKBACK_DAYS || h.supplier === l.supplier || options.has(h.supplier!) || !sameBrand(h.brand, l.brand)) continue;
      options.set(h.supplier!, { supplier: h.supplier!, supplierName: h.supplierName, cost: h.cost, source: 'PURCHASE', day: h.day });
    }
    if (!options.size) continue;
    const paid = Math.round(l.quantity * l.cost);
    compared += paid;
    const best = [...options.values()].reduce((m, o) => (o.cost < m.cost ? o : m));
    if (best.cost > l.cost * (1 - MIN_GAP)) continue;
    const saving = Math.round(l.quantity * (l.cost - best.cost));
    if (saving <= 0) continue;
    const r = rows.get(l.productId);
    const example = { supplierName: l.supplierName, day: l.day, cost: l.cost, alternative: best };
    if (!r) rows.set(l.productId, { productId: l.productId, lines: 1, quantity: l.quantity, paid, saving, example, top: saving });
    else {
      r.lines += 1;
      r.quantity = Math.round((r.quantity + l.quantity) * 10_000) / 10_000;
      r.paid += paid;
      r.saving += saving;
      if (saving > r.top) Object.assign(r, { example, top: saving });
    }
  }
  const sorted = [...rows.values()].sort((a, b) => b.saving - a.saving || (a.productId < b.productId ? -1 : 1)).map(({ top: _top, ...r }) => r);
  const rest = sorted.slice(SAVING_ROWS);
  return { compared, saving: sorted.reduce((a, r) => a + r.saving, 0), items: sorted.slice(0, SAVING_ROWS), rest: { count: rest.length, saving: rest.reduce((a, r) => a + r.saving, 0) }, unknownSupplier };
}
