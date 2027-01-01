
import { tmsg } from '../i18n/msg';/**
 * POS-3: satış ekranı ayarları ve terminal rolleri (saf mantık).
 *
 * Kalıtım: kod varsayılanı → işletme (`PosSettings`) → terminal profili
 * (`PosTerminalProfile.settings`) → terminal (`PosTerminal.settings`). Her
 * katman yalnız değiştirdiği anahtarları saklar; boş anahtar üsttekini alır.
 * Böylece işletmede bir ayar değişince, profilde ya da terminalde ezilmemiş
 * her terminal yeni değeri alır.
 */

/** Kardo'nun altı terminal türünün karşılığı. */
export const TERMINAL_ROLES = ['CASHIER', 'ORDER', 'CUSTOMER_DISPLAY', 'KDS', 'KIOSK', 'PRINT_BRIDGE'] as const;
export type TerminalRole = (typeof TERMINAL_ROLES)[number];

export const ROLE_LABEL: Record<TerminalRole, string> = {
  CASHIER: 'Kasa (sipariş ve ödeme)',
  ORDER: 'Sipariş terminali (ödeme alamaz)',
  CUSTOMER_DISPLAY: 'Müşteri ekranı',
  KDS: 'Mutfak ekranı',
  KIOSK: 'Kiosk',
  PRINT_BRIDGE: 'Yazdırma köprüsü',
};

/** Satış ekranında sipariş alabilen roller. Diğerlerinin ekranı sonraki aşamalarda (POS-6/7/10). */
export const SELLING_ROLES: readonly TerminalRole[] = ['CASHIER', 'ORDER'];
/** Ödeme alabilen roller. */
export const PAYING_ROLES: readonly TerminalRole[] = ['CASHIER'];

export const canSell = (role: TerminalRole) => SELLING_ROLES.includes(role);
export const canTakePayment = (role: TerminalRole) => PAYING_ROLES.includes(role);

export interface ColorRule {
  /** Masa açıldıktan bu kadar dakika sonra (dahil) bu renk. */
  minutes: number;
  /** #RRGGBB */
  color: string;
}

/** Eski kasa ekranının bildiği diller; ayar yapılmamış işletmenin varsayılan listesi de budur. */
const FIRST_LANGUAGES = ['tr', 'en', 'nl', 'ru', 'uz', 'pl', 'ro', 'sr'] as const;
export const POS_LANGUAGES = [...FIRST_LANGUAGES, 'de', 'fr', 'ar', 'es'] as const;
export type PosLanguage = typeof POS_LANGUAGES[number];

/**
 * Eski kasa ekranına giden liste: bilmediği diller çıkar; varsayılan dil
 * onlardan biriyse Türkçe başa geçer. Yeni ekran tam listeyi ayrı alandan okur.
 */
export function legacyLanguages(languages: readonly PosLanguage[]): PosLanguage[] {
  const known = languages.filter((l) => (FIRST_LANGUAGES as readonly string[]).includes(l));
  return known[0] === languages[0] ? known : ['tr', ...known.filter((l) => l !== 'tr')];
}

export interface PosSettingsValues {
  /** İlk dil varsayılandır. Liste tek ayar olarak miras alınır. */
  languages: PosLanguage[];
  selfServiceTable: string;
  /** Masalı satış açık mı. */
  tableSales: boolean;
  /** Hızlı (masasız) satış açık mı. */
  quickSales: boolean;
  /** Masasız adisyon müşteri adıyla açılabilir mi. */
  namedTickets: boolean;
  /** Ödenmemiş hızlı satıştan çıkarken açık kalsın mı, iptal mi diye sorulur (kasa ekranı). */
  askQuickExit: boolean;
  deliveryShortcut: boolean;
  /** PIN sonrası açılan sayfa. */
  startPage: 'TABLES' | 'QUICK';
  /** Masada "Kaydet" sonrası: PIN ekranı, masa planı ya da adisyonda kal. */
  afterOrder: 'PIN' | 'TABLES' | 'STAY';
  /** Hareketsizlikte PIN ekranına dönme (sn); 0 = kapalı. */
  autoLockSec: number;
  /** Masa açılışında kişi sayısı sor / zorunlu. */
  askGuestCount: boolean;
  guestCountRequired: boolean;
  /** Kişi sayısı kadın ve erkek olarak ayrı sorulur; `CHILD` çocuk alanını da açar. */
  guestMix: 'OFF' | 'ADULTS' | 'CHILD';
  /** Havalimanında satış: adisyona uçuş bilgisi sorulmaz, istenirse yazılır ya da ödemeden önce zorunludur. */
  boardingPass: 'OFF' | 'OPTIONAL' | 'REQUIRED';
  /** Terminalde görünen bölümler; boş liste hepsi demektir. */
  areaIds: string[];
  /** Salon açılınca gösterilecek bölüm; boş metin son bakılan bölümü açar. */
  startAreaId: string;
  /** Adisyon numarası en az buradan sürer (yalnız işletme geneli). Numara hiç geri gitmez. */
  ticketNumberStart: number;
  /** İşletmenin kendi sipariş türleri (ad listesi). Yalnız işletme katmanında. */
  orderTypes: string[];
  /** Ödeme düğmeleri: tek dokunuşta sırayla yapılan işler (docs/sozlesme/odeme-dugmesi.md). Yalnız işletme katmanında. */
  payButtons: PayButton[];
  /** Adisyon işlemlerinde dış uygulama ya da site açan düğmeler. Yalnız işletme katmanında. */
  tillLinks: TillLink[];
  /** Tür seçilmeden ödeme alınmaz. */
  orderTypeRequired: boolean;
  /** Masa açılışında müşteri adı sor. */
  askCustomerName: boolean;
  /** Bir masada birden çok açık adisyon. */
  multiTicket: boolean;
  /** Ödeme bitince masa boşalsın; kapalıysa "temizlenecek" olur. */
  closeTableOnPay: boolean;
  /** Satış ekranında açık adisyonlar listesi. */
  showOpenTickets: boolean;
  /** "Benim masalarım" sekmesi. */
  myTablesTab: boolean;
  /** Masa kartında garson adı. */
  showWaiterOnCard: boolean;
  /** İşletme geneli renk zamanlayıcısı (bölüm kendi kuralını tanımlamadıysa). */
  colorRules: ColorRule[];
  /** Ekran yerleşimi. AUTO: ekran genişliğine göre. */
  layout: 'AUTO' | 'DESKTOP' | 'TABLET' | 'PHONE';
  /** Ürün ızgarasında görsel (görsel alanı POS-1b ile gelir). */
  showImages: boolean;
  /** Yeni siparişte bu terminalde zil (POS-6/7). */
  orderBell: boolean;
  /** Mutfak ekranı kartında garson adı, sipariş türü ve istasyon. Masa, süre, not, iptal ve değişiklik gizlenmez. */
  kdsShowWaiter: boolean;
  kdsShowChannel: boolean;
  kdsShowStation: boolean;
  /** Yalnız satış terminali açıkça seçerse test köprüsünü izle. */
  marketplaceWatch: boolean;
  /** Ekran klavyesini gizle (dokunmatik cihazda sistem klavyesi açılmasın). */
  hideSoftKeyboard: boolean;
  /** Garson çağrısı bildirimi alır / zil çalar (POS-7 QR). */
  waiterCalls: boolean;
  waiterCallBell: boolean;
  // ---- D1a ----
  /** Ödemede onay penceresi sorulsun mu (kapalıysa nakit hesaplayıcısız ve kart yöntemleri tek dokunuşla kapatır). */
  confirmPayment: boolean;
  /** Ödeme bitince: AUTO (masadan geldiyse masa planı, değilse yeni satış), TABLES ya da PIN ekranı. */
  afterPayment: 'AUTO' | 'TABLES' | 'PIN';
  /** Dokunmatik terminalde uygulamanın ekran klavyesi (arama, müşteri, tutar alanları). */
  onScreenKeyboard: boolean;
  // ---- POS-2b → profil varsayılanı (d1c): Kardo'da satış ayarı ----
  /** Seçenek penceresi eklemeden sonra açık kalsın (kasiyer terminalde değiştirirse onun tercihi geçer). */
  keepChoiceOpen: boolean;
  /** Bütün seçenekli ürünlerde seçenekleri adet boyunca dağıt (kapalıysa ürün bayrağı geçer). */
  splitOptionsPerUnit: boolean;
  // ---- POS-4: açıklama (not) zorunlulukları; sebep seçimi her zaman zorunludur ----
  noteOnTreat: boolean;
  noteOnVoid: boolean;
  noteOnWaste: boolean;
  noteOnCancel: boolean;
  noteOnDiscount: boolean;
  noteOnPriceChange: boolean;
  // ---- POS-5: ödeme ----
  /** Kalan sıfırlanınca adisyon kendiliğinden kapanır; kapalıysa "Adisyonu kapat" ile kapanır. */
  autoCloseOnPaid: boolean;
  /** Nakit penceresinde hazır tutara dokununca ödeme alınır (ayrıca onay düğmesine basılmaz). */
  cashQuickPay: boolean;
  /** Adisyonda hızlı ödeme düğmeleri (tek dokunuşla kalanın tamamı). */
  fastPayment: boolean;
  /** Ödeme ekranında tutar alanının varsayılanı: kalan tutar ya da boş. */
  defaultPaymentAmount: 'REMAINING' | 'EMPTY';
  /** Yalnız işletme katmanında. */
  mobileTips: boolean;
  /** Misafirin telefonundaki bahşiş önerisi: hesabın yüzdesi ya da sabit tutar. */
  mobileTipKind: 'PERCENT' | 'AMOUNT';
  /** AMOUNT'ta önerilen tutarlar (kuruş). Yüzdeler `tipPresets`ten gelir. */
  mobileTipAmounts: number[];
  /** Önceden seçili öneri: geçerli listedeki yüzde ya da tutar (kuruş). */
  mobileTipDefault: number | null;
  /** Cariye karekodla yüklemede hazır tutarlar (kuruş) ve önceden seçili olanı; yalnız işletme katmanında. */
  topUpAmounts: number[];
  topUpDefault: number | null;
  breakQr: boolean;
  /** Satış ekranında bahşiş alınır ve hızlı yüzdeler. */
  tipsEnabled: boolean;
  tipPresets: number[];
  /** Kasa açılırken tek dokunuşla seçilen açılış tutarları (kuruş). */
  openingPresets: number[];
  /** Ödemeye geçmek için taslak kalem kalmamalı (kapalıysa taslaklar ödemede kayda geçer). */
  payRequiresSaved: boolean;
  /** Kasiyer adını, fiyatını ve KDV'sini yazarak menüde olmayan ürün satabilir. Stoktan düşmez. */
  customItems: boolean;
  /** Adisyonu bulunamayan satış, ürün ve yöntem seçilerek iade edilebilir. Hesap sahibi dışında her zaman ikinci onay ister. */
  looseRefund: boolean;
  /** Kısmi ödemede tek mali fiş (POS-9'da uygulanır). */
  singleFiscalReceipt: boolean;
  /**
   * Renk zamanlayıcısının tabanı (D3-13): LAST_ORDER son siparişten (Kardo ile
   * aynı, K kod/A:145), OPENED masanın açılışından. Bölüm kendi tabanını seçebilir.
   */
  colorBase: ColorBase;
  /**
   * C·P3-17 / Y-7 ilk parça: "uzun süre açık" adisyon eşiği (dakika). Masa
   * kartında ve açık adisyonlarda uyarı rozeti; panel dikkat listesi POS-8.
   */
  staleMinutes: number;
  /** Yalnız işletme katmanında: adisyon eşikten uzun açık kalınca şubenin yöneticisine bildirim gider. */
  staleNotice: boolean;
  /**
   * Yalnız işletme katmanında: cari hesaba yazılan ve tamamı ikram edilen
   * adisyonlar anasayfadaki ortalama sepete katılmaz (ciroya katılmaya devam eder).
   */
  averageExcludesAccountAndTreat: boolean;
}

export const COLOR_BASES = ['LAST_ORDER', 'OPENED'] as const;
export type ColorBase = (typeof COLOR_BASES)[number];

export const DEFAULT_SETTINGS: PosSettingsValues = {
  languages: [...FIRST_LANGUAGES],
  selfServiceTable: 'Self Servis',
  tableSales: true,
  quickSales: true,
  namedTickets: true,
  askQuickExit: false,
  deliveryShortcut: true,
  startPage: 'TABLES',
  afterOrder: 'TABLES',
  // POS-1'deki sabit 5 dakikalık hareketsizlik kilidi varsayılan olarak kalır.
  autoLockSec: 300,
  askGuestCount: true,
  guestCountRequired: false,
  guestMix: 'OFF',
  boardingPass: 'OFF',
  areaIds: [],
  startAreaId: '',
  ticketNumberStart: 1,
  orderTypes: [],
  payButtons: [],
  tillLinks: [],
  orderTypeRequired: false,
  askCustomerName: false,
  multiTicket: false,
  closeTableOnPay: true,
  showOpenTickets: true,
  myTablesTab: true,
  showWaiterOnCard: true,
  colorRules: [
    { minutes: 60, color: '#E6A700' },
    { minutes: 120, color: '#D14343' },
  ],
  layout: 'AUTO',
  showImages: true,
  orderBell: false,
  kdsShowWaiter: true,
  kdsShowChannel: true,
  kdsShowStation: true,
  marketplaceWatch: false,
  hideSoftKeyboard: false,
  waiterCalls: false,
  waiterCallBell: false,
  confirmPayment: false,
  afterPayment: 'AUTO',
  onScreenKeyboard: false,
  keepChoiceOpen: false,
  splitOptionsPerUnit: false,
  noteOnTreat: false,
  noteOnVoid: false,
  noteOnWaste: false,
  noteOnCancel: false,
  noteOnDiscount: false,
  noteOnPriceChange: false,
  autoCloseOnPaid: true,
  cashQuickPay: false,
  fastPayment: true,
  defaultPaymentAmount: 'REMAINING',
  mobileTips: false,
  mobileTipKind: 'PERCENT',
  mobileTipAmounts: [],
  mobileTipDefault: null,
  topUpAmounts: [10_000, 25_000, 50_000],
  topUpDefault: null,
  breakQr: true,
  tipsEnabled: true,
  tipPresets: [5, 10, 15],
  openingPresets: [],
  payRequiresSaved: false,
  customItems: false,
  looseRefund: false,
  singleFiscalReceipt: true,
  colorBase: 'LAST_ORDER',
  staleMinutes: 720,
  staleNotice: true,
  averageExcludesAccountAndTreat: false,
};

export type SettingKey = keyof PosSettingsValues;
/** Misafirin telefonundaki bahşiş seçenekleri; işletme katmanında durur. */
export const MOBILE_TIP_KEYS = ['mobileTipKind', 'mobileTipAmounts', 'mobileTipDefault'] as const satisfies readonly SettingKey[];
export const TOP_UP_KEYS = ['topUpAmounts', 'topUpDefault'] as const satisfies readonly SettingKey[];
export const isBusinessOnly = (k: string) => k === 'mobileTips' || k === 'breakQr' || k === 'ticketNumberStart' || k === 'orderTypes' || k === 'payButtons' || k === 'tillLinks' || ([...MOBILE_TIP_KEYS, ...TOP_UP_KEYS] as readonly string[]).includes(k);
export const SETTING_KEYS = Object.keys(DEFAULT_SETTINGS) as SettingKey[];

export class SettingsError extends Error {
  constructor(message: string) {
    super(message);
  }
}

const HEX = /^#[0-9A-Fa-f]{6}$/;
const MAX_LOCK_SEC = 3600;
/** Uzun açık adisyon eşiği sınırları (dk): 30 dakika–48 saat. */
export const STALE_MIN = 30;
export const STALE_MAX = 2880;

/** Renk kuralları: 1–10 kural, dakika 0–1440 tekil, renk #RRGGBB; dakikaya göre sıralı döner. */
export function normalizeColorRules(raw: unknown): ColorRule[] {
  if (!Array.isArray(raw)) throw new SettingsError(tmsg('Renk kuralları liste olmalı.'));
  if (raw.length > 10) throw new SettingsError(tmsg('En çok 10 renk kuralı tanımlanabilir.'));
  const out: ColorRule[] = [];
  for (const r of raw) {
    const minutes = (r as ColorRule)?.minutes;
    const color = (r as ColorRule)?.color;
    if (!Number.isInteger(minutes) || minutes < 0 || minutes > 1440) throw new SettingsError(tmsg('Renk kuralının dakikası 0 ile 1440 arasında tam sayı olmalı.'));
    if (typeof color !== 'string' || !HEX.test(color)) throw new SettingsError(tmsg('Renk #RRGGBB biçiminde olmalı.'));
    if (out.some((x) => x.minutes === minutes)) throw new SettingsError(tmsg('{minutes}. dakika için iki renk tanımlanmış.', { minutes }));
    out.push({ minutes, color: color.toUpperCase() });
  }
  return out.sort((a, b) => a.minutes - b.minutes);
}

const ENUMS: Partial<Record<SettingKey, readonly string[]>> = {
  startPage: ['TABLES', 'QUICK'],
  afterOrder: ['PIN', 'TABLES', 'STAY'],
  guestMix: ['OFF', 'ADULTS', 'CHILD'],
  boardingPass: ['OFF', 'OPTIONAL', 'REQUIRED'],
  layout: ['AUTO', 'DESKTOP', 'TABLET', 'PHONE'],
  defaultPaymentAmount: ['REMAINING', 'EMPTY'],
  mobileTipKind: ['PERCENT', 'AMOUNT'],
  afterPayment: ['AUTO', 'TABLES', 'PIN'],
  colorBase: COLOR_BASES,
};

/** POS-5: bahşiş yüzdeleri: 0–5 değer, her biri 1–100 tam yüzde, tekil; sıralı döner. */
export function normalizeTipPresets(raw: unknown): number[] {
  if (!Array.isArray(raw)) throw new SettingsError(tmsg('Bahşiş yüzdeleri liste olmalı.'));
  if (raw.length > 5) throw new SettingsError(tmsg('En çok 5 bahşiş yüzdesi tanımlanabilir.'));
  const out: number[] = [];
  for (const v of raw) {
    if (!Number.isInteger(v) || (v as number) < 1 || (v as number) > 100) throw new SettingsError(tmsg('Bahşiş yüzdesi 1 ile 100 arasında tam sayı olmalı.'));
    if (!out.includes(v as number)) out.push(v as number);
  }
  return out.sort((a, b) => a - b);
}

const MAX_TIP_AMOUNT = 1_000_000;
/** Bahşiş tutarları: 0–5 değer, kuruş, tekil; sıralı döner. */
export function normalizeTipAmounts(raw: unknown): number[] {
  if (!Array.isArray(raw) || raw.length > 5) throw new SettingsError(tmsg('En çok 5 bahşiş tutarı tanımlanabilir.'));
  if (raw.some((v) => !Number.isInteger(v) || v < 1 || v > MAX_TIP_AMOUNT)) throw new SettingsError(tmsg('Bahşiş tutarı 0,01 ile 10.000 arasında olmalı.'));
  return [...new Set(raw as number[])].sort((a, b) => a - b);
}

const MAX_TOP_UP = 1_000_000_000;
/** Hazır yükleme tutarları: 0–6 değer, kuruş, tekil; sıralı döner. */
export function normalizeTopUpAmounts(raw: unknown): number[] {
  if (!Array.isArray(raw) || raw.length > 6) throw new SettingsError(tmsg('En çok 6 yükleme tutarı tanımlanabilir.'));
  if (raw.some((v) => !Number.isInteger(v) || v < 1 || v > MAX_TOP_UP)) throw new SettingsError(tmsg('Yükleme tutarı 0,01 ile 10.000.000 arasında olmalı.'));
  return [...new Set(raw as number[])].sort((a, b) => a - b);
}

/** Misafire önerilen değerler: yüzde listesi ya da tutar listesi. */
export const mobileTipValues = (v: Pick<PosSettingsValues, 'mobileTipKind' | 'mobileTipAmounts' | 'tipPresets'>) => (v.mobileTipKind === 'AMOUNT' ? v.mobileTipAmounts : v.tipPresets);

/** Sipariş türleri: 0–12 ad, her biri 1–30 karakter, büyük küçük harf ayrımı olmadan tekil; sırası korunur. */
export function normalizeOrderTypes(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length > 12) throw new SettingsError(tmsg('En çok 12 sipariş türü tanımlanabilir.'));
  const names = raw.map((v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : ''));
  if (names.some((n) => !n || n.length > 30)) throw new SettingsError(tmsg('Sipariş türünün adı 1 ile 30 karakter arasında olmalı.'));
  if (new Set(names.map((n) => n.toLocaleLowerCase('tr'))).size !== names.length) throw new SettingsError(tmsg('Aynı sipariş türü iki kez yazılmış.'));
  return names;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Ödeme düğmesinin adımı. Ödemeden önce: indirim, servis ücreti, onay. Ödemeden sonra: fiş, çekmece, gidilecek ekran. */
export type PayStep =
  | { type: 'DISCOUNT'; discountId: string }
  | { type: 'SERVICE_CHARGE'; action: 'APPLY' | 'REMOVE' }
  | { type: 'CONFIRM'; text: string }
  | { type: 'PAY'; paymentMethodId: string; note?: string }
  | { type: 'PRINT' }
  | { type: 'DRAWER' }
  | { type: 'GO'; to: 'TABLES' | 'QUICK' | 'PIN' };
export interface PayButton {
  name: string;
  steps: PayStep[];
  /** #RRGGBB; yoksa ekranın kendi rengi. */
  color?: string;
  wide?: true;
  /** Ödeme ekranından başka satış ekranında, adisyonun altında da görünür. */
  onTicket?: true;
  /** Yalnız bu kasalarda ve bu rollerde görünür; yoksa hepsinde. Görünürlüktür, yetki vermez ve kaldırmaz. */
  terminalIds?: string[];
  roleIds?: string[];
}
/** Kasaya giden düğmeler: başka kasaya ayrılan düğme gönderilmez. */
export const payButtonsAt = (buttons: PayButton[], terminalId: string): PayButton[] =>
  buttons.flatMap(({ terminalIds, ...b }) => (!terminalIds || terminalIds.includes(terminalId) ? [b] : []));
/** Kişinin rolüne gösterilmeyen düğmelerin adları (ad işletmede tektir). */
export const closedPayButtons = (buttons: PayButton[], access: { isOwner: boolean; roleId: string }): string[] =>
  access.isOwner ? [] : buttons.filter((b) => b.roleIds && !b.roleIds.includes(access.roleId)).map((b) => b.name);

const oneLine = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
/** 0–12 düğme; her birinde tam bir ödeme ve her adımdan en çok bir tane. Bilinmeyen alan düşer. */
export function normalizePayButtons(raw: unknown): PayButton[] {
  const invalid = () => new SettingsError(tmsg('Ödeme düğmesinin adımları geçersiz.'));
  if (!Array.isArray(raw) || raw.length > 12) throw new SettingsError(tmsg('En çok 12 ödeme düğmesi tanımlanabilir.'));
  const id = (v: unknown) => { if (typeof v !== 'string' || !UUID.test(v)) throw invalid(); return v.toLowerCase(); };
  const step = (s: Record<string, unknown> | null): PayStep => {
    if (s?.type === 'DISCOUNT') return { type: 'DISCOUNT', discountId: id(s.discountId) };
    if (s?.type === 'SERVICE_CHARGE' && (s.action === 'APPLY' || s.action === 'REMOVE')) return { type: 'SERVICE_CHARGE', action: s.action };
    if (s?.type === 'CONFIRM') { const text = oneLine(s.text); if (text.length > 140) throw invalid(); return { type: 'CONFIRM', text }; }
    if (s?.type === 'PAY') { const note = oneLine(s.note); if (note.length > 140) throw invalid(); return { type: 'PAY', paymentMethodId: id(s.paymentMethodId), ...(note ? { note } : {}) }; }
    if (s?.type === 'PRINT' || s?.type === 'DRAWER') return { type: s.type };
    if (s?.type === 'GO' && (s.to === 'TABLES' || s.to === 'QUICK' || s.to === 'PIN')) return { type: 'GO', to: s.to };
    throw invalid();
  };
  const ids = (v: unknown) => {
    if (v == null) return [];
    if (!Array.isArray(v) || v.length > 50) throw invalid();
    return [...new Set(v.map(id))];
  };
  const look = (b: Record<string, unknown>) => {
    if (b.color != null && (typeof b.color !== 'string' || !HEX.test(b.color))) throw new SettingsError(tmsg('Renk #RRGGBB biçiminde olmalı.'));
    if ((b.wide != null && typeof b.wide !== 'boolean') || (b.onTicket != null && typeof b.onTicket !== 'boolean')) throw invalid();
    const terminalIds = ids(b.terminalIds), roleIds = ids(b.roleIds);
    return { ...(b.color ? { color: (b.color as string).toUpperCase() } : {}), ...(b.wide ? { wide: true as const } : {}), ...(b.onTicket ? { onTicket: true as const } : {}),
      ...(terminalIds.length ? { terminalIds } : {}), ...(roleIds.length ? { roleIds } : {}) };
  };
  const buttons = raw.map((b: Record<string, unknown> | null) => {
    const name = oneLine(b?.name);
    if (!name || name.length > 30) throw new SettingsError(tmsg('Ödeme düğmesinin adı 1 ile 30 karakter arasında olmalı.'));
    if (!Array.isArray(b?.steps)) throw invalid();
    const steps = b.steps.map(step), types = steps.map((s) => s.type), pay = types.indexOf('PAY');
    const before = ['DISCOUNT', 'SERVICE_CHARGE', 'CONFIRM'];
    if (pay < 0 || new Set(types).size !== types.length || types.some((t, i) => t !== 'PAY' && before.includes(t) !== i < pay)) throw invalid();
    if (types.includes('GO') && types.at(-1) !== 'GO') throw invalid();
    return { name, steps, ...look(b) };
  });
  if (new Set(buttons.map((b) => b.name.toLocaleLowerCase('tr'))).size !== buttons.length) throw new SettingsError(tmsg('Aynı ödeme düğmesi adı iki kez yazılmış.'));
  return buttons;
}

/** Adisyonun işlemler menüsü dışında düğmenin konabildiği ekranlar. Hesap bölme ödeme ekranındadır. */
export const LINK_SCREENS = ['PAYMENT', 'DISCOUNT', 'REFUND', 'CLOSED'] as const;
export interface TillLink { name: string; url: string; screens?: (typeof LINK_SCREENS)[number][]; color?: string; wide?: true }
/** Tarayıcının ya da cihazın içini açan adresler; düğme yalnız site ve uygulama açar. */
const CLOSED_SCHEME = /^(javascript|vbscript|data|file|filesystem|blob|about|view-source|intent|content|resource|chrome.*|edge.*|ms-.*):/i;
/** 0–6 düğme. Yer tutucular adresin sunucu adına giremez; değerleri kasa kodlayarak yazar. */
export function normalizeTillLinks(raw: unknown): TillLink[] {
  if (!Array.isArray(raw) || raw.length > 6) throw new SettingsError(tmsg('En çok 6 bağlantı düğmesi tanımlanabilir.'));
  const links = raw.map((x: { name?: unknown; url?: unknown; screens?: unknown; color?: unknown; wide?: unknown } | null) => {
    const name = oneLine(x?.name);
    if (!name || name.length > 30) throw new SettingsError(tmsg('Bağlantı düğmesinin adı 1 ile 30 karakter arasında olmalı.'));
    const url = typeof x?.url === 'string' ? x.url.trim() : '';
    if (url.length > 400 || CLOSED_SCHEME.test(url) || !/^[a-z][a-z0-9+.-]{1,30}:\/\/[^\s/?#{}@\\]+([/?#]\S*)?$/i.test(url) || /[{}]/.test(url.replace(/\{(adisyon|masa|tutar|kimlik)\}/g, ''))) {
      throw new SettingsError(tmsg('Bağlantı https:// ile ya da uygulamanın kendi adresiyle başlamalı. Adrese yalnız {adisyon}, {masa}, {tutar} ve {kimlik} eklenebilir.'));
    }
    const screens = x?.screens ?? [];
    if (!Array.isArray(screens) || screens.some((s) => !LINK_SCREENS.includes(s)) || (x?.wide != null && typeof x.wide !== 'boolean')) throw new SettingsError(tmsg('Bağlantı düğmesinin görüneceği ekranlar geçersiz.'));
    if (x?.color != null && (typeof x.color !== 'string' || !HEX.test(x.color))) throw new SettingsError(tmsg('Renk #RRGGBB biçiminde olmalı.'));
    return { name, url, ...(screens.length ? { screens: LINK_SCREENS.filter((s) => screens.includes(s)) } : {}), ...(x?.color ? { color: (x.color as string).toUpperCase() } : {}), ...(x?.wide ? { wide: true as const } : {}) };
  });
  if (new Set(links.map((b) => b.name.toLocaleLowerCase('tr'))).size !== links.length) throw new SettingsError(tmsg('Aynı bağlantı düğmesi adı iki kez yazılmış.'));
  return links;
}
export const TICKET_NUMBER_START_MAX = 9_999_999;
const MAX_OPENING = 2_000_000_000;
/** Hazır açılış tutarları: 0–6 değer, kuruş, tekil; sıralı döner. Açılışın kendisiyle aynı sınır (`Opening.opening`). */
export function normalizeOpeningPresets(raw: unknown): number[] {
  if (!Array.isArray(raw)) throw new SettingsError(tmsg('Hazır açılış tutarları liste olmalı.'));
  if (raw.length > 6) throw new SettingsError(tmsg('En çok 6 hazır açılış tutarı tanımlanabilir.'));
  if (raw.some(v => !Number.isInteger(v) || v < 0 || v > MAX_OPENING)) throw new SettingsError(tmsg('Hazır açılış tutarı sıfır ya da pozitif bir tutar olmalı.'));
  return [...new Set(raw as number[])].sort((a, b) => a - b);
}

/**
 * Bir katmanın kısmi ayarlarını doğrular. `null` değer "üsttekini kullan"
 * demektir ve anahtar silinir. Bilinmeyen anahtar reddedilir.
 */
export function normalizePartial(raw: unknown): Partial<PosSettingsValues> {
  if (raw === null || raw === undefined) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new SettingsError(tmsg('Ayarlar nesne olmalı.'));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!(k in DEFAULT_SETTINGS)) throw new SettingsError(tmsg('Bilinmeyen ayar: {key}', { key: k }));
    if (v === null || v === undefined) continue;
    const key = k as SettingKey;
    const def = DEFAULT_SETTINGS[key];
    if (key === 'languages') {
      if (!Array.isArray(v) || !v.length || new Set(v).size !== v.length || !v.every(x => POS_LANGUAGES.includes(x))) {
        throw new SettingsError(tmsg('En az bir dil seçin. Her dil yalnız bir kez seçilebilir.'));
      }
      out[key] = [...v];
    } else if (key === 'selfServiceTable') {
      if (typeof v !== 'string' || v.length > 160) throw new SettingsError(tmsg('Self Servis masa adı en çok 160 karakter olmalı.'));
      out[key] = v.trim();
    } else if (key === 'areaIds') {
      if (!Array.isArray(v) || v.length > 50 || !v.every((x) => typeof x === 'string' && UUID.test(x))) throw new SettingsError(tmsg('Görünecek bölümleri listeden seçin.'));
      out[key] = [...new Set(v.map((x: string) => x.toLowerCase()))];
    } else if (key === 'startAreaId') {
      if (typeof v !== 'string' || (v !== '' && !UUID.test(v))) throw new SettingsError(tmsg('Açılışta gösterilecek bölümü listeden seçin.'));
      out[key] = v.toLowerCase();
    } else if (key === 'ticketNumberStart') {
      if (!Number.isInteger(v) || (v as number) < 1 || (v as number) > TICKET_NUMBER_START_MAX) throw new SettingsError(tmsg('Adisyon numarası 1 ile 9.999.999 arasında başlamalı.'));
      out[key] = v;
    } else if (key === 'colorRules') out[key] = normalizeColorRules(v);
    else if (key === 'tipPresets') out[key] = normalizeTipPresets(v);
    else if (key === 'mobileTipAmounts') out[key] = normalizeTipAmounts(v);
    else if (key === 'mobileTipDefault') {
      if (!Number.isInteger(v) || (v as number) < 1 || (v as number) > MAX_TIP_AMOUNT) throw new SettingsError(tmsg('Varsayılan bahşiş seçeneklerden biri olmalı.'));
      out[key] = v;
    } else if (key === 'topUpAmounts') out[key] = normalizeTopUpAmounts(v);
    else if (key === 'topUpDefault') {
      if (!Number.isInteger(v)) throw new SettingsError(tmsg('Varsayılan yükleme tutarı listedekilerden biri olmalı.'));
      out[key] = v;
    } else if (key === 'openingPresets') out[key] = normalizeOpeningPresets(v);
    else if (key === 'orderTypes') out[key] = normalizeOrderTypes(v);
    else if (key === 'payButtons') out[key] = normalizePayButtons(v);
    else if (key === 'tillLinks') out[key] = normalizeTillLinks(v);
    else if (key === 'autoLockSec') {
      if (!Number.isInteger(v) || (v as number) < 0 || (v as number) > MAX_LOCK_SEC || ((v as number) > 0 && (v as number) < 10)) {
        throw new SettingsError(tmsg('Otomatik kilit 0 (kapalı) ya da 10–3600 saniye olmalı.'));
      }
      out[key] = v;
    } else if (key === 'staleMinutes') {
      if (!Number.isInteger(v) || (v as number) < STALE_MIN || (v as number) > STALE_MAX) throw new SettingsError(tmsg('Uzun açık adisyon eşiği 30 dakika ile 48 saat arasında olmalı.'));
      out[key] = v;
    } else if (ENUMS[key]) {
      if (typeof v !== 'string' || !ENUMS[key]!.includes(v)) throw new SettingsError(tmsg('Geçersiz değer: {key}', { key: k }));
      out[key] = v;
    } else if (typeof def === 'boolean') {
      if (typeof v !== 'boolean') throw new SettingsError(tmsg('{key} açık/kapalı olmalı.', { key: k }));
      out[key] = v;
    }
  }
  return out as Partial<PosSettingsValues>;
}

/** Saklanmış (eski ya da bozuk olabilecek) katmanı sessizce okur: geçersiz anahtarlar atlanır. */
export function readLayer(raw: unknown): Partial<PosSettingsValues> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    try {
      Object.assign(out, normalizePartial({ [k]: v }));
    } catch {
      /* eski ya da bozuk anahtar: varsayılan geçer */
    }
  }
  return out as Partial<PosSettingsValues>;
}

export type SettingSource = 'default' | 'business' | 'profile' | 'terminal';

/** Katmanları birleştirir; her anahtarın hangi katmandan geldiği de döner. */
export function effectiveSettings(layers: { business?: unknown; profile?: unknown; terminal?: unknown }) {
  const values: PosSettingsValues = { ...DEFAULT_SETTINGS, colorRules: [...DEFAULT_SETTINGS.colorRules], tipPresets: [...DEFAULT_SETTINGS.tipPresets], mobileTipAmounts: [], topUpAmounts: [...DEFAULT_SETTINGS.topUpAmounts], openingPresets: [], areaIds: [], orderTypes: [], payButtons: [], tillLinks: [] };
  const source = Object.fromEntries(SETTING_KEYS.map((k) => [k, 'default'])) as Record<SettingKey, SettingSource>;
  for (const name of ['business', 'profile', 'terminal'] as const) {
    const layer = readLayer(layers[name]);
    for (const [k, v] of Object.entries(layer)) {
      if (name !== 'terminal' && k === 'marketplaceWatch') continue;
      if (name !== 'business' && (isBusinessOnly(k) || k === 'averageExcludesAccountAndTreat' || k === 'staleNotice')) continue;
      (values as unknown as Record<string, unknown>)[k] = v;
      source[k as SettingKey] = name;
    }
  }
  // Tutarlılık: iki satış biçimi birden kapalı olamaz; açılış sayfası açık olana düşer.
  if (!values.tableSales && !values.quickSales) values.quickSales = true;
  if (values.startPage === 'TABLES' && !values.tableSales) values.startPage = 'QUICK';
  if (values.startPage === 'QUICK' && !values.quickSales) values.startPage = 'TABLES';
  if (values.guestCountRequired) values.askGuestCount = true;
  return { values, source };
}

export function isRole(v: unknown): v is TerminalRole {
  return typeof v === 'string' && (TERMINAL_ROLES as readonly string[]).includes(v);
}

// ---- POS-10a: çevrimdışı satış (işletme düzeyi; profil ve terminalde ezilmez) ----

export interface OfflineSettings {
  /** Bağlantı kesikken satış sürsün mü (kuyruk). Kapalıyken terminal kesikte yeni işlem almaz. */
  enabled: boolean;
  /** Çevrimdışı satış süresi (dk, 30–720): dolunca yeni adisyon açılmaz, kuyruk korunur. */
  maxMinutes: number;
  /** Kesikken nakit ödeme ve adisyon kapama (POS-10b). */
  allowCash: boolean;
  /**
   * POS-10b: kesikken bağımsız (entegrasyonsuz) kart cihazından çekilen ödeme
   * "sonra eşle" olarak kuyruğa yazılır; yönetici panelde eşler. Varsayılan
   * kapalı (kartın gerçekten çekildiğini sunucu doğrulayamaz).
   */
  cardLater: boolean;
  /**
   * POS-10b: kesikken eklenip ödenmeden kalan ürünler bağlantı gelince
   * mutfağa: AUTO (kuyruk boşalınca kendiliğinden gönder) ya da ASK (kasiyere
   * "Mutfağa gönder" sorulur).
   */
  kitchenOnSync: 'AUTO' | 'ASK';
  /** Kesikken adisyonu boş masaya taşıma (docs/sozlesme/kesintide-masa-tasima.md). */
  moveTable: boolean;
  /** Kesikken indirim, ikram, kalem iptali ve zayi (docs/sozlesme/kesintide-indirim-ve-iptal.md). */
  allowOps: boolean;
}

export const OFFLINE_MINUTES_MIN = 30;
export const OFFLINE_MINUTES_MAX = 720;
export const KITCHEN_ON_SYNC = ['AUTO', 'ASK'] as const;
export const DEFAULT_OFFLINE: OfflineSettings = { enabled: true, maxMinutes: 240, allowCash: true, cardLater: false, kitchenOnSync: 'ASK', moveTable: false, allowOps: false };

/** Saklanmış çevrimdışı ayarını sessizce okur: eksik ya da geçersiz alan varsayılanı alır. */
export function readOffline(raw: unknown): OfflineSettings {
  const out: OfflineSettings = { ...DEFAULT_OFFLINE };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const r = raw as Record<string, unknown>;
  if (typeof r.enabled === 'boolean') out.enabled = r.enabled;
  if (typeof r.allowCash === 'boolean') out.allowCash = r.allowCash;
  if (typeof r.cardLater === 'boolean') out.cardLater = r.cardLater;
  if (typeof r.moveTable === 'boolean') out.moveTable = r.moveTable;
  if (typeof r.allowOps === 'boolean') out.allowOps = r.allowOps;
  if (r.kitchenOnSync === 'AUTO' || r.kitchenOnSync === 'ASK') out.kitchenOnSync = r.kitchenOnSync;
  if (Number.isInteger(r.maxMinutes) && (r.maxMinutes as number) >= OFFLINE_MINUTES_MIN && (r.maxMinutes as number) <= OFFLINE_MINUTES_MAX) out.maxMinutes = r.maxMinutes as number;
  return out;
}
