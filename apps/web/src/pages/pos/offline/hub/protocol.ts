/**
 * Yerel merkez protokolü (docs/pos-cevrimdisi.md §23.5): istemci ↔ ana kasa
 * gövdelerinin tipleri, sürüm aralığı, hata kodları ve doğrulayıcılar.
 *
 * Doğrulayıcılar katıdır: bilinmeyen sürüm `HUB_VERSION`, bilinmeyen ya da
 * yanlış tipte alan `HUB_BAD_REQUEST` ile reddedilir. Yerel ağdan gelen gövde
 * imzalı olsa da (imza C# tarafında denetlenir) içerik burada ayrıca denetlenir.
 */
import type { LineDiscount, Ticket, TicketCommand } from '../../../../lib/pos';
import { type DiscountRule, isMoneyCommand, isMoneyType } from '../moneyOps';
import type { LineBase, NewOutboxEntry, OpenSpec } from '../outbox';
import { QUEUEABLE_COMMANDS } from '../rebase';

/** Bu yazılımın konuştuğu protokol sürümü ve kabul ettiği aralık. */
export const HUB_PROTOCOL_V = 1;
export const HUB_MIN_V = 1;
export const HUB_MAX_V = 1;

/** §23.5 eşikleri (ms). */
export const HUB_LIMITS = {
  longPollMs: 20_000,
  commandTimeoutMs: 5_000,
  /** §24: ödeme öncesi ana kasa denetimi; dolarsa kasiyer bekletilmez, ödeme cihaz kuyruğunda kalır. */
  payCheckMs: 2_500,
  /** §24: ana kasa, kabul ettiği ödemenin fiş işaretini en çok bu kadar bekler. */
  payMarkWaitMs: 60_000,
  /** §24: ödeme öncesi ayırma; kesin kayıt gelmezse bu süre sonunda kendiliğinden düşer. */
  payReserveMs: 75_000,
  /** §24: aynı cihazın aynı adisyondaki art arda ayırmalarının toplam tavanı. */
  payReserveMaxMs: 180_000,
  /** Yeniden deneme aralıkları: 1, 2, 4, 8, 15, 15 … sn. */
  retryMs: [1_000, 2_000, 4_000, 8_000, 15_000],
  greenMs: 25_000,
  redMs: 45_000,
  leaseMs: 60_000,
  leaseRenewMs: 20_000,
  /** Durum yayınında artımlı yanıtın geriye gidebildiği değişiklik sayısı. */
  changeWindow: 200,
  /** Aktarılan işlemlerin ilk sonucunun saklanma süresi. */
  relayLogMs: 7 * 24 * 3600 * 1000,
  /** Yol seçiminin yeniden değerlendirilme aralığı. */
  routeEveryMs: 3_000,
  /**
   * Ana kasanın bastığı mutfak fişinin sonucunu yanıtta bekleme süresi. Kasa
   * uygulaması sayfa yanıtını 4 sn bekler; basım daha uzun sürerse yanıt
   * "basılıyor" der, sonuç ana kasa ekranında ve tekrar gelen yanıtta görünür.
   */
  printWaitMs: 2_500,
} as const;

/** Hata ve ret kodları. HTTP durumları C# kabuğu içindir. */
export const HUB_ERRORS = {
  HUB_VERSION: 426,
  HUB_BAD_REQUEST: 400,
  HUB_NOT_READY: 503,
  /** C# tarafı: saat penceresi dışında. */
  HUB_CLOCK: 401,
  /** C# tarafı: nonce tekrarı. */
  HUB_REPLAY: 401,
  /** C# tarafı: bilinmeyen cihaz, eski epoch, yanlış imza. */
  HUB_AUTH: 401,
} as const;
export type HubErrorCode = keyof typeof HUB_ERRORS;

export const APPROVAL_ONLINE_MESSAGE = 'Bu işlem için internet bağlantısı ve yönetici onayı gerekiyor. Bağlantı geldiğinde yeniden onaylayın.';

/** `rejected` gerekçeleri (200 yanıtın içinde). */
export type HubRejectCode =
  /** Yalnız çevrimiçi komutlar ana kasadan geçmez (nakit dışı ödeme dahil; nakit §24'te geçer). */
  | 'ONLINE_ONLY'
  | 'APPROVAL_ONLINE'
  /** Dolu masaya açılış: `tableTicketId` döner. */
  | 'TABLE_BUSY'
  | 'MOVE_REFUSED'
  /** Kesintide indirim, ikram, iptal ya da zayi ana kasadaki hesapla uyuşmuyor. */
  | 'MONEY_REFUSED'
  /** Ana kasanın kuyruğu dolu (geçici: istemci kendi kuyruğunda tutar). */
  | 'QUEUE_FULL'
  /** Adisyon ana kasada kapanmış. */
  | 'TICKET_CLOSED'
  /** Kalem komut anındaki haliyle aynı değil (`base` denetimi). */
  | 'LINE_CHANGED'
  /** Kiralama başka cihazda (yalnız `/v1/kilit`). */
  | 'TICKET_LOCKED'
  /** Aynı `opId` başka içerikle geldi. */
  | 'OP_ID_MISMATCH'
  /** §24: nakit ödeme ana kasanın bildiği kalanla tutmuyor (kalan değişmiş ya da tutar kalandan fazla); `ticket` güncel hali taşır. */
  | 'PAY_STALE'
  /** §24: aynı adisyonda başka kasada ödeme alınıyor (ayırma süresi içinde). */
  | 'PAY_BUSY';

/** Ret yeniden denemeyle düzelebilir mi (ilk sonuç olarak saklanmaz). */
export const TRANSIENT_REJECTS = new Set<HubRejectCode>(['QUEUE_FULL', 'OP_ID_MISMATCH']);

/**
 * Ana kasaya iletilebilen komutlar: kuyruğa alınabilenler (§2), mutfağa gönder
 * ve kesintide tutarla alınan nakit ödeme (§24; yalnız `relayablePay`).
 */
export const RELAYABLE_COMMANDS = new Set<TicketCommand['type']>([...QUEUEABLE_COMMANDS, 'SEND', 'PAY', 'MOVE_TABLE', 'TREAT', 'VOID_LINE', 'WASTE_LINE', 'DISCOUNT', 'SET_WAITER']);

/**
 * Ana kasadan geçebilen ödeme (§24): tutarla (AMOUNT/FULL), "sonra eşle"
 * olmayan, kalem/kişi bölmesiz, onaysız. Nakit olduğu buluttaki kuyruk
 * kuralıyla denetlenir (`POS_OFFLINE_PAYMENT_KIND`); kart ekranda kapalıdır.
 */
export function relayablePay(cmd: Partial<Record<string, unknown>> | null | undefined): boolean {
  if (!cmd || cmd.type !== 'PAY' || cmd.matchLater || cmd.approval || cmd.splitLabel !== undefined) return false;
  if (Array.isArray(cmd.lines) && cmd.lines.length) return false;
  return cmd.mode === undefined || cmd.mode === 'AMOUNT' || cmd.mode === 'FULL';
}

// ---------------------------------------------------------------- tipler

export interface SettlementProof {
  total: number;
  paid: number;
  prior: [string, string, number, string][];
}

const CLOUD_PHASES = ['hold', 'onlineHold', 'check', 'charged', 'notice', 'result'] as const;
export type CloudPhase = typeof CLOUD_PHASES[number];

export type CloudResult =
  | { status: 'REJECTED' }
  | { status: 'SUCCESS' | 'FAILED' | 'VOIDED' | 'RETURNED'; paymentId: string; version: number; remaining: number; proof?: SettlementProof };

export interface HubOrigin {
  /** Komutu yapan cihaz (terminal kimliği). */
  terminalId: string;
  /** Cihaz saati (ISO). */
  deviceTime: string;
  /** İşlem imzası (§23.6). C# kabuğu doldurur; sayfa sır tutmaz. */
  sig?: string;
  /** İmzalayan cihaz anahtarının dönemi (kabuk yazar; ana kasa ve aktarım olduğu gibi taşır). */
  epoch?: number;
  /** Cihazın görünen adı (yalnız ana kasanın bastığı mutfak fişi için; imzaya ve buluta girmez). */
  terminalName?: string;
}

/**
 * Mutfağa gönderimin (SEND) fişi (§23 "Mutfak fişi"). Yanıtta döner.
 * - `client`: istemci kendi yazıcısından bastı (`localPrinted` ile geldi); ana kasa basmadı.
 * - `hub`: ana kasa kendi yazdırma paketiyle bastı (ya da basmayı denedi).
 * - `server`: ana kasanın interneti var; fişi sunucu basar.
 * - `none`: basılacak yeni ürün yok.
 */
export interface HubPrintReport {
  by: 'client' | 'hub' | 'server' | 'none';
  /**
   * Ana kasa yazdırırken kapandı (basım sonucu bilinmiyor). İşaret yine yazılır
   * (çift fiş yerine tek uyarı): mutfakta kontrol edilmeli.
   */
  unsure?: boolean;
  /** Basım bitti mi (false: sürüyor; sonuç ana kasa ekranında ve tekrar gelen yanıtta). */
  done: boolean;
  /** Ana kasanın bastıkları (`localPrinted` işaretleri; istemci kendi kaydına da yazar). */
  marks: string[];
  /**
   * Ana kasanın basamadıkları. `NO_PRINTER`: istasyonun yazıcısı ana kasanın
   * paketinde yok (ör. başka kasaya USB ile bağlı); `FAILED`: teslim edilmediği kesin; `NO_KIT`: ana kasada yazdırma paketi yok ya da kasa
   * uygulaması yanıt vermiyor. Bunlar için `localPrinted` yazılmaz: internet
   * gelince sunucu basar.
   */
  missed: { station: string; reason: 'NO_PRINTER' | 'FAILED' | 'NO_KIT' }[];
  /** Gönderim bilgisi, yazıcı yanıtı veya basılan miktar kontrol gerektiriyor. */
  kitchenCheck?: boolean;
  /** Eski kalemin gönderim bilgisi yok, bu işlemde mutfağa basım denenmedi. */
  kitchenHistoryUnknown?: boolean;
  /** Aynı yazıcıya düşen miktar iki kasada farklı. */
  kitchenQuantityMismatch?: boolean;
}

/** İstemcinin gönderdiği kayıt: `OutboxEntry` alanları + `origin`. */
export interface HubEntry {
  opId: string;
  ticketId: string;
  kind: 'OPEN' | 'COMMAND';
  open?: OpenSpec;
  cmd?: TicketCommand;
  base?: LineBase;
  /** Tanımlı indirimin işlem anındaki kuralı. Ana kasanın görüntüsü içindir, imzaya ve buluta girmez. */
  discountRule?: DiscountRule;
  /** Seçilen garsonun adı. Ana kasanın görüntüsü içindir, imzaya ve buluta girmez. */
  waiterName?: string;
  membershipId: string;
  staffName: string;
  createdAt: string;
  origin: HubOrigin;
}

/** Ana kasanın kendi kuyruğuna koyduğu kayıt (§23.5: `origin` + `relayed`). */
export type RelayedOutboxEntry = NewOutboxEntry & { origin: HubOrigin; relayed: true };

export interface HubEnvelope {
  v: number;
  /** Gönderen uygulamanın sürümü (serbest metin). */
  app: string;
}

export interface HelloRequest extends HubEnvelope {
  terminalId: string;
}

export interface HelloResponse extends HubEnvelope {
  terminalId: string;
  name: string;
  now: number;
  minV: number;
  maxV: number;
  boot: string;
  stateVersion: number;
}

export interface CommandRequest extends HubEnvelope {
  requestId: string;
  entry: HubEntry;
}

export type HubDiscount = Pick<LineDiscount, 'type' | 'value' | 'amount' | 'maxAmount' | 'name' | 'discountId'>;

export interface HubLine {
  orderedAt?: string;
  /** Birleşen eklemelerin kaynağı. Gönderen cihaz kendi adedini ikinci kez eklemez. */
  mergedAdds?: { opId: string; quantity: number }[];
  taxParts?: { unit: number; rate: number }[];
  /** Kalem indirimi, kampanya ve ikram sonrası, adisyon indirimi öncesi. */
  net?: number;
  discount?: HubDiscount | null;
  treat?: true;
  promo?: number;
  id: string;
  name: string;
  quantity: number;
  note: string | null;
  sent?: boolean;
  total?: number;
  // ---- İsteğe bağlı (yayın; imzaya girmez). Ana kasa kendi menü paketinden doldurur. ----
  menuItemId?: string | null;
  unitPrice?: number;
  taxRateBp?: number;
  /** Seçenek / bileşen adları. */
  options?: string[];
  /** `options` ile aynı sırada: fişte gizlenen seçeneği tanımak için kimlik; `paid` ücretlidir, hesapta hep yazılır. */
  optionRefs?: ({ id: string; paid?: true } | null)[];
  /** Ana kasa ürünü kendi menüsünde bulamadı: ad ve tutar eksik olabilir. */
  incomplete?: true;
}

export interface HubLease {
  terminalId: string;
  staffName: string;
  /** ISO. */
  until: string;
}

export interface HubTicket {
  /** Kuyruk eklenmeden önceki açık sunucu adisyonunun sürümü. Eski ana kasada yok. */
  serverVersion?: number;
  openedAt?: string;
  ownerMembershipId?: string | null;
  /** Yalnız gösterim. Eski ana kasada yok. */
  waiterName?: string;
  /** Bu adisyona sunucuda işlenmiş istemci komutları. */
  appliedOps?: string[];
  orderType?: string;
  typeName?: string | null;
  orderTypeExempt?: boolean;
  manualPromotion?: true;
  promotionsAt?: string;
  promotionIds?: string[];
  /** Yoksa ana kasanın net tutarı doğrulanamamıştır. */
  net?: number;
  remaining?: number;
  clockIssue?: true;
  priceIncomplete?: true;
  subtotal?: number;
  discountTotal?: number;
  treatTotal?: number;
  discount?: HubDiscount | null;
  promoTotal?: number;
  serviceCharge?: Ticket['serviceCharge'];
  guestCount?: number | null;
  taxTotal?: number;
  id: string;
  tableId: string | null;
  label: string;
  tempNumber?: number;
  number?: number;
  version: number;
  lines: HubLine[];
  total: number;
  /** §24: ödenen (sunucu + bekleyen + ana kasa kuyruğundaki ödemeler). Eski ana kasa yollamaz. */
  paid?: number;
  /** Ödenenin tamamı kesinleşmiş. Önceki sürümde yok, bekleyen tutar içeriyor olabilir. */
  paidConfirmed?: true;
  /** `paid` içindeki kuyruk ödemeleri (`opId` → tutar): cihaz kendi ödemesini iki kez saymasın. */
  paidOps?: Record<string, number>;
  /** Kesinleşen bahşiş ile henüz eşitlenmeyen payların bahşişleri satış tutarına girmez. */
  confirmedTip?: number;
  queuedTips?: Record<string, number>;
  /** Birleşen satıra kesin adet verildi veya satır silindi. Bu eklemeyi yeniden uygulama. */
  adjustedAdds?: string[];
  /** Kuyrukta indirim, ikram, iptal ya da zayi varsa satırlara işlenmiş bütün kuyruk işlemleri (`opId` → tür).
   * Adet düşen işlem yinelenemez: gönderen cihaz satırları yayından alır, bunları yeniden uygulamaz. */
  lineOps?: Record<string, string>;
  lockedBy: HubLease | null;
}

export interface CommandResponse extends HubEnvelope {
  opId: string;
  result: 'accepted' | 'duplicate' | 'rejected';
  code?: HubRejectCode;
  message?: string;
  /** PAY_BUSY: ana kasa kendi tahsilatını sürdürüyor, ikinci kasa uyarıyı atlayamaz. */
  paymentInProgress?: true;
  paymentTerminal?: string;
  paymentUncertain?: true;
  cloudHeld?: true;
  pendingAmount?: number;
  /** PAY_STALE: ana kasa hesabı bilmiyor ama başka kasanın ödemesi kuyruğunda. */
  paidElsewhere?: true;
  /** PAY kaydedildi ama ana kasa tutarı doğrulayamadı. `otherTill`: başka kasa da aldı ya da ayırdı. */
  paymentUnverified?: { otherTill: boolean };
  /** Ana kasanın verdiği geçici numara (OPEN). */
  tempNumber?: number;
  /** TABLE_BUSY: masadaki adisyon. */
  tableTicketId?: string;
  ticket?: HubTicket | null;
  /** SEND: mutfak fişinin durumu (kim bastı, neler basılamadı). */
  print?: HubPrintReport;
  /** Bu işlemi içeren ilk yayın: `boot` aynıyken `version >= stateVersion`. */
  boot: string;
  stateVersion: number;
}

export type LockAction = 'acquire' | 'renew' | 'release';

export interface LockRequest extends HubEnvelope {
  action: LockAction;
  ticketId: string;
  terminalId: string;
  staffName: string;
}

export interface LockResponse extends HubEnvelope {
  ok: boolean;
  code?: 'TICKET_LOCKED';
  ticketId: string;
  lease: HubLease | null;
}

export interface HubStatus {
  moveTable?: true;
  /** Kesintide indirim, ikram, iptal ve zayi alabilir. */
  moneyOps?: true;
  /** Kesintide garson değişikliği alabilir. */
  setWaiter?: true;
  /** Açılmamış veya kapanmış hesaplar da dahil, ana kasa kuyruğundaki işlemler. */
  unsettled?: { ticketId: string; opId: string }[];
  orderTypes?: true;
  customItems?: true;
  cloudReservations?: true;
  chargeNotice?: true;
  onlineNotice?: true;
  onlineHold?: true;
  settlementProof?: true;
  terminalId: string;
  cloud: 'online' | 'offline';
  pending: number;
  conflicts: number;
}

export interface StateQuery {
  since?: number;
  boot?: string;
}

/** `GET /v1/durum` yanıtı. `full: false` ise `from` = istenen `since`. */
export interface StateBroadcast extends HubEnvelope {
  /** Ana kasanın bu açılışı (yeniden başlayınca değişir). */
  boot: string;
  version: number;
  full: boolean;
  from?: number;
  hub: HubStatus;
  tickets: HubTicket[];
  removed: string[];
}

export interface HubErrorBody extends HubEnvelope {
  error: HubErrorCode;
  message: string;
  minV?: number;
  maxV?: number;
}

// ---------------------------------------------------------------- doğrulama

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: HubErrorCode; message: string };

class Bad extends Error {
  constructor(readonly error: HubErrorCode, message: string) {
    super(message);
  }
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

function obj(v: unknown, where: string, allowed: readonly string[]): Obj {
  if (!isObj(v)) throw new Bad('HUB_BAD_REQUEST', `${where}: nesne bekleniyor`);
  for (const k of Object.keys(v)) if (!allowed.includes(k)) throw new Bad('HUB_BAD_REQUEST', `${where}: bilinmeyen alan "${k}"`);
  return v;
}
const MAX_STR = 2000;
function str(o: Obj, k: string, where: string, optional = false): string | undefined {
  const v = o[k];
  if (v === undefined && optional) return undefined;
  if (typeof v !== 'string' || !v || v.length > MAX_STR) throw new Bad('HUB_BAD_REQUEST', `${where}.${k}: metin bekleniyor`);
  return v;
}
function optType(o: Obj, k: string, where: string, types: string[], nullable = false) {
  const v = o[k];
  if (v === undefined || (nullable && v === null)) return;
  const t = Array.isArray(v) ? 'array' : typeof v;
  if (!types.includes(t)) throw new Bad('HUB_BAD_REQUEST', `${where}.${k}: ${types.join('|')} bekleniyor`);
  if (t === 'number' && !Number.isFinite(v as number)) throw new Bad('HUB_BAD_REQUEST', `${where}.${k}: sayı bekleniyor`);
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function envelope(o: Obj) {
  if (typeof o.v !== 'number' || !Number.isInteger(o.v)) throw new Bad('HUB_BAD_REQUEST', 'v: tamsayı bekleniyor');
  if (o.v < HUB_MIN_V || o.v > HUB_MAX_V) throw new Bad('HUB_VERSION', `Protokol sürümü ${o.v} desteklenmiyor (${HUB_MIN_V}–${HUB_MAX_V}).`);
  if (typeof o.app !== 'string' || o.app.length > 64) throw new Bad('HUB_BAD_REQUEST', 'app: metin bekleniyor');
}

/**
 * Komut alanları: yalnız iletilebilen komutlar ve TicketCommand'daki alanları.
 * `SEND.localPrinted`: istemcinin kendi yazıcısından bastığı mutfak fişleri
 * (§22 işareti, yalnız `<yazıcı>:KITCHEN:<adet×1000>`). Zarf alanıdır, imzaya
 * girmez; ana kasa bu kaydı basmaz, işareti olduğu gibi taşır.
 */
const MONEY_FIELDS = ['lineId', 'quantity', 'reason', 'reasonNote', 'offlineAmount'] as const;
const CMD_FIELDS: Partial<Record<TicketCommand['type'], readonly string[]>> = {
  ADD_ITEM: ['customItem', 'measuredKg', 'menuItemId', 'barcode', 'quantity', 'options', 'components', 'note', 'units', 'unitPrice'],
  UPDATE_LINE: ['lineId', 'quantity', 'options', 'components', 'note'],
  SET_NOTE: ['lineId', 'note'],
  SET_QUANTITY: ['measuredKg', 'lineId', 'quantity'],
  REMOVE_LINE: ['lineId'],
  SET_CUSTOMER: ['customer'],
  SET_TICKET_NOTE: ['ticketNote'],
  MOVE_TABLE: ['fromTableId', 'tableId'],
  SET_WAITER: ['membershipId'],
  TREAT: MONEY_FIELDS,
  VOID_LINE: MONEY_FIELDS,
  WASTE_LINE: MONEY_FIELDS,
  DISCOUNT: ['lineId', 'discountId', 'discountType', 'discountValue', 'reason', 'reasonNote', 'offlineAmount'],
  SET_INFO: ['guestCount', 'customerName', 'typeName', 'boardingPass'],
  SET_STAGE: ['stage'],
  DISCARD: [],
  SEND: ['lineIds', 'holdCourses', 'localPrinted'],
  PAY: ['paymentMethodId', 'note', 'amount', 'mode', 'tendered', 'tip', 'expectedRemaining', 'localPrinted', 'reserve', 'cloudPhase', 'cloudResult'],
};

/** Mutfak işareti (sunucudaki `LOCAL_PRINTED` biçiminin SEND'de anlamlı olan kısmı). */
const KITCHEN_MARK = /^[0-9a-fA-F-]{36}:KITCHEN:\d{1,9}$/;
/** Ödeme işareti: fiş (`<yazıcı>:RECEIPT`) ve çekmece (`DRAWER`), §22. */
const PAY_MARK = /^(?:[0-9a-fA-F-]{36}:RECEIPT|DRAWER)$/;
export const MAX_PRINT_MARKS = 40;

function command(v: unknown, where: string): TicketCommand {
  if (!isObj(v) || typeof v.type !== 'string') throw new Bad('HUB_BAD_REQUEST', `${where}.type: metin bekleniyor`);
  const fields = CMD_FIELDS[v.type as TicketCommand['type']];
  // İzin listesinde olmayan komut tipi burada reddedilmez: sunucu çekirdeği
  // `ONLINE_ONLY` ile yanıtlar (istemci kayıt düşürmesin diye ayrı gerekçe).
  if (!fields) return { type: v.type } as TicketCommand;
  const o = obj(v, where, ['type', ...fields]);
  if (v.type === 'MOVE_TABLE') {
    str(o, 'tableId', where);
    if (o.fromTableId !== undefined && o.fromTableId !== null) str(o, 'fromTableId', where);
  }
  if (v.type === 'SET_WAITER') str(o, 'membershipId', where);
  if (isMoneyType(v.type)) {
    if (!isMoneyCommand(o as { type: string })) throw new Bad('HUB_BAD_REQUEST', `${where}.offlineAmount: tutar bekleniyor`);
    str(o, 'lineId', where, v.type === 'DISCOUNT');
    for (const k of ['reason', 'reasonNote', 'discountId']) optType(o, k, where, ['string'], true);
    for (const k of ['quantity', 'discountValue']) optType(o, k, where, ['number']);
    if (o.discountType !== undefined && !DISCOUNT_TYPES.has(o.discountType)) throw new Bad('HUB_BAD_REQUEST', `${where}.discountType: geçersiz`);
    return o as unknown as TicketCommand;
  }
  if (v.type === 'ADD_ITEM' && o.customItem !== undefined) {
    const item = obj(o.customItem, where + '.customItem', ['name', 'price', 'taxRateBp']);
    const name = str(item, 'name', where)!;
    const qty = o.quantity === undefined ? 1 : o.quantity;
    if (['menuItemId', 'barcode', 'unitPrice', 'measuredKg', 'options', 'components', 'units'].some(k => o[k] !== undefined) ||
        !name.trim() || [...name].length > 60 || /[\p{Cc}\p{Zl}\p{Zp}]|(?![\u200c\u200d])\p{Cf}/u.test(name) ||
        !Number.isSafeInteger(item.price) || Number(item.price) < 1 || Number(item.price) > 100_000_000 ||
        !Number.isSafeInteger(item.taxRateBp) || Number(item.taxRateBp) < 0 || Number(item.taxRateBp) > 10_000 ||
        typeof qty !== 'number' || !(qty > 0 && qty <= 2500) || Math.round(qty * 1000) / 1000 !== qty ||
        Math.round(Number(item.price) * Math.round(qty * 1000) / 1000) > 100_000_000) {
      throw new Bad('HUB_BAD_REQUEST', where + '.customItem');
    }
  }
  if (v.type === 'PAY') {
    str(o, 'paymentMethodId', where, false);
    if (o.note !== undefined && (typeof o.note !== 'string' || o.note.length > 140)) {
      throw new Bad('HUB_BAD_REQUEST', where + '.note');
    }
    for (const k of ['amount', 'tendered', 'tip', 'expectedRemaining']) optType(o, k, where, ['number']);
    optType(o, 'mode', where, ['string']);
    optType(o, 'reserve', where, ['boolean']);
    if (o.cloudPhase !== undefined && (o.reserve !== true || !CLOUD_PHASES.some(phase => phase === o.cloudPhase) ||
        typeof o.cloudPhase !== 'string' || !Number.isSafeInteger(o.amount) || !Number.isSafeInteger(o.expectedRemaining) ||
        Number(o.expectedRemaining) < Number(o.amount) || o.localPrinted !== undefined)) {
      throw new Bad('HUB_BAD_REQUEST', 'Kart ayırması geçersiz.');
    }
    if (o.cloudPhase === 'result' || o.cloudResult !== undefined) {
      if (o.cloudPhase !== 'result') throw new Bad('HUB_BAD_REQUEST', 'Sonuç yalnız ayırma kaydıyla gönderilir.');
      const result = obj(o.cloudResult, where, ['status', 'paymentId', 'version', 'remaining', 'proof']);
      if (result.proof !== undefined) {
        const proof = obj(result.proof, where, ['total', 'paid', 'prior']);
        const money = (v: unknown) => Number.isSafeInteger(v) && Number(v) >= 0;
        const id = (v: unknown) => typeof v === 'string' && v.length > 0 && v.length <= 128;
        if (result.status !== 'SUCCESS' || !money(proof.total) || !money(proof.paid) ||
            !Array.isArray(proof.prior) || proof.prior.length > 128 || proof.prior.some(row =>
              !Array.isArray(row) || row.length !== 4 || !id(row[0]) || !id(row[1]) || !money(row[2]) ||
              !['SUCCESS', 'FAILED', 'VOIDED', 'RETURNED'].includes(row[3]))) {
          throw new Bad('HUB_BAD_REQUEST', 'Önceki ödemeler geçersiz.');
        }
      }
      if (result.status === 'REJECTED') {
        if (Object.keys(result).length !== 1) throw new Bad('HUB_BAD_REQUEST', 'Ret bilgisi geçersiz.');
      } else if (!['SUCCESS', 'FAILED', 'VOIDED', 'RETURNED'].includes(str(result, 'status', where)!) ||
          !str(result, 'paymentId', where)?.trim() || !Number.isSafeInteger(result.version) || Number(result.version) <= 0 ||
          !Number.isSafeInteger(result.remaining) || Number(result.remaining) < 0) {
        throw new Bad('HUB_BAD_REQUEST', 'Ödeme sonucu geçersiz.');
      }
    }
    if (typeof o.amount !== 'number' || !(o.amount > 0) || !relayablePay(o)) throw new Bad('HUB_BAD_REQUEST', `${where}: yalnız tutarla nakit ödeme`);
    // Mutfağa henüz gönderilmemiş ürünleri kasa, kapanış sırasında
    // mutfak fişiyle birlikte basabilir. SEND yine yalnız mutfak içindir.
    const marks = o.localPrinted;
    if (marks !== undefined && (!Array.isArray(marks) || marks.length > MAX_PRINT_MARKS ||
      marks.some(m => typeof m !== 'string' || (!PAY_MARK.test(m) && !KITCHEN_MARK.test(m))))) {
      throw new Bad('HUB_BAD_REQUEST', `${where}.localPrinted: fiş, mutfak veya çekmece işaretleri bekleniyor`);
    }
    return o as unknown as TicketCommand;
  }
  for (const k of ['lineId', 'menuItemId', 'barcode']) if (fields.includes(k)) str(o, k, where, k !== 'lineId');
  for (const k of ['quantity', 'measuredKg', 'unitPrice', 'guestCount']) optType(o, k, where, ['number'], k === 'guestCount');
  for (const k of ['note', 'customer', 'ticketNote', 'customerName', 'typeName']) optType(o, k, where, ['string'], true);
  if (o.boardingPass !== undefined && o.boardingPass !== null) {
    const pass = obj(o.boardingPass, where + '.boardingPass', ['flight', 'from', 'to', 'date', 'seat']);
    str(pass, 'flight', where);
    for (const k of ['from', 'to', 'date', 'seat']) optType(pass, k, where, ['string']);
  }
  for (const k of ['options', 'components', 'units', 'lineIds']) optType(o, k, where, ['array']);
  optType(o, 'holdCourses', where, ['boolean']);
  if (o.localPrinted !== undefined) {
    const marks = o.localPrinted;
    if (!Array.isArray(marks) || marks.length > MAX_PRINT_MARKS || marks.some((m) => typeof m !== 'string' || !KITCHEN_MARK.test(m))) {
      throw new Bad('HUB_BAD_REQUEST', `${where}.localPrinted: mutfak işareti listesi bekleniyor`);
    }
  }
  if (o.stage !== undefined && !['ORDERING', 'BILL', 'PAYING'].includes(o.stage as string)) throw new Bad('HUB_BAD_REQUEST', `${where}.stage: geçersiz`);
  return o as unknown as TicketCommand;
}

function openSpec(v: unknown): OpenSpec {
  const o = obj(v, 'entry.open', ['id', 'tableId', 'tableName', 'areaName', 'guestCount', 'customerName', 'tempNumber']);
  str(o, 'id', 'entry.open');
  str(o, 'tableId', 'entry.open', true);
  for (const k of ['tableName', 'areaName', 'customerName']) optType(o, k, 'entry.open', ['string'], true);
  optType(o, 'guestCount', 'entry.open', ['number']);
  optType(o, 'tempNumber', 'entry.open', ['number']);
  return o as unknown as OpenSpec;
}

const DISCOUNT_TYPES: ReadonlySet<unknown> = new Set(['PERCENT', 'AMOUNT']);

function discountRule(v: unknown): DiscountRule {
  const where = 'entry.discountRule';
  const o = obj(v, where, ['type', 'value', 'maxAmount', 'name']);
  const whole = (n: unknown) => Number.isSafeInteger(n) && Number(n) >= 0;
  if (!DISCOUNT_TYPES.has(o.type) || !whole(o.value) || (o.maxAmount != null && !whole(o.maxAmount))) throw new Bad('HUB_BAD_REQUEST', `${where}: geçersiz`);
  optType(o, 'name', where, ['string'], true);
  return o as unknown as DiscountRule;
}

function lineBase(v: unknown): LineBase {
  const o = obj(v, 'entry.base', ['lineId', 'quantity', 'note', 'sent', 'name', 'fromTmp']);
  str(o, 'lineId', 'entry.base', true);
  optType(o, 'quantity', 'entry.base', ['number']);
  optType(o, 'note', 'entry.base', ['string'], true);
  optType(o, 'name', 'entry.base', ['string']);
  optType(o, 'sent', 'entry.base', ['boolean']);
  optType(o, 'fromTmp', 'entry.base', ['boolean']);
  return o as LineBase;
}

function entry(v: unknown): HubEntry {
  const o = obj(v, 'entry', ['opId', 'ticketId', 'kind', 'open', 'cmd', 'base', 'discountRule', 'waiterName', 'membershipId', 'staffName', 'createdAt', 'origin']);
  const opId = str(o, 'opId', 'entry')!;
  if (!UUID.test(opId)) throw new Bad('HUB_BAD_REQUEST', 'entry.opId: UUID bekleniyor');
  const ticketId = str(o, 'ticketId', 'entry')!;
  str(o, 'membershipId', 'entry');
  str(o, 'staffName', 'entry');
  str(o, 'createdAt', 'entry');
  if (o.kind !== 'OPEN' && o.kind !== 'COMMAND') throw new Bad('HUB_BAD_REQUEST', 'entry.kind: OPEN ya da COMMAND');
  const out = { ...o } as unknown as HubEntry;
  if (o.kind === 'OPEN') {
    if (o.cmd !== undefined || o.base !== undefined) throw new Bad('HUB_BAD_REQUEST', 'entry: OPEN komut taşımaz');
    out.open = openSpec(o.open);
    if (out.open.id !== ticketId) throw new Bad('HUB_BAD_REQUEST', 'entry.open.id ticketId ile aynı olmalı');
  } else {
    if (o.open !== undefined) throw new Bad('HUB_BAD_REQUEST', 'entry: COMMAND açılış taşımaz');
    out.cmd = command(o.cmd, 'entry.cmd');
    if (o.base !== undefined) out.base = lineBase(o.base);
    optType(o, 'waiterName', 'entry', ['string']);
    if (o.discountRule !== undefined) out.discountRule = discountRule(o.discountRule);
  }
  const origin = obj(o.origin, 'entry.origin', ['terminalId', 'deviceTime', 'sig', 'epoch', 'terminalName']);
  str(origin, 'terminalId', 'entry.origin');
  str(origin, 'deviceTime', 'entry.origin');
  str(origin, 'sig', 'entry.origin', true);
  if (origin.terminalName !== undefined && (typeof origin.terminalName !== 'string' || origin.terminalName.length > 80)) {
    throw new Bad('HUB_BAD_REQUEST', 'entry.origin.terminalName: metin bekleniyor');
  }
  if (origin.epoch !== undefined && (typeof origin.epoch !== 'number' || !Number.isInteger(origin.epoch) || origin.epoch < 0)) {
    throw new Bad('HUB_BAD_REQUEST', 'entry.origin.epoch: tamsayı bekleniyor');
  }
  return out;
}

function run<T>(fn: () => T): Parsed<T> {
  try {
    return { ok: true, value: fn() };
  } catch (err) {
    if (err instanceof Bad) return { ok: false, error: err.error, message: err.message };
    return { ok: false, error: 'HUB_BAD_REQUEST', message: 'Gövde okunamadı.' };
  }
}

/** Ham değer (JSON metni ya da çözülmüş nesne) → güvenli JSON. */
function json(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  if (raw.length > 64 * 1024) throw new Bad('HUB_BAD_REQUEST', 'Gövde çok büyük.');
  try {
    return JSON.parse(raw);
  } catch {
    throw new Bad('HUB_BAD_REQUEST', 'Gövde JSON değil.');
  }
}

export function parseCommandRequest(raw: unknown): Parsed<CommandRequest> {
  return run(() => {
    const o = obj(json(raw), 'gövde', ['v', 'app', 'requestId', 'entry']);
    envelope(o);
    str(o, 'requestId', 'gövde');
    return { v: o.v as number, app: o.app as string, requestId: o.requestId as string, entry: entry(o.entry) };
  });
}

export function parseHelloRequest(raw: unknown): Parsed<HelloRequest> {
  return run(() => {
    const o = obj(json(raw), 'gövde', ['v', 'app', 'terminalId']);
    envelope(o);
    str(o, 'terminalId', 'gövde');
    return o as unknown as HelloRequest;
  });
}

export function parseLockRequest(raw: unknown): Parsed<LockRequest> {
  return run(() => {
    const o = obj(json(raw), 'gövde', ['v', 'app', 'action', 'ticketId', 'terminalId', 'staffName']);
    envelope(o);
    if (!['acquire', 'renew', 'release'].includes(o.action as string)) throw new Bad('HUB_BAD_REQUEST', 'action: geçersiz');
    str(o, 'ticketId', 'gövde');
    str(o, 'terminalId', 'gövde');
    str(o, 'staffName', 'gövde');
    return o as unknown as LockRequest;
  });
}

export function parseStateQuery(raw: unknown): Parsed<StateQuery> {
  return run(() => {
    const o = obj(json(raw ?? {}), 'sorgu', ['since', 'boot']);
    const q: StateQuery = {};
    if (o.since !== undefined) {
      const n = typeof o.since === 'string' ? Number(o.since) : o.since;
      if (typeof n !== 'number' || !Number.isInteger(n) || n < 0) throw new Bad('HUB_BAD_REQUEST', 'since: sayı bekleniyor');
      q.since = n;
    }
    if (o.boot !== undefined) q.boot = str(o, 'boot', 'sorgu');
    return q;
  });
}

/** İstemci tarafı: ana kasanın komut yanıtı. Sürümü tanınmayan yanıt yok sayılır. */
export function parseCommandResponse(raw: unknown): Parsed<CommandResponse> {
  return run(() => {
    const o = json(raw);
    if (!isObj(o)) throw new Bad('HUB_BAD_REQUEST', 'yanıt: nesne bekleniyor');
    envelope(o);
    if (!['accepted', 'duplicate', 'rejected'].includes(o.result as string)) throw new Bad('HUB_BAD_REQUEST', 'result: geçersiz');
    str(o, 'opId', 'yanıt');
    str(o, 'boot', 'yanıt');
    if (typeof o.stateVersion !== 'number') throw new Bad('HUB_BAD_REQUEST', 'stateVersion: sayı bekleniyor');
    return o as unknown as CommandResponse;
  });
}

/** İstemci tarafı: durum yayını. */
export function parseBroadcast(raw: unknown): Parsed<StateBroadcast> {
  return run(() => {
    const o = json(raw);
    if (!isObj(o)) throw new Bad('HUB_BAD_REQUEST', 'yayın: nesne bekleniyor');
    envelope(o);
    str(o, 'boot', 'yayın');
    if (typeof o.version !== 'number' || typeof o.full !== 'boolean') throw new Bad('HUB_BAD_REQUEST', 'yayın: version/full');
    if (!o.full && typeof o.from !== 'number') throw new Bad('HUB_BAD_REQUEST', 'yayın: artımlı yanıtta from gerekli');
    if (!Array.isArray(o.tickets) || !Array.isArray(o.removed) || !isObj(o.hub)) throw new Bad('HUB_BAD_REQUEST', 'yayın: tickets/removed/hub');
    for (const t of o.tickets) if (!isObj(t) || typeof t.id !== 'string' || !Array.isArray(t.lines)) throw new Bad('HUB_BAD_REQUEST', 'yayın: adisyon');
    return o as unknown as StateBroadcast;
  });
}

export function hubError(error: HubErrorCode, message: string, app: string): HubErrorBody {
  return { v: HUB_PROTOCOL_V, app, error, message, ...(error === 'HUB_VERSION' ? { minV: HUB_MIN_V, maxV: HUB_MAX_V } : {}) };
}

/**
 * Aynı `opId`'nin aynı işlem olduğunu denetlemek için içerik izi. Zarf alanları
 * (`localPrinted`, geçici numara) girmez: istemci, ana kasanın bastığı fişin
 * işaretini kendi kaydına yazdıktan sonra aynı işlemi yeniden gönderebilir.
 */
export function entryFingerprint(e: Pick<HubEntry, 'ticketId' | 'kind' | 'cmd' | 'open' | 'membershipId'>): string {
  const cmd = e.cmd ? { ...e.cmd, localPrinted: undefined } : null;
  return canonicalJson({ t: e.ticketId, k: e.kind, c: cmd, o: e.open ? { ...e.open, tempNumber: undefined } : null, m: e.membershipId });
}

/** Anahtarları sıralı JSON (C# tarafıyla aynı kanonik biçim için de kullanılır). */
export function canonicalJson(v: unknown): string {
  if (v === undefined) return 'null';
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? 'null' : canonicalJson(x))).join(',')}]`;
  const o = v as Obj;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
    .join(',')}}`;
}
