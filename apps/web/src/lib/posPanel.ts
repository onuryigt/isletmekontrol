/**
 * Satış ekranı (POS-1) panel ayarları: adresler, sorgular ve ekranların
 * ortak kuralları. Yanıt tipleri `lib/pos.ts`'te; tutarlar kuruş, KDV dahil.
 */
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { financeQs } from './finance';
import type { PermissionKey } from './permissions';
import type { FloorPlanAdmin, PosSettingsAdmin } from './posFloor';
import type { GroupCondition, MenuItem as PosMenuItem, MenuAdmin, MenuLinkOptions, MyPinStatus, NotePresetAdmin, OptionBranchPrices, OptionGroupAdmin, PosPaymentMethodsResponse,
  PosPaymentMethodUsage, PosStaffRow, PosTerminal, SetSlotAdmin, StockOptionChoice } from './pos';
import { parseTl } from './posHub';
import { useSession } from './session';
import { currentLocale, t as translate, tx, signMark } from '../i18n';

export const POS_PATHS = {
  setup: '/panel/satis-ekrani/kurulum',
  catalog: '/panel/satis-ekrani/katalog',
  /** POS-2: seçim grupları, menü bölümleri, hazır notlar (`?sekme=bolumler|notlar`). */
  options: '/panel/satis-ekrani/secenekler',
  paymentMethods: '/panel/satis-ekrani/odeme-yontemleri',
  terminals: '/panel/satis-ekrani/terminaller',
  myPin: '/panel/satis-ekrani/pinim',
  /** POS-3: salon bölümleri ve masa krokisi. */
  floor: '/panel/satis-ekrani/salon',
  /** Rezervasyon, bekleme listesi ve misafir kartı. */
  reservations: '/panel/satis-ekrani/rezervasyonlar',
  /** POS-3: işletme geneli satış ekranı ayarları ve terminal profilleri. */
  settings: '/panel/satis-ekrani/ayarlar',
  /** POS-4: servis ücreti, indirim türleri, sebepler, onay kuralları, rol limitleri. */
  opsRules: '/panel/satis-ekrani/islem-kurallari',
  /** POS-4: ikram, iptal, indirim… günlüğü ve şüpheli işlemler. */
  opsLog: '/panel/satis-ekrani/islem-gunlugu',
  /** Tek işlemde alınan ve kasada biriken nakde sınır. */
  cashLimits: '/panel/satis-ekrani/nakit-siniri',
  /** Bütün şubelerin yemek platformları ve istek kaydı. */
  deliveryPlatforms: '/panel/satis-ekrani/platformlar',
  /** Şube içinde geliri ayrı izlenen satış yerleri: bar, bahçe. */
  revenueCenters: '/panel/satis-ekrani/gelir-merkezleri',
  /** Şubelerin merkeze ürün önerileri ve merkezin kararı. */
  itemProposals: '/panel/satis-ekrani/urun-onerileri',
  /** POS-4: otomatik promosyonlar (happy hour, X al Y öde…). */
  promotions: '/panel/satis-ekrani/promosyonlar',
  /** Önceden ödenen ürün paketleri (10 kahve) ve kalan haklar. */
  itemPackages: '/panel/satis-ekrani/urun-paketleri',
  /** POS-5: personel ürün puanları (Kardo /products/staff-points). */
  staffPoints: '/panel/satis-ekrani/personel-puanlari',
  /** POS-5: personel indirimleri — puan cüzdanları (Kardo /staff-discounts). */
  staffWallets: '/panel/satis-ekrani/personel-indirimleri',
  /** POS-5: ödemeler, bahşiş, iade, ödenmez, bekleyen, puanla satış, personel tüketimi, sadakat ürünleri, cari bakiyeleri. */
  paymentReports: '/panel/satis-ekrani/odeme-raporlari',
  /** POS-3 geriye dönük (D3-8): şubenin tükendi listesi. */
  stockOuts: '/panel/satis-ekrani/tukenenler',
  /** POS-4b: onay geçmişi (yerinde PIN onayları; uzaktan talepler POS-10). */
  approvals: '/panel/satis-ekrani/onaylar/gecmis',
  /** Tam ekran satış ekranı (panel kabuğunun dışında). */
  screen: '/satis',
} as const;

export const POS_ANY: readonly PermissionKey[] = ['POS_MANAGE', 'POS_SELL'];

/** Bu tarayıcı terminal yapılınca cihaz anahtarının saklandığı yer (/satis okur). */
export const POS_TERMINAL_STORAGE_KEY = 'ik.pos.terminal';

/** Cihaz anahtarını saklar; tarayıcı izin vermezse `false`. */
export function saveTerminalToken(token: string): boolean {
  try {
    localStorage.setItem(POS_TERMINAL_STORAGE_KEY, token);
    return true;
  } catch {
    return false;
  }
}

export const POS_MENU_INVALIDATE = ['pos-menu', 'pos-link-options', 'pos-menu-custom-sales', 'pos-steady-prices', 'pos-unknown-barcodes'];
export const POS_METHODS_INVALIDATE = ['pos-payment-methods'];
export const POS_TERMINALS_INVALIDATE = ['pos-terminals'];
export const POS_STAFF_INVALIDATE = ['pos-staff'];
/** Seçim grubu değişince ürün bağları da değişebilir (katalog yeniden okunur). */
export const POS_GROUPS_INVALIDATE = ['pos-option-groups', 'pos-menu', 'pos-option-prices'];
export const POS_SLOTS_INVALIDATE = ['pos-set-slots', 'pos-menu'];
export const POS_NOTES_INVALIDATE = ['pos-note-presets'];
/** POS-3: salon planı (bölüm, masa yerleşimi). */
export const POS_FLOOR_INVALIDATE = ['pos-floor-plan'];
/** POS-3: işletme ayarı ya da profil değişince terminal listesindeki profil adı ve rol de değişebilir. */
export const POS_SETTINGS_INVALIDATE = ['pos-settings', 'pos-terminals'];
/** Ürünün grup ya da bölüm bağları: katalog, grup ve bölüm listelerindeki "kullanan" sayıları. */
export const POS_LINKS_INVALIDATE = ['pos-menu', 'pos-option-groups', 'pos-set-slots', 'pos-option-prices'];

/** Satış kataloğunda seçilebilen KDV oranları (on binde). */
export const TAX_CHOICES = [0, 100, 1000, 2000] as const;

/** İşletmenin ülkesindeki oranlar; eski sunucu söylemez, o zaman Türkiye'ninkiler. */
export const countryTaxRates = (menu: Pick<MenuAdmin, 'taxRates'>): readonly number[] => menu.taxRates ?? TAX_CHOICES;

/** İşletmede seçilebilen oranlar: ülkenin oranları, KDV grupları ve ürünlerde kullanılanlar. */
export const menuTaxRates = (menu: Pick<MenuAdmin, 'items' | 'taxGroups' | 'taxRates'>) =>
  [...new Set([...countryTaxRates(menu), ...(menu.taxGroups ?? []).map((g) => g.rateBp), ...menu.items.filter((i) => !i.archived && i.kind !== 'SET').map((i) => i.taxRateBp)])].sort((a, b) => a - b);

/**
 * PIN kuralı (sunucudaki pos/pin.ts ile aynı): 4-6 rakam, aynı rakamın
 * tekrarı ve ardışık rakamlar (1234, 9876, 7890) olmaz. Uygunsa `null`.
 */
export function pinProblem(pin: string): string | null {
  if (!/^\d{4,6}$/.test(pin)) return translate('PIN 4 ile 6 arasında rakamdan oluşmalı.');
  if (/^(\d)\1+$/.test(pin)) return translate('PIN aynı rakamın tekrarı olamaz.');
  const digits = [...pin].map(Number);
  const asc = digits.every((d, i) => i === 0 || d === (digits[i - 1] + 1) % 10);
  const desc = digits.every((d, i) => i === 0 || d === (digits[i - 1] + 9) % 10);
  if (asc || desc) return translate('PIN ardışık rakamlardan oluşamaz (ör. 1234).');
  return null;
}

/** Kalan süre "14:05" biçiminde; süre dolmuşsa "0:00". */
export function countdownText(expiresAt: string, now: number): string {
  const s = Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Fiyat KDV dahil; net fiyat KDV hariç (kuruş, yuvarlanmış). */
export const netPrice = (price: number, taxRateBp: number) => Math.round((price * 10_000) / (10_000 + taxRateBp));

/** "%10" giriş metninden on binde oran; geçersizse null. */
export function taxBpOf(text: string): number | null {
  const t = text.trim().replace('%', '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const v = Math.round(Number(t) * 100);
  return v >= 0 && v <= 10_000 ? v : null;
}

/** Marj rozetinin durumu: %20 altı dikkat, sıfır ve altı kritik. */
export function marginStatus(bp: number | null): 'ahead' | 'behind' | 'critical' | 'info' {
  if (bp === null) return 'info';
  if (bp <= 0) return 'critical';
  if (bp < 2000) return 'behind';
  return 'ahead';
}

// ---- Sorgular ----

function usePosQuery<T>(name: string, path: string, enabled = true) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: [name, accountId, path],
    queryFn: () => api.get<T>(path),
    enabled: !!accountId && enabled,
  });
}

export interface PosUnitBranch {
  timezone?: string | null;
  id: string;
  name: string;
  businessId: string;
  businessName: string;
}

/** Kişinin satış ekranını yönettiği (ya da verilen izinle iş yaptığı) şubeler ve işletmeleri. */
export function usePosUnits(permission: PermissionKey = 'POS_MANAGE') {
  const q = usePosQuery<PosUnitBranch[]>('pos-units', `/me/branches?permission=${permission}`);
  const businesses = useMemo(() => {
    const seen = new Map<string, { id: string; name: string }>();
    for (const b of q.data ?? []) if (!seen.has(b.businessId)) seen.set(b.businessId, { id: b.businessId, name: b.businessName });
    return [...seen.values()];
  }, [q.data]);
  return { query: q, branches: q.data ?? [], businesses };
}

export const usePosMenu = (businessId: string | undefined) => usePosQuery<MenuAdmin>('pos-menu', `/pos/menu${financeQs({ businessId })}`, !!businessId);
export const usePosLinkOptions = (businessId: string | undefined, enabled = true) =>
  usePosQuery<MenuLinkOptions>('pos-link-options', `/pos/menu/link-options${financeQs({ businessId })}`, enabled && !!businessId);
export const usePosPaymentMethods = (businessId: string | undefined) =>
  usePosQuery<PosPaymentMethodsResponse>('pos-payment-methods', `/pos/payment-methods${financeQs({ businessId })}`, !!businessId);
/** `enabled`: sunucu ucu tanıyor (`usage`). Yöntemlerle aynı anahtarda durur, sıra değişince yeniden okunur. */
export const usePosPaymentMethodUsage = (businessId: string | undefined, enabled: boolean) =>
  usePosQuery<PosPaymentMethodUsage>('pos-payment-methods', `/pos/payment-methods/usage${financeQs({ businessId })}`, enabled && !!businessId);
export const usePosTerminals = (branchId: string | undefined, enabled = true) => usePosQuery<PosTerminal[]>('pos-terminals', `/pos/terminals${financeQs({ branchId })}`, enabled);
export const usePosStaff = (branchId: string | undefined) => usePosQuery<PosStaffRow[]>('pos-staff', `/pos/staff${financeQs({ branchId })}`, !!branchId);
export const useMyPin = (enabled = true) => usePosQuery<MyPinStatus>('pos-my-pin', '/pos/me/pin', enabled);
export const usePosOptionGroups = (businessId: string | undefined, enabled = true) =>
  usePosQuery<{
    groups: OptionGroupAdmin[];
    /** Varsa sunucu toplu grup düzenlemeyi destekler; tek istekteki en çok grup. */
    bulkMax?: number;
    /** Varsa ürüne özel seçim sınırı yazılabilir; girilebilecek en büyük sayı. */
    itemLimitMax?: number;
    /** Varsa seçeneğe şube fiyatı ve ayrı KDV verilebilir. */
    optionBranchPrices?: boolean;
    /** Varsa boya çarpan verilebilir; en büyük çarpan. */
    multiplierMax?: number;
  }>('pos-option-groups', `/pos/option-groups${financeQs({ businessId })}`, enabled && !!businessId);
export const usePosOptionBranchPrices = (groupId: string) => usePosQuery<OptionBranchPrices>('pos-option-prices', `/pos/option-groups/${groupId}/branch-prices`);
export const usePosStockOptions = (businessId: string | undefined, enabled = true) =>
  usePosQuery<{ options: StockOptionChoice[] }>('pos-stock-options', `/pos/option-groups/stock-options${financeQs({ businessId })}`, enabled && !!businessId);
export const usePosSetSlots = (businessId: string | undefined, enabled = true) =>
  usePosQuery<{ slots: SetSlotAdmin[] }>('pos-set-slots', `/pos/set-slots${financeQs({ businessId })}`, enabled && !!businessId);
/** Kasada sık yazılan notlar ve bir süredir kullanılmayan hazır notlar. */
export interface NoteSuggestions { days: number; suggestions: { text: string; uses: number; days: number; items: string[] }[]; unused: { id: string; text: string }[] }
export const useNoteSuggestions = (businessId: string) => usePosQuery<NoteSuggestions>('pos-note-presets', `/pos/note-presets/suggestions${financeQs({ businessId })}`, true);

export const usePosNotePresets = (businessId: string | undefined, enabled = true) =>
  usePosQuery<{ notes: NotePresetAdmin[]; usageDays?: number; top?: number; /** Sık yazılan notlar sorulabilir. */ suggestions?: boolean }>('pos-note-presets', `/pos/note-presets${financeQs({ businessId })}`, enabled && !!businessId);

/** POS-3: şubenin salonu; arşivlenmiş bölümler de gelir (`archived` alanıyla ayrılır). */
export const usePosFloorPlan = (branchId: string | undefined) =>
  usePosQuery<FloorPlanAdmin>('pos-floor-plan', `/pos/floor-plan${financeQs({ branchId, archived: true, archivedTables: true })}`, !!branchId);
/** POS-3: işletme geneli ayarlar ve terminal profilleri. */
export const usePosSettings = (businessId: string | undefined) => usePosQuery<PosSettingsAdmin>('pos-settings', `/pos/settings${financeQs({ businessId })}`, !!businessId);

// ---- POS-2: seçim grupları ve menü bölümleri ----

/** Liste sekmesi: porsiyon, zorunlu (en az 1) ya da isteğe bağlı. */
export type GroupTab = 'portion' | 'required' | 'optional';

export function groupTab(g: Pick<OptionGroupAdmin, 'kind' | 'minSelect'>): GroupTab {
  if (g.kind === 'PORTION') return 'portion';
  return g.minSelect > 0 ? 'required' : 'optional';
}

export const GROUP_TAB_LABEL: Record<GroupTab, string> = { portion: tx('Porsiyon'), required: tx('Zorunlu'), optional: tx('İsteğe bağlı') };

/** "Tekli", "Çoklu · en az 1, en çok 3", "Çoklu · sınırsız · tekrar". */
export function selectionText(g: { minSelect: number; maxSelect: number | null; allowRepeat: boolean }): string {
  if (g.maxSelect === 1) return translate('Tekli');
  const parts = [translate('Çoklu')];
  if (g.minSelect > 0 && g.maxSelect !== null) parts.push(g.minSelect === g.maxSelect ? translate('tam {n}', { n: g.maxSelect }) : translate('en az {minSelect}, en çok {maxSelect}', { minSelect: g.minSelect, maxSelect: g.maxSelect }));
  else if (g.minSelect > 0) parts.push(translate('en az {minSelect}, sınırsız', { minSelect: g.minSelect }));
  else parts.push(g.maxSelect === null ? translate('sınırsız') : translate('en çok {maxSelect}', { maxSelect: g.maxSelect }));
  if (g.allowRepeat) parts.push('tekrar');
  return parts.join(' · ');
}

/** Ek fiyat: "+5,00 ₺", "−2,50 ₺"; sıfırsa boş. */
export function deltaText(kurus: number): string {
  if (!kurus) return '';
  const abs = new Intl.NumberFormat(currentLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(kurus) / 100);
  return `${signMark(kurus < 0 ? '−' : '+')}${abs} ₺`;
}

/** İşaretli kuruş → giriş metni: -250 → "-2,50", 500 → "5", 0 → "". */
export function signedTlInput(kurus: number): string {
  if (!kurus) return '';
  const abs = Math.abs(kurus);
  const whole = Math.trunc(abs / 100);
  const rest = abs % 100;
  return `${kurus < 0 ? '-' : ''}${whole}${rest ? `,${String(rest).padStart(2, '0')}` : ''}`;
}

/** Ek fiyat girişi → kuruş (eksi olabilir, boş 0); geçersizse null. */
export function signedKurusOf(text: string): number | null {
  const t = text.trim().replace(/[−–]/g, '-').replace(/^\+/, '');
  if (!t) return 0;
  const tl = parseTl(t);
  return tl === null ? null : Math.round(tl * 100);
}

export interface GroupDraft {
  kind: 'OPTION' | 'PORTION';
  name: string;
  minSelect: number;
  maxSelect: number | null;
  allowRepeat: boolean;
  options: { name: string; priceDelta: number | null; isDefault: boolean; active: boolean }[];
}

/** Seçeneğin satırdaki sorunu (ad boş, ad tekrarı, tutar geçersiz, eksi fiyat). */
export function optionRowProblems(d: GroupDraft): (string | null)[] {
  const seen = new Map<string, number>();
  d.options.forEach((o, i) => {
    const k = o.name.trim().toLocaleLowerCase('tr');
    if (k && !seen.has(k)) seen.set(k, i);
  });
  return d.options.map((o, i) => {
    const k = o.name.trim().toLocaleLowerCase('tr');
    if (!k) return translate('Seçeneğin adını yazın.');
    if (seen.get(k) !== i) return translate('"{ad}" grupta iki kez var.', { ad: o.name.trim() });
    if (o.priceDelta === null) return translate('Ek fiyatı TL olarak yazın (ör. 5 ya da 7,50).');
    if (o.priceDelta < 0 && d.kind !== 'PORTION') return translate('Eksi fiyat yalnız porsiyonda girilir (ör. küçük boy).');
    return null;
  });
}

/** Grubun genel sorunu (sunucudaki checkGroup ile aynı kurallar); uygunsa null. */
export function groupProblem(d: GroupDraft): string | null {
  if (!d.name.trim()) return translate('Grubun adını yazın.');
  if (d.options.length === 0) return translate('En az bir seçenek ekleyin.');
  if (d.kind === 'PORTION' && (d.minSelect !== 1 || d.maxSelect !== 1 || d.allowRepeat)) return translate('Porsiyon grubunda tam bir seçim yapılır.');
  if (d.maxSelect !== null && d.minSelect > d.maxSelect) return translate('En az seçim en çok seçimden büyük olamaz.');
  const live = d.options.filter((o) => o.active);
  if (d.minSelect > 0 && (d.allowRepeat ? live.length === 0 : live.length < d.minSelect))
    return d.minSelect === 1 ? translate('Zorunlu grupta en az bir açık (tükenmemiş) seçenek olmalı.') : translate('Bu grupta en az {minSelect} seçim zorunlu; o kadar açık seçenek ekleyin.', { minSelect: d.minSelect });
  const defaults = live.filter((o) => o.isDefault).length;
  if (d.maxSelect !== null && defaults > d.maxSelect) return d.maxSelect === 1 ? translate('Tekli seçimde yalnız bir seçenek varsayılan olabilir.') : translate('Varsayılan seçenek sayısı en çok seçimi ({maxSelect}) aşıyor.', { maxSelect: d.maxSelect });
  return null;
}

/** Menü ürününün alternatif grup adlarında tek kalanlar (en az iki bölüm aynı adı taşımalı). */
export function lonelyAlternatives(slots: { alternativeGroup: string | null }[]): string[] {
  const count = new Map<string, number>();
  for (const s of slots) {
    const k = s.alternativeGroup?.trim();
    if (k) count.set(k, (count.get(k) ?? 0) + 1);
  }
  return [...count].filter(([, n]) => n < 2).map(([k]) => k);
}

// ---- POS-2b: koşullu seçim grubu ----

/**
 * Ürünün grup koşullarını sıraya göre ayıklar: koşul yalnız üründe kendisinden
 * önce gelen bir grubun seçeneğine bağlanabilir (sunucu kuralı); listede
 * olmayan grup ve boş koşul atılır. `optionGroup`: seçenek → grubu.
 */
export function pruneConditions(groupIds: readonly string[], conditions: Readonly<Record<string, readonly string[]>>, optionGroup: ReadonlyMap<string, string>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  groupIds.forEach((gid, i) => {
    const before = new Set(groupIds.slice(0, i));
    const ids = (conditions[gid] ?? []).filter((o) => before.has(optionGroup.get(o) ?? ''));
    if (ids.length) out[gid] = [...new Set(ids)];
  });
  return out;
}

/** PUT /pos/menu/items/:id/option-groups gövdesindeki koşullar (grup sırasıyla; boşlar yazılmaz). */
export function conditionList(groupIds: readonly string[], conditions: Readonly<Record<string, readonly string[]>>): GroupCondition[] {
  return groupIds.filter((g) => conditions[g]?.length).map((g) => ({ groupId: g, showWhenOptionIds: [...conditions[g]] }));
}

/** Ürüne özel seçim sınırının giriş metni; boş taraf grubun kendi sınırıdır. */
export type LimitDraft = { min: string; max: string };

export function limitDrafts(limits: PosMenuItem['optionGroupLimits']): Record<string, LimitDraft> {
  return Object.fromEntries(Object.entries(limits ?? {}).map(([g, l]) => [g, { min: l.minSelect === null ? '' : String(l.minSelect), max: l.maxSelect === null ? '' : String(l.maxSelect) }]));
}

/** PUT gövdesindeki tam sınır listesi; iki tarafı da boş olan grup listeye girmez. */
export function limitList(groupIds: readonly string[], limits: Readonly<Record<string, LimitDraft>>) {
  const num = (s: string) => (s.trim() ? Number(s) : null);
  return groupIds.flatMap((g) => {
    const l = limits[g];
    return l && (l.min.trim() || l.max.trim()) ? [{ groupId: g, minSelect: num(l.min), maxSelect: num(l.max) }] : [];
  });
}

/** Sınırın hatası; seçenek sayısının yetip yetmediğine sunucu bakar. */
export function limitProblem(g: Pick<OptionGroupAdmin, 'minSelect' | 'maxSelect'>, l: LimitDraft | undefined, top: number): string | null {
  if (!l) return null;
  const read = (s: string, low: number, own: number | null) => (!s.trim() ? own : /^\d{1,2}$/.test(s.trim()) && Number(s) >= low && Number(s) <= top ? Number(s) : NaN);
  const min = read(l.min, 0, g.minSelect);
  const max = read(l.max, 1, g.maxSelect);
  if (Number.isNaN(min) || Number.isNaN(max)) return translate('En az 0 ile {sinir}, en çok 1 ile {sinir} arasında bir sayı olmalı.', { sinir: top });
  return max !== null && (min ?? 0) > max ? translate('En az seçim en çok seçimden büyük olamaz.') : null;
}

/** Bağlı grupların ilk sınır hatası, grubun adıyla. */
export function firstLimitProblem(groups: readonly OptionGroupAdmin[], groupIds: readonly string[], limits: Readonly<Record<string, LimitDraft>>, top: number): string | null {
  for (const g of groups) {
    const p = groupIds.includes(g.id) ? limitProblem(g, limits[g.id], top) : null;
    if (p) return `${g.name}: ${p}`;
  }
  return null;
}

/** İki koşul kümesi aynı mı (sıradan bağımsız). */
export function sameConditions(a: Readonly<Record<string, readonly string[]>>, b: Readonly<Record<string, readonly string[]>>): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)].filter((k) => (a[k]?.length ?? 0) > 0 || (b[k]?.length ?? 0) > 0));
  for (const k of keys) {
    const x = [...(a[k] ?? [])].sort().join(',');
    const y = [...(b[k] ?? [])].sort().join(',');
    if (x !== y) return false;
  }
  return true;
}

/** Alt kümenin yeni sırası tam listeye: alt kümenin tuttuğu yerler yeni sırayla doldurulur. */
export function mergeOrder(full: string[], subset: string[]): string[] {
  const inSubset = new Set(subset);
  const out = full.slice();
  let k = 0;
  for (let i = 0; i < out.length; i++) if (inSubset.has(out[i])) out[i] = subset[k++];
  return out;
}

/** Marj aralığı metni: "%20–%45" ya da "%32". */
export function marginRangeText(lowBp: number | null, highBp: number | null): string {
  if (lowBp === null || highBp === null) return '—';
  const a = Math.round(lowBp / 100);
  const b = Math.round(highBp / 100);
  return a === b ? `%${a}` : `%${a}–%${b}`;
}
