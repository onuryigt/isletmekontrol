/**
 * Satış ekranı ayar katmanları (POS-3, saf mantık): varsayılan → işletme →
 * profil → terminal. Her katman yalnız değiştirdiği anahtarları saklar; bu
 * dosya paneldeki düzenleyicinin hesaplarıdır (sunucu `pos/settings.ts` ile
 * aynı birleştirme ve tutarlılık kuralları).
 */
import { languageNames } from '../../pos/terminalLanguage';
import { POS_TILE_COLORS } from '../../../design/tokens';
import {
  AFTER_ORDER_LABEL,
  autoLockText,
  type ColorRule,
  DEFAULT_PAYMENT_AMOUNT_LABEL,
  DEFAULT_SETTINGS,
  LAYOUT_LABEL,
  MOBILE_TIP_KEYS,
  MOBILE_TIP_KIND_LABEL,
  TOP_UP_KEYS,
  type PosSettingsValues,
  type SettingKey,
  BOARDING_PASS_LABEL,
  START_PAGE_LABEL,
  type TerminalRole,
} from '../../../lib/posFloor';
import { AFTER_PAYMENT_LABEL, COLOR_BASE_LABEL, staleText } from '../../../lib/posFloor';
import { t, tx, currentLocale } from '../../../i18n';

export type Layer = Partial<PosSettingsValues>;

const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Katmanları birleştirir ve sunucudaki tutarlılık kurallarını uygular. */
export function effectiveOf(defaults: PosSettingsValues, ...layers: (Layer | null | undefined)[]): PosSettingsValues {
  const v: PosSettingsValues = { ...defaults, colorRules: [...defaults.colorRules] };
  for (const layer of layers) if (layer) Object.assign(v, layer);
  if (!v.tableSales && !v.quickSales) v.quickSales = true;
  if (v.startPage === 'TABLES' && !v.tableSales) v.startPage = 'QUICK';
  if (v.startPage === 'QUICK' && !v.quickSales) v.startPage = 'TABLES';
  if (v.guestCountRequired) v.askGuestCount = true;
  return v;
}

/** Anahtarı katmana yazar; üstteki değerle aynıysa anahtar silinir (yalnız değişen saklanır). */
export function setKey<K extends SettingKey>(layer: Layer, key: K, value: PosSettingsValues[K], inherited: PosSettingsValues): Layer {
  const out = { ...layer };
  if (equal(value, inherited[key])) delete out[key];
  else out[key] = value;
  return out;
}

export function dropKey(layer: Layer, key: SettingKey): Layer {
  const out = { ...layer };
  delete out[key];
  if (key === 'orderTypes') delete out.orderTypeRequired;
  return out;
}

/** Misafire önerilen bahşiş değerleri: yüzde listesi ya da tutar listesi. */
export const mobileTipValues = (v: Pick<PosSettingsValues, 'mobileTipKind' | 'mobileTipAmounts' | 'tipPresets'>) => (v.mobileTipKind === 'AMOUNT' ? v.mobileTipAmounts : v.tipPresets);

/** Listeden çıkan önceden seçili bahşiş ya da yükleme tutarı düşer; sunucu listede olmayanı kabul etmez. */
export function withValidChoices(layer: Layer, inherited: PosSettingsValues): Layer {
  const values = { ...inherited, ...layer };
  let out = layer;
  if (out.mobileTipDefault != null && !mobileTipValues(values).includes(out.mobileTipDefault)) out = dropKey(out, 'mobileTipDefault');
  if (out.topUpDefault != null && !values.topUpAmounts.includes(out.topUpDefault)) out = dropKey(out, 'topUpDefault');
  return out;
}

export const cleanOrderTypes = (names: string[]) => names.map(name => name.replace(/\s+/g, ' ').trim());

export function orderTypesProblem(names: string[] = []): string | null {
  const clean = cleanOrderTypes(names);
  if (clean.length > 12) return t('En çok 12 sipariş türü tanımlanabilir.');
  if (clean.some(name => !name || name.length > 30)) return t('Sipariş türünün adı 1 ile 30 karakter arasında olmalı.');
  if (new Set(clean.map(name => name.toLocaleLowerCase('tr'))).size !== clean.length) return t('Aynı sipariş türü iki kez yazılmış.');
  return null;
}

/** Sunucu, bahşiş ya da yükleme tercihi gelmezse kayıtlıyı korur; kaldırılan tercih `null` gider. */
export function businessBody(layer: Layer, saved: Layer): Record<string, unknown> {
  const { payButtons, ...rest } = layer;
  return { ...Object.fromEntries([...MOBILE_TIP_KEYS, ...TOP_UP_KEYS].filter((k) => k in saved).map((k) => [k, null])), ...rest,
    ...(payButtons && !equal(payButtons, saved.payButtons) && { payButtons: payButtons.length ? payButtons : null }),
    ...(layer.orderTypes && { orderTypes: cleanOrderTypes(layer.orderTypes) }),
  };
}

/** Açılıştan beri değişen anahtarlar; üst katmana dönen `null` gider. */
export const changedKeys = (keys: readonly SettingKey[], layer: Layer, base: Layer): Record<string, unknown> =>
  Object.fromEntries(keys.filter((k) => !equal(layer[k], base[k])).map((k) => [k, k in layer ? layer[k] : null]));

export const sameLayer = (a: Layer, b: Layer) => {
  const ka = Object.keys(a).sort();
  const kb = Object.keys(b).sort();
  return equal(ka, kb) && ka.every((k) => equal(a[k as SettingKey], b[k as SettingKey]));
};

export const overrideCount = (layer: Layer | null | undefined) => Object.keys(layer ?? {}).length;

/** Renk kuralı adları (önizleme ve ekran okuyucu). */
const COLOR_NAMES: Record<string, string> = Object.fromEntries([
  ...DEFAULT_SETTINGS.colorRules.map((r, i) => [r.color.toUpperCase(), i === 0 ? tx('Sarı') : tx('Kırmızı')] as const),
  ...POS_TILE_COLORS.map((c, i) => [c.toUpperCase(), [tx('Mavi'), tx('Yeşil'), tx('Koyu kırmızı'), tx('Hardal'), tx('Mor'), tx('Turkuaz'), tx('Pembe'), tx('Gri')][i]] as const),
]);
/** Renk kuralında seçilebilen hazır renkler (varsayılan sarı ve kırmızı başta). */
export const RULE_COLORS: string[] = [...new Set([...DEFAULT_SETTINGS.colorRules.map((r) => r.color.toUpperCase()), ...POS_TILE_COLORS.map((c) => c.toUpperCase())])];
export const colorName = (hex: string) => { const name = COLOR_NAMES[hex.toUpperCase()]; return name ? t(name) : hex.toUpperCase(); };

export function rulesText(rules: readonly ColorRule[]): string {
  if (!rules.length) return t('Kural yok');
  return [...rules]
    .sort((a, b) => a.minutes - b.minutes)
    .map((r) => t('{dk} dk {renk}', { dk: r.minutes, renk: colorName(r.color).toLocaleLowerCase(currentLocale()) }))
    .join(', ');
}

/** Renk kurallarının sorunu (sunucudaki normalizeColorRules ile aynı kurallar); uygunsa null. */
export function colorRulesProblem(rules: readonly ColorRule[]): string | null {
  if (rules.length > 10) return t('En çok 10 renk kuralı tanımlanabilir.');
  const seen = new Set<number>();
  for (const r of rules) {
    if (!Number.isInteger(r.minutes) || r.minutes < 0 || r.minutes > 1440) return t('Dakika 0 ile 1440 arasında tam sayı olmalı.');
    if (!/^#[0-9A-Fa-f]{6}$/.test(r.color)) return t('Renk seçin.');
    if (seen.has(r.minutes)) return t('{minutes}. dakika için iki renk tanımlanmış.', { minutes: r.minutes });
    seen.add(r.minutes);
  }
  return null;
}

export const sortRules = (rules: readonly ColorRule[]) => [...rules].map((r) => ({ minutes: r.minutes, color: r.color.toUpperCase() })).sort((a, b) => a.minutes - b.minutes);

/** Ayarın okunur değeri: "Açık", "Masa planı", "30 sn". */
export function valueText<K extends SettingKey>(key: K, value: PosSettingsValues[K]): string {
  if (value === null) return t('Seçimsiz');
  if (typeof value === 'boolean') return value ? t('Açık|anahtar') : t('Kapalı|anahtar');
  switch (key) {
    case 'areaIds':
      return (value as string[] | undefined)?.length ? t('Görünecek bölümler') + ' · ' + (value as string[]).length : t('Tüm bölümler');
    case 'languages':
      return (value as PosSettingsValues['languages']).map(code => languageNames[code]).join(', ');
    case 'guestMix':
      if (value === 'CHILD') return [t('Kadın'), t('Erkek'), t('Çocuk sayısı')].join(' · ');
      if (value === 'ADULTS') return [t('Kadın'), t('Erkek')].join(' · ');
      return t('Toplam');
    case 'boardingPass':
      return t(BOARDING_PASS_LABEL[value as PosSettingsValues['boardingPass']]);
    case 'startPage':
      return t(START_PAGE_LABEL[value as PosSettingsValues['startPage']]);
    case 'afterPayment':
      return t(AFTER_PAYMENT_LABEL[value as PosSettingsValues['afterPayment']]);
    case 'afterOrder':
      return t(AFTER_ORDER_LABEL[value as PosSettingsValues['afterOrder']]);
    case 'layout':
      return t(LAYOUT_LABEL[value as PosSettingsValues['layout']]);
    case 'autoLockSec':
      return autoLockText(value as number);
    case 'colorRules':
      return rulesText(value as ColorRule[]);
    case 'defaultPaymentAmount':
      return t(DEFAULT_PAYMENT_AMOUNT_LABEL[value as PosSettingsValues['defaultPaymentAmount']] ?? String(value));
    case 'mobileTipKind':
      return t(MOBILE_TIP_KIND_LABEL[value as PosSettingsValues['mobileTipKind']]);
    case 'orderTypes':
      return (value as string[] | undefined)?.join(' · ') || '–';
    case 'mobileTipAmounts':
    case 'topUpAmounts':
    case 'openingPresets':
      return (value as number[] | undefined)?.map(n => (n / 100).toFixed(2).replace('.', ',')).join(' · ') || '–';
    case 'tipPresets':
      return tipPresetsText(value as number[]);
    case 'staleMinutes':
      return staleText(value as number);
    case 'colorBase':
      return t(COLOR_BASE_LABEL[value as PosSettingsValues['colorBase']]);
    default:
      return String(value);
  }
}

/** Hazır profil önerileri (tek tıkla eklenir). */
export const PROFILE_PRESETS: { name: string; role: TerminalRole; settings: Layer; hint: string }[] = [
  { name: tx('Kasa'), role: 'CASHIER', settings: {}, hint: tx('Sipariş ve ödeme; işletme ayarlarıyla çalışır.') },
  { name: tx('Salon el terminali'), role: 'ORDER', settings: { startPage: 'TABLES', afterOrder: 'TABLES', autoLockSec: 30 }, hint: tx('Garson: masa planıyla açılır, kaydedince masalara döner, 30 sn sonra kilitlenir.') },
  { name: tx('Bar'), role: 'CASHIER', settings: { startPage: 'QUICK', tableSales: true }, hint: tx('Hızlı satışla açılır; masalı satış da açık.') },
  { name: tx('Mutfak ekranı'), role: 'KDS', settings: {}, hint: tx('Sipariş kartları POS-6 ile gelir.') },
];

/** Terminal kartında gösterilen özet ayarlar. */
export const PREVIEW_KEYS: SettingKey[] = ['startPage', 'afterOrder', 'autoLockSec', 'tableSales', 'quickSales'];

// ---- POS-5: bahşiş yüzdeleri ----

export const tipPresetsText = (v: readonly number[] | undefined) => (v?.length ? v.map((x) => `%${x}`).join(', ') : t('Hızlı yüzde yok'));

/** "5, 10, %15" → [5, 10, 15]; sunucu kuralı: en çok 5, 1–100 tam sayı, tekil, sıralı. Hatalıysa metin. */
export function parseTipPresets(text: string): number[] | string {
  const parts = text
    .split(/[,;\s]+/)
    .map((x) => x.replace(/^%|%$/, '').trim())
    .filter(Boolean);
  const out: number[] = [];
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p) || Number(p) < 1 || Number(p) > 100) return t('Her yüzde 1 ile 100 arasında tam sayı olmalı (ör. 5, 10, 15).');
    if (!out.includes(Number(p))) out.push(Number(p));
  }
  if (out.length > 5) return t('En çok 5 bahşiş yüzdesi tanımlanabilir.');
  return out.sort((a, b) => a - b);
}
