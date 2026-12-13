/**
 * Satış ekranı promosyonları (POS-4) — panel: tipler, sorgu, taslak ↔ istek
 * gövdesi, istemci denetimi (sunucudaki promoData ile aynı kurallar), özet
 * metni ve hazır şablonlar. Tutarlar kuruş; yüzde on binde (1000 = %10).
 */
import { useQuery } from '@tanstack/react-query';

import { financeQs } from './finance';
import { fmtMoney } from './format';
import { bpInput, bpOf, bpText, kurusInput, kurusOf, type OrderType, ORDER_TYPE_TEXT } from './posOps';
import { useSession } from './session';

export type PromoEffect = 'PERCENT' | 'AMOUNT' | 'FIXED_PRICE' | 'BUY_X_PAY_Y';
export type PromoScope = 'LINE' | 'TICKET';

export interface Promotion {
  id: string;
  name: string;
  description: string | null;
  active: boolean;
  priority: number;
  stackable: boolean;
  itemIds: string[];
  categoryIds: string[];
  triggerItemIds: string[];
  triggerCategoryIds: string[];
  triggerQty: number;
  minSubtotal: number | null;
  orderTypes: OrderType[];
  branchIds: string[];
  requireCustomer: boolean;
  startsAt: string | null;
  endsAt: string | null;
  /** 1 = Pazartesi … 7 = Pazar; boş = her gün. */
  weekdays: number[];
  /** "HH:MM"; ikisi birlikte ya da hiç. Gece yarısını aşabilir. */
  dailyStart: string | null;
  dailyEnd: string | null;
  effectType: PromoEffect;
  effectValue: number;
  buyQty: number | null;
  payQty: number | null;
  scope: PromoScope;
  updatedByName: string | null;
  updatedAt: string | null;
  createdAt: string;
  archived: boolean;
  activeNow: boolean;
}

export interface PromotionsResponse {
  business: { id: string; name: string; timezone: string };
  promotions: Promotion[];
}

export const POS_PROMOS_INVALIDATE = ['pos-promotions'];

export function usePosPromotions(businessId: string | undefined) {
  const { api, accountId } = useSession();
  const path = `/pos/ops/promotions${financeQs({ businessId })}`;
  return useQuery({ queryKey: ['pos-promotions', accountId, path], queryFn: () => api.get<PromotionsResponse>(path), enabled: !!accountId && !!businessId });
}

// ---- Etiketler ----

export const WEEKDAYS: { n: number; short: string; long: string }[] = [
  { n: 1, short: 'Pzt', long: 'Pazartesi' },
  { n: 2, short: 'Sal', long: 'Salı' },
  { n: 3, short: 'Çar', long: 'Çarşamba' },
  { n: 4, short: 'Per', long: 'Perşembe' },
  { n: 5, short: 'Cum', long: 'Cuma' },
  { n: 6, short: 'Cmt', long: 'Cumartesi' },
  { n: 7, short: 'Paz', long: 'Pazar' },
];

export const EFFECT_LABEL: Record<PromoEffect, string> = {
  PERCENT: 'Yüzde indirim',
  AMOUNT: 'Tutar indirimi',
  FIXED_PRICE: 'Sabit fiyat',
  BUY_X_PAY_Y: 'X al Y öde',
};

export const SCOPE_LABEL: Record<PromoScope, string> = {
  LINE: 'Kalemlere (ürün başına)',
  TICKET: 'Adisyonun toplamına',
};

// ---- Taslak ----

export interface PromoDraft {
  name: string;
  description: string;
  active: boolean;
  priority: string;
  stackable: boolean;
  itemIds: string[];
  categoryIds: string[];
  triggerItemIds: string[];
  triggerCategoryIds: string[];
  triggerQty: string;
  minSubtotal: string;
  orderTypes: OrderType[];
  branchIds: string[];
  requireCustomer: boolean;
  /** `datetime-local` değeri ("2026-12-13T17:00"), bu cihazın saatiyle. */
  startsAt: string;
  endsAt: string;
  weekdays: number[];
  dailyStart: string;
  dailyEnd: string;
  effectType: PromoEffect;
  effectValue: string;
  buyQty: string;
  payQty: string;
  scope: PromoScope;
}

export const EMPTY_DRAFT: PromoDraft = {
  name: '',
  description: '',
  active: true,
  priority: '0',
  stackable: false,
  itemIds: [],
  categoryIds: [],
  triggerItemIds: [],
  triggerCategoryIds: [],
  triggerQty: '1',
  minSubtotal: '',
  orderTypes: [],
  branchIds: [],
  requireCustomer: false,
  startsAt: '',
  endsAt: '',
  weekdays: [],
  dailyStart: '',
  dailyEnd: '',
  effectType: 'PERCENT',
  effectValue: '',
  buyQty: '',
  payQty: '',
  scope: 'LINE',
};

const pad = (n: number) => String(n).padStart(2, '0');

/** ISO → `datetime-local` değeri (yerel). */
export function localInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function draftOf(p: Promotion): PromoDraft {
  return {
    name: p.name,
    description: p.description ?? '',
    active: p.active,
    priority: String(p.priority),
    stackable: p.stackable,
    itemIds: p.itemIds,
    categoryIds: p.categoryIds,
    triggerItemIds: p.triggerItemIds,
    triggerCategoryIds: p.triggerCategoryIds,
    triggerQty: String(p.triggerQty || 1),
    minSubtotal: p.minSubtotal ? kurusInput(p.minSubtotal) : '',
    orderTypes: p.orderTypes,
    branchIds: p.branchIds,
    requireCustomer: p.requireCustomer,
    startsAt: localInput(p.startsAt),
    endsAt: localInput(p.endsAt),
    weekdays: [...p.weekdays].sort((a, b) => a - b),
    dailyStart: p.dailyStart ?? '',
    dailyEnd: p.dailyEnd ?? '',
    effectType: p.effectType,
    effectValue: p.effectType === 'PERCENT' ? bpInput(p.effectValue) : p.effectType === 'BUY_X_PAY_Y' ? '' : kurusInput(p.effectValue),
    buyQty: p.buyQty ? String(p.buyQty) : '',
    payQty: p.payQty ? String(p.payQty) : '',
    scope: p.scope,
  };
}

export interface PromoBody {
  name: string;
  description: string | null;
  active: boolean;
  priority: number;
  stackable: boolean;
  itemIds: string[];
  categoryIds: string[];
  triggerItemIds: string[];
  triggerCategoryIds: string[];
  triggerQty: number;
  minSubtotal: number | null;
  orderTypes: OrderType[];
  branchIds: string[];
  requireCustomer: boolean;
  startsAt: string | null;
  endsAt: string | null;
  weekdays: number[];
  dailyStart: string | null;
  dailyEnd: string | null;
  effectType: PromoEffect;
  effectValue: number;
  buyQty: number | null;
  payQty: number | null;
  scope: PromoScope;
}

const intOf = (t: string, min: number, max: number): number | null => {
  const s = t.trim();
  if (!/^-?\d{1,4}$/.test(s)) return null;
  const v = Number(s);
  return v >= min && v <= max ? v : null;
};
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Taslağın sorunu (sunucuyla aynı kurallar) ya da istek gövdesi. */
export function promoBody(d: PromoDraft): { body: PromoBody; problem: null } | { body: null; problem: string } {
  const fail = (problem: string) => ({ body: null, problem }) as const;
  if (!d.name.trim()) return fail('Promosyonun adını yazın.');
  const priority = intOf(d.priority || '0', -1000, 1000);
  if (priority === null) return fail('Öncelik -1000 ile 1000 arasında tam sayı olmalı.');
  const triggered = d.triggerItemIds.length > 0 || d.triggerCategoryIds.length > 0;
  const triggerQty = triggered ? intOf(d.triggerQty || '1', 1, 999) : 1;
  if (triggerQty === null) return fail('Tetikleyen ürün adedi 1 ile 999 arasında olmalı.');
  let minSubtotal: number | null = null;
  if (d.minSubtotal.trim()) {
    minSubtotal = kurusOf(d.minSubtotal);
    if (!minSubtotal) return fail('En az sepet tutarını TL olarak yazın (ör. 500).');
  }
  if ((d.dailyStart && !HHMM.test(d.dailyStart)) || (d.dailyEnd && !HHMM.test(d.dailyEnd))) return fail('Saatleri SS:DD olarak girin.');
  if (!!d.dailyStart !== !!d.dailyEnd) return fail('Günlük saat aralığının iki ucunu da girin (ya da ikisini de boş bırakın).');
  if (d.dailyStart && d.dailyStart === d.dailyEnd) return fail('Günlük saat aralığının başı ve sonu aynı olamaz.');
  const startsAt = d.startsAt ? new Date(d.startsAt) : null;
  const endsAt = d.endsAt ? new Date(d.endsAt) : null;
  if ((startsAt && Number.isNaN(startsAt.getTime())) || (endsAt && Number.isNaN(endsAt.getTime()))) return fail('Tarihleri geçerli girin.');
  if (startsAt && endsAt && startsAt >= endsAt) return fail('Bitiş tarihi başlangıçtan sonra olmalı.');
  let effectValue = 0;
  let buyQty: number | null = null;
  let payQty: number | null = null;
  if (d.effectType === 'PERCENT') {
    const v = bpOf(d.effectValue);
    if (v === null) return fail('İndirim yüzdesini yazın (0 ile 100 arası, ör. 20).');
    effectValue = v;
  } else if (d.effectType === 'AMOUNT' || d.effectType === 'FIXED_PRICE') {
    const v = kurusOf(d.effectValue);
    if (v === null || (d.effectType === 'AMOUNT' && v < 1)) return fail(d.effectType === 'AMOUNT' ? 'İndirim tutarını TL olarak yazın (ör. 10).' : 'Sabit fiyatı TL olarak yazın (ör. 50).');
    effectValue = v;
  } else {
    buyQty = intOf(d.buyQty, 2, 99);
    payQty = intOf(d.payQty, 1, 98);
    if (buyQty === null || payQty === null || payQty >= buyQty) return fail('"X al Y öde"de Y, X\'ten küçük olmalı (ör. 3 al 2 öde).');
  }
  if (d.scope === 'TICKET' && d.effectType !== 'PERCENT' && d.effectType !== 'AMOUNT') return fail('Adisyon kapsamında yalnız yüzde ya da tutar indirimi olur.');
  return {
    problem: null,
    body: {
      name: d.name.trim(),
      description: d.description.trim() || null,
      active: d.active,
      priority,
      stackable: d.stackable,
      itemIds: d.itemIds,
      categoryIds: d.categoryIds,
      triggerItemIds: d.triggerItemIds,
      triggerCategoryIds: d.triggerCategoryIds,
      triggerQty,
      minSubtotal,
      orderTypes: d.orderTypes,
      branchIds: d.branchIds,
      requireCustomer: d.requireCustomer,
      startsAt: startsAt ? startsAt.toISOString() : null,
      endsAt: endsAt ? endsAt.toISOString() : null,
      weekdays: [...new Set(d.weekdays)].sort((a, b) => a - b),
      dailyStart: d.dailyStart || null,
      dailyEnd: d.dailyEnd || null,
      effectType: d.effectType,
      effectValue,
      buyQty,
      payQty,
      scope: d.scope,
    },
  };
}

/** Kayıtlı promosyonun PUT gövdesi (arşiv ve etkin anahtarı için). */
export function bodyOf(p: Promotion): PromoBody {
  const { id: _i, updatedByName: _u, updatedAt: _a, createdAt: _c, archived: _r, activeNow: _n, ...rest } = p;
  return { ...rest };
}

// ---- Özet ----

/** "Hafta içi", "Hafta sonu", "Her gün", "Pzt, Çar, Cum". */
export function weekdaysText(days: number[]): string {
  const s = [...new Set(days)].sort((a, b) => a - b);
  if (!s.length || s.length === 7) return 'Her gün';
  if (s.join() === '1,2,3,4,5') return 'Hafta içi';
  if (s.join() === '6,7') return 'Hafta sonu';
  return s.map((n) => WEEKDAYS[n - 1]?.short ?? String(n)).join(', ');
}

export function effectText(p: Pick<Promotion, 'effectType' | 'effectValue' | 'buyQty' | 'payQty' | 'scope'>): string {
  switch (p.effectType) {
    case 'PERCENT':
      return `${bpText(p.effectValue)}${p.scope === 'TICKET' ? ' adisyona' : ''}`;
    case 'AMOUNT':
      return p.scope === 'TICKET' ? `adisyona ${fmtMoney(p.effectValue)} indirim` : `adet başı ${fmtMoney(p.effectValue)} indirim`;
    case 'FIXED_PRICE':
      return `${fmtMoney(p.effectValue)} sabit fiyat`;
    case 'BUY_X_PAY_Y':
      return `${p.buyQty} al ${p.payQty} öde`;
  }
}

const listNames = (ids: string[], names: Map<string, string>, max = 2): string => {
  const n = ids.map((id) => names.get(id)).filter((x): x is string => !!x);
  if (!n.length) return '';
  return n.length > max ? `${n.slice(0, max).join(', ')} +${n.length - max}` : n.join(', ');
};

const dayFmt = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'short' });

/**
 * Tek satır özet: "Hafta içi 17:00–19:00, İçecekler %20".
 * `names`: ürün ve kategori kimliği → ad.
 */
export function promoSummary(p: Promotion, names: Map<string, string>): string {
  const when = [weekdaysText(p.weekdays), p.dailyStart && p.dailyEnd ? `${p.dailyStart}–${p.dailyEnd}` : ''].filter(Boolean).join(' ');
  const target = [listNames(p.categoryIds, names), listNames(p.itemIds, names)].filter(Boolean).join(', ') || (p.scope === 'TICKET' ? '' : 'bütün ürünler');
  const what = [target, effectText(p)].filter(Boolean).join(' ');
  const extra: string[] = [];
  if (p.triggerItemIds.length || p.triggerCategoryIds.length) {
    extra.push(`${p.triggerQty > 1 ? `${p.triggerQty} adet ` : ''}${[listNames(p.triggerCategoryIds, names), listNames(p.triggerItemIds, names)].filter(Boolean).join(', ')} alana`);
  }
  if (p.minSubtotal) extra.push(`sepet ${fmtMoney(p.minSubtotal)} ve üstü`);
  if (p.orderTypes.length && p.orderTypes.length < 3) extra.push(p.orderTypes.map((o) => ORDER_TYPE_TEXT[o]).join('/'));
  if (p.requireCustomer) extra.push('müşteri tanımlı adisyonda');
  if (p.startsAt || p.endsAt) extra.push(`${p.startsAt ? dayFmt.format(new Date(p.startsAt)) : '…'}–${p.endsAt ? dayFmt.format(new Date(p.endsAt)) : '…'}`);
  return `${when}, ${what}${extra.length ? ` · ${extra.join(' · ')}` : ''}`;
}

// ---- Şablonlar ----

export interface PromoTemplate {
  key: string;
  label: string;
  hint: string;
  draft(now?: Date): PromoDraft;
}

export const PROMO_TEMPLATES: PromoTemplate[] = [
  {
    key: 'happy-hour',
    label: 'Happy hour',
    hint: 'Hafta içi 17:00–19:00 arası seçtiğiniz ürünlerde %20.',
    draft: () => ({ ...EMPTY_DRAFT, name: 'Happy hour', weekdays: [1, 2, 3, 4, 5], dailyStart: '17:00', dailyEnd: '19:00', effectType: 'PERCENT', effectValue: '20' }),
  },
  {
    key: 'timed',
    label: 'Süreli indirim',
    hint: 'Bugünden başlayıp bir hafta süren %10 indirim.',
    draft: (now = new Date()) => {
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6, 23, 59);
      return { ...EMPTY_DRAFT, name: 'Süreli indirim', startsAt: localInput(start.toISOString()), endsAt: localInput(end.toISOString()), effectType: 'PERCENT', effectValue: '10' };
    },
  },
  {
    key: 'campaign',
    label: 'Kampanya (X alana Y indirimli)',
    hint: 'Tetikleyen ürünü (ör. burger) alana seçtiğiniz üründe (ör. içecek) %50.',
    draft: () => ({ ...EMPTY_DRAFT, name: 'Kampanya', triggerQty: '1', effectType: 'PERCENT', effectValue: '50' }),
  },
  {
    key: 'buy3pay2',
    label: '3 al 2 öde',
    hint: 'Seçilen ürünlerden her 3 adette en ucuzu bedava.',
    draft: () => ({ ...EMPTY_DRAFT, name: '3 al 2 öde', effectType: 'BUY_X_PAY_Y', buyQty: '3', payQty: '2' }),
  },
];
