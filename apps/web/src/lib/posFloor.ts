/**
 * POS-3: salon, masa planı, terminal profili ve ayarları (tipler ve saf
 * mantık). Masa durumu ve renk eşiği sunucudaki `pos/floor.ts` ile aynı
 * kurallardır; süre sunucu saatine göre (`serverNow` farkı) hesaplanır.
 */
import { POS_TIMER_COLORS } from '../design/tokens';

// ---- Roller ve ayarlar (sunucu `pos/settings.ts`) ----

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

export const ROLE_HINT: Record<TerminalRole, string> = {
  CASHIER: 'Sipariş alır, ödeme alır, masa ve hızlı satış yapar.',
  ORDER: 'Garson ya da el terminali: sipariş alır, hesabı ister; ödeme kasada alınır.',
  CUSTOMER_DISPLAY: 'Müşteriye dönük ekranda canlı adisyon, ödeme ve slaytlar gösterilir.',
  KDS: 'İstasyonun sipariş kartlarını ve hazırlık sürelerini gösterir.',
  KIOSK: 'Müşterinin kendi siparişi. Şubede QR ve mobil menü ayarlarından etkinleştirilir.',
  PRINT_BRIDGE: 'Yazıcı ve ÖKC köprüsü olarak çalışan cihaz (POS-6/POS-9).',
};

export const canSell = (role: TerminalRole) => role === 'CASHIER' || role === 'ORDER';
export const canTakePayment = (role: TerminalRole) => role === 'CASHIER';

export interface ColorRule {
  minutes: number;
  color: string;
}

export const POS_LANGUAGES = ['tr', 'en', 'nl', 'ru', 'uz', 'pl', 'ro', 'sr'] as const;
export type PosLanguage = typeof POS_LANGUAGES[number];

export interface PosSettingsValues {
  /** İlk dil varsayılandır. Liste tek ayar olarak miras alınır. */
  languages: PosLanguage[];
  selfServiceTable: string;
  tableSales: boolean;
  quickSales: boolean;
  deliveryShortcut: boolean;
  startPage: 'TABLES' | 'QUICK';
  afterOrder: 'PIN' | 'TABLES' | 'STAY';
  autoLockSec: number;
  askGuestCount: boolean;
  guestCountRequired: boolean;
  askCustomerName: boolean;
  multiTicket: boolean;
  closeTableOnPay: boolean;
  showOpenTickets: boolean;
  myTablesTab: boolean;
  showWaiterOnCard: boolean;
  colorRules: ColorRule[];
  layout: 'AUTO' | 'DESKTOP' | 'TABLET' | 'PHONE';
  showImages: boolean;
  orderBell: boolean;
  /** Yalnız satış terminali açıkça seçerse test köprüsünü izle. */
  marketplaceWatch: boolean;
  hideSoftKeyboard: boolean;
  waiterCalls: boolean;
  waiterCallBell: boolean;
  // ---- D1a ----
  confirmPayment: boolean;
  afterPayment: 'AUTO' | 'TABLES' | 'PIN';
  onScreenKeyboard: boolean;
  /** POS-2b → profil varsayılanı (d1c): seçenek penceresi eklemeden sonra açık kalsın. */
  keepChoiceOpen: boolean;
  /** Bütün seçenekli ürünlerde seçenekleri adet boyunca dağıt. */
  splitOptionsPerUnit: boolean;
  // POS-4 (eski sunucuda yok: varsayılan kapalı)
  noteOnTreat: boolean;
  noteOnVoid: boolean;
  noteOnWaste: boolean;
  noteOnCancel: boolean;
  noteOnDiscount: boolean;
  noteOnPriceChange: boolean;
  // POS-5 (eski sunucuda yok: varsayılanlar geçer)
  /** Kalan sıfırlanınca adisyon kendiliğinden kapanır; kapalıysa "Adisyonu kapat". */
  autoCloseOnPaid: boolean;
  /** Adisyonda hızlı ödeme düğmeleri (tek dokunuşla kalanın tamamı). */
  fastPayment: boolean;
  /** Ödeme ekranında tutar alanı: kalan tutarla dolu ya da boş. */
  defaultPaymentAmount: 'REMAINING' | 'EMPTY';
  /** Yalnız işletme katmanında. */
  mobileTips: boolean;
  breakQr: boolean;
  tipsEnabled: boolean;
  /** Bahşiş yüzdeleri (tam yüzde). */
  tipPresets: number[];
  /** Taslak kalem varken ödemeye geçilmez. */
  payRequiresSaved: boolean;
  /** Kısmi ödemede tek mali fiş (POS-9). */
  singleFiscalReceipt: boolean;
  /** Yalnız işletme katmanında: cari ve tamamı ikram adisyonlar ortalama sepete katılmaz. */
  averageExcludesAccountAndTreat: boolean;
  /** D3-13: renk zamanlayıcısı tabanı (son sipariş ya da açılış). */
  colorBase: ColorBase;
  /** C·P3-17: "uzun süre açık" adisyon eşiği (dk), 60–2880. */
  staleMinutes: number;
}
export type SettingKey = keyof PosSettingsValues;
export type SettingSource = 'default' | 'business' | 'profile' | 'terminal';

/** Sunucuya ulaşılamadığında ya da eski sunucuda (POS-1 davranışı). */
export const DEFAULT_SETTINGS: PosSettingsValues = {
  languages: [...POS_LANGUAGES],
  selfServiceTable: 'Self Servis',
  tableSales: true,
  quickSales: true,
  deliveryShortcut: true,
  startPage: 'TABLES',
  afterOrder: 'TABLES',
  autoLockSec: 300,
  askGuestCount: true,
  guestCountRequired: false,
  askCustomerName: false,
  multiTicket: false,
  closeTableOnPay: true,
  showOpenTickets: true,
  myTablesTab: true,
  showWaiterOnCard: true,
  colorRules: [
    { minutes: 60, color: POS_TIMER_COLORS.warn },
    { minutes: 120, color: POS_TIMER_COLORS.crit },
  ],
  layout: 'AUTO',
  showImages: true,
  orderBell: false,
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
  fastPayment: true,
  defaultPaymentAmount: 'REMAINING',
  mobileTips: false,
  breakQr: true,
  tipsEnabled: true,
  tipPresets: [5, 10, 15],
  payRequiresSaved: false,
  singleFiscalReceipt: true,
  colorBase: 'LAST_ORDER',
  staleMinutes: 720,
  averageExcludesAccountAndTreat: false,
};

/** Panelde ayar formu: başlık, açıklama, tür. Sıra ekrandaki sıradır. */
export const SETTING_META: { key: SettingKey; label: string; hint?: string; group: 'Akış' | 'Masa' | 'Cihaz' | 'İşlemler' | 'Ödeme' }[] = [
  { key: 'languages', label: 'Arayüz dilleri', hint: 'Etkin dilleri ve ilk açılış dilini seçin.', group: 'Akış' },
  { key: 'selfServiceTable', label: 'Self Servis masası', hint: 'Masa adını veya bölüm / masa yazın. Boşsa kısayol gizlenir.', group: 'Masa' },
  { key: 'tableSales', label: 'Masalı satış', group: 'Akış' },
  { key: 'quickSales', label: 'Hızlı (masasız) satış', group: 'Akış' },
  { key: 'deliveryShortcut', label: 'Paket servisi kasada göster', hint: 'Kısayolu gizlemek sipariş kanallarını kapatmaz. Bekleyen sipariş varsa kısayol görünür.', group: 'Akış' },
  { key: 'startPage', label: 'PIN sonrası açılış', group: 'Akış' },
  { key: 'afterOrder', label: 'Masada "Kaydet" sonrası', group: 'Akış' },
  { key: 'autoLockSec', label: 'Hareketsizlikte PIN ekranına dön', group: 'Akış' },
  { key: 'askGuestCount', label: 'Masa açılışında kişi sayısı sor', group: 'Masa' },
  { key: 'guestCountRequired', label: 'Kişi sayısı zorunlu', group: 'Masa' },
  { key: 'askCustomerName', label: 'Masa açılışında müşteri adı sor', group: 'Masa' },
  { key: 'multiTicket', label: 'Bir masada birden çok adisyon', group: 'Masa' },
  { key: 'closeTableOnPay', label: 'Ödeme bitince masa boşalsın', hint: 'Kapalıysa masa "temizlenecek" olur; temizlendi diyene kadar boş görünmez.', group: 'Masa' },
  { key: 'showOpenTickets', label: 'Açık adisyonlar listesini göster', group: 'Masa' },
  { key: 'myTablesTab', label: '"Benim masalarım" sekmesi', hint: 'Giriş yapan personelin garsonu olduğu masalar.', group: 'Masa' },
  { key: 'showWaiterOnCard', label: 'Masa kartında garson adı', group: 'Masa' },
  { key: 'colorRules', label: 'Renk zamanlayıcısı', hint: 'Masada geçen süreye göre kart rengi (son siparişten ya da açılıştan, aşağıdaki ayar). Bölüm kendi kuralını tanımlayabilir.', group: 'Masa' },
  { key: 'staleMinutes', label: 'Uzun açık adisyon uyarısı', hint: 'Bu süreden uzun açık kalan adisyon masa kartında ve açık adisyonlarda uyarıyla işaretlenir ("Uyarılı" süzgeci).', group: 'Masa' },
  { key: 'colorBase', label: 'Renk zamanlayıcısı neye göre saysın', hint: 'Son siparişten: masa yeni sipariş verince renk sıfırlanır. Hesap istenen masada renk nötr kalır.', group: 'Masa' },
  { key: 'layout', label: 'Ekran yerleşimi', group: 'Cihaz' },
  { key: 'showImages', label: 'Ürün görseli göster', hint: 'Satış ekranında ürün kartlarındaki fotoğrafları gösterir.', group: 'Cihaz' },
  { key: 'marketplaceWatch', label: 'Yemek platformu siparişlerini otomatik eşitle', group: 'Cihaz',
    hint: 'Bu terminalde satış ekranı açık ve görünürken test köprüsü üzerinden siparişler alınır. Kanalda otomatik kabul açıksa gelen siparişler otomatik kabul edilir.' },
  { key: 'orderBell', label: 'Yeni siparişte zil', hint: 'Mutfak ve paket siparişleriyle (POS-6/7) çalışır.', group: 'Cihaz' },
  { key: 'hideSoftKeyboard', label: 'Ekran klavyesini gizle', hint: 'Barkod okuyuculu kasalarda sistem klavyesi açılmaz.', group: 'Cihaz' },
  { key: 'waiterCalls', label: 'Garson çağrısı bildirimi alır', hint: 'QR menüyle (POS-7) çalışır.', group: 'Cihaz' },
  { key: 'waiterCallBell', label: 'Garson çağrısında zil', hint: 'QR menüyle (POS-7) çalışır.', group: 'Cihaz' },
  // D1a
  { key: 'afterPayment', label: 'Ödeme bitince', hint: '"Ödeme alındı" ekranından sonra açılacak ekran.', group: 'Akış' },
  { key: 'onScreenKeyboard', label: 'Uygulamanın ekran klavyesi', hint: 'Kasada arama, müşteri, tutar ve not alanlarında uygulama klavyesini kullanır. Kapalıyken dokunmatik PC’de not klavyesi gerektiğinde açılır. Telefon ve tablette notlar cihaz klavyesiyle başlar.', group: 'Cihaz' },
  { key: 'keepChoiceOpen', label: 'Seçenek penceresi eklemeden sonra açık kalsın', hint: 'Bar gibi aynı üründen art arda çeşit girilen terminallerde açın. Kasiyer pencerede değiştirirse o terminalde onun tercihi geçer.', group: 'Akış' },
  { key: 'splitOptionsPerUnit', label: 'Seçenekleri adet boyunca dağıt (bütün ürünlerde)', hint: 'Birden çok adet eklenirken her adedin seçimi ayrı sorulur. Kapalıyken ürünün kendi ayarı geçer.', group: 'Akış' },
  { key: 'noteOnTreat', label: 'İkramda açıklama zorunlu', hint: 'Sebep seçimi her zaman sorulur; bu ayar ek olarak açıklama ister.', group: 'İşlemler' },
  { key: 'noteOnVoid', label: 'İptalde açıklama zorunlu', group: 'İşlemler' },
  { key: 'noteOnWaste', label: 'Zayide açıklama zorunlu', group: 'İşlemler' },
  { key: 'noteOnCancel', label: 'Adisyon iptalinde açıklama zorunlu', group: 'İşlemler' },
  { key: 'noteOnDiscount', label: 'İndirimde açıklama zorunlu', group: 'İşlemler' },
  { key: 'noteOnPriceChange', label: 'Fiyat değiştirmede açıklama zorunlu', group: 'İşlemler' },
  // POS-5: ödeme
  { key: 'autoCloseOnPaid', label: 'Ödeme tamamlanınca adisyonu kapat', hint: 'Kapalıysa kalan sıfırlansa da adisyon açık kalır; "Adisyonu kapat" ile kapanır. Kapanış her durumda tutar eşitliği ister.', group: 'Ödeme' },
  { key: 'confirmPayment', label: 'Ödemeden önce onay sor', hint: 'Ödeme düğmesinden sonra "Emin misiniz?" sorulur.', group: 'Ödeme' },
  { key: 'fastPayment', label: 'Hızlı ödeme düğmeleri', hint: 'Adisyonda hızlı ödeme işaretli yöntemlerle tek dokunuşla kalanın tamamı alınır.', group: 'Ödeme' },
  { key: 'defaultPaymentAmount', label: 'Ödeme tutarının başlangıcı', hint: 'Ödeme ekranında tutar alanı kalanla dolu mu gelsin, boş mu.', group: 'Ödeme' },
  { key: 'breakQr', label: 'Satış terminalinde mola QR kodu', hint: 'PIN ve mesai ekranında mola kodu gösterilir. Personel uygulamasındaki mola hakkı değişmez.', group: 'Cihaz' },
  { key: 'mobileTips', label: 'Mobil menüde bahşiş öner', hint: 'Masada fiyatı görünen sepette hızlı yüzdeleri gösterir. Ödeme kasada yapılır.', group: 'Ödeme' },
  { key: 'tipsEnabled', label: 'Bahşiş alınır', hint: 'Yalnız "Bahşiş alınabilir" işaretli yöntemlerde. Bahşiş adisyon toplamına ve ciroya girmez.', group: 'Ödeme' },
  { key: 'tipPresets', label: 'Bahşiş yüzdeleri', hint: 'Ödeme ekranındaki hızlı bahşiş düğmeleri (en çok 5, 1–100).', group: 'Ödeme' },
  { key: 'payRequiresSaved', label: 'Ödemeye geçmeden önce kalemler kaydedilmiş olmalı', hint: 'Kapalıysa ödemede taslak kalemler kendiliğinden kayda geçer.', group: 'Ödeme' },
  { key: 'averageExcludesAccountAndTreat', label: 'Cari ödemeler ve ikramlar ortalamaya katılmasın', hint: 'Anasayfadaki ortalama sepet hesabında cari hesaba yazılan ve tamamı ikram edilen adisyonlar sayılmaz. Ciro ve adisyon sayısı değişmez.', group: 'Ödeme' },
  { key: 'singleFiscalReceipt', label: 'Kısmi ödemede tek mali fiş', hint: 'Mali fiş (ÖKC) bağlantısıyla (POS-9) çalışır; ayar şimdiden kaydedilir.', group: 'Ödeme' },
];

/** POS-5: ödeme tutarı başlangıcı. */
export const DEFAULT_PAYMENT_AMOUNT_LABEL = { REMAINING: 'Kalan tutar', EMPTY: 'Boş' } as const;
/** D3-13: renk zamanlayıcısı tabanı (Kardo son siparişten sayar, K kod/A:145). */
export const COLOR_BASES = ['LAST_ORDER', 'OPENED'] as const;
export type ColorBase = (typeof COLOR_BASES)[number];
export const COLOR_BASE_LABEL: Record<ColorBase, string> = { LAST_ORDER: 'Son siparişten', OPENED: 'Masa açılışından' };

// Yazdırma tercihleri işletmenin yazdırma sayfasında yönetilir.
export const PRINT_LINKS = [
  { key: 'orderBellNumber', label: 'Sipariş zil numarası tanımla', hint: 'Numara sorulması için zil numarasını Elle olarak seçin.', group: 'Akış' },
  { key: 'billPrintColor', label: 'Hesap yazdırılınca masa rengi', hint: 'Hesap fişi basılınca masa 5 dakika gri görünür.', group: 'Masa' },
];

export const START_PAGE_LABEL = { TABLES: 'Masa planı', QUICK: 'Hızlı satış' } as const;
export const AFTER_ORDER_LABEL = { PIN: 'PIN ekranı', TABLES: 'Masa planı', STAY: 'Adisyonda kal' } as const;
export const AFTER_PAYMENT_LABEL = { AUTO: 'Masadan geldiyse masa planı, değilse yeni satış', TABLES: 'Masa planı', PIN: 'PIN ekranı' } as const;
export const LAYOUT_LABEL = { AUTO: 'Ekrana göre', DESKTOP: 'Bilgisayar', TABLET: 'Tablet', PHONE: 'Telefon' } as const;
/** Kardo'nun 10–180 sn seçenekleri ve POS-1'in 5 dk'sı; 0 = kapalı. */
export const AUTO_LOCK_CHOICES = [0, 10, 20, 30, 60, 90, 120, 180, 300, 600, 900] as const;

export function autoLockText(sec: number): string {
  if (!sec) return 'Kapalı';
  if (sec < 60) return `${sec} sn`;
  return sec % 60 ? `${Math.floor(sec / 60)} dk ${sec % 60} sn` : `${sec / 60} dk`;
}

/** GET /pos/terminal/settings (ve /pos/terminal yanıtındaki `settings`). */
export interface TerminalSettings {
  role: TerminalRole;
  roleLabel: string;
  profile: { id: string; name: string } | null;
  bridge: { id: string; name: string } | null;
  settings: PosSettingsValues;
  source: Record<SettingKey, SettingSource>;
  version: string;
  /** Giriş yapan personelin ek yetkileri (yalnız `/pos/terminal/settings`). */
  can?: { assistant?: boolean; takeover: boolean; stockOut: boolean; assignWaiter: boolean; /** D1-3: panelde terminal ayarları (POS_MANAGE). */ manage?: boolean };
  /** POS-10a/10b: işletmenin çevrimdışı satış ayarı (eski sunucuda yok). */
  offline?: OfflineSettings;
}

/** POS-10a/10b: işletmenin çevrimdışı satış ayarı (`PUT /pos/settings { offline }`). */
export interface OfflineSettings {
  enabled: boolean;
  maxMinutes: number;
  allowCash: boolean;
  /** POS-10b: kesikken kart "sonra eşle". */
  cardLater?: boolean;
  /** POS-10b: bağlantı gelince mutfağa gönderme. */
  kitchenOnSync?: 'AUTO' | 'ASK';
}

/** GET /pos/settings?businessId (panel). */
export interface PosSettingsAdmin {
  business: { id: string; name: string };
  settings: Partial<PosSettingsValues>;
  effective: PosSettingsValues;
  defaults: PosSettingsValues;
  keys: SettingKey[];
  updatedByName: string | null;
  updatedAt: string | null;
  roles: { key: TerminalRole; label: string }[];
  profiles: TerminalProfileAdmin[];
  /** POS-10a/10b: çevrimdışı satış ayarı ve varsayılanı (eski sunucuda yok). */
  offline?: OfflineSettings;
  offlineDefaults?: OfflineSettings;
}

export interface TerminalProfileAdmin {
  id: string;
  name: string;
  role: TerminalRole;
  settings: Partial<PosSettingsValues>;
  effective: PosSettingsValues;
  archived: boolean;
  terminalCount: number;
  updatedByName: string | null;
}

// ---- Salon (panel) ----

export const FIXTURE_KINDS = ['UMBRELLA', 'CASHIER', 'DOOR_OPEN', 'POOL', 'EXTINGUISHER', 'DOOR_CLOSED', 'PALLET', 'DIVIDER_H', 'DIVIDER_V', 'WC', 'BAR', 'KITCHEN', 'PLANT', 'STAIRS', 'WINDOW', 'LABEL'] as const;
export type FixtureKind = (typeof FIXTURE_KINDS)[number];
export const FIXTURE_LABEL: Record<FixtureKind, string> = {
  UMBRELLA: 'Şemsiye',
  CASHIER: 'Kasa',
  DOOR_OPEN: 'Kapı (açık)',
  POOL: 'Havuz',
  EXTINGUISHER: 'Yangın söndürücü',
  DOOR_CLOSED: 'Kapı (kapalı)',
  PALLET: 'Palet',
  DIVIDER_H: 'Bölücü (yatay)',
  DIVIDER_V: 'Bölücü (dikey)',
  WC: 'Tuvalet',
  BAR: 'Bar',
  KITCHEN: 'Mutfak',
  PLANT: 'Bitki',
  STAIRS: 'Merdiven',
  WINDOW: 'Pencere',
  LABEL: 'Yazı',
};
/** Kardo'daki ızgara seçenekleri (satır × sütun); bizde 3–30 arası serbest. */
export const GRID_PRESETS: { rows: number; cols: number }[] = [
  { rows: 5, cols: 8 },
  { rows: 5, cols: 10 },
  { rows: 8, cols: 10 },
  { rows: 10, cols: 10 },
  { rows: 8, cols: 13 },
  { rows: 13, cols: 21 },
];
export const GRID_MIN = 3;
export const GRID_MAX = 30;

export interface LayoutTable {
  id?: string;
  name: string;
  shape: 'RECT' | 'ROUND';
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: 0 | 90 | 180 | 270;
  seats: number;
}
export interface LayoutFixture {
  id: string;
  kind: FixtureKind;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: 0 | 90 | 180 | 270;
  label?: string;
  /** D3-2: görünüm; yoksa dikdörtgen. */
  shape?: 'RECT' | 'ROUND';
}

/** GET /pos/floor-plan?branchId (panel). */
export interface FloorPlanAdmin {
  branch: { id: string; name: string; businessId: string };
  defaultColorRules: ColorRule[];
  /** D3-13: işletmenin renk tabanı (bölüm seçmediyse geçer). */
  defaultColorBase?: ColorBase;
  areas: AreaAdmin[];
}
export interface AreaAdmin {
  id: string;
  name: string;
  sortOrder: number;
  gridCols: number;
  gridRows: number;
  showPlan: boolean;
  /** null: işletmenin kuralları geçer. */
  colorRules: ColorRule[] | null;
  /** D3-13: null/yok: işletme ayarı geçer. */
  colorBase?: ColorBase | null;
  fixtures: LayoutFixture[];
  layoutVersion: number;
  archived: boolean;
  updatedByName: string | null;
  updatedAt: string;
  tables: (Required<Omit<LayoutTable, 'id'>> & { id: string; openTickets: number; dirty?: boolean })[];
  /** D3-1: `archivedTables=true` ile istenince bölümün arşivli masaları. */
  archivedTables?: { id: string; name: string; seats: number; archivedAt: string | null }[];
}

/** Döndürülmüş öğenin ızgarada kapladığı alan. */
export function footprint(t: { x: number; y: number; w: number; h: number; rotation: number }) {
  const turned = t.rotation === 90 || t.rotation === 270;
  return { x: t.x, y: t.y, w: turned ? t.h : t.w, h: turned ? t.w : t.h };
}
type Box = ReturnType<typeof footprint>;
export const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Sunucudaki yerleşim denetiminin aynısı: hata metni ya da null. */
export function layoutProblem(grid: { cols: number; rows: number }, tables: { name: string; x: number; y: number; w: number; h: number; rotation: number }[], fixtures: { x: number; y: number; w: number; h: number; rotation: number }[] = []): string | null {
  const names = new Set<string>();
  const boxes: { name: string; f: Box }[] = [];
  for (const t of tables) {
    const key = t.name.trim().toLocaleLowerCase('tr');
    if (!key) return 'Masa adı boş olamaz.';
    if (names.has(key)) return `"${t.name}" adı iki masada kullanılmış.`;
    names.add(key);
    const f = footprint(t);
    if (f.x < 0 || f.y < 0 || f.x + f.w > grid.cols || f.y + f.h > grid.rows) return `"${t.name}" ızgaranın dışına taşıyor.`;
    const hit = boxes.find((b) => overlaps(b.f, f));
    if (hit) return `"${t.name}" ile "${hit.name}" üst üste geliyor.`;
    boxes.push({ name: t.name, f });
  }
  for (const x of fixtures) {
    const f = footprint(x);
    if (f.x < 0 || f.y < 0 || f.x + f.w > grid.cols || f.y + f.h > grid.rows) return 'Bir aksesuar ızgaranın dışına taşıyor.';
  }
  return null;
}

/** Aksesuar adı (yazı aksesuarında yazının kendisi). */
export const fixtureName = (f: { kind: FixtureKind; label?: string }) => f.label?.trim() || FIXTURE_LABEL[f.kind];

/** Sunucudaki aksesuar–masa çakışma denetiminin aynısı (C·P3-04): metin ya da null. */
export function fixtureClash(tables: { name: string; x: number; y: number; w: number; h: number; rotation: number }[], fixtures: LayoutFixture[]): string | null {
  for (const x of fixtures) {
    const f = footprint(x);
    const hit = tables.find((t) => overlaps(footprint(t), f));
    if (hit) return `"${fixtureName(x)}" aksesuarı "${hit.name}" masasının üstüne biniyor.`;
  }
  return null;
}

/** Izgarada w×h boş yer (soldan sağa, yukarıdan aşağı). */
export function freeSpot(grid: { cols: number; rows: number }, taken: Box[], w = 1, h = 1): Box | null {
  for (let y = 0; y + h <= grid.rows; y++) for (let x = 0; x + w <= grid.cols; x++) if (!taken.some((t) => overlaps(t, { x, y, w, h }))) return { x, y, w, h };
  return null;
}

// ---- Salon (terminal) ----

export const TABLE_STATES = ['EMPTY', 'DIRTY', 'WAITING', 'OPEN', 'BILL', 'PAYING'] as const;
export type TableState = (typeof TABLE_STATES)[number];
export const TABLE_STATE_LABEL: Record<TableState, string> = {
  EMPTY: 'Boş',
  DIRTY: 'Temizlenecek',
  WAITING: 'Sipariş bekliyor',
  OPEN: 'Açık',
  BILL: 'Hesap istendi',
  PAYING: 'Ödeme alınıyor',
};

export interface TicketLock {
  membershipId: string;
  name: string | null;
  terminalId: string | null;
  terminalName: string | null;
  since: string | null;
  expiresAt: string;
}

/** GET /pos/floor: masadaki açık adisyonun özeti. */
export interface FloorTicket {
  id: string;
  number: number;
  version: number;
  tableId: string | null;
  total: number;
  itemCount: number;
  guestCount: number | null;
  customerName: string | null;
  customerLabel: string | null;
  waiterMembershipId: string | null;
  waiterName: string | null;
  openedAt: string;
  openedByName: string;
  lastOrderAt: string | null;
  billPrintedAt?: string | null;
  billRequestedAt: string | null;
  payingAt: string | null;
  lock: TicketLock | null;
  /** POS-10a: çevrimdışı açılmış (sunucuya henüz ulaşmamış) adisyonun geçici numarası (`number` 0). */
  tempNumber?: number;
}

export interface FloorTable {
  id: string;
  name: string;
  shape: 'RECT' | 'ROUND';
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  seats: number;
  dirtyAt: string | null;
  state: TableState;
  minutesOpen: number | null;
  tickets: FloorTicket[];
}

export interface FloorArea {
  id: string;
  name: string;
  gridCols: number;
  gridRows: number;
  showPlan: boolean;
  colorRules: ColorRule[];
  /** D3-13: renk tabanı (bölüm ya da işletme); eski sunucuda yok: açılıştan. */
  colorBase?: ColorBase;
  fixtures: LayoutFixture[];
  tables: FloorTable[];
}

export interface FloorView {
  serverNow: string;
  settingsVersion: string;
  areas: FloorArea[];
  quickTickets: FloorTicket[];
}

const RANK: Record<TableState, number> = { EMPTY: 0, DIRTY: 1, WAITING: 2, OPEN: 3, BILL: 4, PAYING: 5 };

export function ticketState(t: { itemCount: number; billRequestedAt: string | null; payingAt: string | null }): TableState {
  if (t.payingAt) return 'PAYING';
  if (t.billRequestedAt) return 'BILL';
  return t.itemCount > 0 ? 'OPEN' : 'WAITING';
}

export function tableState(tickets: { itemCount: number; billRequestedAt: string | null; payingAt: string | null }[], dirtyAt: string | null): TableState {
  if (!tickets.length) return dirtyAt ? 'DIRTY' : 'EMPTY';
  return tickets.map(ticketState).reduce<TableState>((a, b) => (RANK[b] > RANK[a] ? b : a), 'WAITING');
}

/** Açık kalma süresine göre renk: eşiği geçilen son kural (yoksa null). */
export function colorFor(minutesOpen: number | null, rules: readonly ColorRule[]): string | null {
  if (minutesOpen === null) return null;
  let hit: ColorRule | null = null;
  for (const r of rules) if (minutesOpen >= r.minutes && (!hit || r.minutes >= hit.minutes)) hit = r;
  return hit?.color ?? null;
}

/**
 * D3-13: renk zamanlayıcısının saydığı süre. LAST_ORDER: son siparişten
 * (sipariş yoksa açılıştan), OPENED: en eski adisyonun açılışından.
 * Ödeme sırasında, hesap isteği karşılanana kadar ve fiş basımından
 * sonraki beş dakika boyunca zamanlayıcı nötrdür (null).
 */
export function timerMinutes(tickets: Pick<FloorTicket, 'openedAt' | 'lastOrderAt' | 'billRequestedAt' | 'billPrintedAt' | 'payingAt' | 'itemCount'>[], base: ColorBase | undefined, now: number): number | null {
  if (!tickets.length) return null;
  for (const t of tickets) {
    if (t.payingAt) return null;
    // POS-6 fiş basarken hesap isteğini de kaydeder. Yeni isteği eski fiş karşılamaz.
    const printed = t.billPrintedAt ? Date.parse(t.billPrintedAt) : null;
    if (printed !== null && now - printed < 5 * 60_000) return null;
    if (t.billRequestedAt && (printed === null || Date.parse(t.billRequestedAt) > printed)) return null;
  }
  if (base !== 'LAST_ORDER') return openMinutes(tickets, now);
  // İkinci, boş bir adisyon açmak sipariş sayılmaz.
  const last = tickets.flatMap(t => t.lastOrderAt ? [Date.parse(t.lastOrderAt)] : []);
  return last.length ? Math.max(0, Math.floor((now - Math.max(...last)) / 60_000)) : openMinutes(tickets, now);
}

/** Sunucu saatine göre şimdi (terminal saati kaysa da süre doğru kalır). */
export const serverClock = (serverNow: string, receivedAt: number) => {
  const offset = new Date(serverNow).getTime() - receivedAt;
  return (local = Date.now()) => local + offset;
};

export function minutesSince(iso: string | null | undefined, now: number): number | null {
  if (!iso) return null;
  return Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
}

export function openMinutes(tickets: { openedAt: string }[], now: number): number | null {
  if (!tickets.length) return null;
  return minutesSince(tickets.reduce((a, t) => (t.openedAt < a ? t.openedAt : a), tickets[0].openedAt), now);
}

/** "45 dk", "2 sa 5 dk". */
export function durationText(min: number | null): string {
  if (min === null) return '';
  if (min < 60) return `${min} dk`;
  return min % 60 ? `${Math.floor(min / 60)} sa ${min % 60} dk` : `${min / 60} sa`;
}

/** Etkin kira mı (süresi sunucu saatine göre dolmamış). */
export const lockActive = (lock: TicketLock | null | undefined, now: number) => !!lock && new Date(lock.expiresAt).getTime() > now;

/** Kira bu kişinin mi (personel bazlı). */
export const lockedByOther = (lock: TicketLock | null | undefined, membershipId: string, now: number) => lockActive(lock, now) && lock!.membershipId !== membershipId;

/** Masa planında "Benim masalarım": garsonu ben olduğum açık adisyonu olan masalar. */
export const isMine = (t: FloorTable, membershipId: string) => t.tickets.some((x) => x.waiterMembershipId === membershipId);

/** Masa kartı ve listede aramak için: "5", "bahçe 3" gibi. */
export function matchTable(t: { name: string }, area: { name: string }, q: string): boolean {
  const n = (s: string) => s.toLocaleLowerCase('tr').replace(/\s+/g, ' ').trim();
  const query = n(q);
  if (!query) return true;
  const name = n(t.name);
  const all = `${n(area.name)} ${name}`;
  // Her kelime eşleşmeli; sayı masa numarasıyla tam eşleşir ("3" Masa 13'ü bulmaz).
  return query.split(' ').every((w) => (/^\d+$/.test(w) ? name.replace(/\D/g, '') === w || name === w : all.includes(w)));
}

/** Uzun süre açık adisyon eşiği (dk): Kardo'da 19 saatlik adisyon uyarısız kalıyordu. */
export const STALE_MINUTES = 12 * 60;

export type TicketWarning = 'STALE' | 'NEGATIVE' | 'ZERO';
export const TICKET_WARNING_LABEL: Record<TicketWarning, string> = {
  STALE: '12 saatten uzun açık',
  NEGATIVE: 'Toplam eksi',
  ZERO: 'Kalemli ama toplam sıfır',
};

/** C·P3-17: eşik seçenekleri (dk) ve etiket. */
export const STALE_CHOICES = [120, 240, 360, 480, 720, 960, 1440, 2880] as const;
export const staleText = (min: number) => (min % 60 ? durationText(min) : `${min / 60} saat`);
/** Uyarı metni; uzun açık eşiği ayardan. */
export const warningText = (w: TicketWarning, staleMin: number = STALE_MINUTES) => (w !== 'STALE' ? TICKET_WARNING_LABEL[w] : staleMin % 60 ? `${durationText(staleMin)} üstü açık` : `${staleMin / 60} saatten uzun açık`);

/** Adisyon anomalisi: çok uzun açık (eşik ayardan), eksi toplam, kalemli ama sıfır toplam. */
export function ticketWarnings(t: { openedAt: string; total: number; itemCount: number }, now: number, staleMin: number = STALE_MINUTES): TicketWarning[] {
  const out: TicketWarning[] = [];
  if ((minutesSince(t.openedAt, now) ?? 0) >= staleMin) out.push('STALE');
  if (t.total < 0) out.push('NEGATIVE');
  else if (t.total === 0 && t.itemCount > 0) out.push('ZERO');
  return out;
}

export const TABLE_SORTS = ['DEFAULT', 'STATE', 'LAST_ORDER', 'OPEN_LONGEST', 'TOTAL'] as const;
export type TableSort = (typeof TABLE_SORTS)[number];
export const TABLE_SORT_LABEL: Record<TableSort, string> = {
  DEFAULT: 'Yerleşim sırası',
  STATE: 'Durum (dolu önce)',
  LAST_ORDER: 'Son sipariş',
  OPEN_LONGEST: 'En uzun açık',
  TOTAL: 'Tutar',
};
export const TABLE_FILTERS = ['ALL', 'OPEN', 'EMPTY', 'BILL', 'ALERT'] as const;
export type TableFilter = (typeof TABLE_FILTERS)[number];
export const TABLE_FILTER_LABEL: Record<TableFilter, string> = { ALL: 'Tümü', OPEN: 'Dolu', EMPTY: 'Boş', BILL: 'Hesap istendi', ALERT: 'Uyarılı' };

const STATE_ORDER: Record<TableState, number> = { PAYING: 0, BILL: 1, OPEN: 2, WAITING: 3, DIRTY: 4, EMPTY: 5 };

/** Liste görünümü süzgeci ve sıralaması (kararlı: eşitlikte yerleşim sırası). */
export function sortTables<T extends { t: FloorTable }>(rows: T[], sort: TableSort, filter: TableFilter, now: number, staleMin: number = STALE_MINUTES): T[] {
  const st = (r: T) => tableState(r.t.tickets, r.t.dirtyAt);
  const kept = rows.filter((r) => {
    const s = st(r);
    if (filter === 'OPEN') return r.t.tickets.length > 0;
    if (filter === 'EMPTY') return s === 'EMPTY' || s === 'DIRTY';
    if (filter === 'BILL') return s === 'BILL' || s === 'PAYING';
    if (filter === 'ALERT') return r.t.tickets.some((x) => ticketWarnings(x, now, staleMin).length > 0);
    return true;
  });
  if (sort === 'DEFAULT') return kept;
  const key = (r: T): number => {
    const ts = r.t.tickets;
    if (sort === 'STATE') return STATE_ORDER[st(r)];
    if (sort === 'TOTAL') return -ts.reduce((a, x) => a + x.total, 0);
    if (sort === 'OPEN_LONGEST') return ts.length ? Math.min(...ts.map((x) => new Date(x.openedAt).getTime())) : Number.MAX_SAFE_INTEGER;
    const last = ts.map((x) => x.lastOrderAt ?? x.openedAt).sort().pop();
    return last ? -new Date(last).getTime() : Number.MAX_SAFE_INTEGER;
  };
  return kept.map((r, i) => ({ r, i, k: key(r) })).sort((a, b) => a.k - b.k || a.i - b.i).map((x) => x.r);
}

/** Masa planı ve adisyon için kısa masa adı: "Bahçe · Masa 3". */
export const tableLabel = (tableName: string | null | undefined, areaName: string | null | undefined) => (tableName ? (areaName ? `${areaName} · ${tableName}` : tableName) : null);

/** İşaretin günü ve saati terminalin ya da paneli açan cihazın değil, şubenin saat dilimindedir. */
export function stockOutWhen(iso: string, timeZone: string, now = Date.now(), short = false): string {
  const date = new Date(iso);
  const time = date.toLocaleTimeString('tr-TR', { timeZone, hour: '2-digit', minute: '2-digit' });
  const day = (d: Date) => d.toLocaleDateString('tr-TR', { timeZone });
  if (day(date) === day(new Date(now))) return `${short ? 'bugün' : 'Bugün'} ${time}`;
  return `${date.toLocaleDateString('tr-TR', { timeZone, day: 'numeric', month: short ? 'short' : 'long' })} ${time}`;
}
