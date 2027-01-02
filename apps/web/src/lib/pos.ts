import type { MenuField, MenuTag } from './itemInfo';
import { numberFormat, tx } from '../i18n';
/**
 * Satış ekranı (POS-1) yanıt tipleri ve yardımcıları. Tutarlar kuruş, KDV
 * dahil; KDV oranı on binde (1000 = %10). API: apps/api/src/pos/.
 */

export type PaymentKind = 'CASH' | 'CARD' | 'MEAL_CARD' | 'ONLINE' | 'OTHER' | 'MOBILE' | 'ACCOUNT' | 'LOYALTY' | 'UNPAID' | 'STAFF_POINTS';

export const PAYMENT_KIND_LABEL: Record<PaymentKind, string> = {
  CASH: tx('Nakit'),
  CARD: tx('Kredi/banka kartı'),
  MEAL_CARD: tx('Yemek kartı'),
  ONLINE: tx('Online / paket platformu'),
  OTHER: tx('Diğer'),
  // ---- POS-5 ----
  MOBILE: tx('Mobil ödeme'),
  ACCOUNT: tx('Cari hesap'),
  LOYALTY: tx('Sadakat puanı'),
  UNPAID: tx('Ödenmez'),
  STAFF_POINTS: tx('Personel puanı'),
};

// ---- POS-1b: ödeme yöntemi bayrakları ----

/** POS cihazına gönderim türü; NONE: seçim yok. */
export type TerminalType = 'NONE' | 'CASH' | 'CARD' | 'MOBILE' | 'MEAL_CARD_APP' | 'BANK_QR';

export interface PaymentMethodFlags {
  askConfirm?: boolean;
  noteMode?: 'NONE' | 'OPTIONAL' | 'REQUIRED';
  notePresets?: string[];
  terminalType: TerminalType;
  /** POS/fiş çıktısı alınsın (davranış POS-5/6/9). */
  printReceipt: boolean;
  /** Ödemeden sonra para çekmecesi açılsın (davranış POS-5/6/9). */
  openDrawer: boolean;
  /** Nakitte "alınan tutar / para üstü" adımı gösterilsin. */
  showChangeCalculator: boolean;
  /** Entegrasyon (POS cihazı) yanıtı olmadan da adisyon kapatılabilsin. */
  allowCloseWithoutIntegration: boolean;
  /** D1-10: adisyon panelinde tek dokunuşla tam ödeme (eski pakette yok). */
  fastPayment?: boolean;
  /** D1-10: satış ekranında kısayol tuşu (F1–F12) ya da boş. */
  shortcut?: string | null;
}

export const TERMINAL_TYPES: readonly TerminalType[] = ['NONE', 'CASH', 'CARD', 'MOBILE', 'MEAL_CARD_APP', 'BANK_QR'];

/** POS ödeme tipi seçenekleri: ad ve kısa açıklama. */
export const TERMINAL_TYPE_INFO: Record<TerminalType, { label: string; hint: string }> = {
  NONE: { label: tx('Seçim yok'), hint: tx('POS cihazına bir şey gönderilmez; ödeme yalnız kayda geçer.') },
  CASH: { label: tx('Nakit'), hint: tx('Ödeme cihaza nakit olarak bildirilir.') },
  CARD: { label: tx('Kredi kartı'), hint: tx('Tutar cihaza gönderilir; kart cihazda çekilir.') },
  MOBILE: { label: tx('Mobil'), hint: tx('QR ya da cüzdanla ödeme (temassız mobil ödeme).') },
  MEAL_CARD_APP: { label: tx('Yemek kartı uygulaması'), hint: tx('Cihazdaki yemek kartı uygulamasına (Multinet, Sodexo vb.) gönderilir.') },
  BANK_QR: { label: tx('Banka QR'), hint: tx('Ekranda QR gösterilir; müşteri banka uygulamasıyla öder (60 sn içinde onay gelmezse başarısız).') },
};

/** Nakit ödemede para üstü adımı: yalnız nakit yöntemde ve bayrak kapalı değilse. */
export const usesChangeCalculator = (m: { kind: PaymentKind; showChangeCalculator?: boolean }) => m.kind === 'CASH' && m.showChangeCalculator !== false;

/** Satış birimi: adet ya da tartılı (kg, en çok 3 ondalık). */
export type SaleUnit = 'PIECE' | 'KG' | 'LODGING';

// ---- Panel: terminaller ----

export type TerminalStatus = 'PAIRED' | 'PAIRING' | 'NOT_PAIRED' | 'REVOKED';

export interface PosTerminal {
  queue?: {pending:number; payments:number; reportedAt:string; oldestAt:string|null} | null;
  id: string;
  name: string;
  branchId: string;
  branchName: string;
  businessId: string;
  businessName: string;
  status: TerminalStatus;
  tokenPrefix: string | null;
  pairingExpiresAt: string | null;
  pairedAt: string | null;
  lastSeenAt: string | null;
  lastStaffName: string | null;
  createdAt: string;
  // ---- POS-3 ----
  profileId?: string | null;
  profileName?: string | null;
  /** Profilden gelen rol (profilsiz: CASHIER). */
  role?: import('./posFloor').TerminalRole;
  /** Yalnız bu terminalde değiştirilen ayarlar. */
  settings?: Partial<import('./posFloor').PosSettingsValues>;
  bridgeTerminalId?: string | null;
  bridgeTerminalName?: string | null;
  /** Bağlı gelir merkezi; alan yoksa sunucu eskidir. */
  revenueCenterId?: string | null;
  summary?: {
    timezone: string; cutoff: number; kiosk: boolean; published: boolean;
    defaultPrinter: string | null; terminalPrinter: string | null; printBridge: string | null; paymentDrawer: boolean;
  };
}

/** POST /pos/terminals ve POST /pos/terminals/:id/pairing-code. */
export interface PosPairingResponse {
  terminal: PosTerminal;
  pairingCode: string; // "ABCD-EFGH"
  pairingExpiresAt: string;
}

/** POST /pos/terminals/pair-here: bu tarayıcı terminal olur. */
export interface PosPairHereResponse {
  terminal: PosTerminal;
  deviceToken: string;
}

// ---- Panel: personel PIN'leri ----

export interface PosStaffRow {
  canManage?: boolean;
  membershipId: string;
  name: string;
  initials: string;
  qrOnly?: boolean;
  hasPin: boolean;
  locked: boolean;
  lockedUntil: string | null;
  setByName: string | null;
  pinSetAt: string | null;
  lastUsedAt: string | null;
}

export interface MyPinStatus {
  qrOnly?: boolean;
  hasPin: boolean;
  pinSetAt: string | null;
  lastUsedAt: string | null;
  locked: boolean;
}

// ---- Panel: katalog ----

export interface MenuCategory {
  printLabel?: boolean | null;
  stationNames?: string[];
  printerIds?: string[];
  id: string;
  name: string;
  color: string | null;
  sortOrder: number;
  productCategoryId: string | null;
  archived: boolean;
  itemCount: number;
  // ---- POS-1b ----
  /** Üst kategori (tek alt seviye); null: kök. */
  parentId: string | null;
  /** false: satış ekranında listelenmez (ürünleri arama ve barkodla satılır). */
  showOnPos: boolean;
  /** Dil → ad (yalnız dolu diller; Türkçe asıl `name`). */
  nameI18n: Record<string, string>;
  // ---- D1b ----
  /** MAIN (ana ürünler), EXTRA (ekstralar), EXCLUDED (ciro dışı: satışı ciroya girmez). */
  kind?: CategoryKind;
  /** Kategori görseli (API göreli yol). */
  imageUrl?: string | null;
  // ---- menu2 (A1) ----
  /** Tam yol "Ana › Alt › Alt2" ve seviye (kök = 1). */
  path?: string;
  depth?: number;
  /** QR menüde / kioskta göster (vars. true). */
  showOnQr?: boolean;
  showOnKiosk?: boolean;
  /** Üye uygulamasında göster; null: QR menüdeki geçer. Eski yanıtta yok. */
  showOnApp?: boolean | null;
  /** Varsayılan servis sırası (marş) 1–9; null: yok (üst kategoriden miras). */
  courseNo?: number | null;
  /** M10: QR menüde ve kioskta yalnız bu saatler arasında görünür ("SS:DD"). */
  visibleFrom?: string | null;
  visibleTo?: string | null;
}

/** D1b: kategori tipi. */
export type CategoryKind = 'MAIN' | 'EXTRA' | 'EXCLUDED';

/** Bekleyen ileri tarihli fiyat (uygulanmamış, iptal edilmemiş). */
export interface ScheduledPrice {
  id: string;
  /** null: varsayılan (işletme) fiyatı. */
  branchId: string | null;
  price: number;
  effectiveFrom: string;
  reason: string | null;
  createdByName: string | null;
}

/** GET /pos/menu/items/:id/price-history → { changes } */
export interface PriceChange {
  id: string;
  branchId: string | null;
  branchName: string | null;
  oldPrice: number | null;
  newPrice: number | null;
  reason: string | null;
  changedByName: string | null;
  changedAt: string;
}

/** PUT /pos/menu/items/bulk yanıtı. */
export interface BulkPriceResult {
  updated: number;
  scheduled: number;
  unchanged: number;
  /** Fiyat versiyonu açıkken taslağa yazılan fiyat sayısı. */
  drafted?: number;
  priceDraft?: boolean;
}

/** Fiyatı değişecek ürünün son günlerdeki net zammı; `branchId` doluysa şubenin kendi fiyatı artmıştır. */
export interface RecentIncrease {
  itemId: string;
  name: string;
  branchId: string | null;
  oldPrice: number;
  newPrice: number;
  changedAt: string;
  changedByName: string | null;
}

/** POST /pos/menu/price-import yanıtı. */
export interface PriceImportResult {
  summary: { changes: number; same: number; errors: number; notFound: number };
  rows: {
    row: number;
    status: 'change' | 'same' | 'error' | 'notFound';
    itemId: string | null;
    name: string | null;
    oldPrice: number | null;
    newPrice: number | null;
    oldTaxRateBp: number | null;
    newTaxRateBp: number | null;
    message: string | null;
    /** M6: dosyanın şube sütunlarından gelen değişiklikler. */
    branchChanges?: { branchId: string; branchName: string; oldPrice: number | null; newPrice: number | null; oldAvailable: boolean; newAvailable: boolean }[];
  }[];
  /** dryRun:false: uygulanan satır sayısı. */
  applied?: number;
  /** Fiyat versiyonu açıkken: değişiklikler hemen değil, açık taslağa yazılır. */
  priceDraft?: boolean;
  /** dryRun:false ve versiyon açıkken: taslağa eklenen fiyat sayısı. */
  drafted?: number;
  /** Ön izlemede: fiyatı değişecek ürünlerden son `recentDays` günde zam görenler. */
  recentDays?: number;
  recentIncreases?: RecentIncrease[];
}

export interface MenuItemBranchPrice {
  branchId: string;
  /** null: işletmenin varsayılan fiyatı geçer. */
  price: number | null;
  available: boolean;
  /** Şubenin KDV oranı; null: ürünün oranı. Eski sunucu göndermez. */
  taxRateBp?: number | null;
  marginBp: number | null;
}

export interface MenuItem {
  printLabel?: boolean | null;
  stationNames?: string[];
  printerIds?: string[];
  fiscalTaxGroupId?: string | null;
  grossProfit?: number | null;
  id: string;
  name: string;
  code: string | null;
  barcode: string | null;
  productKey: string;
  menuCategoryId: string | null;
  productCategoryId: string | null;
  price: number;
  taxRateBp: number;
  color: string | null;
  sortOrder: number;
  active: boolean;
  archived: boolean;
  updatedByName: string | null;
  updatedAt: string;
  /** Bağlı menü reçetesi ve son maliyeti (kuruş, KDV hariç). */
  recipe: { id: string; name: string; cost: number | null; incomplete: boolean } | null;
  /** Net fiyata göre kâr marjı, on binde (2500 = %25). */
  marginBp: number | null;
  branchPrices: MenuItemBranchPrice[];
  deliveryPrices?: { branchId: string; price: number }[];
  // ---- POS-2 ----
  /** ITEM: ürün; SET: menü ürünü (fiyatı bileşenlere paylaştırılır, KDV ve stok bileşenlerden). */
  kind: ItemKind;
  /** Bağlı seçim grupları, satış ekranındaki sırasıyla (yalnız ITEM). */
  optionGroupIds: string[];
  /** Menü bölümleri, sırasıyla (yalnız SET). Aynı alternatif grup adını taşıyan bölümlerden biri doldurulur. */
  setSlots: { slotId: string; alternativeGroup: string | null }[];
  /** Menü ürününün maliyet aralığı (bileşen reçetelerinden; kuruş). Reçetesiz bileşen varsa `incomplete`. */
  setCost: { min: number; max: number; incomplete: boolean } | null;
  // ---- POS-1b ----
  saleUnit: SaleUnit;
  /** Göreli API yolu (`/pos/images/...`); `API_BASE` ile birleştirilir. */
  imageUrl: string | null;
  /** Ek barkodlar (asıl `barcode` ayrı). */
  barcodes: string[];
  nameI18n: Record<string, string>;
  scheduledPrices: ScheduledPrice[];
  // ---- POS-2b ----
  /** Koşullu gruplar: grup → bu seçeneklerden biri seçilince sorulur (koşulsuz grup yazılmaz). */
  optionGroupConditions?: Record<string, string[]>;
  /** "Seçenekleri adet boyunca dağıt": birden çok adet eklenirken her adedin seçimi ayrı sorulur (yalnız ITEM). */
  splitOptionsPerUnit?: boolean;
  /** Menü ürünü fişte tek satır basılır (yalnız SET; basım POS-6). */
  printAsSingleLine?: boolean;
  /** Ürün bağında gizlenen seçenekler: grup → seçenekler (bu üründe sorulmaz). */
  optionGroupHidden?: Record<string, string[]>;
  /** Grubun bu üründe sorulmadığı şubeler: grup → şubeler. */
  optionGroupHiddenBranches?: Record<string, string[]>;
  /** Hazırlama süresi (dakika), misafire gösterilir. Eski yanıtta yok. */
  prepMinutes?: number | null;
  /** Misafire yanında önerilen ürünler, sırasıyla. */
  suggestedItemIds?: string[];
  /** Bu üründe ayrı seçim sınırı olan gruplar; null taraf grubun kendi sınırıdır. */
  optionGroupLimits?: Record<string, { minSelect: number | null; maxSelect: number | null }>;
  /** POS-4: açık fiyatlı ürün. */
  openPrice?: boolean;
  /** Kasada satıldığı saatler ve günler; null: her zaman. */
  saleWindow?: SaleWindow | null;
  // ---- menu2 (A1) ----
  /** Servis sırası 1–9; null: kategoriden (üst kategoriler dahil) miras. */
  courseNo?: number | null;
  favorite?: boolean;
  tagIds?: string[];
  /** İşletmenin ek alanları: alan → değer (boş alan yazılmaz). */
  fields?: Record<string, string>;
  description?: string | null;
  descriptionI18n?: Record<string, string>;
  /** AB 14 alerjen kodları (lib/allergens.ts). */
  allergens?: string[];
  calories?: number | null;
  /** Kioskta gösterilecek ayrı görsel (API göreli yol). */
  kioskImageUrl?: string | null;
}

/** SS:DD, şube saatiyle; gün 1 Pazartesi … 7 Pazar. */
export interface SaleWindow {
  from?: string | null;
  to?: string | null;
  days?: number[] | null;
}

export type ItemKind = 'ITEM' | 'SET';
export type OptionGroupKind = 'OPTION' | 'PORTION';

// ---- Panel: POS-2 seçim grupları, menü bölümleri, hazır notlar ----

export interface OptionAdmin {
  id: string;
  name: string;
  /** Kuruş, KDV dahil. Yalnız porsiyonda eksi olabilir. */
  priceDelta: number;
  isDefault: boolean;
  /** false: satış ekranında görünmez (tükendi). */
  active: boolean;
  saleKey: string;
  /** Porsiyon barkodu: okutulunca ürün bu boyla eklenir. */
  barcode: string | null;
  /** Bağlı stok reçetesi opsiyonu ve maliyeti (kuruş). */
  stock: { optionId: string; label: string; cost: number | null } | null;
  /** POS-2b: dil → ad (yalnız dolu diller). Eski yanıtta yok. */
  nameI18n?: Record<string, string>;
  /** menu2: kategoriden gelen seçeneğin kaynak ürünü (adı ürünü izler). Elle seçenekte boş. */
  sourceItemId?: string | null;
  /** Seçeneğin kendi KDV oranı (on binde); null: ürünün oranı. Eski yanıtta yok. */
  taxRateBp?: number | null;
  /** false: ücretsizse hesap fişine yazılmaz. Eski yanıtta yok. */
  printBill?: boolean;
  /** false: mutfak fişine yazılmaz, mutfak ekranında görünür. Eski yanıtta yok. */
  printKitchen?: boolean;
  /** Misafir menüsünde ve kioskta adının yanında duran görsel. Eski yanıtta yok. */
  imageUrl?: string | null;
  /** Boyun çarpanı (1,5 porsiyon); null: yok. Eski yanıtta yok. */
  multiplier?: number | null;
  /** Merkezden ayrı fiyatı olan şubeler. Eski yanıtta yok. */
  branchPrices?: { branchId: string; priceDelta: number }[];
}

/** GET /pos/option-groups/:id/branch-prices: yetkili olunan şubelerin seçenek fiyatları. */
export interface OptionBranchPrices {
  groupId: string;
  name: string;
  kind: OptionGroupKind;
  branches: { id: string; name: string }[];
  options: { id: string; name: string; priceDelta: number; branchPrices: { branchId: string; priceDelta: number; updatedByName: string | null; updatedAt: string }[] }[];
}

/** GET /pos/option-groups?businessId= → { groups } */
export interface OptionGroupAdmin {
  id: string;
  name: string;
  prompt: string | null;
  kind: OptionGroupKind;
  /** 0: isteğe bağlı; ≥1: zorunlu. */
  minSelect: number;
  /** 1: tekli; null: sınırsız. */
  maxSelect: number | null;
  allowRepeat: boolean;
  sortOrder: number;
  archived: boolean;
  updatedByName: string | null;
  updatedAt: string;
  options: OptionAdmin[];
  /** Bu grubu kullanan ürünler. */
  items: { id: string; name: string; /** Yalnız bu üründe ayrı sınır varsa gelir. */ minSelect?: number | null; maxSelect?: number | null }[];
  /** POS-2b: dil → ad. */
  nameI18n?: Record<string, string>;
  /** Dil → soru metni. Eski yanıtta yok. */
  promptI18n?: Record<string, string>;
  /** Geçici kapalı (arşivlemeden satıştan çekildi). Eski yanıtta yok. */
  paused?: boolean;
  pausedAt?: string | null;
  /** menu2: seçenekler bu satış kategorisinin ürünlerinden doldurulur (boş: elle). */
  sourceCategoryId?: string | null;
}

/** menu2: POST /pos/option-groups/:id/sync-source → kategori eşitlemesinin sonucu. */
export interface OptionSourceSync {
  created: number;
  restored: number;
  renamed: number;
  archived: number;
  /** Elle seçenekle aynı adı taşıdığı için seçeneği açılmayan ürünler. */
  skipped: string[];
}

/** POST /pos/option-groups ve PATCH /pos/option-groups/:id gövdesindeki seçenek. `id` yoksa yeni; listede olmayan eski seçenek arşivlenir. */
export interface OptionInput {
  id?: string;
  name: string;
  priceDelta?: number;
  isDefault?: boolean;
  active?: boolean;
  /** Seçeneğin kendi KDV oranı (yalnız seçenekte); null ürünün oranı. */
  taxRateBp?: number | null;
  printBill?: boolean;
  printKitchen?: boolean;
  /** Boy çarpanı (yalnız porsiyonda); null kaldırır. */
  multiplier?: number | null;
  /** Porsiyon barkodu (yalnız porsiyon grubunda); null kaldırır. */
  barcode?: string | null;
  /** Stok reçetesi opsiyonuna bağla; null bağı kaldırır; verilmezse değişmez. */
  stockOptionId?: string | null;
  /** POS-2b: dil → ad; boş metin o dili siler. */
  nameI18n?: Record<string, string>;
}

/** GET /pos/option-groups/stock-options?businessId= → { options } */
export interface StockOptionChoice {
  id: string;
  /** "Latte › Süt › Yulaf" */
  label: string;
  saleKey: string | null;
  cost: number | null;
}

/** GET /pos/set-slots?businessId= → { slots } */
export interface SetSlotAdmin {
  id: string;
  name: string;
  prompt: string | null;
  minSelect: number;
  maxSelect: number;
  allowRepeat: boolean;
  /** Doluysa bileşenler bu satış kategorisinin ürünleridir. */
  sourceCategoryId: string | null;
  sortOrder: number;
  archived: boolean;
  updatedByName: string | null;
  items: { menuItemId: string; name: string; listPrice: number; archived: boolean; priceDelta: number; isDefault: boolean; active: boolean }[];
  usedBy: { id: string; name: string; alternativeGroup: string | null }[];
  /** POS-2b: dil → ad. */
  nameI18n?: Record<string, string>;
  /** Dil → soru metni (açıklama). Eski yanıtta yok. */
  promptI18n?: Record<string, string>;
  /** Geçici kapalı (arşivlemeden satıştan çekildi). */
  paused?: boolean;
  pausedAt?: string | null;
}

/** POST /pos/option-groups/from-stock yanıtı (POS-2b: stok kartından ürünlere seçenek). */
export interface StockOptionResult {
  groupId: string;
  optionId: string;
  saleKey: string;
  /** Seçilen ürün sayısı. */
  items: number;
  /** Gruba yeni bağlanan ürün sayısı (önceden bağlı olanlar sayılmaz). */
  linked: number;
  /** Reçetesi olmadığı için açılan menü reçetesi sayısı. */
  recipesCreated: number;
  /** Seçeneği kaybeden ürün sayısı (`removeItemIds`). */
  removed?: number;
}

/** PUT /pos/menu/items/:id/option-groups gövdesindeki koşul. */
export interface GroupCondition {
  groupId: string;
  showWhenOptionIds: string[];
}

/** GET /pos/note-presets?businessId= → { notes } */
export interface NotePresetAdmin {
  id: string;
  text: string;
  sortOrder: number;
  archived: boolean;
  /** u-sadakat-qr 9: kapsam (boş: her üründe) ve son 30 gündeki kullanım. */
  itemIds?: string[];
  categoryIds?: string[];
  uses?: number;
}

/** GET /pos/menu?businessId= */
export interface MenuAdmin {
  /** Menü içeriğinin çevrilebildiği diller. */
  contentLanguages?: string[];
  /** Varsa ürüne öneri bağlanabilir; değer en çok öneri sayısıdır. */
  suggestionLimit?: number;
  /** Varsa sunucu ürün etiketlerini, ek alanları ve şubeye özel sırayı destekler. */
  tags?: MenuTag[];
  itemFields?: MenuField[];
  branchItemOrder?: boolean;
  /** Varsa şube kendi favorilerini seçer. */
  branchFavorites?: boolean;
  /** Varsa sunucu toplu düzenlemeyi ve şube farklarını merkeze döndürmeyi destekler; tek istekteki en çok ürün. */
  bulkMax?: number;
  /** Varsa sunucu kasada elle yazılıp sık satılan ürünleri verir. */
  customSales?: boolean;
  unknownBarcodes?: boolean;
  steadyPrices?: boolean;
  /** Varsa şubeye özel KDV oranı yazılabilir. */
  branchTax?: boolean;
  /** Varsa yazıcı ve sorulan seçim grupları tek şubede topluca değişir. */
  branchRouting?: boolean;
  /** Merkeze döndürmede KDV oranı da seçilebilir. */
  branchTaxReset?: boolean;
  printers?: { id: string; name: string; branchId: string; kind: string }[];
  taxGroups?: { id: string; name: string; rateBp: number }[];
  /** İşletmenin ülkesindeki KDV oranları ve yeni ürünün oranı (eski sunucu göndermez). */
  taxRates?: number[];
  defaultTaxBp?: number;
  portions?: { id: string; groupId: string; name: string; barcode: string }[];
  business: { id: string; name: string; currency: string };
  canEditCatalog: boolean;
  branches: { id: string; name: string; editable: boolean }[];
  productCategories: { id: string; name: string }[];
  categories: MenuCategory[];
  items: MenuItem[];
}

/** GET /pos/menu/link-options?businessId= */
export interface MenuLinkOptions {
  recipes: { id: string; name: string; productKey: string; salePrice: number | null; category: string | null }[];
  soldProducts: { productKey: string; name: string; category: string | null; lastPrice: number; quantity: number; lastSoldAt: string }[];
}

// ---- Panel: ödeme yöntemleri ----

export interface PosPaymentMethodRow extends PaymentMethodFlags {
  roleIds?: string[];
  receiptConfigured?: boolean;
  system?: boolean;
  id: string;
  kind: PaymentKind;
  kindLabel: string;
  name: string;
  sortOrder: number;
  archived: boolean;
  closingLine: { id: string; name: string; kind: string } | null;
}

/** GET /pos/payment-methods?businessId= */
export interface PosPaymentMethodsResponse {
  methods: PosPaymentMethodRow[];
  /** 47. aşamanın gün sonu kasa kapanış kalemleri (Gider ve kasa). */
  closingLines: { id: string; name: string; kind: string; matchesAll: boolean }[];
  /** Sunucu kullanım ucunu tanır. */
  usage?: boolean;
}

/** GET /pos/payment-methods/usage?businessId= : kasadan alınan ödemeler; `swap`: yeri değişirse iyi olacak iki yöntem. */
export interface PosPaymentMethodUsage {
  days: number;
  /** Arşivdeki yöntemlerle birlikte bütün kasa ödemeleri. */
  total: number;
  uses: { id: string; count: number }[];
  swap: { reason: 'MAIN' | 'MENU'; from: string; to: string; fromCount: number; toCount: number } | null;
}

// ---- Terminal (/satis) ----

export interface TerminalInfo {
  acceptsExpectedCurrency?: boolean;
  accountId?: string;
  businessId?: string;
  id: string;
  name: string;
  branchName: string;
  businessName: string;
  timezone: string;
  currency: string;
}

/** GET /pos/terminal (cihaz anahtarıyla). */
export interface TerminalHome {
  minimumVersion?: number;
  terminal: TerminalInfo;
  staff: { membershipId: string; name: string; initials: string; locked: boolean; qrOnly?: boolean; hasPin?: boolean; pinVersion?: string | null; /** D1-11: PIN hane sayısı (bilinmiyorsa yok/null). */ pinLength?: number | null }[];
  /** POS-3: terminalin rolü ve geçerli ayarı. Eski sunucuda yoktur. */
  settings?: import('./posFloor').TerminalSettings;
}

/** POST /pos/session {membershipId, pin}. */
export interface StaffSession {
  sessionToken: string;
  expiresAt: string;
  staff: { membershipId: string; name: string; initials: string; pinVersion?: string | null };
}

export interface SaleCategory {
  nameI18n?: Record<string, string>;
  id: string;
  name: string;
  color: string | null;
  sortOrder: number;
  /** POS-1b (eski önbellekteki pakette yok): üst kategori. */
  parentId?: string | null;
  /** POS-1b: false ise satış ekranında listelenmez; yoksa gösterilir. */
  showOnPos?: boolean;
  /** M23 (menu2): kategorinin varsayılan servis sırası (marş). */
  courseNo?: number | null;
}

export interface SaleItem {
  /** Dövizli fiyat listesinde yazılan fiyat; yalnız gösterilir. */
  foreign?: { code: string; amount: number };
  /** Yanında önerilen ürünler, sırasıyla; yoksa öneri yok. */
  suggestedItemIds?: string[];
  /** Fiyatı satışta yazılan üründe sık yazılan fiyatlar, küçükten büyüğe. */
  frequentPrices?: number[];
  /** Seçenekli üründe en çok seçilen hâller, çoktan aza. */
  frequentChoices?: OptionPick[][];
  /** Yalnız kasa görünümünde. Stok durumunu ve menü içeriğini değiştirmez. */
  centerClosed?: boolean;
  saleWindow?: { from?: string | null; to?: string | null; days?: number[] | null } | null;
  /** Yalnız yerel fiyat listesi görünümünde, seçeneğin bu ürüne özel hazır farkı. */
  portionDeltas?: Record<string, number>;
  /** Eski çevrimdışı paketlerde bulunmayabilir. */
  allergens?: string[];
  calories?: number | null;
  nameI18n?: Record<string, string>;
  id: string;
  categoryId: string | null;
  name: string;
  code: string | null;
  barcode: string | null;
  price: number;
  taxRateBp: number;
  color: string | null;
  sortOrder: number;
  /** POS-2: ürün ya da menü ürünü. */
  kind: ItemKind;
  /** Seçim grupları (paketteki `optionGroups` kimlikleri), sırasıyla. */
  groupIds: string[];
  /** Menü ürününün bölümleri. */
  slots: SaleSlot[];
  /** POS-3: şubede tükendi (ekranda pasif). */
  soldOut?: boolean;
  /** POS-3: kalan adet sayacı (sıfıra inince tükendi olur). */
  remaining?: number;
  /** A·S-06. Pazartesiden pazara sınırlar ve şubede bugün kalan miktar. */
  dailyLimits?: number[];
  dailyRemaining?: number | null;
  manualSoldOut?: boolean;
  // ---- POS-1b (eski önbellekteki pakette yok) ----
  saleUnit?: SaleUnit;
  imageUrl?: string | null;
  /** Ek barkodlar; okutulunca aynı ürün eklenir. */
  barcodes?: string[];
  // ---- POS-2b (eski önbellekteki pakette yok) ----
  /** Koşullu gruplar: grup → bu seçeneklerden biri seçiliyken sorulur. */
  conditions?: Record<string, string[]>;
  /** Birden çok adet eklenirken her adedin seçimi ayrı sorulur. */
  splitOptionsPerUnit?: boolean;
  /** Menü ürünü fişte tek satır (basım POS-6). */
  printAsSingleLine?: boolean;
  /** Bu üründe gizlenen seçenekler: grup → seçenekler (yalnız gizlisi olan grup). */
  hiddenOptions?: Record<string, string[]>;
  /** POS-4: açık fiyatlı ürün — satışta fiyat sorulur (`price` önerilen fiyat). */
  openPrice?: boolean;
  /** Önceden ödenen paket: yalnız tam adetle ve üyeye satılır. */
  isPackage?: boolean;
  // ---- menu2 (eski önbellekteki pakette yok) ----
  /** M33: favori ürün (satış ekranında "Favoriler" sekmesi). */
  favorite?: boolean;
  /** M23: ürünün servis sırası (marş, 1–9). Boşsa kategori zincirinden gelir. */
  courseNo?: number | null;
}

/** Paketteki ödeme yöntemi. Bayraklar POS-1b; eski pakette yoksa varsayılanlar geçer. */
export type SalePaymentMethod = { terminalAvailable?: boolean; id: string; kind: PaymentKind; name: string } & Partial<PaymentMethodFlags> & Partial<PaymentMethodPos5>;

/** POS-5 yöntem alanları (eski pakette yok). */
export interface PaymentMethodPos5 {
  /** Sağlayıcı (yemek kartı: Multinet, Sodexo…; banka). */
  provider: string | null;
  /** Adisyon panelinde tek dokunuşla tam ödeme düğmesi. */
  fastPayment: boolean;
  /** "F1"…"F12": satış ekranında tek tuşla tam ödeme. */
  shortcutKey: string | null;
  /** Sadakat müşterili adisyonda kullanılabilir. */
  loyaltyAllowed: boolean;
  /** Bu yöntemle bahşiş alınabilir. */
  allowTip: boolean;
  tipMaxPercent?: number | null;
}

/** Satış paketindeki seçim grubu (yalnız açık seçenekler). */
export interface SaleOptionGroup {
  id: string;
  name: string;
  prompt: string | null;
  kind: OptionGroupKind;
  minSelect: number;
  maxSelect: number | null;
  allowRepeat: boolean;
  options: { id: string; name: string; priceDelta: number; multiplier?: number | null; isDefault: boolean; /** POS-3: tükendi (pencerede pasif). */ soldOut?: boolean; /** Seçeneğin görseli (yoksa gelmez). */ imageUrl?: string }[];
  /**
   * POS-2b: bu üründe grup yalnız bu seçeneklerden biri seçiliyken sorulur.
   * Pakette gelmez (koşul ürünün bağına aittir); `resolveGroups` ürünün
   * `conditions` alanından doldurur.
   */
  showWhen?: string[];
  /** Dil → ad ve soru metni (yalnız dolu diller; eski pakette yok). */
  nameI18n?: Record<string, string>;
  promptI18n?: Record<string, string>;
}

export interface SaleSlot {
  id: string;
  name: string;
  prompt: string | null;
  minSelect: number;
  maxSelect: number;
  allowRepeat: boolean;
  alternativeGroup: string | null;
  /** Dil → ad ve soru metni (yalnız dolu diller; eski pakette yok). */
  nameI18n?: Record<string, string>;
  promptI18n?: Record<string, string>;
  components: { menuItemId: string; name: string; listPrice: number; priceDelta: number; isDefault: boolean; taxRateBp: number; groupIds: string[]; conditions?: Record<string, string[]>; hiddenOptions?: Record<string, string[]> }[];
}

interface PriceList {
  name: string;
  /** Dövizle yazılan liste; `foreign` yazılan döviz fiyatıdır, satış `price` ile yapılır. */
  currency?: string;
  prices: { target: string; price: number; foreign?: number }[];
}

/** Gelir merkezinde değiştirilebilen kasa ayarları. */
export type CenterRule = 'askGuestCount' | 'guestCountRequired' | 'askCustomerName' | 'orderTypeRequired' | 'closeTableOnPay';
export type CenterRules = Partial<Record<CenterRule, boolean>>;

/** GET /pos/menu/terminal (ETag'li satış paketi). */
export interface SalePackage {
  centerMenus?: { terminal: string[]; areas: { areaId: string; categoryIds: string[] }[] };
  currencyRates?: { code: string; rate: number }[];
  /** Gelir merkezinin kendi KDV oranları (kategori → baz puan); alt kategoriler eklenmiş gelir. */
  centerTaxes?: { terminal: Record<string, number>; areas: { areaId: string; rates: Record<string, number> }[] };
  /** Gelir merkezinin kendi adisyon kuralları; yazılmayan kuralda kasanın ayarı geçer. */
  centerRules?: { terminal: CenterRules; areas: { areaId: string; rules: CenterRules }[] };
  /** Türkiye dışındaki ülkenin KDV oranları; Türkiye'de ve eski sunucuda gelmez. */
  taxRates?: number[];
  centerCurrencies?: { terminal: string[]; areas: { areaId: string; codes: string[] }[] };
  areaPrices?: (PriceList & { areaIds: string[] })[];
  typePrices?: (PriceList & { orderTypes: string[] })[];
  /** Paketin okunduğu an (sunucu saati). Kesintide eklenen ürün bu anın fiyatıyla yazılır. Eski sunucuda yoktur. */
  pricedAt?: string;
  version: string;
  terminal: TerminalInfo;
  categories: SaleCategory[];
  items: SaleItem[];
  /** Şubenin son 30 günlük sıralaması. Eski menülerde bulunmaz. */
  topSellingItemIds?: string[];
  paymentMethods: SalePaymentMethod[];
  optionGroups: SaleOptionGroup[];
  /** Sıra sunucudan (en çok kullanılanlar önde); kapsam ürün/kategori kimlikleriyle. */
  notePresets: { id: string; text: string; itemIds?: string[]; categoryIds?: string[] }[];
}

/** POS-4: MERGED — başka adisyonla birleştirildi (`mergedIntoId`). */
export type TicketStatus = 'OPEN' | 'PAID' | 'CANCELLED' | 'MERGED';

export interface TicketLine {
  packageGrantId?: string | null;
  localTaxIncomplete?: boolean;
  /** Yayında bileşen adlarını ve kimliklerini taşımadan KDV paylarını koru. */
  localTaxParts?: { unit: number; rate: number }[];
  measuredKg?: number;
  id: string;
  menuItemId: string | null;
  name: string;
  code: string | null;
  categoryName: string | null;
  unitPrice: number;
  quantity: number;
  total: number;
  taxRateBp: number;
  addedByName: string;
  // ---- POS-2 ----
  /** ITEM ya da SET (menü ürünü; `unitPrice` 0, fiyat bileşenlerde). */
  kind: string;
  note: string | null;
  /** Seçimin özeti: aynı seçimle eklenen kalem adet artırır. */
  configKey: string | null;
  /** Seçenekler, porsiyon ya da menü bileşenleri (bileşenin kendi seçenekleri `children`ında). */
  children: TicketChildLine[];
  /** Bir adedin seçimlerle birlikte fiyatı ve kalemin toplamı (ekranda gösterilecek). */
  displayUnitPrice: number;
  displayTotal: number;
  // ---- POS-4 (eski sunucuda yok) ----
  /** Kalem indirimi ve ikram sonrası tutar (adisyon indirimi hariç). */
  netTotal?: number;
  addedByMembershipId?: string | null;
  /** Kesintide verilen siparişte sipariş anı, yoksa kayıt anı. */
  orderedAt?: string | null;
  createdAt?: string;
  /** Kayda geçti: çıkarmak iptal ya da zayi ister. */
  sent?: boolean;
  /** Mutfağa gönderilme anı; birlikte giden kalemlerde aynıdır (eski sunucuda yok). */
  sentAt?: string | null;
  treat?: { reason: string | null; note: string | null; byName: string | null } | null;
  discount?: LineDiscount | null;
  /** Fiyat değiştirildiyse liste fiyatı ve sebebi. */
  listUnitPrice?: number | null;
  priceReason?: string | null;
  /** Otomatik promosyon indirimi (`netTotal` bunu düşmüştür); personel kaldıramaz, elle indirim yerine geçer. */
  promo?: { name: string; amount: number } | null;
  // ---- POS-5 (eski sunucuda yok) ----
  /** Ödenmiş adet ve tutar (kalem bazlı ödeme). */
  paidQuantity?: number;
  paidAmount?: number;
  /** Ödenmemiş net pay (kuruş). */
  unpaidNet?: number;
  /** Adisyon indirimi ve kupon payı dahil, ödemeden önceki kalem neti. */
  netAfterDiscounts?: number;
  /** İade edilen adet. */
  refundedQuantity?: number;
  /** İade edilebilir kalan; servis payı ayrı, puanla ödenen pay dahil. */
  refundable?: { quantity: number; amount: number; service: number };
}

/** POS-4: adisyona uygulanan (ya da neden uygulanmadığı) otomatik promosyon notu. */
export interface TicketPromotion {
  promotionId: string;
  name: string;
  applied: boolean;
  /** Kuruş (uygulanmadıysa 0). */
  amount: number;
  /** Neden uygulandı / uygulanmadı. */
  text: string;
  // ---- POS-4b ----
  /** AUTO, MANUAL (elle seçilen kampanya) ya da COUPON. */
  mode?: 'AUTO' | 'MANUAL' | 'COUPON';
  /** Adisyonda elle/kuponla seçili. */
  selected?: boolean;
  /** Uygulandıysa indirim alan adet. */
  quantity?: number;
  /** Yalnız kesinti yüzünden uygulanmadı. */
  offline?: boolean;
}

/** POS-4b: GET /pos/terminal/promotions öğesi ve ADD_ITEM yanıtındaki kampanya seçeneği. */
export interface ManualPromotion {
  timezone?: string;
  id: string;
  name: string;
  description: string | null;
  /** Adisyonda seçili mi. */
  selected: boolean;
  /** Seçilirse uygulanır mı (adisyon yoksa null). */
  eligible: boolean | null;
  /** Uygulanırsa indirim (kuruş). */
  amount: number;
  /** Uygulanmazsa neden. */
  reason: string | null;
  itemIds: string[];
  categoryIds: string[];
  endsAt: string | null;
}

/** POS-4: kalem ya da adisyon indirimi. PERCENT: on binde (1000 = %10); AMOUNT: kuruş. */
export interface LineDiscount {
  /** Tanım kimliği. Elle girilende null, eski sunucuda alan yoktur. */
  discountId?: string | null;
  /** Yüzde indirimin en çok tutarı (kuruş). */
  maxAmount?: number | null;
  type: DiscountType;
  value: number;
  name: string | null;
  reason: string | null;
  byName: string | null;
  /** Kuruş: uygulanan indirim. */
  amount: number;
}
export type DiscountType = 'PERCENT' | 'AMOUNT';
export type ServiceChargeType = 'FIXED' | 'PERCENT' | 'PER_GUEST';

/** POS-4: iptal/zayi ile çıkarılan kalemin izi. */
export interface RemovedLine {
  id: string;
  name: string;
  quantity: number;
  total: number;
  kind: 'VOID' | 'WASTE';
  reason: string | null;
  note: string | null;
  byName: string | null;
  at: string;
}

export interface TicketChildLine {
  taxRateBp?: number;
  id: string;
  /** OPTION, PORTION, COMPONENT. */
  kind: string;
  name: string;
  groupName: string | null;
  slotName: string | null;
  optionId: string | null;
  /** Bileşenin ürünü (COMPONENT). */
  menuItemId: string | null;
  unitPrice: number;
  /** Seçimin ek fiyatı (porsiyonda üst satırın fiyatına katılmıştır). */
  priceDelta: number;
  quantity: number;
  /** Üst satırın bir adedindeki miktar. */
  unitQuantity: number;
  total: number;
  children: TicketChildLine[];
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

/** POS-2b: "adet boyunca dağıt" eklemesinde bir adedin seçimi. */
export interface UnitSelection {
  options?: OptionPick[];
  components?: ComponentPick[];
  note?: string | null;
}

export interface TicketPayment {
  id: string;
  paymentMethodId?: string | null;
  kind: PaymentKind;
  name: string;
  amount: number;
  foreign?: { code: string; amount: number; rate: number };
  tendered: number | null;
  change: number;
  takenByName: string;
  createdAt: string;
  // ---- POS-5 (eski sunucuda yok: başarılı sayılır) ----
  tip?: number;
  status?: PaymentStatus;
  mode?: PayMode;
  splitPart?: number | null;
  splitOf?: number | null;
  splitLabel?: string | null;
  provider?: string | null;
  /** TERMINAL, MANUAL… */
  source?: string | null;
  bankName?: string | null;
  authCode?: string | null;
  cardLast4?: string | null;
  referenceNo?: string | null;
  failureCode?: string | null;
  failureMessage?: string | null;
  qrSvg?: string | null;
  qrExpiresAt?: string | null;
  requestedAt?: string | null;
  settledAt?: string | null;
  partyId?: string | null;
  partyName?: string | null;
  loyaltyMemberId?: string | null;
  staffName?: string | null;
  note?: string | null;
  reason?: string | null;
  voidedAt?: string | null;
  voidedByName?: string | null;
  voidReason?: string | null;
  refundedAmount?: number;
  edited?: boolean;
  lineShares?: { lineId: string; quantity: number; amount: number }[] | null;
  // ---- POS-10b ----
  /** Ödeme terminal çevrimdışıyken alındı (sunucu işareti). */
  offline?: boolean;
  /** Kasası sayıldı: silinemez, açık kasadan iade edilir (yalnız açık adisyonda gelir). */
  returnable?: boolean;
  /** Kart "sonra eşle": UNMATCHED / MATCHED / NOT_FOUND. */
  matchStatus?: string | null;
  /** Cihazdaki kuyrukta, sunucuya henüz ulaşmadı (yalnız iyimser görünümde). */
  queued?: boolean;
}

/** POS-5 ödeme durumu. PENDING_DEVICE_VOID: silindi, cihazda iptal bekleniyor. RETURNED: kasası sayıldıktan sonra açık adisyonda iade edildi. */
export type PaymentStatus = 'PENDING' | 'SUCCESS' | 'FAILED' | 'VOIDED' | 'PENDING_DEVICE_VOID' | 'RETURNED';
/** FULL: kalanın tamamı; AMOUNT: serbest tutar; ITEMS: kalem + adet; SPLIT: süren 1/n payı. */
export type PayMode = 'FULL' | 'AMOUNT' | 'ITEMS' | 'SPLIT';

/** Süren bölme: eşit (1/n) ya da kişilere kalem. */
export type TicketSplit =
  | { mode: 'EQUAL'; parts: number; paidParts: number; nextShare: number }
  | { mode: 'ITEMS'; groups: { label: string; lines: { lineId: string; quantity: number }[]; amount: number; paid: boolean }[] };

/** POS-5 iade kaydı. */
export interface TicketRefund {
  id: string;
  seq: number;
  kind: string;
  amount: number;
  reason: string | null;
  byName: string | null;
  createdAt: string;
  lines: { lineId: string; name: string; quantity: number; amount: number }[];
  payments?: { paymentId: string; kind: PaymentKind; amount: number }[];
}

export interface GuestMix { women: number; men: number; children: number }

export interface Ticket {
  requiresPackageMember?: boolean;
  /** Kapanmış fişin satış anında kaydedilmiş para birimi. */
  currency?: string | null;
  guests?: GuestMix | null;
  orderTypeExempt?: boolean;
  /** Açık adisyonun kendi gelir merkezindeki kurallar; yoksa menü paketinden okunur. */
  centerRules?: CenterRules;
  hubTypeUnknown?: true;
  typeName?: string | null;
  boardingPass?: import('./boardingPass').BoardingPass | null;
  /** Bu adisyona sunucuda işlenmiş istemci komutları. */
  appliedOps?: string[];
  /** Yalnız yerel hesapta. Doğrulanmamış tutardan ödeme oluşturulamaz. */
  localClockIssue?: true;
  localPriceIssue?: 'OLD_HUB' | 'INCOMPLETE';
  /** Yalnız cihazda. Ana kasanın menüsünde olmayan ve bu cihazın netleştirebileceği kalemler. */
  hubUnpricedLines?: string[];
  /** Ana kasada sonradan değiştirilen satırın içinde tüketilmiş yerel eklemeler. */
  hubAdjustedAdds?: string[];
  /** Ana kasanın satırlarına işlenmiş kendi işlemlerimiz: ikinci kez uygulanmaz. */
  hubLineOps?: string[];
  hubManualPromotion?: boolean;
  hubPromotionIds?: string[];
  id: string;
  number: number;
  status: TicketStatus;
  version: number;
  orderType: string;
  openedAt: string;
  openedByName: string;
  closedAt: string | null;
  closedByName: string | null;
  terminalName: string | null;
  businessDate: string | null;
  total: number;
  taxTotal: number;
  paidTotal: number;
  changeGiven: number;
  itemCount: number;
  customerLabel: string | null;
  hasSale: boolean;
  lines: TicketLine[];
  payments: TicketPayment[];
  // ---- POS-3 (eski sunucuda yok) ----
  tableId?: string | null;
  tableName?: string | null;
  areaName?: string | null;
  guestCount?: number | null;
  customerName?: string | null;
  ownerMembershipId?: string | null;
  waiterMembershipId?: string | null;
  waiterName?: string | null;
  billRequestedAt?: string | null;
  payingAt?: string | null;
  lastOrderAt?: string | null;
  /** Etkin düzenleme kirası (kim, hangi terminal, ne zamandan beri). */
  lock?: import('./posFloor').TicketLock | null;
  // ---- POS-4 (eski sunucuda yok) ----
  /** İndirim ve ikram öncesi. */
  subtotal?: number;
  discountTotal?: number;
  treatTotal?: number;
  serviceChargeTotal?: number;
  discount?: LineDiscount | null;
  /** İlk indirim dahil sunucunun uygulama sırasındaki indirimler. */
  discounts?: (LineDiscount & { id?: string })[];
  serviceCharge?: { type: ServiceChargeType; value: number; amount: number; guestCountMissing: boolean } | null;
  serviceChargeRemoved?: boolean;
  cancel?: { reason: string | null; note: string | null; byName: string | null } | null;
  mergedIntoId?: string | null;
  /** POS-4: adisyon notu. */
  ticketNote?: string | null;
  removed?: RemovedLine[];
  /** Otomatik promosyonların toplamı. */
  promoTotal?: number;
  promotions?: TicketPromotion[];
  /** Kampanyaların son hesaplandığı an. */
  promotionsAt?: string | null;
  // ---- POS-5 (eski sunucuda yok) ----
  /** Terminalde bekleyen (PENDING) ödemeler. */
  pendingTotal?: number;
  /** total − paid − pending (≥ 0). */
  remaining?: number;
  tipTotal?: number;
  refundedTotal?: number;
  refundableTotal?: number;
  refundableService?: number;
  split?: TicketSplit | null;
  reopenCount?: number;
  partyId?: string | null;
  partyName?: string | null;
  refunds?: TicketRefund[];
  refundAttempts?: { id: string; seq: number; amount: number; status: 'PENDING' | 'FAILED' }[];
  /** OPEN, kalan 0, bekleyen yok: CLOSE ile kapanabilir. */
  canClose?: boolean;
  /** POS-4b: elle/kuponla seçilen promosyonlar. */
  selectedPromotionIds?: string[];
  // ---- POS-10a/10b ----
  /** Adisyon terminal çevrimdışıyken açıldı (sunucu işareti). */
  offline?: boolean;
  /** POS-10b: ödemesi cihazdaki kuyrukta; adisyon yerelde kapandı ("Kapandı (kuyrukta)"). */
  queuedClose?: boolean;
  /** Yalnız ödeme sonucu ekranında. Fiş ve çekmece uyarısı komuta yazılmaz. */
  localPrintWarning?: string;
  /** Yalnız ödeme sonucu ekranında: aynı nakitle alınan öteki hesap. */
  paidTogether?: { name: string; amount: number };
  /** Ana kasanın bildirdiği bakiyede onaylanmamış tutar olabilir. */
  localReceiptDeferred?: boolean;
  /** POS-4b: kişi başı servis ücreti var ama kişi sayısı yok (ücret uygulanmadı). */
  needsGuestCount?: boolean;
}

/** POST /pos/tickets ve POST /pos/tickets/:id/commands yanıtı. */
export interface TicketResult {
  ticket: Ticket;
  duplicate: boolean;
  /** POS-10a: ADD_ITEM'in eklediği / birleştirdiği üst kalemler, sırayla (tekrar gelen istekte de). */
  addedLineIds?: string[];
  /** POS-4b: ADD_ITEM sonrası eklenen ürünü kapsayan elle kampanyalar ("Kampanya seçiniz"). */
  campaignChoices?: ManualPromotion[];
  /** POS-4b: komutun olay kimliği ve sonucu (ör. PRICE_OVERRIDE `changed/skipped/skippedLines`). */
  eventId?: string;
  result?: Record<string, unknown>;
  /** POS-4b: "Geri al" önerisi (kalem çıkarma/iptal/zayi, ürün/masa taşıma). */
  undo?: UndoOffer;
  /** k5-kapanis (9): sunucunun kalem notundan ayıkladığı kapsam dışı hazır notlar (yalnız varsa). */
  droppedNotes?: DroppedNote[];
}

/** k5-kapanis (9): ayıklanan kapsam dışı hazır not: hangi satır/ürün, hangi not. */
export interface DroppedNote {
  lineId: string;
  menuItemId: string | null;
  name: string;
  notes: string[];
}

/** POS-4b: komut yanıtındaki geri alma önerisi. */
export interface UndoOffer {
  type: 'UNDO_REMOVE' | 'UNDO_MOVE';
  eventId: string;
  /** Geri alma komutunun gönderileceği adisyon. */
  ticketId: string;
  /** ISO. */
  expiresAt: string;
  /** Kalem çıkarmada düğmenin gösterileceği süre (sn). */
  buttonSeconds?: number;
}

/**
 * Komutlar. Her komut `clientOpId` (UUID) ve istemcinin bildiği `version` ile
 * gönderilir. Sürüm tutmazsa 409 `TICKET_VERSION` (gövdede `ticket`), kapanmış
 * adisyonda 409 `TICKET_CLOSED`.
 */
export type TicketCommand =
  | { type: 'USE_PACKAGE'; lineId: string; packageGrantId: string; quantity: number }
  | ({ type: 'TREAT' | 'UNTREAT' | 'VOID_LINE' | 'WASTE_LINE' | 'REMOVE_DISCOUNT'; lineIds: string[] } & ReasonFields & Approval)
  | ({ type: 'DISCOUNT'; lineIds: string[]; discountId?: string; discountStaffId?: string; discountReference?: string; discountType?: DiscountType; discountValue?: number } & ReasonFields & Approval)
  | { type: 'SEND' | 'RESEND' | 'MARK_SERVED'; lineIds?: string[]; holdCourses?: boolean; /** Kesikte kasanın bastığı fişler (yalnız kuyruktan). */ localPrinted?: string[] }
  | { type: 'ASSIGN_COURSE'; lineIds: string[]; course: number }
  | { type: 'FIRE_COURSE' | 'SKIP_COURSE' | 'UNSKIP_COURSE'; course: number }
  | { type: 'PRINT_BILL'; printerId?: string }
  | { type: 'SET_CALL_NUMBER'; callNumber: string }
  | { type: 'ADD_ITEM'; customItem?: { name: string; price: number; taxRateBp: number }; measuredKg?: number; menuItemId?: string; barcode?: string; quantity?: number; options?: OptionPick[]; components?: ComponentPick[]; note?: string | null; units?: UnitSelection[]; /** POS-4: açık fiyatlı ürün. */ unitPrice?: number }
  | { type: 'UPDATE_LINE'; lineId: string; quantity?: number; options?: OptionPick[]; components?: ComponentPick[]; note?: string | null }
  | { type: 'SET_NOTE'; lineId: string; note: string | null }
  | { type: 'SET_QUANTITY'; measuredKg?: number; lineId: string; quantity: number }
  | { type: 'REMOVE_LINE'; lineId: string }
  | { type: 'SET_CUSTOMER'; customer: string | null }
  | ({ type: 'PAY'; paymentMethodId: string; amount?: number; tendered?: number } & PayFields & ReasonFields & Approval)
  | { type: 'DISCARD' }
  // ---- POS-3 ----
  | { type: 'SET_INFO'; boardingPass?: import('./boardingPass').BoardingPass | null; guests?: GuestMix; typeName?: string | null; guestCount?: number | null; customerName?: string | null }
  | { type: 'SET_WAITER' | 'SET_WAITER_HANDOVER'; membershipId: string }
  | { type: 'SET_STAGE'; stage: 'ORDERING' | 'BILL' | 'PAYING' }
  // ---- POS-4 (bkz. lib/posTicketOps.ts) ----
  | ({ type: 'TREAT'; lineId: string; quantity?: number; /** Kesintide ekranda görünen tutar (kuruş); yalnız kuyruktan. */ offlineAmount?: number; lineIds?: undefined } & ReasonFields & Approval)
  | { type: 'UNTREAT'; lineId: string }
  | ({ type: 'VOID_LINE' | 'WASTE_LINE'; lineId: string; quantity?: number; offlineAmount?: number; lineIds?: undefined } & ReasonFields & Approval)
  | ({ type: 'DISCOUNT'; lineId?: string; offlineAmount?: number; lineIds?: undefined; addDiscount?: boolean; discountId?: string; discountStaffId?: string; discountReference?: string; discountType?: DiscountType; discountValue?: number } & ReasonFields & Approval)
  | { type: 'REMOVE_DISCOUNT'; lineId?: string; discountKey?: string }
  | ({ type: 'SERVICE_CHARGE'; serviceCharge: 'APPLY' | 'REMOVE'; guests?: GuestMix; /** POS-4b: kişi başı ücrette kişi sayısı. */ guestCount?: number } & ReasonFields & Approval)
  | ({ type: 'PRICE_OVERRIDE'; lineId?: string; /** POS-4b: birden çok kalem. */ lineIds?: string[]; unitPrice: number } & ReasonFields & Approval)
  | ({ type: 'CANCEL_TICKET' } & ReasonFields & Approval)
  | ({ type: 'MOVE_TABLE'; tableId: string; fromTableId?: string | null } & Approval)
  | ({ type: 'MERGE'; targetTicketId: string } & Approval)
  | ({ type: 'UNDO_MERGE'; targetTicketId: string } & Approval)
  | { type: 'SET_TICKET_NOTE'; ticketNote: string | null }
  | ({ type: 'MOVE_LINES'; lines: { lineId: string; quantity?: number }[]; targetTicketId?: string; tableId?: string } & Approval)
  // ---- POS-4b ----
  | { type: 'APPLY_PROMOTION'; promotionId?: string; couponCode?: string }
  | { type: 'REMOVE_PROMOTION'; promotionId: string }
  | { type: 'UNDO_REMOVE'; eventId: string }
  | ({ type: 'UNDO_MOVE'; eventId: string } & Approval)
  // ---- POS-5 ----
  | { type: 'SET_SPLIT'; split: SplitInput | null }
  | { type: 'CLOSE' }
  | { type: 'PAYMENT_RESTORE'; paymentId: string }
  | ({ type: 'PAYMENT_VOID' | 'PAYMENT_RETURN'; paymentId: string } & ReasonFields & Approval)
  | ({ type: 'PAYMENT_EDIT'; paymentId: string; paymentMethodId: string } & ReasonFields & Approval)
  | ({ type: 'REOPEN' } & ReasonFields & Approval)
  | ({ type: 'REFUND'; lines?: { lineId: string; quantity?: number }[]; restock?: boolean } & ReasonFields & Approval);

/** POS-5: PAY ek alanları. */
export interface PayFields {
  foreign?: { code: string; amount: number; rate: number };
  note?: string;
  externalCardConfirmed?: boolean;
  splitLabel?: string;
  mode?: PayMode;
  /** POS-10b: çevrimdışı ödemede cihazın gördüğü kalan; sunucudaki kalan farklıysa 409 POS_OFFLINE_PAY_STALE (sessizce başka tutar alınmaz). */
  expectedRemaining?: number;
  /** POS-10b: kart bağımsız cihazdan çekildi, panelde "sonra eşle" (yalnız çevrimdışı). */
  matchLater?: boolean;
  /** Kesikte kasanın kendisinin bastığı fişler: `<yazıcı>:KITCHEN`, `<yazıcı>:RECEIPT`, `DRAWER` (sunucu yeniden basmaz). */
  localPrinted?: string[];
  tip?: number;
  lines?: { lineId: string; quantity?: number }[];
  partyId?: string;
  /** Anlaşmalı şirket çalışan kodu (cari ödemesi şirketin carisine, çalışan limitiyle). */
  employeeCode?: string;
  staffMembershipId?: string;
  staffPin?: string;
  loyaltyCode?: string;
  giftCardNumber?: string;
  giftCardCode?: string;
}

/** POS-5: SET_SPLIT gövdesi. */
export type SplitInput = { mode: 'EQUAL'; parts: number } | { mode: 'ITEMS'; groups: { label: string; lines: { lineId: string; quantity?: number }[] }[] };

/** POS-4: sebep (listeden) ve açıklama. */
export interface ReasonFields {
  reason?: string;
  reasonNote?: string | null;
}
/** POS-4: yerinde onay — yöneticinin kimliği ve PIN'i. */
export interface Approval {
  approval?: { membershipId: string; pin: string; /** POS-4b: 403'teki `requestedAt` (karar süresi). */ requestedAt?: string };
}

// ---- Ortak hesaplar (sunucudaki pos/money.ts ile aynı kurallar) ----

/** Adet × birim fiyat, yarım kuruş yukarı. */
export function lineTotal(unitPrice: number, quantity: number): number {
  const milli = Math.round(quantity * 1000);
  return Math.floor((unitPrice * milli + 500) / 1000);
}

/** Hızlı nakit düğmeleri: tam tutar ve onu karşılayan yuvarlak tutarlar. */
export function cashSuggestions(due: number, max = 4): number[] {
  if (due <= 0) return [];
  const out = new Set<number>([due]);
  for (const step of [500, 1000, 2000, 5000, 10_000, 20_000]) {
    const v = Math.ceil(due / step) * step;
    if (v > due) out.add(v);
    if (out.size >= max) break;
  }
  return [...out].sort((a, b) => a - b).slice(0, max);
}

/** Ödeme penceresindeki hızlı tutarlar: hepsi borcu karşılar (en çok altı). Eksik nakit elle yazılır. */
export function cashButtons(due: number): number[] {
  if (due <= 0) return [];
  const round = [50_000, 100_000].map((step) => Math.ceil(due / step) * step);
  return [...new Set([...cashSuggestions(due), 10_000, 15_000, 20_000, ...round])].filter((v) => v >= due).sort((a, b) => a - b).slice(0, 6);
}

/** "%10" */
export const taxLabel = (rateBp: number) => `%${numberFormat({ maximumFractionDigits: 2 }).format(rateBp / 100)}`;

/** Net fiyata göre marj metni: "%32" ya da "—". */
export const marginText = (bp: number | null) => (bp === null ? '—' : `%${Math.round(bp / 100)}`);

// ---- POS-2 geriye dönük (d1c) ----

/** POS_BARCODE_AMBIGUOUS gövdesindeki aday: boy barkodu birden çok üründe. */
export interface BarcodeCandidate {
  menuItemId: string;
  name: string;
  portionName: string;
  /** O boyla birim fiyat (kuruş). */
  unitPrice: number;
}

/** GET /pos/option-groups/:id/recipes: seçeneklerin malzemeleri. */
export interface OptionRecipes {
  group: { id: string; name: string; kind: OptionGroupKind };
  /** Grubu kullanan ürünler (malzeme bunların reçetelerine yazılır). */
  items: { id: string; name: string }[];
  options: {
    optionId: string;
    name: string;
    priceDelta: number;
    lines: { productId: string; productName: string; quantity: number; unitId: string; unit: string; wastePercent?: number; wasteQuantity?: number }[];
    /** Malzemesi yazılı ürün reçetesi sayısı. */
    covered: number;
    /** Ürün reçeteleri arasında malzeme farkı var. */
    varies: boolean;
    /** Grubu kullanmayan ama bu seçeneği taşıyan reçeteler. */
    elsewhere: string[];
  }[];
}
