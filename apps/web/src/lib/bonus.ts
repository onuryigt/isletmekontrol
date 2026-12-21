/**
 * Prim ve hedef (35. aşama): biçimlendirme ve plan formu yardımcıları.
 * Hesap sunucuda yapılır; burada yalnızca gösterim ve form ↔ istek dönüşümü.
 */
import type { BonusMetric, BonusPlan, BonusPlanKind, BonusPeriod, BonusAttribution, BonusTargetScope, BonusTier } from '../api/types';
import { splitMatch } from './counts';
import { numberFormat, t as translate, tx } from '../i18n';

const tl = { format: (n: number) => numberFormat({ minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n) };
const num = { format: (n: number) => numberFormat({ maximumFractionDigits: 3 }).format(n) };

/** "1.250,00 TL". */
export const fmtTl = (v: number | null | undefined) => (v === null || v === undefined ? '–' : `${tl.format(v)} TL`);
export const fmtNum = (v: number | null | undefined) => (v === null || v === undefined ? '–' : num.format(v));

export const KIND_LABEL: Record<BonusPlanKind, string> = { TARGET: tx('Kademeli hedef primi'), POINTS: tx('Puan ve ödül') };
export const PERIOD_LABEL: Record<BonusPeriod, string> = { WEEKLY: tx('Haftalık'), MONTHLY: tx('Aylık'), CUSTOM: tx('Tarih aralığı') };
/** Hedef türleri (38. aşama). */
export const SCOPE_LABEL: Record<BonusTargetScope, string> = {
  ALL: tx('Genel satış hedefi'),
  PRODUCT: tx('Ürün satış hedefi'),
  CATEGORY: tx('Kategori satış hedefi'),
  PAYMENT: tx('Ödeme tipi hedefi'),
};
export const BONUS_PAYMENT_LABEL: Record<string, string> = { CASH: tx('Nakit'), CARD: tx('Kredi/banka kartı'), MEAL_CARD: tx('Yemek kartı'), ONLINE: tx('Online / paket platformu'), OTHER: tx('Diğer') };
/** Hedef türünde seçilebilen ölçüler. */
export const SCOPE_METRICS: Record<BonusTargetScope, BonusMetric[]> = {
  ALL: ['REVENUE', 'QUANTITY', 'RECEIPTS'],
  PRODUCT: ['QUANTITY', 'REVENUE', 'RECEIPTS'],
  CATEGORY: ['QUANTITY', 'REVENUE', 'RECEIPTS'],
  PAYMENT: ['REVENUE', 'RECEIPTS'],
};

/** Kademe oranının birimi: ciroda TL, diğerlerinde adet / fiş / üye. */
export function metricUnit(metric: BonusMetric): string {
  if (metric === 'REVENUE') return 'TL';
  if (metric === 'QUANTITY') return 'adet';
  if (metric === 'LOYALTY_MEMBERS') return translate('üye');
  if (metric === 'SUBSCRIPTIONS') return translate('abonelik');
  return translate('fiş');
}

/**
 * Formdaki "Hedef türü" seçimi: satış türleri ve sadakat üyeliği.
 * Üyelik hedefi sunucuda genel (ALL) kapsam + LOYALTY_MEMBERS ölçütüdür.
 */
export type TargetKind = BonusTargetScope | 'MEMBERS' | 'SUBSCRIPTIONS';
export const TARGET_KIND_LABEL: Record<TargetKind, string> = {
  ALL: tx('Genel satış hedefi'),
  PRODUCT: tx('Ürün satış hedefi'),
  CATEGORY: tx('Kategori satış hedefi'),
  PAYMENT: tx('Ödeme tipi hedefi'),
  MEMBERS: tx('Sadakat üyeliği hedefi'),
  // Kapatma turu (P14): abonelik ürünü satışı + yeni sadakat üyesi.
  SUBSCRIPTIONS: tx('Abonelik/üyelik satışı hedefi'),
};
export const targetKindOf = (f: Pick<PlanForm, 'metric' | 'targetScope'>): TargetKind =>
  f.metric === 'LOYALTY_MEMBERS' ? 'MEMBERS' : f.metric === 'SUBSCRIPTIONS' ? 'SUBSCRIPTIONS' : (f.targetScope ?? 'ALL');

/** Planın neyi ölçtüğü: "Satılan ürün adedi · ürün: latte, mocha". */
export function targetText(
  p: Pick<BonusPlan, 'metric' | 'productMatch' | 'categoryMatch' | 'paymentMethods'> & { targetScope?: BonusTargetScope | null; attribution?: BonusPlan['attribution'] },
): string {
  const scope = p.targetScope ?? (p.metric === 'QUANTITY' ? 'PRODUCT' : 'ALL');
  const metric = translate(METRIC_LABEL[p.metric]);
  if (p.metric === 'LOYALTY_MEMBERS') return `${metric} · ${p.attribution === 'BRANCH' ? translate('üyeliğin açıldığı şubenin toplamı herkese') : translate('üyeyi kaydeden kişiye')}`;
  if (p.metric === 'SUBSCRIPTIONS')
    return p.productMatch.length
      ? translate('{olcu} · abonelik ürünleri: {urunler} + yeni sadakat üyeleri', { olcu: metric, urunler: p.productMatch.join(', ') })
      : translate('{olcu} · yalnız yeni sadakat üyeleri', { olcu: metric });
  if (scope === 'PRODUCT') return translate('{metric} · ürün: {liste}', { metric, liste: p.productMatch.join(', ') });
  if (scope === 'CATEGORY') return translate('{metric} · kategori: {liste}', { metric, liste: (p.categoryMatch ?? []).join(', ') });
  if (scope === 'PAYMENT') return translate('{metric} · ödeme tipi: {liste}', { metric, liste: (p.paymentMethods ?? []).map((m) => (BONUS_PAYMENT_LABEL[m] ? translate(BONUS_PAYMENT_LABEL[m]) : m)).join(', ') });
  return metric;
}
export const METRIC_LABEL: Record<BonusMetric, string> = {
  REVENUE: tx('Ciro (TL)'),
  QUANTITY: tx('Satılan ürün adedi'),
  RECEIPTS: tx('Fiş (adisyon) sayısı'),
  LOYALTY_MEMBERS: tx('Yeni sadakat üyesi'),
  SUBSCRIPTIONS: tx('Abonelik/üyelik satışı'),
};
export const ATTRIBUTION_LABEL: Record<BonusAttribution, string> = {
  SHIFT: tx('Satışı yapana; garson bilinmiyorsa mesaidekilere bölünür'),
  BRANCH: tx('Şubenin toplamı herkese sayılır (takım hedefi)'),
};

/** Metrik değerini birimiyle yazar: ciro TL, adet ve fiş sayı. */
export function fmtMetric(metric: BonusMetric | null, v: number | null | undefined): string {
  if (v === null || v === undefined) return '–';
  if (metric === 'REVENUE') return fmtTl(v);
  if (metric === 'QUANTITY') return `${fmtNum(v)} adet`;
  if (metric === 'RECEIPTS') return translate('{n} fiş', { n: fmtNum(v) });
  if (metric === 'LOYALTY_MEMBERS') return translate('{n} üye', { n: fmtNum(v) });
  if (metric === 'SUBSCRIPTIONS') return translate('{n} abonelik', { n: fmtNum(v) });
  return fmtNum(v);
}

/** Kademenin aralığı: "1.000,00 TL – 2.000,00 TL" ya da "2.000,00 TL ve üstü". */
export function tierRange(metric: BonusMetric, t: Pick<BonusTier, 'min' | 'max'>): string {
  return t.max === null ? translate('{fmtMetric} ve üstü', { fmtMetric: fmtMetric(metric, t.min) }) : `${fmtMetric(metric, t.min)} – ${fmtMetric(metric, t.max)}`;
}

/** Kademenin ödülü: "%2 + 50,00 TL", "adet başına 5,00 TL". */
export function tierReward(metric: BonusMetric, t: Pick<BonusTier, 'rate' | 'fixed'>): string {
  const parts: string[] = [];
  if (t.rate > 0) parts.push(metric === 'REVENUE' ? `%${fmtNum(t.rate)}` : translate('{metricUnit} başına {tutar}', { metricUnit: metricUnit(metric), tutar: fmtTl(t.rate) }));
  if (t.fixed > 0) parts.push(`${fmtTl(t.fixed)} sabit`);
  return parts.join(' + ') || '–';
}

/**
 * Türkçe sayı yazımını okur: "1.250,5", "1250.5", "10.000". Boşsa null,
 * okunamazsa NaN. Virgül yoksa üçlü nokta grupları binlik ayırıcı sayılır.
 */
export function parseAmount(input: string): number | null {
  let s = input.trim().replace(/\s|₺|TL|%/gi, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  if (!/^\d+(\.\d+)?$/.test(s)) return Number.NaN;
  return Number(s);
}

/** Sayıyı forma geri yazar ("1250,5"). */
const toInput = (v: number | null | undefined) => (v === null || v === undefined || v === 0 ? '' : String(v).replace('.', ','));

// ---------------------------------------------------------------------------
// Plan formu
// ---------------------------------------------------------------------------

export interface TierRow {
  key: string;
  min: string;
  max: string;
  rate: string;
  fixed: string;
}
export interface RuleRow {
  key: string;
  match: string;
  points: string;
}
export interface RewardRow {
  key: string;
  points: string;
  label: string;
}

export interface PlanForm {
  name: string;
  kind: BonusPlanKind;
  businessId: string;
  branchId: string;
  period: BonusPeriod;
  metric: BonusMetric;
  attribution: BonusAttribution;
  productMatch: string;
  /** 38. aşama: hedef türü, kategori ve ödeme tipi eşleşmesi, serbest tarih aralığı. */
  targetScope?: BonusTargetScope;
  categoryMatch?: string;
  paymentMethods?: string[];
  startsOn?: string;
  endsOn?: string;
  roleIds: string[];
  memberIds: string[];
  tiers: TierRow[];
  pointsPerTask: string;
  rules: RuleRow[];
  rewards: RewardRow[];
}

let seq = 0;
const key = () => `r${++seq}`;
export const newTier = (patch: Partial<TierRow> = {}): TierRow => ({ key: key(), min: '', max: '', rate: '', fixed: '', ...patch });
export const newRule = (): RuleRow => ({ key: key(), match: '', points: '' });
export const newReward = (): RewardRow => ({ key: key(), points: '', label: '' });

export function emptyForm(kind: BonusPlanKind, businessId: string): PlanForm {
  return {
    name: '',
    kind,
    businessId,
    branchId: '',
    period: kind === 'TARGET' ? 'MONTHLY' : 'MONTHLY',
    metric: 'REVENUE',
    attribution: 'SHIFT',
    productMatch: '',
    targetScope: 'ALL',
    categoryMatch: '',
    paymentMethods: [],
    startsOn: '',
    endsOn: '',
    roleIds: [],
    memberIds: [],
    tiers: [newTier({ min: '0' })],
    pointsPerTask: kind === 'POINTS' ? '10' : '',
    rules: [],
    rewards: kind === 'POINTS' ? [newReward()] : [],
  };
}

export function formFromPlan(p: BonusPlan): PlanForm {
  return {
    name: p.name,
    kind: p.kind,
    businessId: p.businessId,
    branchId: p.branchId ?? '',
    period: p.period,
    metric: p.metric,
    attribution: p.attribution,
    productMatch: p.productMatch.join(', '),
    targetScope: p.targetScope ?? (p.kind === 'TARGET' && p.metric === 'QUANTITY' ? 'PRODUCT' : 'ALL'),
    categoryMatch: (p.categoryMatch ?? []).join(', '),
    paymentMethods: p.paymentMethods ?? [],
    startsOn: p.startsOn ?? '',
    endsOn: p.endsOn ?? '',
    roleIds: p.roleIds,
    memberIds: p.memberIds,
    tiers: p.tiers.length
      ? p.tiers.map((t) => newTier({ min: t.min === 0 ? '0' : toInput(t.min), max: toInput(t.max), rate: toInput(t.rate), fixed: toInput(t.fixed) }))
      : [newTier({ min: '0' })],
    pointsPerTask: p.pointsPerTask ? String(p.pointsPerTask) : '',
    rules: p.productPoints.map((r) => ({ key: key(), match: r.match.join(', '), points: toInput(r.points) })),
    rewards: p.rewards.map((r) => ({ key: key(), points: String(r.points), label: r.label })),
  };
}

type Result = { body: Record<string, unknown>; error?: undefined } | { body?: undefined; error: string };

/** Formu API gövdesine çevirir; yazım hatasını kullanıcıya anlatır. Kurallar sunucuda da denetlenir. */
export function formToBody(f: PlanForm, mode: 'create' | 'update'): Result {
  const name = f.name.trim();
  if (name.length < 2) return { error: translate('Plan adı en az 2 harf olmalı.') };
  const body: Record<string, unknown> = {
    name,
    branchId: f.branchId || (mode === 'update' ? null : undefined),
    period: f.period,
    attribution: f.attribution,
    roleIds: f.roleIds,
    memberIds: f.memberIds,
  };
  if (mode === 'create') {
    body.businessId = f.businessId;
    body.kind = f.kind;
  }

  if (f.period === 'CUSTOM') {
    if (f.kind !== 'TARGET') return { error: translate('Tarih aralığı yalnızca hedef planında seçilir.') };
    if (!f.startsOn || !f.endsOn) return { error: translate('Hedefin başlangıç ve bitiş gününü seçin.') };
    if (f.endsOn < f.startsOn) return { error: translate('Bitiş günü başlangıçtan önce olamaz.') };
    body.startsOn = f.startsOn;
    body.endsOn = f.endsOn;
  }

  if (f.kind === 'TARGET') {
    body.metric = f.metric;
    // Tür seçilmeden adet hedefi kurulduysa ürün hedefidir (eski davranış).
    const scope: BonusTargetScope = (f.targetScope ?? 'ALL') === 'ALL' && f.metric === 'QUANTITY' ? 'PRODUCT' : (f.targetScope ?? 'ALL');
    const match = splitMatch(f.productMatch);
    const categories = splitMatch(f.categoryMatch ?? '');
    const methods = f.paymentMethods ?? [];
    if (scope === 'PRODUCT' && match.length === 0) return { error: f.metric === 'QUANTITY' ? translate('Adet hedefinde hangi ürünlerin sayılacağını yazın.') : translate('Ürün hedefinde hangi ürünlerin sayılacağını yazın.') };
    if (scope === 'CATEGORY' && categories.length === 0) return { error: translate('Kategori hedefinde hangi kategorilerin sayılacağını yazın.') };
    if (scope === 'PAYMENT' && methods.length === 0) return { error: translate('Ödeme tipi hedefinde en az bir ödeme tipi seçin.') };
    if (scope === 'PAYMENT' && f.metric === 'QUANTITY') return { error: translate('Ödeme tipi hedefi ciro ya da fiş sayısıyla ölçülür.') };
    if (f.metric === 'LOYALTY_MEMBERS' && scope !== 'ALL') return { error: translate('Sadakat üyeliği hedefi ürün, kategori ya da ödeme tipiyle daraltılamaz.') };
    if (f.metric === 'SUBSCRIPTIONS' && scope !== 'ALL') return { error: translate('Abonelik/üyelik satışı hedefi kategori ya da ödeme tipiyle daraltılamaz.') };
    body.targetScope = scope;
    // Abonelik satışında liste, sayılacak abonelik ürünleridir (boş: yalnız yeni üyeler).
    body.productMatch = scope === 'PRODUCT' || f.metric === 'SUBSCRIPTIONS' ? match : [];
    body.categoryMatch = scope === 'CATEGORY' ? categories : [];
    body.paymentMethods = scope === 'PAYMENT' ? methods : [];
    const tiers = [];
    for (const [i, t] of f.tiers.entries()) {
      const n = i + 1;
      const min = parseAmount(t.min);
      const max = parseAmount(t.max);
      const rate = parseAmount(t.rate);
      const fixed = parseAmount(t.fixed);
      if (min === null || Number.isNaN(min)) return { error: translate('{n}. kademenin alt sınırını yazın.', { n }) };
      if (Number.isNaN(max) || Number.isNaN(rate) || Number.isNaN(fixed)) return { error: translate('{n}. kademede sayı olmayan bir değer var.', { n }) };
      if (!rate && !fixed) return { error: translate('{n}. kademe için oran ya da sabit prim girin.', { n }) };
      tiers.push({ min, max, rate: rate ?? 0, fixed: fixed ?? 0 });
    }
    if (tiers.length === 0) return { error: translate('En az bir kademe girin.') };
    body.tiers = tiers;
  } else {
    const ppt = parseAmount(f.pointsPerTask);
    if (Number.isNaN(ppt) || (ppt !== null && !Number.isInteger(ppt))) return { error: translate('Görev puanı tam sayı olmalı.') };
    body.pointsPerTask = ppt ?? 0;
    const rules = [];
    for (const [i, r] of f.rules.entries()) {
      const match = splitMatch(r.match);
      const points = parseAmount(r.points);
      if (match.length === 0 && (points === null || Number.isNaN(points))) continue;
      if (match.length === 0) return { error: translate('{sira}. ürün kuralında ürün adını yazın.', { sira: i + 1 }) };
      if (!points || Number.isNaN(points)) return { error: translate('{sira}. ürün kuralında puanı yazın.', { sira: i + 1 }) };
      rules.push({ match, points });
    }
    body.productPoints = rules;
    const rewards = [];
    for (const [i, r] of f.rewards.entries()) {
      const points = parseAmount(r.points);
      const label = r.label.trim();
      if (!label && points === null) continue;
      if (!points || Number.isNaN(points) || !Number.isInteger(points)) return { error: translate('{sira}. ödülün puan eşiği tam sayı olmalı.', { sira: i + 1 }) };
      if (!label) return { error: translate('{sira}. ödülün adını yazın (ör. ücretsiz kahve).', { sira: i + 1 }) };
      rewards.push({ points, label });
    }
    if (rewards.length === 0) return { error: translate('En az bir ödül eşiği girin.') };
    if (!body.pointsPerTask && rules.length === 0) return { error: translate('Puan kaynağı yok: görev puanı ya da ürün puanı girin.') };
    body.rewards = rewards;
  }
  return { body };
}
