/**
 * Prim ve hedef (35. aşama): saf hesap mantığı. Veritabanına dokunmaz.
 *
 * İki tür plan var:
 * - **Kademeli hedef (TARGET):** dönem içinde ölçülen değer (ciro, belirli
 *   ürünlerin satış adedi ya da fiş sayısı) hangi kademedeyse o kademenin
 *   oranı uygulanır. Kademe: en az / en çok değer, oran (cirodan yüzde ya da
 *   satış başına TL) ve isteğe bağlı sabit prim.
 * - **Puan (POINTS):** personel sattığı ürünlerden, tamamladığı görevlerden
 *   ve yöneticinin elle verdiği puanlardan puan biriktirir; puan eşiklerine
 *   ulaşınca ödül hakkı (ör. "1 ücretsiz kahve") kazanır.
 *
 * Satış kime yazılır? İki yol var:
 * - **SHIFT (satışı yapana):** kasa garsonu veriyor ve kasa bağlantı
 *   merkezinde (34. aşama) garson bir personele eşlendiyse satış doğrudan o
 *   kişiye yazılır; kalemleri farklı garsonlar girdiyse kalem tutarı oranında
 *   bölünür. Garsonu bilinmeyen satış (ya da kısmı) satış anında o şubede
 *   mesaide olan (giriş yapmış, çıkış yapmamış) uygun kişilere eşit bölünür.
 * - **BRANCH (şube hedefi):** şubenin toplamı o şubede çalışan her uygun
 *   kişinin değeri sayılır (takım hedefi).
 */
import { tmsg } from '../i18n/msg';

export type BonusPlanKind = 'TARGET' | 'POINTS';
export type BonusPeriod = 'WEEKLY' | 'MONTHLY' | 'CUSTOM';
/** Hedef türü (38. aşama): neyin satışı ölçülür. */
export type TargetScope = 'ALL' | 'PRODUCT' | 'CATEGORY' | 'PAYMENT';
export const TARGET_SCOPES: TargetScope[] = ['ALL', 'PRODUCT', 'CATEGORY', 'PAYMENT'];
export const PAYMENT_METHODS = ['CASH', 'CARD', 'MEAL_CARD', 'ONLINE', 'OTHER'] as const;
/** Serbest aralıklı hedef en çok kaç gün sürer. */
export const MAX_CUSTOM_DAYS = 366;
/**
 * LOYALTY_MEMBERS (abonelik/üyelik hedefi): dönemde kişinin kaydettiği yeni
 * sadakat üyesi sayısı. Satışa değil `LoyaltyMember.createdById` alanına bakar.
 * SHIFT: üye, kaydı açan kişiye yazılır. BRANCH: üyeliğin açıldığı şubenin
 * (`LoyaltyMember.branchId`) toplamı o şubedeki her uygun kişiye sayılır;
 * şubesi bilinmeyen (eski kayıt, katılım bağlantısı) üye "yazılamayan" kalır.
 */
/**
 * SUBSCRIPTIONS (kapatma turu, P14: "Abonelik/üyelik satışı"): bizde ayrı bir
 * abonelik ya da ön ödemeli paket kaydı yok. Sayılan iki gerçek kayıt:
 * 1) planın "abonelik ürünleri" listesine (`productMatch`, ad ya da kod)
 *    uyan satış kalemlerinin adedi (`SaleItem`, iade eksi, ikram sayılmaz;
 *    satışın atfı planın atıf biçimiyle),
 * 2) dönemde kişinin kaydettiği yeni sadakat üyeleri (`LoyaltyMember`,
 *    LOYALTY_MEMBERS ile aynı atıf).
 * Ürün listesi boşsa yalnız üyelikler sayılır.
 */
export type BonusMetric = 'REVENUE' | 'QUANTITY' | 'RECEIPTS' | 'LOYALTY_MEMBERS' | 'SUBSCRIPTIONS';
export type BonusAttribution = 'BRANCH' | 'SHIFT';

export const MAX_TIERS = 10;
export const MAX_PRODUCT_MATCH = 30;
export const MAX_POINT_RULES = 20;
export const MAX_REWARDS = 10;
export const MAX_PLANS_PER_BUSINESS = 30;
/** Geriye dönük en çok kaç dönem listelenir. */
export const MAX_HISTORY_PERIODS = 12;

export const KIND_LABEL: Record<BonusPlanKind, string> = {
  TARGET: 'Kademeli hedef primi',
  POINTS: 'Puan ve ödül',
};

export const PERIOD_LABEL: Record<BonusPeriod, string> = {
  WEEKLY: 'Haftalık',
  MONTHLY: 'Aylık',
  CUSTOM: 'Tarih aralığı',
};

export const SCOPE_LABEL: Record<TargetScope, string> = {
  ALL: 'Genel satış hedefi',
  PRODUCT: 'Ürün satış hedefi',
  CATEGORY: 'Kategori satış hedefi',
  PAYMENT: 'Ödeme tipi hedefi',
};

export const METRIC_LABEL: Record<BonusMetric, string> = {
  REVENUE: 'Ciro (TL)',
  QUANTITY: 'Satılan ürün adedi',
  RECEIPTS: 'Fiş (adisyon) sayısı',
  LOYALTY_MEMBERS: 'Yeni sadakat üyesi',
  SUBSCRIPTIONS: 'Abonelik/üyelik satışı',
};

export const ATTRIBUTION_LABEL: Record<BonusAttribution, string> = {
  SHIFT: 'Satışı yapana; garson bilinmiyorsa mesaidekilere bölünür',
  BRANCH: 'Şubenin toplamı herkese sayılır (takım hedefi)',
};

/** Ölçüt satışa bağlı mı? Yeni üye hedefi satış verisi istemez; abonelik satışı yalnız ürün listesi varsa ister. */
export const isSalesMetric = (metric: BonusMetric, productMatch: string[] = []) =>
  metric === 'LOYALTY_MEMBERS' ? false : metric === 'SUBSCRIPTIONS' ? productMatch.length > 0 : true;

/** Ölçüt yeni sadakat üyelerini sayar mı? */
export const countsJoins = (metric: BonusMetric) => metric === 'LOYALTY_MEMBERS' || metric === 'SUBSCRIPTIONS';

/** Planın atıf açıklaması; yeni üye hedefinde üye, kaydı açan kişiye yazılır. */
export function attributionLabel(kind: BonusPlanKind, metric: BonusMetric, attribution: BonusAttribution): string {
  if (kind === 'TARGET' && metric === 'LOYALTY_MEMBERS')
    return attribution === 'BRANCH' ? 'Üyeliğin açıldığı şubenin toplamı herkese sayılır (takım hedefi)' : 'Üyeyi kaydeden kişiye yazılır';
  if (kind === 'TARGET' && metric === 'SUBSCRIPTIONS')
    return attribution === 'BRANCH'
      ? 'Şubenin abonelik satışı ve yeni üyeleri herkese sayılır (takım hedefi)'
      : 'Abonelik ürününü satana, üyeyi kaydeden kişiye yazılır';
  return ATTRIBUTION_LABEL[attribution];
}

/** Sadakat üyesi kaydı: kaydı açan personel ve açıldığı şube (katılım bağlantısıyla gelen üyede ikisi de boş). */
export interface MemberJoinFact {
  createdById: string | null;
  branchId?: string | null;
}

/**
 * Yeni üyeleri kişilere yazar.
 *
 * - SHIFT (varsayılan): kaydeden kişiye. Kaydedeni bilinmeyen (katılım
 *   bağlantısı) ya da plana dahil olmayan kişinin kaydettiği üye
 *   "yazılamayan" sayılır.
 * - BRANCH: üyeliğin açıldığı şubede çalışan her uygun kişiye tam sayılır
 *   (takım hedefi). Şubesi bilinmeyen ya da şubesinde uygun kimse olmayan
 *   üye "yazılamayan" sayılır.
 */
export function attributeJoins(
  joins: MemberJoinFact[],
  eligible: Set<string>,
  opts: { mode?: BonusAttribution; branchMembers?: Map<string, string[]> } = {},
): AttributionResult {
  const byMember = new Map<string, number>();
  const add = (id: string) => byMember.set(id, (byMember.get(id) ?? 0) + 1);
  let unattributed = 0;
  for (const j of joins) {
    if (opts.mode === 'BRANCH') {
      const members = j.branchId ? (opts.branchMembers?.get(j.branchId) ?? []).filter((id) => eligible.has(id)) : [];
      if (members.length === 0) unattributed += 1;
      for (const id of members) add(id);
      continue;
    }
    if (j.createdById && eligible.has(j.createdById)) add(j.createdById);
    else unattributed += 1;
  }
  return { byMember, unattributed, total: joins.length };
}

/** Kademe. `min`/`max` metrik biriminde (ciroda TL). */
export interface Tier {
  min: number;
  /** Boş: üst sınır yok. */
  max: number | null;
  /** Ciroda yüzde (ör. 2.5 = %2,5); adet, fiş ve yeni üyede birim başına TL. */
  rate: number;
  /** Kademeye ulaşınca eklenen sabit prim (TL). */
  fixed: number;
}

export interface PointRule {
  /** Eşleşen ürün adları ya da kodları (büyük/küçük harf fark etmez). */
  match: string[];
  /** Satılan her birim için puan. */
  points: number;
}

export interface Reward {
  points: number;
  label: string;
}

export const toKurus = (tl: number) => Math.round(tl * 100);
export const toTl = (kurus: number) => Math.round(kurus) / 100;
const round3 = (n: number) => Math.round(n * 1000) / 1000;

// ---------------------------------------------------------------------------
// Doğrulama ve düzenleme
// ---------------------------------------------------------------------------

/** Boşlukları toplar, tekrarları atar. */
export function normalizeMatch(values: string[] | undefined): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const v of values ?? []) {
    const t = v.trim().replace(/\s+/g, ' ');
    const key = lower(t);
    if (t && !seen.has(key)) {
      seen.add(key);
      out.push(t);
    }
  }
  return out.slice(0, MAX_PRODUCT_MATCH);
}

const lower = (s: string) => s.toLocaleLowerCase('tr-TR');

/**
 * Kademeleri sıralar ve denetler. Hata varsa açıklaması döner.
 * Kurallar: en az bir kademe; `min` artan; `max` boşsa yalnızca son
 * kademede; `max` ≥ `min`; kademeler üst üste binmez.
 */
export function normalizeTiers(input: Tier[]): { tiers: Tier[]; error: string | null } {
  if (input.length === 0) return { tiers: [], error: tmsg('En az bir kademe girin.') };
  const tiers = [...input]
    .map((t) => ({ min: t.min, max: t.max ?? null, rate: t.rate ?? 0, fixed: t.fixed ?? 0 }))
    .sort((a, b) => a.min - b.min);
  for (let i = 0; i < tiers.length; i++) {
    const t = tiers[i];
    if (t.rate <= 0 && t.fixed <= 0) return { tiers, error: tmsg('{sira}. kademede oran ya da sabit prim girin.', { sira: i + 1 }) };
    if (t.max !== null && t.max < t.min) return { tiers, error: tmsg('{sira}. kademenin üst sınırı alt sınırından küçük.', { sira: i + 1 }) };
    const next = tiers[i + 1];
    if (next) {
      if (t.max === null) return { tiers, error: tmsg('Üst sınırı boş olan kademe yalnızca en sonda olabilir.') };
      if (next.min < t.max) return { tiers, error: tmsg('{sira}. ve {sonraki}. kademeler üst üste biniyor.', { sira: i + 1, sonraki: i + 2 }) };
      if (next.min === t.min) return { tiers, error: tmsg('{sira}. ve {sonraki}. kademelerin alt sınırı aynı.', { sira: i + 1, sonraki: i + 2 }) };
    }
  }
  return { tiers, error: null };
}

/** Puan eşiklerini sıralar; aynı eşik iki kez olamaz. */
export function normalizeRewards(input: Reward[]): { rewards: Reward[]; error: string | null } {
  const rewards = [...input].map((r) => ({ points: r.points, label: r.label.trim() })).sort((a, b) => a.points - b.points);
  for (let i = 1; i < rewards.length; i++) {
    if (rewards[i].points === rewards[i - 1].points) return { rewards, error: tmsg('{puan} puanlık iki ödül var.', { puan: rewards[i].points }) };
  }
  return { rewards, error: null };
}

// ---------------------------------------------------------------------------
// Dönem
// ---------------------------------------------------------------------------

export interface PeriodRange {
  /** İlk gün (dahil), YYYY-AA-GG. */
  start: string;
  /** Son gün (dahil). */
  end: string;
}

const pad = (n: number) => String(n).padStart(2, '0');
const fmt = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const utc = (day: string) => new Date(`${day}T00:00:00Z`);

/** Günün içinde bulunduğu dönem. Hafta pazartesi başlar. */
export function periodOf(day: string, period: Exclude<BonusPeriod, 'CUSTOM'>): PeriodRange {
  const d = utc(day);
  if (period === 'MONTHLY') {
    const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
    const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
    return { start: fmt(start), end: fmt(end) };
  }
  const weekday = (d.getUTCDay() + 6) % 7; // pazartesi 0
  const start = new Date(d.getTime() - weekday * 86_400_000);
  const end = new Date(start.getTime() + 6 * 86_400_000);
  return { start: fmt(start), end: fmt(end) };
}

/** `n` dönem önceki dönem (n = 1: bir önceki). */
export function previousPeriod(p: PeriodRange, period: Exclude<BonusPeriod, 'CUSTOM'>, n = 1): PeriodRange {
  let cur = p;
  for (let i = 0; i < n; i++) {
    const dayBefore = fmt(new Date(utc(cur.start).getTime() - 86_400_000));
    cur = periodOf(dayBefore, period);
  }
  return cur;
}

export function periodLabel(p: PeriodRange, period: BonusPeriod): string {
  const months = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
  const s = utc(p.start);
  const e = utc(p.end);
  if (period === 'MONTHLY') return `${months[s.getUTCMonth()]} ${s.getUTCFullYear()}`;
  if (period === 'CUSTOM') {
    const full = (d: Date) => `${d.getUTCDate()} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
    return p.start === p.end ? full(s) : `${full(s)} – ${full(e)}`;
  }
  const left = s.getUTCMonth() === e.getUTCMonth() ? `${s.getUTCDate()}` : `${s.getUTCDate()} ${months[s.getUTCMonth()]}`;
  return `${left}–${e.getUTCDate()} ${months[e.getUTCMonth()]} ${e.getUTCFullYear()}`;
}

// ---------------------------------------------------------------------------
// Satışın ölçülmesi ve kişilere yazılması
// ---------------------------------------------------------------------------

export interface SaleItemFact {
  name: string;
  code: string | null;
  quantity: number;
  /** Kuruş (satır tutarı). Garsona göre bölmede kullanılır. */
  total?: number;
  /** Satırı giren garsonun eşlendiği personel (34. aşama). */
  staffId?: string | null;
  /** Kategori adları (kasadaki ad ve eşlenen kendi kategorimiz). Kategori hedefi için. */
  categories?: string[];
}

export interface SaleFact {
  branchId: string;
  soldAt: Date;
  type: 'SALE' | 'RETURN';
  /** Kuruş, pozitif. */
  total: number;
  currency?: string;
  items: SaleItemFact[];
  /** Fişin garsonunun eşlendiği personel (34. aşama). */
  staffId?: string | null;
  /** false: fiş sayısına katılmaz (bir fişin ikinci garsona düşen parçası). */
  receipt?: boolean;
  /** Fişin ödemeleri (kuruş). Ödeme tipi hedefi için. */
  payments?: { method: string; amount: number }[];
}

export interface ShiftFact {
  membershipId: string;
  branchId: string;
  from: Date;
  /** Açık mesaide "şimdi". */
  to: Date;
}

/** Ürün eşleştirici: liste boşsa her ürün eşleşir. */
export function matcher(match: string[]): (i: SaleItemFact) => boolean {
  const keys = new Set(match.map(lower));
  if (keys.size === 0) return () => true;
  return (i) => keys.has(lower(i.name)) || (i.code !== null && keys.has(lower(i.code)));
}

export interface TargetFilter {
  scope?: TargetScope;
  categoryMatch?: string[];
  paymentMethods?: string[];
}

/**
 * Hedef planında bir fişin değere katkısı. İade eksi yazılır (fişte sayılmaz).
 *
 * - Genel (ALL): ciroda fiş toplamı (kuruş), fişte 1; adette eşleşen ürünler.
 * - Ürün / kategori: yalnızca eşleşen kalemler sayılır; ciroda kalem tutarı,
 *   adette miktar, fişte eşleşen kalemi olan fiş.
 * - Ödeme tipi: ciroda o tiplerle ödenen tutar, fişte o tiplerden ödemesi
 *   olan fiş.
 */
export function targetMeasure(metric: BonusMetric, productMatch: string[], filter: TargetFilter = {}): (s: SaleFact) => number {
  const sign = (s: SaleFact) => (s.type === 'RETURN' ? -1 : 1);
  const scope = filter.scope ?? 'ALL';
  if (metric === 'SUBSCRIPTIONS') {
    // Abonelik ürünü adedi; liste boşsa satıştan hiçbir şey sayılmaz (yalnız üyelikler).
    if (productMatch.length === 0) return () => 0;
    const m = matcher(productMatch);
    return (s) => (s.type === 'RETURN' ? -1 : 1) * s.items.filter(m).reduce((a, i) => a + i.quantity, 0);
  }
  const isReceipt = (s: SaleFact) => s.type === 'SALE' && s.receipt !== false;
  if (scope === 'PAYMENT') {
    const methods = new Set(filter.paymentMethods ?? []);
    const paid = (s: SaleFact) => (s.payments ?? []).filter((p) => methods.has(p.method)).reduce((a, p) => a + p.amount, 0);
    if (metric === 'RECEIPTS') return (s) => (isReceipt(s) && (s.payments ?? []).some((p) => methods.has(p.method)) ? 1 : 0);
    return (s) => sign(s) * paid(s);
  }
  if (metric !== 'QUANTITY' && (scope === 'PRODUCT' || scope === 'CATEGORY')) {
    const m = itemFilter(scope, productMatch, filter.categoryMatch ?? []);
    if (metric === 'REVENUE') return (s) => sign(s) * s.items.filter(m).reduce((a, i) => a + (i.total ?? 0), 0);
    return (s) => (isReceipt(s) && s.items.some(m) ? 1 : 0);
  }
  if (metric === 'REVENUE') return (s) => sign(s) * s.total;
  if (metric === 'RECEIPTS') return (s) => (isReceipt(s) ? 1 : 0);
  const m = itemFilter(scope === 'CATEGORY' ? 'CATEGORY' : 'PRODUCT', productMatch, filter.categoryMatch ?? []);
  return (s) => sign(s) * s.items.filter(m).reduce((a, i) => a + i.quantity, 0);
}

function itemFilter(scope: 'PRODUCT' | 'CATEGORY', productMatch: string[], categoryMatch: string[]): (i: SaleItemFact) => boolean {
  if (scope === 'PRODUCT') return matcher(productMatch);
  const cats = new Set(categoryMatch.map(lower));
  return (i) => (i.categories ?? []).some((c) => cats.has(lower(c)));
}

/**
 * Ölçüte girebilecek kalemler: `null` ise ölçüt kaleme bakmaz (fiş toplamı,
 * fiş sayısı, ödeme tipi). Eşleşmeyen kalem değeri değiştirmez; yalnız
 * garsonlara bölünen fişte (bkz. `staffParts`) pay hesabı için gerekir.
 */
export function measuredItems(
  p: { kind: BonusPlanKind; metric: BonusMetric; productMatch: string[]; categoryMatch: string[]; scope: TargetScope },
  rules: PointRule[],
): ((i: SaleItemFact) => boolean) | null {
  if (p.kind === 'POINTS') {
    const ms = rules.filter((r) => r.match.length > 0).map((r) => matcher(r.match));
    return (i) => ms.some((m) => m(i));
  }
  if (p.scope === 'PAYMENT' && p.metric !== 'SUBSCRIPTIONS') return null;
  if (p.metric === 'SUBSCRIPTIONS') return p.productMatch.length > 0 ? matcher(p.productMatch) : () => false;
  if (p.scope === 'PRODUCT' || p.scope === 'CATEGORY') return itemFilter(p.scope, p.productMatch, p.categoryMatch);
  return p.metric === 'QUANTITY' ? matcher(p.productMatch) : null;
}

/** Puan planında bir fişin ürün puanı. */
export function pointsMeasure(rules: PointRule[]): (s: SaleFact) => number {
  const ms = rules.filter((r) => r.match.length > 0).map((r) => ({ m: matcher(r.match), points: r.points }));
  return (s) => {
    const sign = s.type === 'RETURN' ? -1 : 1;
    let p = 0;
    for (const i of s.items) for (const r of ms) if (r.m(i)) p += i.quantity * r.points;
    return sign * p;
  };
}

export interface AttributionResult {
  byMember: Map<string, number>;
  /** SHIFT: mesaide uygun kimse yokken yapılan satışların toplam katkısı. */
  unattributed: number;
  /** Toplam katkı (kişilere yazılmadan önce). */
  total: number;
}

/**
 * Fişi garsonlarına göre parçalar (34. aşama). Garson bilgisi yoksa fişin
 * kendisi tek parçadır (`staffId: null`). Kalemleri farklı garsonlar
 * girdiyse her garsona kendi kalemleri ve fiş toplamından kalem tutarı
 * oranında pay düşer; fiş sayısı yalnızca fişin garsonunun (ya da en büyük
 * payın) parçasında sayılır.
 */
export function staffParts(s: SaleFact): { staffId: string | null; sale: SaleFact }[] {
  const owner = (i: SaleItemFact) => i.staffId ?? s.staffId ?? null;
  if (s.items.length === 0 || s.items.every((i) => owner(i) === (s.staffId ?? null))) return [{ staffId: s.staffId ?? null, sale: s }];
  const groups = new Map<string | null, SaleItemFact[]>();
  for (const i of s.items) groups.set(owner(i), [...(groups.get(owner(i)) ?? []), i]);
  const lineTotal = (items: SaleItemFact[]) => items.reduce((a, i) => a + Math.max(i.total ?? 0, 0), 0);
  const all = lineTotal(s.items);
  const entries = [...groups.entries()];
  const primary = groups.has(s.staffId ?? null) ? (s.staffId ?? null) : entries.sort((a, b) => lineTotal(b[1]) - lineTotal(a[1]))[0][0];
  return [...groups.entries()].map(([staffId, items]) => {
    const share = all > 0 ? lineTotal(items) / all : items.length / s.items.length;
    return {
      staffId,
      sale: {
        ...s,
        items,
        total: all > 0 ? (s.total * lineTotal(items)) / all : s.total * (items.length / s.items.length),
        payments: s.payments?.map((p) => ({ ...p, amount: p.amount * share })),
        receipt: staffId === primary && s.receipt !== false,
      },
    };
  });
}

/**
 * Kesirli payların toplamı, fişlerin veritabanından geliş sırasına göre son
 * basamakta oynar; tam yarım kuruşta kişi bir okumada bir kuruş az, ötekinde
 * fazla görürdü. Toplam, yuvarlamadan önce on binde bire oturtulur.
 */
const settle = (v: number) => Math.round(v * 10_000) / 10_000;

/**
 * Fişlerin katkısını kişilere yazar.
 *
 * - SHIFT: garsonu personele eşlenmiş fiş (ya da kalemleri) doğrudan o
 *   kişiye yazılır; kişi bu plana dahil değilse kimseye yazılmaz
 *   ("yazılamayan"). Garsonu bilinmeyen kısım, satış anında aynı şubede
 *   mesaide olan uygun kişilere eşit bölünür. Kimse yoksa "yazılamayan".
 * - BRANCH: fişin katkısı, o şubede çalışan her uygun kişiye tam yazılır.
 */
export function attribute(
  sales: SaleFact[],
  measure: (s: SaleFact) => number,
  opts: {
    mode: BonusAttribution;
    eligible: Set<string>;
    shifts: ShiftFact[];
    /** BRANCH için: şube → orada çalışan kişiler. */
    branchMembers: Map<string, string[]>;
  },
): AttributionResult {
  const byMember = new Map<string, number>();
  let unattributed = 0;
  let total = 0;
  const add = (id: string, v: number) => byMember.set(id, (byMember.get(id) ?? 0) + v);
  const shiftsByBranch = new Map<string, ShiftFact[]>();
  for (const sh of opts.shifts) {
    if (!opts.eligible.has(sh.membershipId)) continue;
    const list = shiftsByBranch.get(sh.branchId) ?? [];
    list.push(sh);
    shiftsByBranch.set(sh.branchId, list);
  }
  for (const s of sales) {
    const v = measure(s);
    if (v === 0) continue;
    total += v;
    if (opts.mode === 'BRANCH') {
      const members = (opts.branchMembers.get(s.branchId) ?? []).filter((id) => opts.eligible.has(id));
      if (members.length === 0) unattributed += v;
      for (const id of members) add(id, v);
      continue;
    }
    for (const part of staffParts(s)) {
      const pv = part.sale === s ? v : measure(part.sale);
      if (pv === 0) continue;
      if (part.staffId) {
        if (opts.eligible.has(part.staffId)) add(part.staffId, pv);
        else unattributed += pv;
        continue;
      }
      const t = s.soldAt.getTime();
      const on = new Set(
        (shiftsByBranch.get(s.branchId) ?? []).filter((sh) => sh.from.getTime() <= t && t < sh.to.getTime()).map((sh) => sh.membershipId),
      );
      if (on.size === 0) {
        unattributed += pv;
        continue;
      }
      const share = pv / on.size;
      for (const id of on) add(id, share);
    }
  }
  for (const [id, v] of byMember) byMember.set(id, settle(v));
  return { byMember, unattributed: settle(unattributed), total: settle(total) };
}

// ---------------------------------------------------------------------------
// Kademe ve prim
// ---------------------------------------------------------------------------

export interface TierResult {
  /** Ulaşılan kademenin sırası (0'dan); hiçbirine ulaşılmadıysa -1. */
  tierIndex: number;
  /** Prime esas değer (son kademenin üst sınırında kesilir). */
  countedValue: number;
  /** Prim (kuruş). */
  amount: number;
  /** Sonraki kademe ve kalan. */
  next: { index: number; min: number; remaining: number } | null;
}

/**
 * Değerin kademesini ve primini bulur. `value` metrik biriminde (ciroda TL).
 * Ulaşılan kademenin oranı değerin tamamına uygulanır; kademe üst sınırı
 * aşan kısım prim hesabına girmez.
 */
export function evaluateTiers(metric: BonusMetric, tiers: Tier[], value: number): TierResult {
  let idx = -1;
  for (let i = 0; i < tiers.length; i++) if (value >= tiers[i].min) idx = i;
  const nextTier = tiers[idx + 1];
  const next = nextTier ? { index: idx + 1, min: nextTier.min, remaining: round3(Math.max(0, nextTier.min - value)) } : null;
  if (idx < 0 || value <= 0) return { tierIndex: idx, countedValue: 0, amount: 0, next };
  const t = tiers[idx];
  const counted = t.max !== null ? Math.min(value, t.max) : value;
  const variable = metric === 'REVENUE' ? toKurus(counted) * (t.rate / 100) : counted * toKurus(t.rate);
  return { tierIndex: idx, countedValue: round3(counted), amount: Math.round(variable) + toKurus(t.fixed), next };
}

/** Ulaşılan ödül eşikleri ve sıradaki. */
export function evaluateRewards(rewards: Reward[], points: number) {
  const earned = rewards.filter((r) => points >= r.points);
  const next = rewards.find((r) => points < r.points) ?? null;
  return { earned, next: next ? { ...next, remaining: round3(next.points - points) } : null };
}

/** Metrik değerini API birimine çevirir (ciroda kuruş → TL). */
export function metricValue(metric: BonusMetric, raw: number): number {
  return metric === 'REVENUE' ? toTl(raw) : round3(raw);
}
