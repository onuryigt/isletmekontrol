/**
 * Üretim (Kardo üstünlük turu, ikinci tur): saf hesaplar.
 *
 * İş emrinin malzeme ihtiyacı, parti (seferlik üretim) sayısı, hat kapasitesi,
 * iş emri durum geçişleri ve üretim maliyeti. Veritabanına dokunmaz.
 *
 * Miktarlar ürünlerin stok birimiyle, maliyetler stok birimi başına kuruşla
 * (ondalıklı) hesaplanır.
 */
import { Prisma } from '@prisma/client';

import { Dec, dec, roundCost, roundQty, ZERO } from '../stock/stock';
import { tmsg } from '../i18n/msg';

/** İş emrinin açıldığı andaki reçete (sonradan reçete değişse de iş emri aynı malzemeyi düşer). */
export interface RecipeSnapshot {
  yieldQuantity: string;
  lines: { productId: string; baseQuantity: string }[];
  /** Verim miktarı için işçilik, paketleme ve diğer kalemler (kuruş); yoksa bulunmaz. */
  extraCost?: string;
}

export const WORK_ORDER_STATUSES = {
  PLANNED: 'Planlandı',
  IN_PROGRESS: 'Üretimde',
  PAUSED: 'Durduruldu',
  COMPLETED: 'Tamamlandı',
  CANCELLED: 'İptal edildi',
  REVERSED: 'Geri alındı',
} as const;
export type WorkOrderStatus = keyof typeof WORK_ORDER_STATUSES;

export const WORK_ORDER_ACTIONS = ['start', 'record', 'stop', 'complete', 'reverse', 'cancel'] as const;
export type WorkOrderAction = (typeof WORK_ORDER_ACTIONS)[number];

export const VERSION_STATUSES = { PENDING: 'Onay bekliyor', APPROVED: 'Geçerli', REJECTED: 'Reddedildi', SUPERSEDED: 'Eski sürüm' } as const;
export type VersionStatus = keyof typeof VERSION_STATUSES;

export const MAX_PLAN_DAYS = 62;
export const MAX_PLAN_ITEMS = 300;
export const MAX_VERSION_LINES = 60;
export const MAX_STEPS = 30;

/** Reçete adımı (operasyon rotası). `minutes` bir sefer için, `setupMinutes` iş emri başına bir kez. */
export interface RouteStep {
  stepNo: number;
  name: string;
  lineId: string | null;
  minutes: number;
  setupMinutes: number;
  note?: string | null;
}

export const STEP_STATUSES = { PENDING: 'Bekliyor', IN_PROGRESS: 'Yapılıyor', DONE: 'Bitti', SKIPPED: 'Atlandı' } as const;
export type StepStatus = keyof typeof STEP_STATUSES;
export const STEP_ACTIONS = ['start', 'done', 'skip'] as const;
export type StepAction = (typeof STEP_ACTIONS)[number];

/** Adım numaraları 1'den başlayıp sıralı yazılır; ad boş olamaz. */
export function normalizeSteps<T extends { name: string; lineId?: string | null; minutes: number; setupMinutes?: number | null; note?: string | null }>(steps: readonly T[]): RouteStep[] {
  if (steps.length > MAX_STEPS) throw new Error(tmsg('Reçetede en çok {sayi} adım olabilir.', { sayi: MAX_STEPS }));
  return steps.map((s, i) => {
    const name = s.name.trim().replace(/\s+/g, ' ');
    if (!name) throw new Error(tmsg('{sira}. adımın adı boş.', { sira: i + 1 }));
    return { stepNo: i + 1, name, lineId: s.lineId ?? null, minutes: s.minutes, setupMinutes: s.setupMinutes ?? 0, note: s.note?.trim() || null };
  });
}

/** Bir adımın iş emrindeki planlanan süresi: sefer × adım süresi + hazırlık. */
export function stepMinutes(step: Pick<RouteStep, 'minutes' | 'setupMinutes'>, batches: number): number {
  return batches * step.minutes + (batches > 0 ? step.setupMinutes : 0);
}

/** Rotanın toplam süresi (dakika). Adım yoksa reçetenin tek sefer süresine düşer; o da yoksa null. */
export function routeMinutes(quantity: Dec, yieldQuantity: Dec, steps: readonly RouteStep[], batchMinutes: number | null | undefined): number | null {
  if (!steps.length) return minutesFor(quantity, yieldQuantity, batchMinutes);
  const b = batchesFor(quantity, yieldQuantity);
  return steps.reduce((t, s) => t + stepMinutes(s, b), 0);
}

/**
 * Bir kalemin hatlara dağılan yükü. Adımlı reçetede her adım kendi hattına
 * (hattı yoksa ya da bu şubede değilse kalemin hattına) yazılır; adımsızda
 * bütün süre kalemin hattına. Süre bilinmiyorsa `minutes: null`.
 */
export function loadOf(
  item: { lineId: string | null; quantity: Dec },
  recipe: { yieldQuantity: Dec; batchMinutes: number | null | undefined; steps: readonly RouteStep[] },
  branchLines: ReadonlySet<string>,
): { lineId: string | null; minutes: number | null }[] {
  if (!recipe.steps.length) return [{ lineId: item.lineId, minutes: minutesFor(item.quantity, recipe.yieldQuantity, recipe.batchMinutes) }];
  const b = batchesFor(item.quantity, recipe.yieldQuantity);
  const byLine = new Map<string | null, number>();
  for (const s of recipe.steps) {
    const line = s.lineId && branchLines.has(s.lineId) ? s.lineId : item.lineId;
    byLine.set(line, (byLine.get(line) ?? 0) + stepMinutes(s, b));
  }
  return [...byLine.entries()].map(([lineId, minutes]) => ({ lineId, minutes }));
}

/**
 * İş emri adımında hangi işlem yapılabilir. Adımlar sırayla ilerler: bir adım
 * ancak öncekilerin hepsi bitmiş ya da atlanmışsa başlar; aynı anda tek adım
 * yapılır. İş emri üretimde değilse hiçbir adım işlemi yok.
 */
export function stepActions(steps: readonly { stepNo: number; status: string }[], stepNo: number, orderStatus: string): StepAction[] {
  if (orderStatus !== 'IN_PROGRESS') return [];
  const me = steps.find((s) => s.stepNo === stepNo);
  if (!me) return [];
  if (me.status === 'IN_PROGRESS') return ['done', 'skip'];
  if (me.status !== 'PENDING') return [];
  const before = steps.filter((s) => s.stepNo < stepNo);
  if (before.some((s) => s.status === 'PENDING' || s.status === 'IN_PROGRESS')) return [];
  if (steps.some((s) => s.status === 'IN_PROGRESS')) return [];
  return ['start', 'skip'];
}

/** Açık (bitmemiş, atlanmamış) adım sayısı. */
export function openSteps(steps: readonly { status: string }[]): number {
  return steps.filter((s) => s.status === 'PENDING' || s.status === 'IN_PROGRESS').length;
}

/**
 * Hangi durumda hangi işlem yapılabilir. `produced`: iş emrine kaydedilmiş
 * üretim var mı (iptal yerine geri alma gerekir).
 */
export function allowedActions(status: WorkOrderStatus, produced: boolean): WorkOrderAction[] {
  switch (status) {
    case 'PLANNED':
      return ['start', 'cancel'];
    case 'IN_PROGRESS':
      return produced ? ['record', 'stop', 'complete', 'reverse'] : ['record', 'stop', 'complete', 'cancel'];
    case 'PAUSED':
      return produced ? ['start', 'complete', 'reverse'] : ['start', 'cancel'];
    case 'COMPLETED':
      return ['reverse'];
    default:
      return [];
  }
}

export function snapshotOf(yieldQuantity: Dec, lines: readonly { productId: string; baseQuantity: Dec }[], extraCost: Dec = ZERO): RecipeSnapshot {
  return { yieldQuantity: yieldQuantity.toString(), lines: lines.map((l) => ({ productId: l.productId, baseQuantity: l.baseQuantity.toString() })), ...(extraCost.isZero() ? {} : { extraCost: extraCost.toString() }) };
}

/** Snapshot'ı doğrular (JSON sütunundan okunan değer). */
export function readSnapshot(raw: unknown): RecipeSnapshot {
  const s = raw as RecipeSnapshot;
  if (!s || typeof s !== 'object' || !Array.isArray(s.lines) || !s.yieldQuantity) throw new Error('İş emrinin reçete kaydı bozuk.');
  return s;
}

/** Kaç sefer (parti) üretim gerekir: miktar / verim, yukarı yuvarlanır. */
export function batchesFor(quantity: Dec, yieldQuantity: Dec): number {
  if (yieldQuantity.lte(0)) return 0;
  return Number(quantity.div(yieldQuantity).toDecimalPlaces(0, Prisma.Decimal.ROUND_CEIL));
}

/** Hazırlık süresi (dakika): sefer sayısı × bir seferin süresi. Süre girilmemişse null. */
export function minutesFor(quantity: Dec, yieldQuantity: Dec, batchMinutes: number | null | undefined): number | null {
  if (!batchMinutes) return null;
  return batchesFor(quantity, yieldQuantity) * batchMinutes;
}

/**
 * Malzeme ihtiyacı: her satır için `satır miktarı × üretilecek / verim`.
 * Aynı ürün iki satırda geçerse toplanır.
 */
export function requirementOf(snapshot: RecipeSnapshot, quantity: Dec): Map<string, Dec> {
  const factor = quantity.div(dec(snapshot.yieldQuantity));
  const out = new Map<string, Dec>();
  for (const l of snapshot.lines) {
    const q = dec(l.baseQuantity).mul(factor);
    out.set(l.productId, (out.get(l.productId) ?? ZERO).add(q));
  }
  for (const [k, v] of out) out.set(k, roundQty(v));
  return out;
}

/** Üretilen miktarın payına düşen işçilik, paketleme ve diğer kalemler. */
export const extraCostFor = (snapshot: RecipeSnapshot, quantity: Dec): Dec => (snapshot.extraCost ? dec(snapshot.extraCost).mul(quantity).div(dec(snapshot.yieldQuantity)) : ZERO);

/** Birden çok ihtiyacı toplar (plan malzeme listesi). */
export function addRequirement(into: Map<string, Dec>, add: Map<string, Dec>) {
  for (const [k, v] of add) into.set(k, (into.get(k) ?? ZERO).add(v));
}

/**
 * Üretim maliyeti: düşülen malzemelerin birim maliyetleri ve ek kalemlerin toplamı (kuruş).
 * Birim maliyeti bilinmeyen malzeme varsa `incomplete` ve `missing` döner;
 * toplam yalnız bilinenlerden oluşur.
 */
export function costOf(requirement: Map<string, Dec>, unitCost: (productId: string) => Dec | null | undefined, extra: Dec = ZERO): { total: Dec; incomplete: boolean; missing: string[] } {
  let total = extra;
  const missing: string[] = [];
  for (const [productId, q] of requirement) {
    const c = unitCost(productId);
    if (c === null || c === undefined) missing.push(productId);
    else total = total.add(q.mul(c));
  }
  return { total: roundCost(total), incomplete: missing.length > 0, missing };
}

/** Birim maliyet: toplam / üretilen. */
export function unitCostOf(total: Dec, produced: Dec): Dec | null {
  if (produced.lte(0)) return null;
  return roundCost(total.div(produced));
}

/** Üretim partisi numarası (iş emrinde parti girilmemişse): U + gün + iş emri no. */
export function productionLotNo(day: Date, no: number): string {
  return `U${day.toISOString().slice(0, 10).replace(/-/g, '')}-${no}`;
}

export interface CapacityItem {
  lineId: string | null;
  day: string;
  minutes: number | null;
}

export interface CapacityRow {
  lineId: string;
  day: string;
  required: number;
  available: number;
  /** Yüzde (yuvarlanmış). */
  load: number;
  over: boolean;
  /** Süresi girilmemiş reçete sayısı (yük eksik hesaplanmış olabilir). */
  unknown: number;
}

/** Hat × gün yükü: hazırlık süreleri toplamının günlük çalışma dakikasına oranı. */
export function capacityOf(items: readonly CapacityItem[], lines: readonly { id: string; dailyMinutes: number }[]): CapacityRow[] {
  const lineOf = new Map(lines.map((l) => [l.id, l]));
  const rows = new Map<string, CapacityRow>();
  for (const it of items) {
    if (!it.lineId) continue;
    const line = lineOf.get(it.lineId);
    if (!line) continue;
    const key = `${it.lineId}|${it.day}`;
    const row = rows.get(key) ?? { lineId: it.lineId, day: it.day, required: 0, available: line.dailyMinutes, load: 0, over: false, unknown: 0 };
    if (it.minutes === null) row.unknown++;
    else row.required += it.minutes;
    rows.set(key, row);
  }
  return [...rows.values()]
    .map((r) => ({ ...r, load: Math.round((r.required / r.available) * 100), over: r.required > r.available }))
    .sort((a, b) => (a.day === b.day ? a.lineId.localeCompare(b.lineId) : a.day.localeCompare(b.day)));
}

/** Planın günleri (başlangıç ve bitiş dahil), YYYY-AA-GG. */
export function daysBetween(start: string, end: string): string[] {
  const out: string[] = [];
  let t = Date.parse(`${start}T00:00:00Z`);
  const stop = Date.parse(`${end}T00:00:00Z`);
  while (t <= stop && out.length <= MAX_PLAN_DAYS) {
    out.push(new Date(t).toISOString().slice(0, 10));
    t += 86_400_000;
  }
  return out;
}

/**
 * Adımın çalışılan süresi: başlangıç–bitiş aralığından iş emrinin durduğu
 * aralıklar (STOP → sonraki START; START yoksa bitişe kadar) düşülür.
 * Dakika, yuvarlanmış. `paused` düşülen dakikadır.
 */
export function workedMinutes(start: Date, end: Date, events: readonly { type: string; at: Date }[]): { worked: number; paused: number } {
  const s = start.getTime();
  const e = Math.max(s, end.getTime());
  let pausedMs = 0;
  let stopAt: number | null = null;
  const sorted = [...events].filter((x) => x.type === 'STOP' || x.type === 'START').sort((a, b) => a.at.getTime() - b.at.getTime());
  const add = (from: number, to: number) => {
    const a = Math.max(from, s);
    const b = Math.min(to, e);
    if (b > a) pausedMs += b - a;
  };
  for (const ev of sorted) {
    const t = ev.at.getTime();
    if (ev.type === 'STOP' && stopAt === null) stopAt = t;
    else if (ev.type === 'START' && stopAt !== null) {
      add(stopAt, t);
      stopAt = null;
    }
  }
  if (stopAt !== null) add(stopAt, e);
  const paused = Math.round(pausedMs / 60_000);
  return { worked: Math.max(0, Math.round((e - s) / 60_000) - paused), paused };
}

export type StepChangeKind = 'added' | 'removed' | 'changed';
export interface StepChange {
  kind: StepChangeKind;
  name: string;
  /** Değişen alanlar: "süre 30 → 25 dk", "hat Fırın → yok", "sıra 2 → 3". */
  details: string[];
}

/**
 * İki rota arasındaki fark, adım adıyla eşleştirilerek (büyük/küçük harf
 * duyarsız). Aynı kalan adım listeye girmez. `lineName` hat kimliğini ada çevirir.
 */
export function stepDiff(before: readonly RouteStep[], after: readonly RouteStep[], lineName: (id: string | null) => string): StepChange[] {
  const key = (n: string) => n.trim().toLocaleLowerCase('tr');
  const old = new Map(before.map((s) => [key(s.name), s]));
  const seen = new Set<string>();
  const out: StepChange[] = [];
  for (const s of after) {
    const k = key(s.name);
    const prev = old.get(k);
    seen.add(k);
    if (!prev) {
      out.push({ kind: 'added', name: s.name, details: [`${s.stepNo}. sıra`, `${s.minutes} dk`, ...(s.setupMinutes ? [`hazırlık ${s.setupMinutes} dk`] : []), `hat ${lineName(s.lineId)}`] });
      continue;
    }
    const d: string[] = [];
    if (prev.stepNo !== s.stepNo) d.push(`sıra ${prev.stepNo} → ${s.stepNo}`);
    if (prev.minutes !== s.minutes) d.push(`süre ${prev.minutes} → ${s.minutes} dk`);
    if ((prev.setupMinutes ?? 0) !== (s.setupMinutes ?? 0)) d.push(`hazırlık ${prev.setupMinutes ?? 0} → ${s.setupMinutes ?? 0} dk`);
    if ((prev.lineId ?? null) !== (s.lineId ?? null)) d.push(`hat ${lineName(prev.lineId)} → ${lineName(s.lineId)}`);
    if (prev.name !== s.name) d.push(`ad "${prev.name}" → "${s.name}"`);
    if (d.length) out.push({ kind: 'changed', name: s.name, details: d });
  }
  for (const s of before) if (!seen.has(key(s.name))) out.push({ kind: 'removed', name: s.name, details: [`${s.stepNo}. sıradaydı`] });
  return out;
}

/** Sürüm onayında maliyet artışı bu yüzdeyi geçerse karar notu zorunludur. */
export const COST_NOTE_PCT = 10;

/**
 * Sürüm maliyet önizlemesi: geçerli ve önerilen reçetenin birim maliyeti
 * (kuruş, yarı mamul biriminde, ondalıklı) ve farkı. Birinden biri
 * hesaplanamıyorsa fark boş kalır.
 */
export function costPreview(current: number | null, proposed: number | null, incomplete: boolean) {
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const diff = current !== null && proposed !== null ? r2(proposed - current) : null;
  const pct = diff !== null && current ? Math.round((diff / current) * 1000) / 10 : null;
  return {
    current: current === null ? null : r2(current),
    proposed: proposed === null ? null : r2(proposed),
    diff,
    pct,
    incomplete,
    /** Onayda karar notu gerekir (maliyet COST_NOTE_PCT ya da daha fazla artıyor). */
    noteRequired: pct !== null && pct >= COST_NOTE_PCT,
  };
}

export interface RebalanceItem {
  id: string;
  name: string;
  day: string;
  lineId: string | null;
  /** Kalemin kendi hattına yazılan dakika (adımın kendi hattı olanlar taşınmaz). */
  movableMinutes: number | null;
}

export interface RebalanceSuggestion {
  itemId: string;
  name: string;
  day: string;
  fromLineId: string;
  toLineId: string;
  minutes: number;
  /** Taşımadan sonra hedef hatta o gün kalan boş dakika. */
  freeAfter: number;
}

/**
 * Kapasite aşımında kaydırma önerisi. Aşan her (hat, gün) için o gün o hatta
 * yükü olan kalemler büyükten küçüğe denenir; kalemin taşınabilir dakikası o
 * gün en çok boş yeri olan başka bir hatta sığıyorsa öneri yazılır ve yük
 * hesabı güncellenir. Aşım kapanınca ya da kalem kalmayınca durur.
 */
export function rebalanceSuggestions(items: readonly RebalanceItem[], capacity: readonly { lineId: string; day: string; required: number }[], lines: readonly { id: string; dailyMinutes: number }[]): RebalanceSuggestion[] {
  const used = new Map<string, number>();
  for (const c of capacity) used.set(`${c.lineId}|${c.day}`, c.required);
  const dailyOf = new Map(lines.map((l) => [l.id, l.dailyMinutes]));
  const out: RebalanceSuggestion[] = [];
  const moved = new Set<string>();
  const overs = capacity.filter((c) => c.required > (dailyOf.get(c.lineId) ?? Infinity)).sort((a, b) => a.day.localeCompare(b.day) || a.lineId.localeCompare(b.lineId));
  for (const over of overs) {
    const key = `${over.lineId}|${over.day}`;
    const candidates = items
      .filter((i) => i.lineId === over.lineId && i.day === over.day && i.movableMinutes && i.movableMinutes > 0 && !moved.has(i.id))
      .sort((a, b) => b.movableMinutes! - a.movableMinutes! || a.name.localeCompare(b.name, 'tr'));
    for (const it of candidates) {
      if ((used.get(key) ?? 0) <= (dailyOf.get(over.lineId) ?? Infinity)) break;
      const mins = it.movableMinutes!;
      let best: { id: string; free: number } | null = null;
      for (const l of lines) {
        if (l.id === over.lineId) continue;
        const free = l.dailyMinutes - (used.get(`${l.id}|${over.day}`) ?? 0);
        if (free >= mins && (!best || free > best.free)) best = { id: l.id, free };
      }
      if (!best) continue;
      used.set(key, (used.get(key) ?? 0) - mins);
      used.set(`${best.id}|${over.day}`, (used.get(`${best.id}|${over.day}`) ?? 0) + mins);
      moved.add(it.id);
      out.push({ itemId: it.id, name: it.name, day: over.day, fromLineId: over.lineId, toLineId: best.id, minutes: mins, freeAfter: best.free - mins });
    }
  }
  return out;
}
