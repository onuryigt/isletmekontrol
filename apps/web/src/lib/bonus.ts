/**
 * Prim ve hedef (35. aşama): biçimlendirme ve plan formu yardımcıları.
 * Hesap sunucuda yapılır; burada yalnızca gösterim ve form ↔ istek dönüşümü.
 */
import type { BonusMetric, BonusPlan, BonusPlanKind, BonusPeriod, BonusAttribution, BonusTier } from '../api/types';
import { splitMatch } from './counts';

const tl = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 3 });

/** "1.250,00 TL". */
export const fmtTl = (v: number | null | undefined) => (v === null || v === undefined ? '–' : `${tl.format(v)} TL`);
export const fmtNum = (v: number | null | undefined) => (v === null || v === undefined ? '–' : num.format(v));

export const KIND_LABEL: Record<BonusPlanKind, string> = { TARGET: 'Kademeli hedef primi', POINTS: 'Puan ve ödül' };
export const PERIOD_LABEL: Record<BonusPeriod, string> = { WEEKLY: 'Haftalık', MONTHLY: 'Aylık' };
export const METRIC_LABEL: Record<BonusMetric, string> = {
  REVENUE: 'Ciro (TL)',
  QUANTITY: 'Satılan ürün adedi',
  RECEIPTS: 'Fiş (adisyon) sayısı',
};
export const ATTRIBUTION_LABEL: Record<BonusAttribution, string> = {
  SHIFT: 'Satışı yapana; garson bilinmiyorsa mesaidekilere bölünür',
  BRANCH: 'Şubenin toplamı herkese sayılır (takım hedefi)',
};

/** Metrik değerini birimiyle yazar: ciro TL, adet ve fiş sayı. */
export function fmtMetric(metric: BonusMetric | null, v: number | null | undefined): string {
  if (v === null || v === undefined) return '–';
  if (metric === 'REVENUE') return fmtTl(v);
  if (metric === 'QUANTITY') return `${fmtNum(v)} adet`;
  if (metric === 'RECEIPTS') return `${fmtNum(v)} fiş`;
  return fmtNum(v);
}

/** Kademenin aralığı: "1.000,00 TL – 2.000,00 TL" ya da "2.000,00 TL ve üstü". */
export function tierRange(metric: BonusMetric, t: Pick<BonusTier, 'min' | 'max'>): string {
  return t.max === null ? `${fmtMetric(metric, t.min)} ve üstü` : `${fmtMetric(metric, t.min)} – ${fmtMetric(metric, t.max)}`;
}

/** Kademenin ödülü: "%2 + 50,00 TL", "adet başına 5,00 TL". */
export function tierReward(metric: BonusMetric, t: Pick<BonusTier, 'rate' | 'fixed'>): string {
  const parts: string[] = [];
  if (t.rate > 0) parts.push(metric === 'REVENUE' ? `%${fmtNum(t.rate)}` : `${metric === 'QUANTITY' ? 'adet' : 'fiş'} başına ${fmtTl(t.rate)}`);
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
  if (name.length < 2) return { error: 'Plan adı en az 2 harf olmalı.' };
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

  if (f.kind === 'TARGET') {
    body.metric = f.metric;
    const match = splitMatch(f.productMatch);
    if (f.metric === 'QUANTITY' && match.length === 0) return { error: 'Adet hedefinde hangi ürünlerin sayılacağını yazın.' };
    body.productMatch = f.metric === 'QUANTITY' ? match : [];
    const tiers = [];
    for (const [i, t] of f.tiers.entries()) {
      const n = i + 1;
      const min = parseAmount(t.min);
      const max = parseAmount(t.max);
      const rate = parseAmount(t.rate);
      const fixed = parseAmount(t.fixed);
      if (min === null || Number.isNaN(min)) return { error: `${n}. kademenin alt sınırını yazın.` };
      if (Number.isNaN(max) || Number.isNaN(rate) || Number.isNaN(fixed)) return { error: `${n}. kademede sayı olmayan bir değer var.` };
      if (!rate && !fixed) return { error: `${n}. kademe için oran ya da sabit prim girin.` };
      tiers.push({ min, max, rate: rate ?? 0, fixed: fixed ?? 0 });
    }
    if (tiers.length === 0) return { error: 'En az bir kademe girin.' };
    body.tiers = tiers;
  } else {
    const ppt = parseAmount(f.pointsPerTask);
    if (Number.isNaN(ppt) || (ppt !== null && !Number.isInteger(ppt))) return { error: 'Görev puanı tam sayı olmalı.' };
    body.pointsPerTask = ppt ?? 0;
    const rules = [];
    for (const [i, r] of f.rules.entries()) {
      const match = splitMatch(r.match);
      const points = parseAmount(r.points);
      if (match.length === 0 && (points === null || Number.isNaN(points))) continue;
      if (match.length === 0) return { error: `${i + 1}. ürün kuralında ürün adını yazın.` };
      if (!points || Number.isNaN(points)) return { error: `${i + 1}. ürün kuralında puanı yazın.` };
      rules.push({ match, points });
    }
    body.productPoints = rules;
    const rewards = [];
    for (const [i, r] of f.rewards.entries()) {
      const points = parseAmount(r.points);
      const label = r.label.trim();
      if (!label && points === null) continue;
      if (!points || Number.isNaN(points) || !Number.isInteger(points)) return { error: `${i + 1}. ödülün puan eşiği tam sayı olmalı.` };
      if (!label) return { error: `${i + 1}. ödülün adını yazın (ör. ücretsiz kahve).` };
      rewards.push({ points, label });
    }
    if (rewards.length === 0) return { error: 'En az bir ödül eşiği girin.' };
    if (!body.pointsPerTask && rules.length === 0) return { error: 'Puan kaynağı yok: görev puanı ya da ürün puanı girin.' };
    body.rewards = rewards;
  }
  return { body };
}
