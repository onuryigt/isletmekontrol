/**
 * POS-3: salon, masa planı, terminal profili ve ayarları (tipler ve saf
 * mantık). Masa durumu ve renk eşiği sunucudaki `pos/floor.ts` ile aynı
 * kurallardır; süre sunucu saatine göre (`serverNow` farkı) hesaplanır.
 */
import type { TillLink } from './tillLinks';
import { POS_TIMER_COLORS } from '../design/tokens';
import { currentLocale, t as translate, tx } from '../i18n';
import { searchKey } from './searchKey';

// ---- Roller ve ayarlar (sunucu `pos/settings.ts`) ----

export const TERMINAL_ROLES = ['CASHIER', 'ORDER', 'CUSTOMER_DISPLAY', 'KDS', 'KIOSK', 'PRINT_BRIDGE'] as const;
export type TerminalRole = (typeof TERMINAL_ROLES)[number];

export const ROLE_LABEL: Record<TerminalRole, string> = {
  CASHIER: tx('Kasa (sipariş ve ödeme)'),
  ORDER: tx('Sipariş terminali (ödeme alamaz)'),
  CUSTOMER_DISPLAY: tx('Müşteri ekranı'),
  KDS: tx('Mutfak ekranı'),
  KIOSK: tx('Kiosk'),
  PRINT_BRIDGE: tx('Yazdırma köprüsü'),
};

export const ROLE_HINT: Record<TerminalRole, string> = {
  CASHIER: tx('Sipariş alır, ödeme alır, masa ve hızlı satış yapar.'),
  ORDER: tx('Garson ya da el terminali: sipariş alır, hesabı ister; ödeme kasada alınır.'),
  CUSTOMER_DISPLAY: tx('Müşteriye dönük ekranda canlı adisyon, ödeme ve slaytlar gösterilir.'),
  KDS: tx('İstasyonun sipariş kartlarını ve hazırlık sürelerini gösterir.'),
  KIOSK: tx('Müşterinin kendi siparişi. Şubede QR ve mobil menü ayarlarından etkinleştirilir.'),
  PRINT_BRIDGE: tx('Yazıcı ve ÖKC köprüsü olarak çalışan cihaz (POS-6/POS-9).'),
};

export const canSell = (role: TerminalRole) => role === 'CASHIER' || role === 'ORDER';
export const canTakePayment = (role: TerminalRole) => role === 'CASHIER';

export interface ColorRule {
  minutes: number;
  color: string;
}

/** Ayar yapılmamış işletmenin açık dilleri. Sonra eklenenler (`de`, `fr`, `ar`, `es`) panelden açılır. */
const FIRST_LANGUAGES = ['tr', 'en', 'nl', 'ru', 'uz', 'pl', 'ro', 'sr'] as const;
export const POS_LANGUAGES = [...FIRST_LANGUAGES, 'de', 'fr', 'ar', 'es'] as const;
export type PosLanguage = typeof POS_LANGUAGES[number];

export interface PosSettingsValues {
  orderTypes?: string[];
  payButtons?: PayButton[];
  tillLinks?: TillLink[];
  orderTypeRequired?: boolean;
  /** İlk dil varsayılandır. Liste tek ayar olarak miras alınır. */
  languages: PosLanguage[];
  selfServiceTable: string;
  tableSales: boolean;
  looseRefund: boolean;
  quickSales: boolean;
  customItems: boolean;
  /** Masasız adisyon müşteri adıyla açılabilir mi. */
  namedTickets: boolean;
  /** Ödenmemiş hızlı satıştan çıkarken açık kalsın mı, iptal mi diye sorulur. */
  askQuickExit: boolean;
  deliveryShortcut: boolean;
  areaIds: string[];
  ticketNumberStart: number;
  startAreaId: string;
  startPage: 'TABLES' | 'QUICK';
  afterOrder: 'PIN' | 'TABLES' | 'STAY';
  autoLockSec: number;
  guestMix: 'OFF' | 'ADULTS' | 'CHILD';
  boardingPass: 'OFF' | 'OPTIONAL' | 'REQUIRED';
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
  kdsShowWaiter: boolean;
  kdsShowChannel: boolean;
  kdsShowStation: boolean;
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
  /** Nakit penceresinde hazır tutara dokununca ödeme alınır. */
  cashQuickPay: boolean;
  /** Adisyonda hızlı ödeme düğmeleri (tek dokunuşla kalanın tamamı). */
  fastPayment: boolean;
  /** Ödeme ekranında tutar alanı: kalan tutarla dolu ya da boş. */
  defaultPaymentAmount: 'REMAINING' | 'EMPTY';
  /** Yalnız işletme katmanında. */
  mobileTips: boolean;
  /** Misafire önerilen bahşişin biçimi; `null` yalnız kayıtlı tercihi kaldırırken gider. */
  mobileTipKind: 'PERCENT' | 'AMOUNT';
  /** Kuruş; `mobileTipKind` AMOUNT iken geçer. */
  mobileTipAmounts: number[];
  /** Önceden seçili yüzde ya da tutar; null: seçimsiz. */
  mobileTipDefault: number | null;
  /** Kasada QR ile bakiye yüklerken çıkan hazır tutarlar (kuruş); boş liste düğme göstermez. */
  topUpAmounts: number[];
  topUpDefault: number | null;
  breakQr: boolean;
  tipsEnabled: boolean;
  /** Bahşiş yüzdeleri (tam yüzde). */
  openingPresets: number[];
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
  staleNotice: boolean;
}
export type PayStep =
  | { type: 'DISCOUNT'; discountId: string }
  | { type: 'SERVICE_CHARGE'; action: 'APPLY' | 'REMOVE' }
  | { type: 'CONFIRM'; text: string }
  | { type: 'PAY'; paymentMethodId: string; note?: string }
  | { type: 'PRINT' } | { type: 'DRAWER' }
  | { type: 'GO'; to: 'TABLES' | 'QUICK' | 'PIN' };
export interface PayButton {
  name: string;
  steps: PayStep[];
  color?: string;
  wide?: boolean;
  /** Satış ekranında, adisyonun altında da görünür. */
  onTicket?: boolean;
  /** Yalnız bu kasalarda ve rollerde görünür; yoksa hepsinde. */
  terminalIds?: string[];
  roleIds?: string[];
}
/** Düğmenin gösterileceği yerler; sunucu yollamıyorsa seçenekler çizilmez. */
export interface PayButtonFor { terminals: { id: string; name: string; branchName: string }[]; roles: { id: string; name: string }[]; onTicket?: boolean }
export type SettingKey = keyof PosSettingsValues;
export type SettingSource = 'default' | 'business' | 'profile' | 'terminal';

/** Sunucuya ulaşılamadığında ya da eski sunucuda (POS-1 davranışı). */
export const DEFAULT_SETTINGS: PosSettingsValues = {
  languages: [...FIRST_LANGUAGES],
  selfServiceTable: tx('Self Servis'),
  tableSales: true,
  looseRefund: false,
  quickSales: true,
  customItems: false,
  namedTickets: true,
  askQuickExit: false,
  deliveryShortcut: true,
  areaIds: [],
  ticketNumberStart: 1,
  startAreaId: '',
  startPage: 'TABLES',
  afterOrder: 'TABLES',
  autoLockSec: 300,
  guestMix: 'OFF',
  boardingPass: 'OFF',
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
  kdsShowWaiter: true,
  kdsShowChannel: true,
  kdsShowStation: true,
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
  orderTypes: [],
  orderTypeRequired: false,
  openingPresets: [],
  tipPresets: [5, 10, 15],
  payRequiresSaved: false,
  singleFiscalReceipt: true,
  colorBase: 'LAST_ORDER',
  staleMinutes: 720,
  staleNotice: true,
  averageExcludesAccountAndTreat: false,
};

/** Panelde ayar formu: başlık, açıklama, tür. Sıra ekrandaki sıradır. */
export const SETTING_META: { key: SettingKey; label: string; hint?: string; group: 'Akış' | 'Masa' | 'Cihaz' | 'İşlemler' | 'Ödeme' }[] = [
  { key: 'languages', label: tx('Arayüz dilleri'), hint: tx('Etkin dilleri ve ilk açılış dilini seçin.'), group: tx('Akış') },
  { key: 'selfServiceTable', label: tx('Self Servis masası'), hint: tx('Masa adını veya bölüm / masa yazın. Boşsa kısayol gizlenir.'), group: tx('Masa') },
  { key: 'orderTypes', label: tx('Sipariş türleri'), hint: tx('En fazla 12 tür ekleyin. Ad değiştirir veya silerseniz bağlı fiyat listelerini ve kampanyaları kontrol edin.'), group: tx('Akış') },
  { key: 'orderTypeRequired', label: tx('Ödemeden önce sipariş türü seçimini zorunlu tut'), group: tx('Akış') },
  { key: 'tableSales', label: tx('Masalı satış'), group: tx('Akış') },
  { key: 'customItems', label: tx('Menü dışı ürün satışı'), group: tx('Akış') },
  { key: 'looseRefund', label: tx('Fişsiz iade'), hint: tx('Adisyon bulunamadığında kullanılır. Hesap sahibi dışındaki çalışanlar için başka bir yetkilinin onayı gerekir.'), group: tx('Akış') },
  { key: 'quickSales', label: tx('Hızlı (masasız) satış'), group: tx('Akış') },
  { key: 'namedTickets', label: tx('Masasız satışta isme adisyon aç'), hint: tx('Kapalıysa masasız adisyona müşteri adı yazılamaz. Masadaki müşteri adı etkilenmez.'), group: tx('Akış') },
  { key: 'askQuickExit', label: tx('Ödenmemiş hızlı satıştan çıkarken sor'), hint: tx('Kasiyer satışı açık bırakır ya da iptal eder. İsme açılan adisyonda sorulmaz.'), group: tx('Akış') },
  { key: 'deliveryShortcut', label: tx('Paket servisi kasada göster'), hint: tx('Kısayolu gizlemek sipariş kanallarını kapatmaz. Bekleyen sipariş varsa kısayol görünür.'), group: tx('Akış') },
  { key: 'areaIds', label: tx('Görünecek bölümler'), hint: tx('Bu kasada gösterilecek en fazla 50 bölüm seçin. Bu ayar personel yetkilerini değiştirmez.'), group: tx('Masa') },
  { key: 'startPage', label: tx('PIN sonrası açılış'), group: tx('Akış') },
  { key: 'ticketNumberStart', label: tx('İlk adisyon numarası'), hint: tx('1 ile 9.999.999 arasında bir tam sayı girin. Mevcut adisyon numarası geri gitmez.'), group: tx('Masa') },
  { key: 'startAreaId', label: tx('Açılış bölümü'), group: tx('Masa') },
  { key: 'afterOrder', label: tx('Masada "Kaydet" sonrası'), group: tx('Akış') },
  { key: 'autoLockSec', label: tx('Hareketsizlikte PIN ekranına dön'), group: tx('Akış') },
  { key: 'boardingPass', label: tx('Biniş kartı'), hint: tx('Havalimanındaki satışta biniş kartı okutulur ya da uçuş numarası yazılır. Yolcunun adı kaydedilmez.'), group: tx('Akış') },
  { key: 'askGuestCount', label: tx('Masa açılışında kişi sayısı sor'), group: tx('Masa') },
  { key: 'guestMix', label: tx('Kişi sayısı'), group: tx('Masa') },
  { key: 'guestCountRequired', label: tx('Kişi sayısı zorunlu'), group: tx('Masa') },
  { key: 'askCustomerName', label: tx('Masa açılışında müşteri adı sor'), group: tx('Masa') },
  { key: 'multiTicket', label: tx('Bir masada birden çok adisyon'), group: tx('Masa') },
  { key: 'closeTableOnPay', label: tx('Ödeme bitince masa boşalsın'), hint: tx('Kapalıysa masa "temizlenecek" olur; temizlendi diyene kadar boş görünmez.'), group: tx('Masa') },
  { key: 'showOpenTickets', label: tx('Açık adisyonlar listesini göster'), group: tx('Masa') },
  { key: 'myTablesTab', label: tx('"Benim masalarım" sekmesi'), hint: tx('Giriş yapan personelin garsonu olduğu masalar.'), group: tx('Masa') },
  { key: 'showWaiterOnCard', label: tx('Masa kartında garson adı'), group: tx('Masa') },
  { key: 'colorRules', label: tx('Renk zamanlayıcısı'), hint: tx('Süre aşılınca masa kutusunda "72 dk sipariş yok" gibi bir yazı çıkar. Kasada kutunun rengi yalnız boş, dolu ve hesap istedi durumunu gösterir. Bölüm kendi süresini tanımlayabilir.'), group: tx('Masa') },
  { key: 'staleMinutes', label: tx('Uzun açık adisyon uyarısı'), hint: tx('Bu süreden uzun açık kalan adisyon masa kartında ve açık adisyonlarda uyarıyla işaretlenir ("Uyarılı" süzgeci).'), group: tx('Masa') },
  { key: 'staleNotice', label: tx('Uzun açık adisyonu yöneticiye bildir'), hint: tx('Adisyon işletmenin uzun açık adisyon süresini aşınca şubenin yöneticisine gün içinde bir kez bildirim gider. Gün sonu bildirimi ayrıca sürer.'), group: tx('Masa') },
  { key: 'colorBase', label: tx('Renk zamanlayıcısı neye göre saysın'), hint: tx('Son siparişten: masa yeni sipariş verince süre sıfırlanır. Hesap isteyen masada bekleme yazısı çıkmaz.'), group: tx('Masa') },
  { key: 'layout', label: tx('Ekran yerleşimi'), group: tx('Cihaz') },
  { key: 'showImages', label: tx('Ürün görseli göster'), hint: tx('Satış ekranında ürün kartlarındaki fotoğrafları gösterir.'), group: tx('Cihaz') },
  { key: 'marketplaceWatch', label: tx('Yemek platformu siparişlerini otomatik eşitle'), group: tx('Cihaz'),
    hint: tx('Bu terminalde satış ekranı açık ve görünürken test köprüsü üzerinden siparişler alınır. Kanalda otomatik kabul açıksa gelen siparişler otomatik kabul edilir.') },
  { key: 'orderBell', label: tx('Yeni siparişte zil'), hint: tx('Mutfak ve paket siparişleriyle (POS-6/7) çalışır.'), group: tx('Cihaz') },
  { key: 'hideSoftKeyboard', label: tx('Ekran klavyesini gizle'), hint: tx('Barkod okuyuculu kasalarda sistem klavyesi açılmaz.'), group: tx('Cihaz') },
  { key: 'kdsShowWaiter', label: tx('Mutfak kartında garsonu göster'), group: tx('Cihaz') },
  { key: 'kdsShowChannel', label: tx('Mutfak kartında sipariş kanalını göster'), group: tx('Cihaz') },
  { key: 'kdsShowStation', label: tx('Mutfak kartında istasyonu göster'), group: tx('Cihaz') },
  { key: 'waiterCalls', label: tx('Garson çağrısı bildirimi alır'), hint: tx('QR menüyle (POS-7) çalışır.'), group: tx('Cihaz') },
  { key: 'waiterCallBell', label: tx('Garson çağrısında zil'), hint: tx('QR menüyle (POS-7) çalışır.'), group: tx('Cihaz') },
  // D1a
  { key: 'afterPayment', label: tx('Ödeme bitince'), hint: tx('"Ödeme alındı" ekranından sonra açılacak ekran.'), group: tx('Akış') },
  { key: 'onScreenKeyboard', label: tx('Uygulamanın ekran klavyesi'), hint: tx('Kasada arama, müşteri, tutar ve not alanlarında uygulama klavyesini kullanır. Kapalıyken dokunmatik PC’de not klavyesi gerektiğinde açılır. Telefon ve tablette notlar cihaz klavyesiyle başlar.'), group: tx('Cihaz') },
  { key: 'keepChoiceOpen', label: tx('Seçenek penceresi eklemeden sonra açık kalsın'), hint: tx('Bar gibi aynı üründen art arda çeşit girilen terminallerde açın. Kasiyer pencerede değiştirirse o terminalde onun tercihi geçer.'), group: tx('Akış') },
  { key: 'splitOptionsPerUnit', label: tx('Seçenekleri adet boyunca dağıt (bütün ürünlerde)'), hint: tx('Birden çok adet eklenirken her adedin seçimi ayrı sorulur. Kapalıyken ürünün kendi ayarı geçer.'), group: tx('Akış') },
  { key: 'noteOnTreat', label: tx('İkramda açıklama zorunlu'), hint: tx('Sebep seçimi her zaman sorulur; bu ayar ek olarak açıklama ister.'), group: tx('İşlemler') },
  { key: 'noteOnVoid', label: tx('İptalde açıklama zorunlu'), group: tx('İşlemler') },
  { key: 'noteOnWaste', label: tx('Zayide açıklama zorunlu'), group: tx('İşlemler') },
  { key: 'noteOnCancel', label: tx('Adisyon iptalinde açıklama zorunlu'), group: tx('İşlemler') },
  { key: 'noteOnDiscount', label: tx('İndirimde açıklama zorunlu'), group: tx('İşlemler') },
  { key: 'noteOnPriceChange', label: tx('Fiyat değiştirmede açıklama zorunlu'), group: tx('İşlemler') },
  // POS-5: ödeme
  { key: 'autoCloseOnPaid', label: tx('Ödeme tamamlanınca adisyonu kapat'), hint: tx('Kapalıysa kalan sıfırlansa da adisyon açık kalır; "Adisyonu kapat" ile kapanır. Kapanış her durumda tutar eşitliği ister.'), group: tx('Ödeme') },
  { key: 'confirmPayment', label: tx('Ödemeden önce onay sor'), hint: tx('Ödeme düğmesinden sonra "Emin misiniz?" sorulur.'), group: tx('Ödeme') },
  { key: 'fastPayment', label: tx('Hızlı ödeme düğmeleri'), hint: tx('Adisyonda hızlı ödeme işaretli yöntemlerle tek dokunuşla kalanın tamamı alınır.'), group: tx('Ödeme') },
  { key: 'cashQuickPay', label: tx('Hazır nakit tutarına dokununca ödemeyi al'), hint: tx('Nakit penceresinde ₺100, ₺200 gibi düğmeye dokunmak yeter; para üstü ödeme alınınca yazar. Zorunlu not ve nakit sınırı yine sorulur.'), group: tx('Ödeme') },
  { key: 'defaultPaymentAmount', label: tx('Ödeme tutarının başlangıcı'), hint: tx('Ödeme ekranında tutar alanı kalanla dolu mu gelsin, boş mu.'), group: tx('Ödeme') },
  { key: 'breakQr', label: tx('Satış terminalinde mola QR kodu'), hint: tx('PIN ve mesai ekranında mola kodu gösterilir. Personel uygulamasındaki mola hakkı değişmez.'), group: tx('Cihaz') },
  { key: 'mobileTips', label: tx('Mobil menüde bahşiş öner'), hint: tx('Masada fiyatı görünen sepette bahşiş seçeneklerini gösterir. Ödeme kasada yapılır; üye uygulamasından ödenirse seçilen bahşiş de karttan çekilir.'), group: tx('Ödeme') },
  { key: 'mobileTipKind', label: tx('Misafire bahşiş önerisi'), hint: tx('Yüzde seçiliyse aşağıdaki bahşiş yüzdeleri geçer.'), group: tx('Ödeme') },
  { key: 'mobileTipAmounts', label: tx('Misafire önerilen bahşiş tutarları'), hint: tx('En çok 5 tutar.'), group: tx('Ödeme') },
  { key: 'mobileTipDefault', label: tx('Misafire önceden seçili bahşiş'), hint: tx('Misafirin ekranında işaretli gelir; sepet toplamına eklenmez.'), group: tx('Ödeme') },
  { key: 'topUpAmounts', label: tx('Hazır yükleme tutarları'), hint: tx('Kasada müşteri hesabına QR ile bakiye yüklerken çıkan düğmeler. En çok 6 tutar; boşsa düğme çıkmaz.'), group: tx('Ödeme') },
  { key: 'topUpDefault', label: tx('Önceden seçili yükleme tutarı'), hint: tx('Yükleme kutusu bu tutarla açılır; kasiyer değiştirebilir.'), group: tx('Ödeme') },
  { key: 'tipsEnabled', label: tx('Bahşiş alınır'), hint: tx('Yalnız "Bahşiş alınabilir" işaretli yöntemlerde. Bahşiş adisyon toplamına ve ciroya girmez.'), group: tx('Ödeme') },
  { key: 'openingPresets', label: tx('Açılış kasası'), group: tx('Ödeme') },
  { key: 'tipPresets', label: tx('Bahşiş yüzdeleri'), hint: tx('Ödeme ekranındaki hızlı bahşiş düğmeleri (en çok 5, 1–100).'), group: tx('Ödeme') },
  { key: 'payRequiresSaved', label: tx('Ödemeye geçmeden önce kalemler kaydedilmiş olmalı'), hint: tx('Kapalıysa ödemede taslak kalemler kendiliğinden kayda geçer.'), group: tx('Ödeme') },
  { key: 'averageExcludesAccountAndTreat', label: tx('Cari ödemeler ve ikramlar ortalamaya katılmasın'), hint: tx('Anasayfadaki ortalama sepet hesabında cari hesaba yazılan ve tamamı ikram edilen adisyonlar sayılmaz. Ciro ve adisyon sayısı değişmez.'), group: tx('Ödeme') },
  { key: 'singleFiscalReceipt', label: tx('Kısmi ödemede tek mali fiş'), hint: tx('Mali fiş (ÖKC) bağlantısıyla (POS-9) çalışır; ayar şimdiden kaydedilir.'), group: tx('Ödeme') },
];

/** POS-5: ödeme tutarı başlangıcı. */
/** Yalnız işletme genelinde yazılan, eski sunucuda olmayan bahşiş önerisi ayarları. */
export const MOBILE_TIP_KEYS = ['mobileTipKind', 'mobileTipAmounts', 'mobileTipDefault'] as const satisfies readonly SettingKey[];
export const TOP_UP_KEYS = ['topUpAmounts', 'topUpDefault'] as const satisfies readonly SettingKey[];
/** Yalnız işletme genelinde seçilen, eski sunucuda bulunmayan tercihler. */
export const isBusinessChoiceKey = (k: SettingKey) => ([...MOBILE_TIP_KEYS, ...TOP_UP_KEYS] as readonly SettingKey[]).includes(k);
export const MOBILE_TIP_KIND_LABEL = { PERCENT: tx('Yüzde'), AMOUNT: tx('Tutar') } as const;
export const DEFAULT_PAYMENT_AMOUNT_LABEL = { REMAINING: tx('Kalan tutar'), EMPTY: tx('Boş') } as const;
/** D3-13: renk zamanlayıcısı tabanı (Kardo son siparişten sayar, K kod/A:145). */
export const COLOR_BASES = ['LAST_ORDER', 'OPENED'] as const;
export type ColorBase = (typeof COLOR_BASES)[number];
export const COLOR_BASE_LABEL: Record<ColorBase, string> = { LAST_ORDER: tx('Son siparişten'), OPENED: tx('Masa açılışından') };

// Yazdırma tercihleri işletmenin yazdırma sayfasında yönetilir.
export const PRINT_LINKS = [
  { key: 'orderBellNumber', label: tx('Sipariş zil numarası tanımla'), hint: tx('Numara sorulması için zil numarasını Elle olarak seçin.'), group: tx('Akış') },
  { key: 'billPrintColor', label: tx('Hesap yazdırılınca masa rengi'), hint: tx('Hesap fişi basılınca masa 5 dakika "Hesap basıldı" yazar.'), group: tx('Masa') },
];

export const BOARDING_PASS_LABEL = { OFF: tx('Sorulmaz'), OPTIONAL: tx('İstenirse yazılır'), REQUIRED: tx('Ödemeden önce zorunlu') } as const;
export const START_PAGE_LABEL = { TABLES: tx('Masa planı'), QUICK: tx('Hızlı satış') } as const;
export const AFTER_ORDER_LABEL = { PIN: tx('PIN ekranı'), TABLES: tx('Masa planı'), STAY: tx('Adisyonda kal') } as const;
export const AFTER_PAYMENT_LABEL = { AUTO: tx('Masadan geldiyse masa planı, değilse yeni satış'), TABLES: tx('Masa planı'), PIN: tx('PIN ekranı') } as const;
export const LAYOUT_LABEL = { AUTO: tx('Ekrana göre'), DESKTOP: tx('Bilgisayar'), TABLET: tx('Tablet'), PHONE: tx('Telefon') } as const;
/** Kardo'nun 10–180 sn seçenekleri ve POS-1'in 5 dk'sı; 0 = kapalı. */
export const AUTO_LOCK_CHOICES = [0, 10, 20, 30, 60, 90, 120, 180, 300, 600, 900] as const;

export function autoLockText(sec: number): string {
  if (!sec) return translate('Kapalı');
  if (sec < 60) return translate('{n} sn', { n: sec });
  return sec % 60 ? translate('{m} dk {s} sn', { m: Math.floor(sec / 60), s: sec % 60 }) : translate('{n} dk', { n: sec / 60 });
}

/** GET /pos/terminal/settings (ve /pos/terminal yanıtındaki `settings`). */
export interface TerminalSettings {
  role: TerminalRole;
  roleLabel: string;
  profile: { id: string; name: string } | null;
  bridge: { id: string; name: string } | null;
  settings: PosSettingsValues;
  /** Açık kasa dillerinin tam listesi; `settings.languages` eski ekranın bildikleridir. Eski sunucu göndermez. */
  languages?: PosLanguage[];
  source: Record<SettingKey, SettingSource>;
  version: string;
  /** Giriş yapan personelin ek yetkileri (yalnız `/pos/terminal/settings`). */
  can?: { reservation?: boolean; assistant?: boolean; takeover: boolean; stockOut: boolean; assignWaiter: boolean; /** D1-3: panelde terminal ayarları (POS_MANAGE). */ manage?: boolean };
  /** POS-10a/10b: işletmenin çevrimdışı satış ayarı (eski sunucuda yok). */
  offline?: OfflineSettings;
}

/** POS-10a/10b: işletmenin çevrimdışı satış ayarı (`PUT /pos/settings { offline }`). */
export interface OfflineSettings {
  enabled: boolean;
  maxMinutes: number;
  allowCash: boolean;
  /** Eski sunucu alanı döndürmez. */
  moveTable?: boolean;
  /** Kesintide indirim, ikram, iptal, zayi. Eski sunucu alanı döndürmez. */
  allowOps?: boolean;
  /** POS-10b: kesikken kart "sonra eşle". */
  cardLater?: boolean;
  /** POS-10b: bağlantı gelince mutfağa gönderme. */
  kitchenOnSync?: 'AUTO' | 'ASK';
}

/**
 * Satış ekranı kesintide indirim, ikram, iptal ve zayiyi kuyruğa yazabiliyor mu?
 * Kasa tarafı gelene kadar kapalı: panel, karşılığı olmayan ayarı göstermez.
 */
export const TILL_OFFLINE_OPS: { ready: boolean } = { ready: true };

/** GET /pos/settings?businessId (panel). */
export interface PosSettingsAdmin {
  business: { id: string; name: string };
  settings: Partial<PosSettingsValues>;
  payButtonFor?: PayButtonFor;
  /** Bağlantı düğmesinin konabildiği ekranlar; yoksa sunucu ekran, renk ve boyu bilmiyor. */
  tillLinkFor?: { screens: string[] };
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
  UMBRELLA: tx('Şemsiye'),
  CASHIER: tx('Kasa'),
  DOOR_OPEN: tx('Kapı (açık)'),
  POOL: tx('Havuz'),
  EXTINGUISHER: tx('Yangın söndürücü'),
  DOOR_CLOSED: tx('Kapı (kapalı)'),
  PALLET: tx('Palet'),
  DIVIDER_H: tx('Bölücü (yatay)'),
  DIVIDER_V: tx('Bölücü (dikey)'),
  WC: tx('Tuvalet'),
  BAR: tx('Bar'),
  KITCHEN: tx('Mutfak'),
  PLANT: tx('Bitki'),
  STAIRS: tx('Merdiven'),
  WINDOW: tx('Pencere'),
  LABEL: tx('Yazı'),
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
  /** Bağlı gelir merkezi; alan yoksa sunucu eskidir. */
  revenueCenterId?: string | null;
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
    if (!key) return translate('Masa adı boş olamaz.');
    if (names.has(key)) return translate('"{name}" adı iki masada kullanılmış.', { name: t.name });
    names.add(key);
    const f = footprint(t);
    if (f.x < 0 || f.y < 0 || f.x + f.w > grid.cols || f.y + f.h > grid.rows) return translate('"{name}" ızgaranın dışına taşıyor.', { name: t.name });
    const hit = boxes.find((b) => overlaps(b.f, f));
    if (hit) return translate('"{name}" ile "{name2}" üst üste geliyor.', { name: t.name, name2: hit.name });
    boxes.push({ name: t.name, f });
  }
  for (const x of fixtures) {
    const f = footprint(x);
    if (f.x < 0 || f.y < 0 || f.x + f.w > grid.cols || f.y + f.h > grid.rows) return translate('Bir aksesuar ızgaranın dışına taşıyor.');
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
    if (hit) return translate('"{fixtureName}" aksesuarı "{name}" masasının üstüne biniyor.', { fixtureName: fixtureName(x), name: hit.name });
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
  EMPTY: tx('Boş'),
  DIRTY: tx('Temizlenecek'),
  WAITING: tx('Sipariş bekliyor'),
  OPEN: tx('Açık'),
  BILL: tx('Hesap istedi'),
  PAYING: tx('Ödeme alınıyor'),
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
  paymentConflict?: boolean;
  ownerMembershipId?: string | null;
  amountUnknown?: boolean;
  fromHub?: boolean;
  /** Sunucu tutar ve adet yerine sıfır döndürür. Bu tutar bir bakiye değildir. */
  hidden?: boolean;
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
  /** Sıradaki marşın gönderilmesi gereken an; eski sunucuda yok. */
  courseDueAt?: string | null;
  lock: TicketLock | null;
  /** POS-10a: çevrimdışı açılmış (sunucuya henüz ulaşmamış) adisyonun geçici numarası (`number` 0). */
  tempNumber?: number;
}

export interface FloorTable {
  /** Alan yoksa eski sunucu, null ise yaklaşan rezervasyon yok. */
  reservation?: { id: string; name: string; partySize: number; startsAt: string; minutesUntil: number; late: boolean } | null;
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
  startAreaId?: string | null;
  areas: FloorArea[];
  dayClosed?: boolean;
  /** Mesaiden çıkmış, açık adisyonu kalmış garsonlar (yalnız devredebilen kişiye gelir). */
  leftWaiters?: { membershipId: string; at: string }[];
  quickTickets: FloorTicket[];
}

const RANK: Record<TableState, number> = { EMPTY: 0, DIRTY: 1, WAITING: 2, OPEN: 3, BILL: 4, PAYING: 5 };

export function ticketState(t: { hidden?: boolean; itemCount: number; billRequestedAt: string | null; payingAt: string | null }): TableState {
  if (t.payingAt) return 'PAYING';
  if (t.billRequestedAt) return 'BILL';
  return t.hidden || t.itemCount > 0 ? 'OPEN' : 'WAITING';
}

export function tableState(tickets: { hidden?: boolean; itemCount: number; billRequestedAt: string | null; payingAt: string | null }[], dirtyAt: string | null): TableState {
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
  if (min < 60) return translate('{n} dk', { n: min });
  return min % 60 ? translate('{h} sa {m} dk', { h: Math.floor(min / 60), m: min % 60 }) : translate('{h} sa', { h: min / 60 });
}

/** Etkin kira mı (süresi sunucu saatine göre dolmamış). */
export const lockActive = (lock: TicketLock | null | undefined, now: number) => !!lock && new Date(lock.expiresAt).getTime() > now;

/** Kira bu kişinin mi (personel bazlı). */
export const lockedByOther = (lock: TicketLock | null | undefined, membershipId: string, now: number) => lockActive(lock, now) && lock!.membershipId !== membershipId;

/** Masa planında "Benim masalarım": garsonu ben olduğum açık adisyonu olan masalar. */
export const isMine = (t: FloorTable, membershipId: string) => t.tickets.some((x) => x.waiterMembershipId === membershipId);

/** Masa kartı ve listede aramak için: "5", "bahçe 3" gibi. */
export function matchTable(t: { name: string }, area: { name: string }, q: string): boolean {
  const query = searchKey(q);
  if (!query) return true;
  const name = searchKey(t.name);
  const all = `${searchKey(area.name)} ${name}`;
  // Her kelime eşleşmeli; sayı masa numarasıyla tam eşleşir ("3" Masa 13'ü bulmaz).
  return query.split(' ').every((w) => (/^\d+$/.test(w) ? name.replace(/\D/g, '') === w || name === w : all.includes(w)));
}

/** Uzun süre açık adisyon eşiği (dk): Kardo'da 19 saatlik adisyon uyarısız kalıyordu. */
export const STALE_MINUTES = 12 * 60;

export type TicketWarning = 'PAYMENT_CONFLICT' | 'STALE' | 'NEGATIVE' | 'ZERO' | 'COURSE';
export const TICKET_WARNING_LABEL: Record<TicketWarning, string> = {
  PAYMENT_CONFLICT: tx('Çakışma'),
  STALE: tx('12 saatten uzun açık'),
  NEGATIVE: tx('Toplam eksi'),
  ZERO: tx('Kalemli ama toplam sıfır'),
  COURSE: tx('Sıradaki marş bekliyor'),
};

/** C·P3-17: eşik seçenekleri (dk) ve etiket. */
export const STALE_CHOICES = [30, 45, 60, 90, 120, 240, 360, 480, 720, 960, 1440, 2880] as const;
export const staleText = (min: number) => (min % 60 ? durationText(min) : translate('{n} saat', { n: min / 60 }));
/** Uyarı metni; uzun açık eşiği ayardan. */
export const warningText = (w: TicketWarning, staleMin: number = STALE_MINUTES) => (w === 'PAYMENT_CONFLICT' ? translate('Ödeme') + ' · ' + translate(TICKET_WARNING_LABEL[w]) : w !== 'STALE' ? translate(TICKET_WARNING_LABEL[w]) : staleMin % 60 ? translate('{durationText} üstü açık', { durationText: durationText(staleMin) }) : translate('{deger} saatten uzun açık', { deger: staleMin / 60 }));

/** Adisyon anomalisi: çok uzun açık (eşik ayardan), eksi toplam, kalemli ama sıfır toplam, gönderilmesi unutulan marş. */
export function ticketWarnings(t: { paymentConflict?: boolean; hidden?: boolean; openedAt: string; total: number; itemCount: number; courseDueAt?: string | null }, now: number, staleMin: number = STALE_MINUTES): TicketWarning[] {
  const out: TicketWarning[] = [];
  if (t.paymentConflict && !t.hidden) out.push('PAYMENT_CONFLICT');
  if ((minutesSince(t.openedAt, now) ?? 0) >= staleMin) out.push('STALE');
  if (t.total < 0) out.push('NEGATIVE');
  else if (t.total === 0 && t.itemCount > 0) out.push('ZERO');
  if (t.courseDueAt && !t.hidden && now >= Date.parse(t.courseDueAt)) out.push('COURSE');
  return out;
}

export const TABLE_SORTS = ['DEFAULT', 'STATE', 'LAST_ORDER', 'OPEN_LONGEST', 'TOTAL'] as const;
export type TableSort = (typeof TABLE_SORTS)[number];
export const TABLE_SORT_LABEL: Record<TableSort, string> = {
  DEFAULT: tx('Yerleşim sırası'),
  STATE: tx('Durum (dolu önce)'),
  LAST_ORDER: tx('Son sipariş'),
  OPEN_LONGEST: tx('En uzun açık'),
  TOTAL: tx('Tutar'),
};
export const TABLE_FILTERS = ['ALL', 'OPEN', 'EMPTY', 'BILL', 'ALERT'] as const;
export type TableFilter = (typeof TABLE_FILTERS)[number];
export const TABLE_FILTER_LABEL: Record<TableFilter, string> = { ALL: tx('Tümü'), OPEN: tx('Dolu'), EMPTY: tx('Boş'), BILL: tx('Hesap istedi'), ALERT: tx('Uyarılı') };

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
export function stockOutWhen(iso: string, timeZone: string, now = Date.now(), short = false, say?: (tr: string, english: string) => string): string {
  const date = new Date(iso);
  const time = date.toLocaleTimeString(currentLocale(), { timeZone, hour: '2-digit', minute: '2-digit' });
  const day = (d: Date) => d.toLocaleDateString(currentLocale(), { timeZone });
  if (day(date) === day(new Date(now))) return `${say ? say('bugün', 'today') : short ? translate('bugün') : translate('Bugün')} ${time}`;
  return `${date.toLocaleDateString(currentLocale(), { timeZone, day: 'numeric', month: short ? 'short' : 'long' })} ${time}`;
}
