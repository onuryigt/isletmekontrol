import { currentLocale, tx } from '../../../i18n';
import type { FeedbackTopic, FeedbackTopicCounts } from '../../../lib/feedbackTopics';
import type { TicketStatus, UnitSelection } from '../../../lib/pos';

export interface Line extends UnitSelection { menuItemId: string; quantity: number }
export type Address = { label?: string; contact?: string; id: string; address: string; neighborhood?: string; note: string; location: string; expiresAt: string };
export interface Customer {
  id: string; name: string; kind: string; phone: string; addresses: Address[];
  last?: { items: Line[]; addressId?: string; paymentChannel: string; note: string; createdAt: string; ticket: { orderType: string; total: number | null } } | null;
}
/** Kart geçmişindeki sipariş (docs/sozlesme/musteri-karti.md). `repeat` yalnız paket siparişinde doludur. */
export interface PastOrder { ticketId: string; number: number; at: string; status: string; total: number; items: { name: string; quantity: number }[]; repeat?: Customer['last'] }
export type Staff = { membershipId: string; name: string };
export type Branch = { scheduledOrders?: boolean; phone: boolean; assign: boolean; requireMinutes: boolean; printOnAccept: boolean; alertMinutes: number; minimum: number; retention: number; couriers: string[]; courierLimit?: number; courierMinutes?: number };
export type Platform = {
  serverWatch?: boolean;
  serverStatus?: {
    lastOk: string | null; failed: boolean; waiting: number; conflicts: number;
    samples?: { externalId: string; conflict: boolean; receivedAt: string }[];
  };
  driver?: 'bridge'; platform: string; configured: boolean; last: string | null; unmatched: number; enabled: boolean; autoAccept: boolean; minutes: number; alertMinutes: number; remoteBranch: string; commissionBp: number; commission?: { rateBp: number | null; history: { from: string | null; rateBp: number | null; byName: string }[] }; mappings: { code: string; itemId: string }[] };
export type Product = { id: string; name: string; imageUrl?: string };
/** Ürünün bir menüde görünen adı, görseli ve sırası; boş alan ürünün kendisininkidir. */
export type ChannelContent = { name?: string | null; names?: Record<string, string> | null; imageUrl?: string | null; rank?: number | null };
export type QrProduct = {
  /** Uygulamada görünürlük; null ya da yoksa QR menüdeki geçer. */
  showOnApp?: boolean | null;
  /** Şubeye özel hazırlama süresi (dakika); null: katalogdaki. */
  prepMinutes?: number | null;
  /** Kartın üstünde boydan boya görünen görsel. */
  wideImageUrl?: string | null;
  channels?: Record<string, ChannelContent | null | undefined> | null;
  tag?: string; itemId: string; hidden: boolean; rank: number; calories?: number; allergens: string; description: string; from?: string; to?: string; days?: number[] };
export type Style = { requireName?: boolean; /** "Bana öner" açık: işletme ürün önerilerini kapatmamış. */ suggest?: boolean; /** Misafir masadaki hesabını menüde görür. */ showBill?: boolean; /** Masada birden çok açık hesap var. */ billShared?: boolean; /** Çağrı misafirin payını da taşır. */ billShares?: boolean; kiosk?: boolean; direct?: boolean; slides?: string[]; instagram?: string; facebook?: string; website?: string; published: boolean; orders: boolean; calls: boolean; gps: boolean; validateProductRequest: boolean; showRequestPrice: boolean; start: string; end: string; color: string; theme: string; wifi: string; wifiQr?: boolean; social: string; reviews: string; logo: string; cover: string };
export const bridgeChannels = ['GETIR', 'YEMEKSEPETI', 'MIGROS', 'TRENDYOL'];
export interface Panel {
  /** Varsa kaçan telefonların sonucu okunur. */
  missedCallReport?: boolean;
  /** Sunucu geçmiş turlardan kurye paket sınırı önerebiliyor. */
  courierLimitAdvice?: boolean;
  /** Varsa teslimat bölgesi ve kurye paket sınırı yazılabilir. */
  acceptsZones?: boolean;
  /** Varsa menü içeriği taslakta düzenlenip yayımlanır. */
  acceptsMenuDraft?: boolean;
  /** Varsa QR menüde fiyatın döviz karşılığı açılabilir. */
  acceptsForeignPrices?: boolean;
  /** Varsa misafirin hesabını menüde görmesi açılabilir. */
  acceptsGuestBill?: boolean;
  /** Varsa uygulama menüsünün şube ayarı yazılabilir. */
  acceptsAppSettings?: boolean;
  /** Varsa kioskun ayarları ve "bugün satılan" sayacı yazılabilir. */
  acceptsKioskSettings?: boolean;
  acceptsKioskMembers?: boolean;
  acceptsSalesCounter?: boolean;
  /** İşletmenin kendi satış kanalları; alan yoksa sunucu eskidir. */
  ownChannels?: { name: string; commission: NonNullable<Platform['commission']> }[];
  /** Varsa ürüne menüye özel ad ve görsel verilebilir. */
  contentChannels?: string[];
  /** Varsa ürünler menüye özel sıralanabilir. */
  channelRank?: boolean;
  /** Varsa ürüne ayrı geniş görsel verilebilir. */
  acceptsWideImage?: boolean;
  /** Varsa misafirin gördüğü fiyatın kaynağı seçilir. */
  priceSources?: string[];
  printPolicy?: Record<'delivery' | 'takeaway' | 'cancelDelivery' | 'cancelTakeaway', 'ON' | 'OFF' | 'NO_RULE'>;
  bridgeMode?: boolean;
  labels: Record<string, string>; branch: Branch; qr: Style & { products: QrProduct[] }; receivers: string[]; fallbackReceivers?: string[]; staff: Staff[];
  platforms: Platform[]; items: Product[]; links: { id: string | null; name: string; url: string }[];
  targets: { target: string; name: string; price: number }[]; prices: { channel: string; target: string; price: number }[];
}
export type Shift = Staff & { full?: boolean; id: string; canHandOver?: boolean; cash: number | null; closedAt: string | null; active: number; daily: number; averageMinutes: number | null };
export interface Together {
  /** `COURIER`: paketler zaten aynı kuryede. */
  by: 'PLACE' | 'ZONE' | 'COURIER'; name: string | null;
  orders: { id: string; number: number; address?: string | null }[]; soon: { number: number; minutes: number }[]; couriers: { shiftId: string; numbers: number[] }[];
}
export type Order = {
  courierLate?: boolean; courierWait?: number | null;
  /** Aynı yöne giden öteki paketler; alan yoksa sunucu birlikte göndermeyi bilmez. */
  together?: Together | null;
  zoneName?: string | null; deliveryFee?: number;
  typeName?: string | null;
  remoteCancelled?: boolean;
  ticketId?: string;
  ticketStatus?: TicketStatus;
  courierReceipt?: { requestId: string; status: 'ACCEPTED' | 'REJECTED' | 'PENDING' | 'CANCELLED'; reference?: string };
  id: string; number: number; total: number; orderType: string; channel: string; paymentChannel: string; status: string; externalId?: string;
  collected: boolean; name?: string; phone?: string; address?: string; location?: string; addressLabel?: string; contact?: string; addressNote?: string; note?: string;
  group?: string; scheduled: boolean; age: number; late: boolean; urgent: boolean; promisedAt?: string; timeSource?: 'CHOSEN' | 'ESTIMATED' | 'UNKNOWN' | null; kitchenAt?: string; kitchenDue?: string;
  courier: string; shiftId?: string; reason?: string; nextActions: string[]; reasons: string[];
  lines: { name: string; saleUnit?: string; quantity: number; total: number; note?: string }[]; timeline: { action: string; at: string; by: string }[];
};
export interface Board {
  acceptsZones?: boolean; zonesActive?: boolean;
  acceptsTypeName?: boolean;
  /** Yoğun durumu; `acceptsBusy` yoksa sunucu bilmiyordur. */
  acceptsBusy?: boolean; busy?: { until: string; extra: number; stop: boolean } | null;
  bridgeMode?: boolean;
  bridgePlatforms?: string[];
  demoSettings?: { simulateCalls: boolean };
  labels: Record<string, string>; counts: Record<string, number>; orders: Order[]; couriers: Shift[]; staff: Staff[];
  platforms: { platform: string; state: string; minutes?: number }[]; prepMinutes?: number[]; urgent: string[]; courierLate?: string[]; branch: Branch; timezone: string; canManage: boolean;
  closing?: { cashFromCouriers: number; payments: { paymentChannel: string; total: number }[] };
  reportRange?: { from: string; to: string };
  /** Şubede kendi satış kanalına komisyon girilmiş; kanal tablosu onu düşmez. */
  ownCommission?: boolean;
  channels?: { channel: string; count: number; shareBp: number; gross: number; deliveryFee?: number; commission: number | null; net: number | null; commissionMissing?: number; profit: number | null; acceptSeconds: number | null; rejected: number; cancelled: number; cancelBp: number; reasons: Record<string, number> }[];
}
export interface Inbox {
  marketplace?: { channels: string[]; pending: number; cancelled: number };
  orderBellIds?: string[];
  bell: boolean; tables: { id: string; name: string }[];
  calls: { id: string; kind: string; table?: string; tableId: string; phone?: string; createdAt?: string; /** Hesap isteyen misafirin seçimi. */ payBy?: string | null; people?: number | null; /** Payını seçen misafirler ve onların yanında payını söylemeden hesap isteyenler. */ shares?: { payBy: string; amount?: number; people?: number }[]; currency?: string }[];
  missedCalls?: { id: string; phone: string; createdAt: string }[];
  requests: { guestName?: string; id: string; name: string; number: number; table: string; selection: Line; lines?: (Line & { name: string; saleUnit?: string; componentText?: string })[] }[];
}
export type { FeedbackTopic };
export interface QrReport {
  timezone: string;
  feedback: { id?: string; stars?: number; mood?: string; recommend?: boolean; comment?: string; createdAt: string; table?: string | null; complaint?: { id: string; number: number } | null; seenAt?: string | null; seenBy?: string | null;
    /** Puanı veren masanın hesabı; belli değilse `null`. `wait`: mutfakta en uzun bekleyen ürün (dakika). */ bill?: { number: number; products: string[]; wait: number | null } | null;
    /** Memnun kalmayanın yorumunda geçen konular. */ topics?: FeedbackTopic[] }[];
  /** Memnun kalmayanların yorumlarında en az üç kez geçen konular; yoksa `null`. */
  topics?: FeedbackTopicCounts | null;
  /** Düşük puanlı hesaplarda öne çıkanlar; düşük puan azsa `null`. */
  lowScores?: { bills: number; low: number; products: { itemId: string; name: string; bills: number; low: number }[]; hours: { from: number; to: number; bills: number; low: number }[]; wait: { low: number; others: number } | null } | null;
  /** Listenin okunduğu an; görüldü işaretiyle geri gönderilir. */
  asOf?: string;
  hours: { hour: number; opens: number; clicks: number; occupancyBp: number | null; shareBp?: number }[]; answerSeconds: number | null;
  /** Süzgeçteki ürünler; alan yoksa sunucu süzgeci ve dosyayı bilmiyordur. */
  items?: string[];
  /** Seçili menü görünümü (`main`: ana menü) ve aralıktaki menüler; alan yoksa sunucu menüye göre süzmez. */
  menu?: string | null;
  menus?: { id: string | null; name: string | null; opens: number; clicks: number }[];
  /** Hangi menüden geldiği yazılmamış eski kayıt sayısı. */
  menuUnknown?: number;
  products: { itemId?: string; name: string; category?: string | null; clicks?: number; views: number; bought: number; missedBp: number }[];
  /** Çok bakılıp az satılanlar. null: süzgeç var ya da kayıt az; alan yoksa sunucu eskidir. */
  looked?: { itemId: string; name: string; views: number; sold: number; usual: number; reasons: string[]; price?: number; categoryPrice?: number }[] | null;
  /** "Yanına ister misiniz?" sonucu. null: süzgeç var ya da öneri gösterilmedi; alan yoksa sunucu eskidir. */
  offers?: { channels: { kiosk: boolean; orders: number; taken: number }[]; revenue: number;
    products: { itemId: string; name: string; shown: number; taken: number; revenue: number; ignored: boolean; beside: { itemId: string; name: string }[] }[] } | null;
  /** Karekodu az okutulan masalar; `usual` olağan oranla beklenen açılış. null: süzgeç var ya da masa kaydı yok; alan yoksa sunucu eskidir. */
  tableCodes?: { since: string; scans: number; seated: number; rare: { id: string; name: string; area: string; seated: number; scans: number; usual: number }[] } | null;
  range?: { from: string; to: string };
  totals?: { opens: number; clicks: number; sessions: number; feedback: number; unseen?: number; avgStars: number | null; recommendBp: number | null; moods: Record<'GOOD' | 'OK' | 'BAD', number>; complaints: number };
  categories?: { name: string | null; clicks: number; shareBp: number }[];
}
export interface Client {
  /** `lang`: yalnız kioskta, misafirin seçtiği dil. */
  get<T>(path: string, lang?: string): Promise<T>;
  post<T>(path: string, body: unknown, lang?: string): Promise<T>;
}
export const statuses: Record<string, string> = { ALL: tx('Tümü'), REMOTE_STOP: tx('Platform iptali bekliyor'), PENDING: tx('Bekleyen'), PREPARING: tx('Hazırlanıyor'), ROAD: tx('Yolda'), DONE: tx('Tamamlanan'), CANCELLED: tx('İptal|durum'), SCHEDULED: tx('İleri tarihli'), LATE: tx('Geciken'), ACCEPTED: tx('Onaylandı'), READY: tx('Hazır'), CALLED: tx('Kurye çağrıldı'), HANDOVER: tx('Yolda'), ARRIVED: tx('Ulaştı'), DELIVERED: tx('Teslim edildi'), FAILED: tx('Teslim başarısız'), REJECTED: tx('Reddedildi') };
export const payments: Record<string, string> = { ONLINE: tx('Çevrimiçi ödendi'), CASH: tx('Kapıda nakit'), CARD: tx('Kapıda kart') };
export const actions: Record<string, string> = { create: tx('Alındı'), approve: tx('Onayla'), prepared: tx('Hazır'), call: tx('Kurye çağır'), handover: tx('Kuryeye teslim et'), arrive: tx('Ulaştı'), deliver: tx('Teslim edildi'), fail: tx('Teslim başarısız'), cancel: tx('İptal et'), reject: tx('Reddet') };
export const timelineActions: Record<string, string> = { remoteCancel: tx('Platform iptali alındı'), create: tx('Sipariş alındı'), approve: tx('Onaylandı'), prepared: tx('Hazırlandı'), call: tx('Kurye çağrıldı'), courierPending: tx('Kurye yanıtı bekleniyor'), courierRejected: tx('Kurye talebi reddedildi'), handover: tx('Kuryeye teslim edildi'), arrive: tx('Müşteriye ulaştı'), deliver: tx('Teslim edildi'), fail: tx('Teslim başarısız'), cancel: tx('İptal edildi'), reject: tx('Reddedildi') };
export const carriers: Record<string, string> = { OWN: tx('İşletme kuryesi'), PLATFORM: tx('Platform kuryesi'), PICKUP: tx('Gel-al'), HESAP_KURYE: tx('Hesap Kurye'), MAXIJETT: tx('MaxiJett') };
export const panelPath = '/panel/satis-ekrani/paket/';
export const when = (value: string, timezone: string, locale = 'tr-TR') => new Date(value).toLocaleString(locale, { timeZone: timezone, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
/** Panel ekranlarında tarih panelin dilinde yazılır. */
export const panelWhen = (value: string, timezone: string) => when(value, timezone, currentLocale());
