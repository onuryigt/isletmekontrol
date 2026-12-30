/**
 * Satış ekranının seçim mantığı (POS-2): seçim grupları, porsiyon, set menü.
 *
 * Sunucudaki `api/src/pos/selection.ts` kurallarının ekrandaki aynası: ekle
 * düğmesi bu doğrulamayla açılır, fiyat bu hesapla gösterilir; son söz
 * sunucudadır (400 yanıtındaki Türkçe mesaj pencerede gösterilir).
 *
 * Saf fonksiyonlar; React'e ve depolamaya bağlı değildir ("son seçim"
 * depolaması hariç, o da try/catch ile sarılı).
 */
import { lineTotal } from './pos';
import type { ComponentPick, OptionPick, SaleItem, SaleOptionGroup, SalePackage, SaleSlot, TicketChildLine, TicketLine, UnitSelection } from './pos';
import { t } from '../i18n';

/** Metnin dili: terminal kendi dilini verir, verilmezse panelin dili. */
type Say = (tr: string, english: string, vars?: Record<string, string | number>) => string;
const panelSay: Say = (tr, _english, vars) => t(tr, vars);

/** Seçenek kimliği → adet (tekrar kapalı grupta 1). */
export type GroupPicks = Record<string, number>;
/** Grup kimliği → seçimler. */
export type OptionSelection = Record<string, GroupPicks>;

export interface ComponentChoice {
  menuItemId: string;
  quantity: number;
  /** Bileşenin kendi seçim grupları (ör. burger "Pişme"). */
  options: OptionSelection;
}

export interface SetSelection {
  /** Alternatif grup adı → seçili bölüm. */
  alt: Record<string, string>;
  /** Bölüm kimliği → seçilen bileşenler. */
  slots: Record<string, ComponentChoice[]>;
}

/** Bir seçimin adedi en çok bu kadar olabilir (sunucuyla aynı). */
export const MAX_PICK_QTY = 20;
/** Kalem notu en çok bu kadar karakter. */
export const NOTE_MAX = 140;

type Group = Pick<SaleOptionGroup, 'kind' | 'minSelect' | 'maxSelect'>;

/** Porsiyon her zaman tek ve zorunludur. */
export const groupMin = (g: Group) => (g.kind === 'PORTION' ? 1 : g.minSelect);
export const groupMax = (g: Group) => (g.kind === 'PORTION' ? 1 : g.maxSelect);
/** Tek seçimli (radyo gibi): seçim öncekinin yerine geçer. */
export const isSingle = (g: Group) => groupMax(g) === 1;

// ---- Paket ----

/** Eski önbellekteki paket POS-2 alanlarını taşımayabilir. */
export function normalizePackage(pkg: SalePackage): SalePackage {
  return {
    ...pkg,
    optionGroups: pkg.optionGroups ?? [],
    notePresets: pkg.notePresets ?? [],
    items: pkg.items.map((i) => ({
      ...i,
      kind: i.kind ?? 'ITEM',
      groupIds: i.groupIds ?? [],
      // POS-2b
      conditions: i.conditions ?? {},
      hiddenOptions: i.hiddenOptions ?? {},
      splitOptionsPerUnit: i.splitOptionsPerUnit ?? false,
      printAsSingleLine: i.printAsSingleLine ?? false,
      slots: (i.slots ?? []).map((s) => ({ ...s, components: (s.components ?? []).map((c) => ({ ...c, groupIds: c.groupIds ?? [], conditions: c.conditions ?? {}, hiddenOptions: c.hiddenOptions ?? {} })) })),
    })),
  };
}

export type GroupMap = ReadonlyMap<string, SaleOptionGroup>;

/**
 * Kimliklerdeki grupları sırasıyla (pakette olmayanlar atlanır); porsiyon
 * grubu öne alınır. POS-2b: ürünün (ya da bileşenin) koşulları verilirse
 * koşullu gruba `showWhen` yazılır.
 */
export function resolveGroups(ids: readonly string[] | undefined, groups: GroupMap, conditions?: Readonly<Record<string, readonly string[]>>, hidden?: Readonly<Record<string, readonly string[]>>): SaleOptionGroup[] {
  const list = (ids ?? [])
    .map((id) => {
      const base = groups.get(id);
      // Ürün bağında gizlenen seçenekler bu üründe gösterilmez.
      const off = hidden?.[id];
      const g = base && off?.length ? { ...base, options: base.options.filter((o) => !off.includes(o.id)) } : base;
      const when = conditions?.[id];
      return g && when?.length ? { ...g, showWhen: [...when] } : g;
    })
    .filter((g): g is SaleOptionGroup => !!g);
  return [...list.filter((g) => g.kind === 'PORTION'), ...list.filter((g) => g.kind !== 'PORTION')];
}

// ---- Koşullu grup (POS-2b) ----

/** Grup bu seçimlerle sorulur mu (sunucudaki `groupActive`; koşulsuz grup her zaman). */
export const groupActive = (g: Pick<SaleOptionGroup, 'showWhen'>, chosen: ReadonlySet<string>) => !g.showWhen?.length || g.showWhen.some((id) => chosen.has(id));

/**
 * Sorulan (görünen) gruplar. Yalnız sorulan grupların seçimi koşul sağlar:
 * zincirde (A → B → C) A kalkınca B gizlenir, B'de kalmış seçim C'yi açmaz.
 * Koşul yalnız önceki gruba bağlandığı için döngü olmaz; sıra (porsiyon önde)
 * önemli olmasın diye sabit noktaya kadar yinelenir.
 */
export function activeGroupIds(groups: readonly SaleOptionGroup[], sel: OptionSelection): Set<string> {
  const active = new Set(groups.filter((g) => !g.showWhen?.length).map((g) => g.id));
  for (let changed = true; changed; ) {
    changed = false;
    const chosen = new Set<string>();
    for (const g of groups) if (active.has(g.id)) for (const [id, n] of Object.entries(sel[g.id] ?? {})) if (n > 0) chosen.add(id);
    for (const g of groups)
      if (!active.has(g.id) && groupActive(g, chosen)) {
        active.add(g.id);
        changed = true;
      }
  }
  return active;
}

const hasConditions = (groups: readonly SaleOptionGroup[]) => groups.some((g) => g.showWhen?.length);

function defaultPicks(g: SaleOptionGroup): GroupPicks {
  const picks: GroupPicks = {};
  // POS-3: tükendi varsayılan seçili gelmez.
  for (const o of g.options.filter((x) => x.isDefault && !x.soldOut).slice(0, groupMax(g) ?? Infinity)) picks[o.id] = 1;
  return picks;
}

/**
 * Seçim değişince koşulları uygular: gizlenen grubun seçimi temizlenir,
 * yeni beliren (önce gizli olan) boş grubun varsayılanları seçilir; zincir
 * sabitlenene kadar sürer. `before`: değişiklikten önce sorulan gruplar.
 */
export function settleConditions(groups: readonly SaleOptionGroup[], sel: OptionSelection, before: ReadonlySet<string>): OptionSelection {
  if (!hasConditions(groups)) return sel;
  let out = sel;
  for (let i = 0; i <= groups.length; i++) {
    const active = activeGroupIds(groups, out);
    let next: OptionSelection | null = null;
    for (const g of groups) {
      const n = count(out[g.id]);
      if (!active.has(g.id)) {
        if (n > 0) (next ??= { ...out })[g.id] = {};
      } else if (!before.has(g.id) && n === 0) {
        const d = defaultPicks(g);
        if (count(d) > 0) (next ??= { ...out })[g.id] = d;
      }
    }
    if (!next) return out;
    out = next;
  }
  return out;
}

/** Ürün seçim penceresi ister mi (seçim grubu ya da menü bölümü var mı)? */
export function needsDialog(item: Pick<SaleItem, 'kind' | 'groupIds' | 'slots'>): boolean {
  return item.kind === 'SET' || (item.groupIds?.length ?? 0) > 0 || (item.slots?.length ?? 0) > 0;
}

/** Doğrudan (penceresiz) eklenebilir mi: seçimsiz ürün. */
export const canAddWithoutDialog = (item: Pick<SaleItem, 'kind' | 'groupIds' | 'slots'>) => !needsDialog(item);

// ---- Seçenek seçimi ----

const count = (p: GroupPicks | undefined) => Object.values(p ?? {}).reduce((a, n) => a + n, 0);

/**
 * Varsayılanlar: her grupta varsayılan işaretli seçenekler (en çok kadar).
 * Koşulu sağlanmayan grubun varsayılanı uygulanmaz (varsayılanla sağlanan
 * koşulda zincir açılır; sunucunun `defaultOptions` kuralı).
 */
export function defaultOptionSelection(groups: readonly SaleOptionGroup[]): OptionSelection {
  const out: OptionSelection = {};
  for (const g of groups) out[g.id] = g.showWhen?.length ? {} : defaultPicks(g);
  return settleConditions(groups, out, new Set(groups.filter((g) => !g.showWhen?.length).map((g) => g.id)));
}

/**
 * Bir seçeneğin adedini ayarlar. Tek seçimli grupta seçim öncekinin yerine
 * geçer; çok seçimlide en çok sınırı aşılmaz (aşacaksa değişiklik yapılmaz).
 */
export function setOptionQty(sel: OptionSelection, group: SaleOptionGroup, optionId: string, qty: number): OptionSelection {
  if (!group.options.some((o) => o.id === optionId)) return sel;
  const current = sel[group.id] ?? {};
  let q = Math.max(0, Math.min(MAX_PICK_QTY, Math.floor(qty)));
  if (!group.allowRepeat && q > 1) q = 1;
  let next: GroupPicks;
  if (isSingle(group)) {
    next = q > 0 ? { [optionId]: 1 } : {};
  } else {
    next = { ...current };
    if (q > 0) next[optionId] = q;
    else delete next[optionId];
    const max = groupMax(group);
    if (max !== null && count(next) > max && count(next) > count(current)) return sel;
  }
  return { ...sel, [group.id]: next };
}

/** Değişikliği uygular; ürünün bütün grupları verilirse koşullar da (POS-2b). */
function withConditions(sel: OptionSelection, next: OptionSelection, all: readonly SaleOptionGroup[] | undefined): OptionSelection {
  if (next === sel || !all || !hasConditions(all)) return next;
  return settleConditions(all, next, activeGroupIds(all, sel));
}

/**
 * Dokunma: seçili değilse seçer, seçiliyse kaldırır. Zorunlu tek seçimli
 * grupta (porsiyon dahil) seçili olana dokunmak seçimi kaldırmaz. `all`:
 * ürünün bütün grupları (koşullu grup varsa gizlenen grubun seçimi temizlenir).
 */
export function toggleOption(sel: OptionSelection, group: SaleOptionGroup, optionId: string, all?: readonly SaleOptionGroup[]): OptionSelection {
  const on = (sel[group.id]?.[optionId] ?? 0) > 0;
  if (on && isSingle(group) && groupMin(group) > 0) return sel;
  return withConditions(sel, setOptionQty(sel, group, optionId, on ? 0 : 1), all);
}

export function stepOption(sel: OptionSelection, group: SaleOptionGroup, optionId: string, delta: number, all?: readonly SaleOptionGroup[]): OptionSelection {
  return withConditions(sel, setOptionQty(sel, group, optionId, (sel[group.id]?.[optionId] ?? 0) + delta), all);
}

export interface GroupState {
  count: number;
  min: number;
  max: number | null;
  required: boolean;
  satisfied: boolean;
  /** En çok sınırına gelindi (yeni seçim eklenemez). */
  full: boolean;
  /** "Zorunlu · 1 seçin", "İsteğe bağlı · en çok 3". */
  badge: string;
  /** Eksikse: "Süt seçilmeli". */
  message: string | null;
  /** POS-2b: koşulu sağlanmadığı için sorulmuyor (gizli; zorunluluğu aranmaz). */
  hidden?: boolean;
}

export function ruleBadge(min: number, max: number | null, say: Say = panelSay): string {
  if (min > 0) {
    if (max === min) return say('Zorunlu · {min} seçin', 'Required · choose {min}', { min });
    if (max === null) return say('Zorunlu · en az {min}', 'Required · at least {min}', { min });
    return say('Zorunlu · {min}–{max} seçin', 'Required · choose {min}–{max}', { min, max });
  }
  return max === null ? say('İsteğe bağlı', 'Optional') : say('İsteğe bağlı · en çok {max}', 'Optional · up to {max}', { max });
}

function missingText(name: string, min: number, n: number, say: Say): string {
  return min > 1 ? say('{name}: {deger} seçim daha yapın', '{name}: choose {deger} more', { name, deger: min - n }) : say('{name} seçilmeli', '{name} must be chosen', { name });
}

export function groupState(group: SaleOptionGroup, picks: GroupPicks | undefined, say: Say = panelSay): GroupState {
  const n = count(picks);
  const min = groupMin(group);
  const max = groupMax(group);
  const satisfied = n >= min && (max === null || n <= max);
  return {
    count: n,
    min,
    max,
    required: min > 0,
    satisfied,
    full: max !== null && n >= max,
    badge: group.kind === 'PORTION' ? say('Zorunlu · 1 seçin', 'Required · choose 1') : ruleBadge(min, max, say),
    message: n < min ? missingText(group.name, min, n, say) : max !== null && n > max ? say('{name}: en çok {max} seçim', '{name}: up to {max} choices', { name: group.name, max }) : null,
  };
}

export interface OptionValidation {
  valid: boolean;
  states: Record<string, GroupState>;
  /** İlk eksik grubun kimliği ve mesajı. */
  firstMissing: { groupId: string; message: string } | null;
}

export function validateOptions(groups: readonly SaleOptionGroup[], sel: OptionSelection, say: Say = panelSay): OptionValidation {
  const states: Record<string, GroupState> = {};
  let firstMissing: OptionValidation['firstMissing'] = null;
  const active = activeGroupIds(groups, sel);
  for (const g of groups) {
    if (!active.has(g.id)) {
      states[g.id] = { ...groupState(g, {}, say), required: false, satisfied: true, message: null, hidden: true };
      continue;
    }
    const s = groupState(g, sel[g.id], say);
    states[g.id] = s;
    if (!s.satisfied && !firstMissing) firstMissing = { groupId: g.id, message: s.message ?? say('{name} seçilmeli', '{name} must be chosen', { name: g.name }) };
  }
  return { valid: !firstMissing, states, firstMissing };
}

/** Sunucuya gidecek seçimler: grup ve seçenek sırasıyla; adet 1 ise yazılmaz. */
export function optionPicks(groups: readonly SaleOptionGroup[], sel: OptionSelection): OptionPick[] {
  const out: OptionPick[] = [];
  const active = activeGroupIds(groups, sel);
  for (const g of groups)
    for (const o of active.has(g.id) ? g.options : []) {
      const q = sel[g.id]?.[o.id] ?? 0;
      if (q > 0) out.push(q > 1 ? { optionId: o.id, quantity: q } : { optionId: o.id });
    }
  return out;
}

/** Seçimlerin bir adede eklediği fiyat (porsiyon farkı dahil). */
export function optionsDelta(groups: readonly SaleOptionGroup[], sel: OptionSelection, opts: { portion?: boolean } = {}): number {
  let sum = 0;
  const active = activeGroupIds(groups, sel);
  for (const g of groups) {
    if (!active.has(g.id) || (g.kind === 'PORTION' && opts.portion === false)) continue;
    for (const o of g.options) sum += o.priceDelta * (sel[g.id]?.[o.id] ?? 0);
  }
  return sum;
}

/** Ürünün bir adedinin fiyatı: ürün + porsiyon farkı + seçenek farkları. */
export function itemUnitPrice(item: Pick<SaleItem, 'price'>, groups: readonly SaleOptionGroup[], sel: OptionSelection): number {
  return Math.max(0, item.price + optionsDelta(groups, sel));
}

/** Tartılı kalemin eklerini sunucudaki gibi ayrı ayrı kuruşa yuvarla. */
export function weighedTotal(item: Pick<SaleItem, 'price'>, groups: readonly SaleOptionGroup[], sel: OptionSelection, kg: number) {
  let base = item.price, extras = 0;
  const active = activeGroupIds(groups, sel);
  for (const g of groups) {
    if (!active.has(g.id)) continue;
    for (const o of g.options) {
      const n = sel[g.id]?.[o.id] ?? 0;
      if (g.kind === 'PORTION') base += o.priceDelta * n;
      else extras += lineTotal(o.priceDelta, kg * n);
    }
  }
  return lineTotal(Math.max(0, base), kg) + extras;
}

/** Porsiyon adıyla kalem adı: "Latte (Büyük)". */
export function itemDisplayName(name: string, groups: readonly SaleOptionGroup[], sel: OptionSelection): string {
  const portions: string[] = [];
  for (const g of groups) if (g.kind === 'PORTION') for (const o of g.options) if ((sel[g.id]?.[o.id] ?? 0) > 0) portions.push(o.name);
  return portions.length ? `${name} (${portions.join(', ')})` : name;
}

/** Gönderilmiş seçimlerden (son seçim, sunucu hatası) ekran seçimi; bilinmeyen seçenekler atlanır. */
export function optionSelectionFromPicks(groups: readonly SaleOptionGroup[], picks: readonly OptionPick[] | undefined): OptionSelection {
  const sel: OptionSelection = Object.fromEntries(groups.map((g) => [g.id, {}]));
  for (const p of picks ?? []) {
    const g = groups.find((x) => x.options.some((o) => o.id === p.optionId));
    if (!g) continue;
    sel[g.id] = { ...sel[g.id], [p.optionId]: g.allowRepeat ? Math.min(MAX_PICK_QTY, p.quantity ?? 1) : 1 };
  }
  return sel;
}

/** Adisyondaki alt satırlardan ekran seçimi (düzenleme). */
export function optionSelectionFromChildren(groups: readonly SaleOptionGroup[], children: readonly TicketChildLine[]): OptionSelection {
  return optionSelectionFromPicks(
    groups,
    children.filter((c) => (c.kind === 'OPTION' || c.kind === 'PORTION') && c.optionId).map((c) => ({ optionId: c.optionId!, quantity: c.unitQuantity || 1 })),
  );
}

// ---- Set menü ----

export interface SetStep {
  /** Tek bölüm: bölüm kimliği; alternatif grup: "alt:<ad>". */
  key: string;
  title: string;
  prompt: string | null;
  /** Alternatif grupta birden çok bölüm. */
  slots: SaleSlot[];
  alternativeGroup: string | null;
}

/** Bölümleri adımlara çevirir: aynı alternatif grubu paylaşan bölümler tek adım ("İçecek ya da Tatlı"). */
export function setSteps(slots: readonly SaleSlot[]): SetStep[] {
  const steps: SetStep[] = [];
  const byAlt = new Map<string, SetStep>();
  for (const s of slots) {
    if (s.alternativeGroup) {
      const hit = byAlt.get(s.alternativeGroup);
      if (hit) {
        hit.slots.push(s);
        hit.title = hit.slots.map((x) => x.name).join(' ya da ');
        continue;
      }
      const step: SetStep = { key: `alt:${s.alternativeGroup}`, title: s.name, prompt: s.prompt, slots: [s], alternativeGroup: s.alternativeGroup };
      byAlt.set(s.alternativeGroup, step);
      steps.push(step);
    } else {
      steps.push({ key: s.id, title: s.name, prompt: s.prompt, slots: [s], alternativeGroup: null });
    }
  }
  return steps;
}

/** Adımın etkin bölümü (alternatif grupta seçili olan). */
export function activeSlot(step: SetStep, sel: SetSelection): SaleSlot {
  if (!step.alternativeGroup) return step.slots[0];
  const id = sel.alt[step.alternativeGroup];
  return step.slots.find((s) => s.id === id) ?? step.slots[0];
}

/** Bölüm sayılıyor mu (alternatif grupta yalnız seçili bölüm). */
function slotLive(slot: SaleSlot, sel: SetSelection): boolean {
  return !slot.alternativeGroup || (sel.alt[slot.alternativeGroup] ?? null) === slot.id;
}

function componentGroups(slot: SaleSlot, menuItemId: string, groups: GroupMap): SaleOptionGroup[] {
  const comp = slot.components.find((c) => c.menuItemId === menuItemId);
  return resolveGroups(comp?.groupIds, groups, comp?.conditions, comp?.hiddenOptions);
}

/** Bileşenin seçim grupları (koşullarıyla). */
export const componentGroupsOf = (comp: SaleSlot['components'][number] | undefined, groups: GroupMap) => resolveGroups(comp?.groupIds, groups, comp?.conditions, comp?.hiddenOptions);

/** Ürünün seçim grupları (koşullarıyla). */
export function itemGroups(item: Pick<SaleItem, 'groupIds' | 'conditions' | 'hiddenOptions' | 'portionDeltas'>, groups: GroupMap) {
  const resolved = resolveGroups(item.groupIds, groups, item.conditions, item.hiddenOptions);
  const deltas = item.portionDeltas;
  if (!deltas) return resolved;
  return resolved.map(group => group.kind !== 'PORTION' ? group : {
    ...group,
    options: group.options.map(option => Object.hasOwn(deltas, option.id)
      ? { ...option, priceDelta: deltas[option.id] }
      : option),
  });
}

function newChoice(slot: SaleSlot, menuItemId: string, groups: GroupMap): ComponentChoice {
  return { menuItemId, quantity: 1, options: defaultOptionSelection(componentGroups(slot, menuItemId, groups)) };
}

/**
 * Varsayılan bileşenler (sunucunun `defaultComponents` kuralı): her bölümde
 * varsayılanlar; alternatif grupta yalnız ilk dolan bölüm; tek ve ücretsiz
 * bileşenli zorunlu bölüm kendiliğinden dolar. Bileşen seçenekleri de varsayılanla.
 */
export function defaultSetSelection(item: Pick<SaleItem, 'slots'>, groups: GroupMap): SetSelection {
  const sel: SetSelection = { alt: {}, slots: {} };
  for (const s of item.slots) {
    if (s.alternativeGroup && sel.alt[s.alternativeGroup]) {
      sel.slots[s.id] = [];
      continue;
    }
    let picks = s.components.filter((c) => c.isDefault).slice(0, s.maxSelect);
    if (!picks.length && !s.alternativeGroup && s.minSelect > 0 && s.components.length === 1 && s.components[0].priceDelta === 0) picks = s.components;
    sel.slots[s.id] = picks.map((c) => newChoice(s, c.menuItemId, groups));
    if (picks.length && s.alternativeGroup) sel.alt[s.alternativeGroup] = s.id;
  }
  // Varsayılanı olmayan alternatif grupta tükenmiş dalı atla.
  for (const s of item.slots) {
    if (s.alternativeGroup && !sel.alt[s.alternativeGroup] && s.components.length >= (s.allowRepeat ? 1 : Math.max(1, s.minSelect))) sel.alt[s.alternativeGroup] = s.id;
  }
  for (const s of item.slots) if (s.alternativeGroup && !sel.alt[s.alternativeGroup]) sel.alt[s.alternativeGroup] = s.id;
  return sel;
}

/** Alternatif gruptaki bölümü seçer; diğer bölümlerin seçimi bırakılır. */
export function chooseAlternative(sel: SetSelection, step: SetStep, slotId: string): SetSelection {
  if (!step.alternativeGroup || !step.slots.some((s) => s.id === slotId)) return sel;
  const slots = { ...sel.slots };
  for (const s of step.slots) if (s.id !== slotId) slots[s.id] = [];
  return { alt: { ...sel.alt, [step.alternativeGroup]: slotId }, slots };
}

const slotCount = (choices: readonly ComponentChoice[] | undefined) => (choices ?? []).reduce((a, c) => a + c.quantity, 0);

/** Bileşen adedini ayarlar: tek seçimli bölümde seçim öncekinin yerine geçer; en çok aşılmaz. */
export function setComponentQty(sel: SetSelection, slot: SaleSlot, menuItemId: string, qty: number, groups: GroupMap): SetSelection {
  if (!slot.components.some((c) => c.menuItemId === menuItemId)) return sel;
  const current = sel.slots[slot.id] ?? [];
  let q = Math.max(0, Math.min(MAX_PICK_QTY, Math.floor(qty)));
  if (!slot.allowRepeat && q > 1) q = 1;
  let next: ComponentChoice[];
  if (slot.maxSelect === 1) {
    const kept = current.find((c) => c.menuItemId === menuItemId);
    next = q > 0 ? [kept ?? newChoice(slot, menuItemId, groups)] : [];
  } else {
    const has = current.find((c) => c.menuItemId === menuItemId);
    if (q === 0) next = current.filter((c) => c.menuItemId !== menuItemId);
    else if (has) next = current.map((c) => (c.menuItemId === menuItemId ? { ...c, quantity: q } : c));
    else next = [...current, { ...newChoice(slot, menuItemId, groups), quantity: q }];
    if (slotCount(next) > slot.maxSelect && slotCount(next) > slotCount(current)) return sel;
  }
  const alt = slot.alternativeGroup && q > 0 ? { ...sel.alt, [slot.alternativeGroup]: slot.id } : sel.alt;
  return { alt, slots: { ...sel.slots, [slot.id]: next } };
}

export function toggleComponent(sel: SetSelection, slot: SaleSlot, menuItemId: string, groups: GroupMap): SetSelection {
  const on = (sel.slots[slot.id] ?? []).some((c) => c.menuItemId === menuItemId);
  // Zorunlu tek seçimli bölümde seçili bileşene dokunmak seçimi kaldırmaz.
  if (on && slot.maxSelect === 1 && slot.minSelect > 0) return sel;
  return setComponentQty(sel, slot, menuItemId, on ? 0 : 1, groups);
}

export function setComponentOptions(sel: SetSelection, slotId: string, menuItemId: string, options: OptionSelection): SetSelection {
  const list = sel.slots[slotId] ?? [];
  return { ...sel, slots: { ...sel.slots, [slotId]: list.map((c) => (c.menuItemId === menuItemId ? { ...c, options } : c)) } };
}

export interface StepState {
  count: number;
  min: number;
  max: number;
  satisfied: boolean;
  full: boolean;
  badge: string;
  /** Eksik bölüm ya da bileşen seçeneği: "Ana yemek seçilmeli", "Burger: Pişme seçilmeli". */
  message: string | null;
  /** Bölümün sayısı tamam ama bir bileşenin seçeneği eksik. */
  optionsMissing: boolean;
}

export function stepState(step: SetStep, sel: SetSelection, groups: GroupMap, say: Say = panelSay): StepState {
  const slot = activeSlot(step, sel);
  const choices = sel.slots[slot.id] ?? [];
  const n = slotCount(choices);
  // Alternatif grupta bölümlerden biri zorunluysa grup zorunludur.
  const min = step.alternativeGroup ? (step.slots.some((s) => s.minSelect > 0) ? Math.max(1, slot.minSelect) : slot.minSelect) : slot.minSelect;
  const max = slot.maxSelect;
  let message: string | null = null;
  let optionsMissing = false;
  if (n < min) message = min > 1 ? say('{name}: {deger} seçim daha yapın', '{name}: choose {deger} more', { name: step.title, deger: min - n }) : say('{name} seçilmeli', '{name} must be chosen', { name: step.title });
  else if (n > max) message = say('{name}: en çok {max} seçim', '{name}: up to {max} choices', { name: slot.name, max });
  else
    for (const c of choices) {
      const v = validateOptions(componentGroups(slot, c.menuItemId, groups), c.options, say);
      if (!v.valid) {
        const comp = slot.components.find((x) => x.menuItemId === c.menuItemId);
        message = `${comp?.name ?? slot.name}: ${v.firstMissing!.message}`;
        optionsMissing = true;
        break;
      }
    }
  return { count: n, min, max, satisfied: !message, full: n >= max, badge: ruleBadge(min, max, say), message, optionsMissing };
}

export interface SetValidation {
  valid: boolean;
  states: Record<string, StepState>;
  firstMissing: { stepKey: string; message: string } | null;
}

export function validateSet(item: Pick<SaleItem, 'slots'>, sel: SetSelection, groups: GroupMap, say: Say = panelSay): SetValidation {
  const states: Record<string, StepState> = {};
  let firstMissing: SetValidation['firstMissing'] = null;
  for (const step of setSteps(item.slots)) {
    const s = stepState(step, sel, groups, say);
    states[step.key] = s;
    if (!s.satisfied && !firstMissing) firstMissing = { stepKey: step.key, message: s.message! };
  }
  if (!item.slots.length) firstMissing = { stepKey: '', message: say('Bu menüde bölüm tanımlı değil.', 'This set menu has no sections.') };
  if (!firstMissing && !Object.values(states).some((s) => s.count > 0)) {
    firstMissing = { stepKey: Object.keys(states)[0], message: say('En az bir menü bileşeni seçin.', 'Choose at least one menu component.') };
  }
  return { valid: !firstMissing, states, firstMissing };
}

/** Menünün bir adedinin fiyatı: menü fiyatı + bileşen farkları + bileşen seçenek farkları (porsiyon farkı paylaştırmayı değiştirir, toplamı değil). */
export function setUnitPrice(item: Pick<SaleItem, 'price' | 'slots'>, sel: SetSelection, groups: GroupMap): number {
  let sum = item.price;
  for (const s of item.slots) {
    if (!slotLive(s, sel)) continue;
    for (const c of sel.slots[s.id] ?? []) {
      const comp = s.components.find((x) => x.menuItemId === c.menuItemId);
      if (!comp) continue;
      sum += c.quantity * (comp.priceDelta + optionsDelta(componentGroups(s, c.menuItemId, groups), c.options, { portion: false }));
    }
  }
  return sum;
}

/** Sunucuya gidecek bileşenler (bölüm ve bileşen sırasıyla). Seçim grubu olan bileşende seçenekler açıkça yazılır. */
export function componentPicks(item: Pick<SaleItem, 'slots'>, sel: SetSelection, groups: GroupMap): ComponentPick[] {
  const out: ComponentPick[] = [];
  for (const s of item.slots) {
    if (!slotLive(s, sel)) continue;
    const choices = sel.slots[s.id] ?? [];
    for (const comp of s.components) {
      const c = choices.find((x) => x.menuItemId === comp.menuItemId);
      if (!c) continue;
      const g = componentGroupsOf(comp, groups);
      out.push({ slotId: s.id, menuItemId: comp.menuItemId, ...(c.quantity > 1 ? { quantity: c.quantity } : {}), ...(g.length ? { options: optionPicks(g, c.options) } : {}) });
    }
  }
  return out;
}

/** Gönderilmiş bileşenlerden ekran seçimi (son seçim, düzenleme). Bilinmeyenler atlanır. */
export function setSelectionFromPicks(item: Pick<SaleItem, 'slots'>, picks: readonly ComponentPick[] | undefined, groups: GroupMap): SetSelection {
  const sel: SetSelection = { alt: {}, slots: Object.fromEntries(item.slots.map((s) => [s.id, [] as ComponentChoice[]])) };
  for (const p of picks ?? []) {
    const slot = item.slots.find((s) => s.id === p.slotId);
    if (!slot || !slot.components.some((c) => c.menuItemId === p.menuItemId)) continue;
    const g = componentGroups(slot, p.menuItemId, groups);
    const q = slot.allowRepeat ? Math.min(MAX_PICK_QTY, p.quantity ?? 1) : 1;
    const existing = sel.slots[slot.id].find((c) => c.menuItemId === p.menuItemId);
    if (existing) existing.quantity = slot.allowRepeat ? Math.min(MAX_PICK_QTY, existing.quantity + q) : 1;
    else sel.slots[slot.id].push({ menuItemId: p.menuItemId, quantity: q, options: p.options ? optionSelectionFromPicks(g, p.options) : defaultOptionSelection(g) });
    if (slot.alternativeGroup && !sel.alt[slot.alternativeGroup]) sel.alt[slot.alternativeGroup] = slot.id;
  }
  for (const s of item.slots) if (s.alternativeGroup && !sel.alt[s.alternativeGroup]) sel.alt[s.alternativeGroup] = s.id;
  return sel;
}

/**
 * Adisyondaki menü satırının bileşenlerinden seçim. Alt satırda bölüm kimliği
 * yoktur; bölüm adı ve ürünle eşlenir (ad tutmazsa ürünü içeren ilk bölüm).
 */
export function setSelectionFromChildren(item: Pick<SaleItem, 'slots'>, children: readonly TicketChildLine[], groups: GroupMap): SetSelection {
  const picks: ComponentPick[] = [];
  for (const c of children) {
    if (c.kind !== 'COMPONENT' || !c.menuItemId) continue;
    const has = (s: SaleSlot) => s.components.some((x) => x.menuItemId === c.menuItemId);
    const slot = item.slots.find((s) => s.name === c.slotName && has(s)) ?? item.slots.find(has);
    if (!slot) continue;
    const opts = c.children.filter((o) => (o.kind === 'OPTION' || o.kind === 'PORTION') && o.optionId).map((o) => ({ optionId: o.optionId!, quantity: o.unitQuantity || 1 }));
    // Tekrar seçilen bileşen her adet için ayrı alt satırdır (unitQuantity 1).
    for (let i = 0; i < Math.max(1, Math.round(c.unitQuantity || 1)); i++) picks.push({ slotId: slot.id, menuItemId: c.menuItemId, options: opts });
  }
  // Aynı bileşenin birden çok alt satırı adet olarak birleşir.
  const merged: ComponentPick[] = [];
  for (const p of picks) {
    const hit = merged.find((m) => m.slotId === p.slotId && m.menuItemId === p.menuItemId);
    if (hit) hit.quantity = (hit.quantity ?? 1) + 1;
    else merged.push({ ...p });
  }
  return setSelectionFromPicks(item, merged, groups);
}

// ---- Seçim özeti ve "son seçim" ----

export interface SelectionPayload {
  options?: OptionPick[];
  components?: ComponentPick[];
}

/** Seçimin sıradan bağımsız sabit anahtarı (aynı seçim → aynı anahtar). */
export function selectionKey(p: SelectionPayload): string {
  const opts = (o: OptionPick[] | undefined) => [...(o ?? [])].map((x) => `${x.optionId}*${x.quantity ?? 1}`).sort().join(',');
  if (p.components) return `S|${[...p.components].map((c) => `${c.slotId}/${c.menuItemId}*${c.quantity ?? 1}(${opts(c.options)})`).sort().join(';')}`;
  return `I|${opts(p.options)}`;
}

export const LAST_CHOICE_KEY = 'ik.pos.lastChoice';
const LAST_CHOICE_LIMIT = 200;

type LastChoiceStore = Record<string, SelectionPayload & { at: number }>;

function readStore(): LastChoiceStore {
  try {
    const raw = window.localStorage.getItem(LAST_CHOICE_KEY);
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as LastChoiceStore) : {};
  } catch {
    return {};
  }
}

/** Bu terminalde ürün için son kullanılan seçim. */
export function readLastChoice(itemId: string): SelectionPayload | null {
  const hit = readStore()[itemId];
  if (!hit || typeof hit !== 'object') return null;
  const out: SelectionPayload = {};
  if (Array.isArray(hit.options)) out.options = hit.options;
  if (Array.isArray(hit.components)) out.components = hit.components;
  return out.options || out.components ? out : null;
}

// ---- Adet boyunca dağıtma ve "açık kalsın" (POS-2b) ----

/** Adet sayısına göre adet listesini büyütür (yeni adet `make` ile) ya da sondan kısaltır; en az 1. */
export function resizeUnits<T>(units: readonly T[], n: number, make: () => T): T[] {
  const want = Math.max(1, Math.floor(n));
  if (units.length >= want) return units.slice(0, want);
  return [...units, ...Array.from({ length: want - units.length }, make)];
}

/** Aynı seçimli ve aynı notlu adetler tek kalem (sunucu böyle birleştirir); ilk görünüş sırasıyla. */
export function mergeUnits(units: readonly UnitSelection[]): { unit: UnitSelection; quantity: number }[] {
  const out: { key: string; unit: UnitSelection; quantity: number }[] = [];
  for (const u of units) {
    const key = `${selectionKey({ options: u.options, components: u.components })}#${u.note?.trim() ?? ''}`;
    const hit = out.find((x) => x.key === key);
    if (hit) hit.quantity += 1;
    else out.push({ key, unit: u, quantity: 1 });
  }
  return out.map(({ unit, quantity }) => ({ unit, quantity }));
}

export const KEEP_OPEN_KEY = 'ik.pos.keepChoiceOpen';

/** "Eklemeden sonra açık kalsın" tercihi (bu terminalde). */
export function readKeepOpen(): boolean {
  try {
    return window.localStorage.getItem(KEEP_OPEN_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * d1c: kasiyerin bu terminaldeki açık tercihi; hiç değiştirmediyse `null`
 * (terminal profilinin varsayılanı geçer).
 */
export function readKeepOpenPref(): boolean | null {
  try {
    const v = window.localStorage.getItem(KEEP_OPEN_KEY);
    return v === '1' ? true : v === '0' ? false : null;
  } catch {
    return null;
  }
}

export function writeKeepOpen(on: boolean) {
  try {
    // Kapalı tercih de yazılır: profil varsayılanı açıkken kasiyerin kapatması kalıcı olsun.
    window.localStorage.setItem(KEEP_OPEN_KEY, on ? '1' : '0');
  } catch {
    /* depolama kapalı: tercih bu oturumda kalır */
  }
}

export function writeLastChoice(itemId: string, payload: SelectionPayload) {
  try {
    const store = readStore();
    store[itemId] = { ...payload, at: Date.now() };
    const keys = Object.keys(store);
    if (keys.length > LAST_CHOICE_LIMIT) {
      for (const k of keys.sort((a, b) => (store[a].at ?? 0) - (store[b].at ?? 0)).slice(0, keys.length - LAST_CHOICE_LIMIT)) delete store[k];
    }
    window.localStorage.setItem(LAST_CHOICE_KEY, JSON.stringify(store));
  } catch {
    /* depolama kapalı: son seçim hatırlanmaz */
  }
}

// ---- Not ----

/** Hazır not çipine dokunma: metinde varsa çıkarır, yoksa " · " ile ekler. */
export function toggleNotePreset(note: string, preset: string): string {
  const parts = note.split('·').map((s) => s.trim()).filter(Boolean);
  const i = parts.findIndex((p) => p.toLocaleLowerCase('tr-TR') === preset.toLocaleLowerCase('tr-TR'));
  if (i >= 0) parts.splice(i, 1);
  else parts.push(preset);
  return parts.join(' · ').slice(0, NOTE_MAX);
}

export function noteHasPreset(note: string, preset: string): boolean {
  return note.split('·').some((p) => p.trim().toLocaleLowerCase('tr-TR') === preset.toLocaleLowerCase('tr-TR'));
}

// ---- Sunucu hataları ----

/** Seçimle ilgili 400 kodları: pencere açık kalır, mesaj pencerede gösterilir. */
export const SELECTION_ERROR_CODES = new Set([
  'POS_OPTION_REQUIRED',
  'POS_OPTION_TOO_MANY',
  'POS_OPTION_REPEAT',
  'POS_OPTION_UNAVAILABLE',
  'POS_OPTION_INVALID',
  'POS_SET_REQUIRED',
  'POS_SET_ALTERNATIVE',
  'POS_SET_TOO_MANY',
  'POS_SET_INVALID',
  'POS_SET_REPEAT',
  'POS_SET_EMPTY',
  'POS_SELECTION_INVALID',
  'POS_OPTION_CONDITION',
  'POS_QUANTITY_INVALID',
]);

/** Seçim yapılmadan eklenemedi: ürünün penceresi açılmalı. */
export const NEEDS_CHOICE_CODES = new Set(['POS_OPTION_REQUIRED', 'POS_SET_REQUIRED']);

/** Kalemin seçimle yapılandırılmış olup olmadığı (alt satırı var mı). */
export const isConfiguredLine = (line: Pick<TicketLine, 'children'>) => (line.children?.length ?? 0) > 0;

// ---- Dil ----

/** Seçim grubunun adı ve soru metni seçili dilde (çevirisi olmayan Türkçe kalır). */
export function localizeGroup<T extends Pick<SaleOptionGroup, 'name' | 'prompt' | 'nameI18n' | 'promptI18n'>>(g: T, language: string): T {
  if (language === 'tr') return g;
  const name = g.nameI18n?.[language];
  const prompt = g.promptI18n?.[language];
  return name || prompt ? { ...g, ...(name ? { name } : {}), ...(prompt ? { prompt } : {}) } : g;
}

/** Paketteki seçim grupları seçili dilde. */
export function localizeGroups(groups: readonly SaleOptionGroup[], language: string): SaleOptionGroup[] {
  return groups.map((g) => localizeGroup(g, language));
}

/** Set menü ürününün bölüm adları ve soru metinleri seçili dilde. */
export function localizeSlots<T extends { slots: SaleSlot[] }>(item: T, language: string): T {
  if (language === 'tr' || !item.slots?.some((s) => s.nameI18n || s.promptI18n)) return item;
  return { ...item, slots: item.slots.map((s) => localizeGroup(s, language)) };
}
