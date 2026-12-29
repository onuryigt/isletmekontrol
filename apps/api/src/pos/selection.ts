/**
 * Seçimli kalem (POS-2): seçim grupları, porsiyon ve set menü seçimini
 * doğrular, fiyatlar ve adisyona yazılacak alt satırları üretir.
 *
 * Saf mantık: veritabanına dokunmaz; katalog tanımı çağıran tarafından
 * (şubede geçerli fiyat ve satış durumuyla) verilir. Satış ekranı aynı
 * kuralları `web/src/lib/posOptions.ts` ile uygular; son söz sunucudadır.
 *
 * Kurallar:
 *  - Seçim verilmezse (`options`/`components` yok) varsayılanlar uygulanır;
 *    varsayılanla tamamlanamayan zorunlu grup `POS_OPTION_REQUIRED` döner
 *    (barkodla okutulan ürün de böyle eklenir).
 *  - Grup: en az / en çok seçim; tekrar kapalıysa her seçenek en çok bir kez.
 *  - Porsiyon (boy) grubu tek seçimdir; ek fiyatı ürünün birim fiyatına
 *    katılır, adı ürün adının yanına yazılır ("Latte (Büyük)"). Çarpanlı boy
 *    (1,5 porsiyon) ürünün fiyatını ve reçetesini o kadar katlar.
 *  - Seçenek: ek fiyatı kendi alt satırında (KDV oranı kendininki, boşsa üst satırınki).
 *  - Set menü: her slot en az / en çok kadar bileşen; aynı alternatif grubu
 *    paylaşan slotlardan yalnız biri doldurulur. Menü fiyatı bileşenlere
 *    liste fiyatları oranında paylaştırılır (KDV bileşenden), bileşenin fiyat
 *    farkı kendi payına eklenir. Başlık satırının kendisi 0 TL'dir.
 */
import { createHash } from 'node:crypto';

import { allocate, lineTotal } from './money';
import { tmsg } from '../i18n/msg';

export type GroupKind = 'OPTION' | 'PORTION';

export interface CatalogOption {
  id: string;
  name: string;
  priceDelta: number;
  isDefault: boolean;
  active: boolean;
  saleKey: string;
  /** Seçeneğin kendi KDV oranı; boşsa ürününki. */
  taxRateBp?: number;
  /** Boyun çarpanı, binde (1500 = 1,5 porsiyon). Boşsa boy yalnız fark ekler. */
  multiplierMilli?: number;
  /** Seçeneğin görseli (yoksa kategoriden geldiği ürünün görseli). */
  imageUrl?: string;
  /** Stok reçetesindeki bir opsiyona bağlı (satış kaydında ayrı satır yazılır). */
  linked?: boolean;
}

export interface CatalogGroup {
  id: string;
  name: string;
  prompt?: string | null;
  kind: GroupKind;
  minSelect: number;
  /** null: sınırsız. */
  maxSelect: number | null;
  allowRepeat: boolean;
  options: CatalogOption[];
  /** POS-2b koşullu seçim: doluysa grup yalnız bu seçeneklerden biri (önceki gruplardan) seçiliyken sorulur. */
  showWhen?: string[];
  /** Ürün bağında gizlenen seçenekler (bu üründe yok sayılır; başka üründe görünür). */
  hidden?: string[];
  /** Diğer dillerde ad ve soru metni (yalnız dolu diller). */
  nameI18n?: Record<string, string>;
  promptI18n?: Record<string, string>;
  /** En az / en çok seçim bu ürüne özgüdür (grubun kendi sınırı değil). */
  ownLimits?: boolean;
  /** Grup geçici kapalı (yalnız zorunlu grupta tanımda kalır; seçenekleri seçilemez). */
  paused?: boolean;
}

export interface CatalogComponent {
  menuItemId: string;
  name: string;
  code: string | null;
  productKey: string;
  categoryName: string | null;
  taxRateBp: number;
  /** Şubedeki geçerli liste fiyatı (paylaştırma ağırlığı). */
  listPrice: number;
  priceDelta: number;
  isDefault: boolean;
  groups: CatalogGroup[];
}

export interface CatalogSlot {
  id: string;
  name: string;
  prompt?: string | null;
  minSelect: number;
  maxSelect: number;
  allowRepeat: boolean;
  alternativeGroup: string | null;
  components: CatalogComponent[];
  /** Bölüm geçici kapalı (bileşeni yok sayılır; zorunluysa menü satılamaz). */
  paused?: boolean;
  /** Diğer dillerde ad ve soru metni (yalnız dolu diller). */
  nameI18n?: Record<string, string>;
  promptI18n?: Record<string, string>;
}

export interface CatalogItem {
  id: string;
  name: string;
  kind: 'ITEM' | 'SET';
  price: number;
  taxRateBp: number;
  groups: CatalogGroup[];
  slots: CatalogSlot[];
}

export interface OptionPick {
  optionId: string;
  quantity?: number;
}

export interface ComponentPick {
  slotId: string;
  menuItemId: string;
  quantity?: number;
  options?: OptionPick[];
}

export interface Selection {
  options?: OptionPick[];
  components?: ComponentPick[];
}

export type ChildKind = 'OPTION' | 'PORTION' | 'COMPONENT';

/** Üst satırın bir adedi için alt satır. */
export interface ResolvedChild {
  kind: ChildKind;
  name: string;
  productKey: string;
  code: string | null;
  categoryName: string | null;
  taxRateBp: number;
  /** Alt satırın birim fiyatı (kuruş). */
  unitPrice: number;
  /** Seçimin ek fiyatı (rapor için; porsiyonda üst satıra katılmıştır). */
  priceDelta: number;
  /** Üst satırın bir adedindeki miktar. */
  unitQuantity: number;
  /** Bileşenin porsiyonu, binde (yalnız 1'den farklıysa). */
  portionMilli?: number;
  asSaleLine: boolean;
  groupId?: string;
  groupName?: string;
  optionId?: string;
  slotId?: string;
  slotName?: string;
  menuItemId?: string;
  children: ResolvedChild[];
}

export interface Resolved {
  /** Üst satırın adı (porsiyon adıyla). */
  name: string;
  /** Üst satırın birim fiyatı: ürün + porsiyon farkı; set menüde 0 (fiyat bileşenlerde). */
  unitPrice: number;
  /** Bir adedin porsiyonu, binde (yalnız 1'den farklıysa): reçete bu kadar katlanır. */
  portionMilli?: number;
  children: ResolvedChild[];
  /** Aynı seçimin özeti (boşsa seçimsiz kalem). */
  configKey: string | null;
  /** Bir adedin toplam fiyatı (üst + alt satırlar). */
  unitTotal: number;
}

export class SelectionError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

const MAX_PICK_QTY = 20;

function pickQty(q: number | undefined): number {
  const n = q ?? 1;
  if (!Number.isInteger(n) || n < 1 || n > MAX_PICK_QTY) throw new SelectionError('POS_SELECTION_INVALID', tmsg('Seçim adedi 1 ile {MAX_PICK_QTY} arasında tam sayı olmalı.', { MAX_PICK_QTY }));
  return n;
}

/** Grubun en az seçimi (porsiyon her zaman tek ve zorunlu). */
export const groupMin = (g: Pick<CatalogGroup, 'kind' | 'minSelect'>) => (g.kind === 'PORTION' ? 1 : g.minSelect);
export const groupMax = (g: Pick<CatalogGroup, 'kind' | 'maxSelect'>) => (g.kind === 'PORTION' ? 1 : g.maxSelect);

/** POS-2b: grup bu seçimle sorulur mu (koşulsuz grup her zaman). */
export const groupActive = (g: Pick<CatalogGroup, 'showWhen'>, chosen: Set<string>) => !g.showWhen?.length || g.showWhen.some((id) => chosen.has(id));

/** Ürün bağında gizlenen seçenekler çıkarılmış gruplar. */
export function visibleGroups(groups: CatalogGroup[]): CatalogGroup[] {
  return groups.map((g) => (g.hidden?.length ? { ...g, options: g.options.filter((o) => !g.hidden!.includes(o.id)) } : g));
}

/**
 * Ürünün koşulsuz zorunlu ve geçici kapalı seçim grubu: varsa ürün satılamaz.
 * Neden olan grubun adını döner (yoksa null). Koşullu grup ürünü kapatmaz;
 * koşulu seçilirse doğrulayıcı reddeder.
 */
export function pausedGroupBlocker(groups: CatalogGroup[]): string | null {
  return groups.find((g) => g.paused && !g.showWhen?.length && groupMin(g) > 0)?.name ?? null;
}

/**
 * Menünün geçici kapalı zorunlu bölümü: bağımsız zorunlu bölüm kapalıysa ya
 * da bir alternatif grubun açık bölümü kalmamışsa menü satılamaz. Neden
 * olan bölümün adını döner (yoksa null).
 */
export function pausedBlocker(slots: CatalogSlot[]): string | null {
  const alt = new Map<string, CatalogSlot[]>();
  for (const s of slots) {
    if (s.alternativeGroup) alt.set(s.alternativeGroup, [...(alt.get(s.alternativeGroup) ?? []), s]);
    else if (s.paused && s.minSelect > 0) return s.name;
  }
  for (const list of alt.values()) if (list.some((s) => s.minSelect > 0) && list.every((s) => s.paused)) return list.map((s) => s.name).join(' / ');
  return null;
}

/**
 * Geçici kapalı dalı pakete koyma. Zorunluluğu getiren tek dal oysa
 * kalan alternatiflerden yine en az bir seçim istenir.
 */
export function visibleSlots(slots: CatalogSlot[]): CatalogSlot[] {
  const required = new Set(slots.filter((s) => s.paused && s.minSelect > 0).map((s) => s.alternativeGroup));
  return slots.filter((s) => !s.paused).map((s) =>
    s.alternativeGroup && required.has(s.alternativeGroup) && s.minSelect === 0 ? { ...s, minSelect: 1 } : s,
  );
}

/**
 * Menü satılabilir mi (satış paketi süzgeci): bölümü olmalı, kapalı zorunlu
 * bölümü olmamalı; her zorunlu bağımsız bölümün ve her zorunlu alternatif
 * grubun en az bir dalının seçilebilir bileşeni olmalı. Şubede satışa kapalı
 * ya da "tükendi" işaretli bileşen yükleyicide zaten düşer (Kardo: grubun
 * bütün dalları biterse menü satılamaz).
 */
export function setSellable(slots: CatalogSlot[]): boolean {
  const usable = (s: CatalogSlot) => !s.paused && s.components.length >= (s.allowRepeat ? 1 : Math.max(1, s.minSelect));
  if (pausedBlocker(slots) || !slots.some(usable)) return false;
  const alt = new Map<string, CatalogSlot[]>();
  for (const s of slots) {
    if (s.alternativeGroup) alt.set(s.alternativeGroup, [...(alt.get(s.alternativeGroup) ?? []), s]);
    else if (s.minSelect > 0 && !usable(s)) return false;
  }
  for (const list of alt.values()) if (list.some((s) => s.minSelect > 0) && !list.some(usable)) return false;
  return true;
}

/** Varsayılan seçimler: zorunlu gruplarda varsayılan seçenekler (en çok kadar). İsteğe bağlı grupta da varsayılan işaretli olanlar. Koşulu sağlanmayan grup atlanır. */
export function defaultOptions(all: CatalogGroup[], portionPick?: string): OptionPick[] {
  const groups = visibleGroups(all);
  const out: OptionPick[] = [];
  const chosen = new Set<string>();
  for (const g of groups) {
    if (!groupActive(g, chosen)) continue;
    const live = g.options.filter((o) => o.active);
    const max = groupMax(g) ?? Infinity;
    const scanned = g.kind === 'PORTION' && portionPick ? live.find((o) => o.id === portionPick) : undefined;
    for (const o of scanned ? [scanned] : live.filter((x) => x.isDefault).slice(0, max)) {
      out.push({ optionId: o.id, quantity: 1 });
      chosen.add(o.id);
    }
  }
  return out;
}

/** Boyun birim fiyata etkisi. Çarpan ürünün fiyatına satır tutarıyla aynı yuvarlamayla uygulanır, ek fiyat üstüne gelir. */
export const portionDeltaOf = (o: Pick<CatalogOption, 'priceDelta' | 'multiplierMilli'>, base: number) => (o.multiplierMilli ? lineTotal(base, o.multiplierMilli / 1000) - base + o.priceDelta : o.priceDelta);

/** Grupların seçimini doğrular; eksik/fazla seçimde açıklamalı hata. `base`: boyun çarpanının uygulanacağı birim fiyat. */
export function resolveOptions(all: CatalogGroup[], picks: OptionPick[] | undefined, taxRateBp: number, ownerName: string, base = 0) {
  const groups = visibleGroups(all);
  const chosen = picks ?? defaultOptions(groups);
  const byOption = new Map<string, { group: CatalogGroup; option: CatalogOption }>();
  for (const g of groups) for (const o of g.options) byOption.set(o.id, { group: g, option: o });
  const counts = new Map<string, number>();
  const seen = new Set<string>();
  const children: ResolvedChild[] = [];
  let portionDelta = 0;
  let portion = 1000;
  const portionNames: string[] = [];
  for (const p of chosen) {
    const hit = byOption.get(p.optionId);
    if (!hit) throw new SelectionError('POS_OPTION_INVALID', tmsg('{ownerName} için geçersiz seçim.', { ownerName }));
    const { group: g, option: o } = hit;
    if (!o.active) throw new SelectionError('POS_OPTION_UNAVAILABLE', tmsg('{name} şu an seçilemiyor.', { name: o.name }));
    const q = pickQty(p.quantity);
    if (seen.has(o.id) || (!g.allowRepeat && q > 1)) {
      if (!g.allowRepeat) throw new SelectionError('POS_OPTION_REPEAT', tmsg('{name}: aynı seçenek bir kez seçilebilir.', { name: g.name }), { groupId: g.id });
      throw new SelectionError('POS_SELECTION_INVALID', tmsg('{name} iki kez gönderildi; adedini artırın.', { name: o.name }));
    }
    seen.add(o.id);
    counts.set(g.id, (counts.get(g.id) ?? 0) + q);
    if (g.kind === 'PORTION') {
      const delta = portionDeltaOf(o, base);
      portionDelta += delta;
      if (o.multiplierMilli) portion += o.multiplierMilli - 1000;
      portionNames.push(o.name);
      children.push({ kind: 'PORTION', name: o.name, productKey: o.saleKey, code: null, categoryName: null, taxRateBp, unitPrice: 0, priceDelta: delta, unitQuantity: 1, asSaleLine: !!o.linked, groupId: g.id, groupName: g.name, optionId: o.id, children: [] });
    } else {
      if (o.priceDelta < 0) throw new SelectionError('POS_OPTION_INVALID', tmsg('{name}: ek fiyat eksi olamaz.', { name: o.name }));
      children.push({ kind: 'OPTION', name: o.name, productKey: o.saleKey, code: null, categoryName: null, taxRateBp: o.taxRateBp ?? taxRateBp, unitPrice: o.priceDelta, priceDelta: o.priceDelta, unitQuantity: q, asSaleLine: o.priceDelta > 0 || !!o.linked, groupId: g.id, groupName: g.name, optionId: o.id, children: [] });
    }
  }
  // POS-2b: koşullu grup — koşulu sağlanmayan gruptan seçim olamaz, zorunluluğu da aranmaz.
  const chosenIds = new Set(chosen.map((p) => p.optionId));
  const optName = (id: string) => byOption.get(id)?.option.name ?? '';
  for (const g of groups) {
    if (groupActive(g, chosenIds) || !counts.get(g.id)) continue;
    const need = g.showWhen!.map(optName).filter(Boolean).join(' ya da ');
    throw new SelectionError('POS_OPTION_CONDITION', tmsg('{name} yalnız {need} seçilince seçilebilir.', { name: g.name, need }), { groupId: g.id });
  }
  const missing: { groupId: string; name: string; min: number }[] = [];
  for (const g of groups) {
    if (!groupActive(g, chosenIds)) continue;
    const n = counts.get(g.id) ?? 0;
    const min = groupMin(g);
    const max = groupMax(g);
    if (n < min && g.paused) throw new SelectionError('POS_OPTION_PAUSED', tmsg('{ownerName} şu an satılamıyor: "{name}" seçimi geçici kapalı.', { ownerName, name: g.name }), { groupId: g.id });
    if (n < min) missing.push({ groupId: g.id, name: g.name, min });
    if (max !== null && n > max) throw new SelectionError('POS_OPTION_TOO_MANY', tmsg('{name}: en çok {max} seçim yapılabilir.', { name: g.name, max }), { groupId: g.id });
  }
  if (missing.length) {
    const first = missing[0];
    throw new SelectionError('POS_OPTION_REQUIRED', first.min > 1 ? tmsg('{owner}: {name} seçilmeli (en az {min}).', { owner: ownerName, name: first.name, min: first.min }) : tmsg('{owner}: {name} seçilmeli.', { owner: ownerName, name: first.name }), { groups: missing });
  }
  if (portion <= 0) throw new SelectionError('POS_OPTION_INVALID', tmsg('{name}: seçilen boyların çarpanları birlikte sıfırın altına iniyor.', { name: ownerName }));
  // Ekranda grup sırası ve seçenek sırası korunur.
  const order = new Map<string, number>();
  groups.forEach((g, gi) => g.options.forEach((o, oi) => order.set(o.id, gi * 10_000 + oi)));
  children.sort((a, b) => (order.get(a.optionId!) ?? 0) - (order.get(b.optionId!) ?? 0));
  return { children, portionDelta, portionNames, ...(portion === 1000 ? {} : { portionMilli: portion }) };
}

function keyOf(sel: unknown): string {
  return createHash('sha256').update(JSON.stringify(sel)).digest('base64url').slice(0, 24);
}

function optionSignature(children: ResolvedChild[]): unknown[] {
  return children.map((c) => [c.optionId, c.unitQuantity]);
}

/** Kalemin seçimini çözer: üst satır fiyatı/adı, alt satırlar, seçim özeti. */
export function resolveSelection(item: CatalogItem, sel: Selection = {}): Resolved {
  if (item.kind === 'SET') return resolveSet(item, sel);
  if (sel.components?.length) throw new SelectionError('POS_SELECTION_INVALID', tmsg('{name} menü ürünü değil.', { name: item.name }));
  const r = resolveOptions(item.groups, sel.options, item.taxRateBp, item.name, item.price);
  const unitPrice = item.price + r.portionDelta;
  if (unitPrice < 0) throw new SelectionError('POS_OPTION_INVALID', tmsg('{name}: porsiyon fiyatı ürün fiyatından düşük olamaz.', { name: item.name }));
  const name = r.portionNames.length ? `${item.name} (${r.portionNames.join(', ')})` : item.name;
  const unitTotal = unitPrice + r.children.reduce((a, c) => a + c.unitPrice * c.unitQuantity, 0);
  return { name, unitPrice, ...(r.portionMilli ? { portionMilli: r.portionMilli } : {}), children: r.children, configKey: r.children.length ? keyOf(['I', optionSignature(r.children)]) : null, unitTotal };
}

function resolveSet(item: CatalogItem, sel: Selection): Resolved {
  if (sel.options?.length) throw new SelectionError('POS_SELECTION_INVALID', tmsg('{name} için seçenek değil, menü bileşeni seçilir.', { name: item.name }));
  if (!item.slots.length) throw new SelectionError('POS_SET_EMPTY', tmsg('{name} menüsünde bölüm tanımlı değil.', { name: item.name }));
  const blocker = pausedBlocker(item.slots);
  if (blocker) throw new SelectionError('POS_SET_PAUSED', tmsg('{name} şu an satılamıyor: "{blocker}" bölümü geçici kapalı.', { name: item.name, blocker }), { slot: blocker });
  const picks = sel.components ?? defaultComponents(item.slots);
  const slotOf = new Map(item.slots.map((s) => [s.id, s]));
  const bySlot = new Map<string, { slot: CatalogSlot; comp: CatalogComponent; pick: ComponentPick; qty: number }[]>();
  for (const p of picks) {
    const slot = slotOf.get(p.slotId);
    if (!slot || slot.paused) throw new SelectionError('POS_SET_INVALID', tmsg('{name}: geçersiz menü bölümü.', { name: item.name }));
    const comp = slot.components.find((c) => c.menuItemId === p.menuItemId);
    if (!comp) throw new SelectionError('POS_SET_INVALID', tmsg('{name}: bu ürün menüde seçilemiyor.', { name: slot.name }), { slotId: slot.id });
    const qty = pickQty(p.quantity);
    const list = bySlot.get(slot.id) ?? [];
    if (list.some((x) => x.comp.menuItemId === comp.menuItemId) || (!slot.allowRepeat && qty > 1)) {
      if (!slot.allowRepeat) throw new SelectionError('POS_SET_REPEAT', tmsg('{name}: aynı ürün bir kez seçilebilir.', { name: slot.name }), { slotId: slot.id });
    }
    list.push({ slot, comp, pick: p, qty });
    bySlot.set(slot.id, list);
  }
  // Alternatif gruplar: aynı adı taşıyan slotlardan yalnız biri doldurulur.
  const altGroups = new Map<string, CatalogSlot[]>();
  for (const s of item.slots) if (s.alternativeGroup) altGroups.set(s.alternativeGroup, [...(altGroups.get(s.alternativeGroup) ?? []), s]);
  const count = (s: CatalogSlot) => (bySlot.get(s.id) ?? []).reduce((a, x) => a + x.qty, 0);
  const missing: { slotId: string; name: string; min: number }[] = [];
  for (const [alt, slots] of altGroups) {
    const filled = slots.filter((s) => count(s) > 0);
    if (filled.length > 1) throw new SelectionError('POS_SET_ALTERNATIVE', tmsg('{alt}: {options} seçeneklerinden yalnız biri seçilebilir.', { alt, options: filled.map((s) => s.name).join(' ya da ') }));
    if (!filled.length && slots.some((s) => s.minSelect > 0)) missing.push({ slotId: slots[0].id, name: slots.map((s) => s.name).join(' / '), min: Math.min(...slots.map((s) => s.minSelect)) });
  }
  for (const s of item.slots) {
    const n = count(s);
    const inAlt = !!s.alternativeGroup;
    if (n > s.maxSelect) throw new SelectionError('POS_SET_TOO_MANY', tmsg('{name}: en çok {maxSelect} seçim yapılabilir.', { name: s.name, maxSelect: s.maxSelect }), { slotId: s.id });
    if (n < s.minSelect && (!inAlt || n > 0)) missing.push({ slotId: s.id, name: s.name, min: s.minSelect });
  }
  if (missing.length) {
    const f = missing[0];
    throw new SelectionError('POS_SET_REQUIRED', f.min > 1 ? tmsg('{owner}: {name} seçilmeli ({min} adet).', { owner: item.name, name: f.name, min: f.min }) : tmsg('{owner}: {name} seçilmeli.', { owner: item.name, name: f.name }), { slots: missing });
  }

  // Bileşenler (tekrar seçilen her adet ayrı paylaştırma birimidir), slot sırasıyla.
  const units: { slot: CatalogSlot; comp: CatalogComponent; base: number; delta: number; opts: ReturnType<typeof resolveOptions> }[] = [];
  for (const s of item.slots)
    for (const x of (bySlot.get(s.id) ?? []).sort((a, b) => s.components.indexOf(a.comp) - s.components.indexOf(b.comp))) {
      const opts = resolveOptions(x.comp.groups, x.pick.options, x.comp.taxRateBp, x.comp.name, x.comp.listPrice);
      const base = Math.max(0, x.comp.listPrice + opts.portionDelta);
      for (let i = 0; i < x.qty; i++) units.push({ slot: s, comp: x.comp, base, delta: x.comp.priceDelta, opts });
    }
  if (!units.length) throw new SelectionError('POS_SET_REQUIRED', tmsg('{name}: en az bir bileşen seçin.', { name: item.name }));
  if (units.some((u) => u.delta < 0)) throw new SelectionError('POS_SET_INVALID', tmsg('Menü bileşeninin fiyat farkı eksi olamaz.'));
  const shares = allocate(item.price, units.map((u) => u.base));
  const children: ResolvedChild[] = units.map((u, i) => ({
    kind: 'COMPONENT',
    name: u.opts.portionNames.length ? `${u.comp.name} (${u.opts.portionNames.join(', ')})` : u.comp.name,
    productKey: u.comp.productKey,
    code: u.comp.code,
    categoryName: u.comp.categoryName,
    taxRateBp: u.comp.taxRateBp,
    unitPrice: shares[i] + u.delta,
    priceDelta: u.delta,
    unitQuantity: 1,
    ...(u.opts.portionMilli ? { portionMilli: u.opts.portionMilli } : {}),
    asSaleLine: true,
    slotId: u.slot.id,
    slotName: u.slot.name,
    menuItemId: u.comp.menuItemId,
    children: u.opts.children,
  }));
  const unitTotal = children.reduce((a, c) => a + c.unitPrice + c.children.reduce((b, o) => b + o.unitPrice * o.unitQuantity, 0), 0);
  const sig = children.map((c) => [c.slotId, c.menuItemId, optionSignature(c.children)]);
  return { name: item.name, unitPrice: 0, children, configKey: keyOf(['S', sig]), unitTotal };
}

/** Varsayılan bileşenler: her slotta (alternatif grupta yalnız ilk dolan slotta) varsayılanlar; tek ve ücretsiz bileşenli zorunlu slotta o bileşen. */
export function defaultComponents(slots: CatalogSlot[]): ComponentPick[] {
  const out: ComponentPick[] = [];
  const doneAlt = new Set<string>();
  for (const s of slots) {
    if (s.paused || (s.alternativeGroup && doneAlt.has(s.alternativeGroup))) continue;
    let picks = s.components.filter((c) => c.isDefault).slice(0, s.maxSelect);
    // Tek seçeneği olan zorunlu slot (alternatifsiz ve ücretsiz) kendiliğinden dolar.
    if (!picks.length && !s.alternativeGroup && s.minSelect > 0 && s.components.length === 1 && s.components[0].priceDelta === 0) picks = s.components;
    if (!picks.length) continue;
    if (s.alternativeGroup) doneAlt.add(s.alternativeGroup);
    for (const c of picks) out.push({ slotId: s.id, menuItemId: c.menuItemId, quantity: 1 });
  }
  return out;
}
