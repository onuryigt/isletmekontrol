/**
 * POS-5 ödeme ekranının saf mantığı: kalan, 1/n payı, kalem seçimi toplamı,
 * tuş takımı girişi, bahşiş, para üstü, yöntem görünürlüğü ve F-tuşu
 * eşlemesi. Kurallar sunucudaki pos/split.ts ve tickets.service ile aynıdır;
 * ekran yalnız önizler, karar her zaman sunucunundur. Tutarlar kuruştur.
 */
import { PAY_ERROR_ENGLISH } from '../../../lib/opsErrorEnglish';
import { ApiError } from '../../../api/client';
import { fmtMoney } from '../../../lib/format';
import type { PaymentStatus, PayMode, SalePackage, Ticket, TicketLine, TicketPayment } from '../../../lib/pos';
import { isExternalCard } from '../../../lib/posPaymentMethod';
import { posPhrase } from '../../../lib/posPhrases';
import { methodKeys } from '../../../lib/posD1a';
import { DEFAULT_SETTINGS, type PosSettingsValues } from '../../../lib/posFloor';
import { errorCode, opsErrorText, type TerminalOps } from '../../../lib/posTicketOps';
import { fillWords } from '../terminalDictionary';
import { parseMoneyInput } from '../ticketModel';

export type Method = SalePackage['paymentMethods'][number];

export const MIN_SPLIT = 2;
export const MAX_SPLIT = 999;

// ---- Ayarlar ----

export type PaySettings = Pick<PosSettingsValues, 'autoCloseOnPaid' | 'cashQuickPay' | 'confirmPayment' | 'fastPayment' | 'defaultPaymentAmount' | 'tipsEnabled' | 'tipPresets' | 'payRequiresSaved'>;

/** Eski sunucuda olmayan POS-5 ayarları varsayılanla doldurulur. */
export function paySettings(s: Partial<PosSettingsValues> | null | undefined): PaySettings {
  const d = DEFAULT_SETTINGS;
  return {
    autoCloseOnPaid: s?.autoCloseOnPaid ?? d.autoCloseOnPaid,
    cashQuickPay: s?.cashQuickPay ?? d.cashQuickPay,
    confirmPayment: s?.confirmPayment ?? d.confirmPayment,
    fastPayment: s?.fastPayment ?? d.fastPayment,
    defaultPaymentAmount: s?.defaultPaymentAmount ?? d.defaultPaymentAmount,
    tipsEnabled: s?.tipsEnabled ?? d.tipsEnabled,
    tipPresets: Array.isArray(s?.tipPresets) ? s!.tipPresets : d.tipPresets,
    payRequiresSaved: s?.payRequiresSaved ?? d.payRequiresSaved,
  };
}

// ---- Yetki bayrakları (GET /pos/terminal/ops `can`, POS-5 eklentileri) ----

export interface PayCan {
  /** POS_UNPAID: yoksa Ödenmez hiç görünmez. */
  unpaid: boolean;
  /** POS_PAYMENT_VOID / EDIT / REFUND / REOPEN: yoksa düğme görünür, yerinde onay ister. */
  paymentVoid: boolean;
  paymentEdit: boolean;
  refund: boolean;
  reopen: boolean;
  loyalty: boolean;
  /** POS_ACCOUNT_MANAGE: cari ekranı. */
  accountManage: boolean;
  /** Cari hesap (veresiye) işletmede açık. */
  accountsEnabled: boolean;
}

/** `ops.can` ve terminal ayarındaki bayraklar; bilinmeyen bayrak kapalı sayılır. */
export function payCan(ops: TerminalOps | null | undefined, extra?: Record<string, unknown> | null): PayCan {
  const c = { ...((ops?.can ?? {}) as unknown as Record<string, unknown>), ...(extra ?? {}) };
  const policy = (ops?.policy ?? {}) as unknown as Record<string, unknown>;
  const flag = (k: string) => c[k] === true;
  return {
    unpaid: flag('unpaid'),
    paymentVoid: flag('paymentVoid'),
    paymentEdit: flag('paymentEdit'),
    refund: flag('refund'),
    reopen: flag('reopen'),
    loyalty: flag('loyalty'),
    accountManage: flag('accountManage'),
    accountsEnabled: policy.accountsEnabled === true || c.accountsEnabled === true,
  };
}

// ---- Tutarlar ----

// Aynı tutarlı ayrı ödemeler geçerlidir. Yalnız işlem kimliği tekil olmalı.
export function repeatedPayment(ticket: Pick<Ticket, 'payments'> | null | undefined) {
  const ids = new Set<string>();
  for (const payment of ticket?.payments ?? []) {
    if (ids.has(payment.id)) return true;
    ids.add(payment.id);
  }
  return false;
}

/** Başarılı sayılan ödeme (eski sunucuda durum yok). */
export const paymentStatus = (p: Pick<TicketPayment, 'status'>): PaymentStatus => p.status ?? 'SUCCESS';

/** Sunucudaki son başarılı tahsilatın kendi para üstü. */
export function lastChange(ticket: Pick<Ticket, 'payments'> | null | undefined) {
  return ticket?.payments.filter(p => paymentStatus(p) === 'SUCCESS').at(-1)?.change ?? 0;
}

/** Adisyonun ödeme özeti: Toplam / Ödenen / Bekleyen / Kalan / Bahşiş. */
export function amountsOf(t: Pick<Ticket, 'total' | 'paidTotal' | 'pendingTotal' | 'remaining' | 'tipTotal'> | null | undefined) {
  if (!t) return { total: 0, paid: 0, pending: 0, remaining: 0, tip: 0 };
  const paid = t.paidTotal ?? 0;
  const pending = t.pendingTotal ?? 0;
  const remaining = typeof t.remaining === 'number' ? Math.max(0, t.remaining) : Math.max(0, t.total - paid - pending);
  return { total: t.total, paid, pending, remaining, tip: t.tipTotal ?? 0 };
}

/**
 * Süren 1/n bölmenin sıradaki payı: kalan ÷ kalan kişi aşağı yuvarlanır,
 * son kişi kalanın tamamını öder (1000,00 / 3 → 333,33 + 333,33 + 333,34).
 */
export function splitShare(remaining: number, partsLeft: number): number {
  if (remaining <= 0) return 0;
  if (partsLeft <= 1) return remaining;
  return Math.floor(remaining / partsLeft);
}

/** Bütün payların listesi (önizleme): toplamı her zaman kalana eşittir. */
export function splitPlan(remaining: number, parts: number): number[] {
  const out: number[] = [];
  let left = remaining;
  for (let i = parts; i >= 1; i--) {
    const s = splitShare(left, i);
    out.push(s);
    left -= s;
  }
  return out;
}

/** 1/n kişi sayısı: 2–999 tam sayı; değilse hata metni. */
export function parseSplitCount(text: string): { parts: number } | { error: string } {
  const t = text.trim();
  if (!/^\d{1,4}$/.test(t)) return { error: 'Kişi sayısını rakamla yazın.' };
  const n = Number(t);
  if (n < MIN_SPLIT) return { error: `En az ${MIN_SPLIT} kişiye bölünür.` };
  if (n > MAX_SPLIT) return { error: `En çok ${MAX_SPLIT} kişiye bölünür.` };
  return { parts: n };
}

/** Süren eşit bölmenin durumu: kişi no ve pay (sunucunun `split`'i, yoksa null). */
export function equalSplitOf(t: Pick<Ticket, 'split'> | null | undefined, remaining: number): { parts: number; paidParts: number; person: number; share: number } | null {
  const s = t?.split;
  if (!s || s.mode !== 'EQUAL') return null;
  const left = Math.max(1, s.parts - s.paidParts);
  const share = typeof s.nextShare === 'number' && s.nextShare > 0 ? Math.min(s.nextShare, remaining) : splitShare(remaining, left);
  return { parts: s.parts, paidParts: s.paidParts, person: Math.min(s.parts, s.paidParts + 1), share };
}

// ---- Kalem bazlı seçim ----

export interface LineUnpaid {
  /** Ödenmemiş adet. */
  quantity: number;
  /** Ödenmemiş net tutar. */
  net: number;
  paid: boolean;
}

/** Kalemin ödenmemiş adedi ve net payı (ikram/indirim/promosyon sonrası). */
export function lineUnpaid(l: Pick<TicketLine, 'quantity' | 'paidQuantity' | 'paidAmount' | 'unpaidNet' | 'netTotal' | 'displayTotal' | 'total' | 'treat'>): LineUnpaid {
  const paidQ = l.paidQuantity ?? 0;
  const quantity = Math.max(0, round3(l.quantity - paidQ));
  const gross = l.treat ? 0 : (l.netTotal ?? l.displayTotal ?? l.total);
  const net = typeof l.unpaidNet === 'number' ? l.unpaidNet : Math.max(0, gross - (l.paidAmount ?? 0));
  return { quantity, net, paid: quantity <= 0 };
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** Seçilen adedin tutarı: ödenmemiş net × adet / ödenmemiş adet; son adet kalan kuruşu alır. */
export function lineSelectionAmount(u: LineUnpaid, qty: number): number {
  if (qty <= 0 || u.quantity <= 0) return 0;
  if (qty >= u.quantity) return u.net;
  return Math.round((u.net * Math.round(qty * 1000)) / Math.round(u.quantity * 1000));
}

export type Selection = ReadonlyMap<string, number>;

/** Seçili kalemlerin toplamı (Seçilen). */
export function selectionTotal(lines: readonly TicketLine[], sel: Selection): number {
  let sum = 0;
  for (const l of lines) {
    const q = sel.get(l.id);
    if (q) sum += lineSelectionAmount(lineUnpaid(l), q);
  }
  return sum;
}

/** Seçim değişikliği: ödenmiş kalem seçilmez; adet ödenmemiş adetle sınırlı. */
export function toggleLine(sel: Selection, l: TicketLine): Map<string, number> {
  const next = new Map(sel);
  const u = lineUnpaid(l);
  if (u.paid) return next;
  if (next.has(l.id)) next.delete(l.id);
  else next.set(l.id, u.quantity);
  return next;
}

export function setLineQty(sel: Selection, l: TicketLine, qty: number): Map<string, number> {
  const next = new Map(sel);
  const u = lineUnpaid(l);
  const q = Math.max(0, Math.min(u.quantity, qty));
  if (q <= 0 || u.paid) next.delete(l.id);
  else next.set(l.id, q);
  return next;
}

/** "Tümünü seç": yalnız ödenmemiş kalemler (tam ödenmemiş adetle). */
export function selectAllUnpaid(lines: readonly TicketLine[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const l of lines) {
    const u = lineUnpaid(l);
    if (!u.paid && u.net > 0) m.set(l.id, u.quantity);
  }
  return m;
}

export const selectionLines = (sel: Selection) => [...sel.entries()].map(([lineId, quantity]) => ({ lineId, quantity }));

// ---- Tuş takımı ----

export type KeypadKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '00' | ',' | 'back' | 'clear';

const MAX_INTEGER_DIGITS = 7;

/**
 * Tuş takımı girişi (metin hali "152,5"). Tek ondalık ayırıcı, en çok iki
 * ondalık, baştaki sıfır yer değiştirir, boş alana ayırıcı "0," yazar.
 * `fresh`: alan önceden doldurulmuş (kalan) ve henüz dokunulmamış; ilk
 * rakam içeriği değiştirir.
 */
export function keypadInput(text: string, key: KeypadKey, fresh = false): string {
  if (key === 'clear') return '';
  if (key === 'back') return fresh ? '' : text.slice(0, -1);
  const base = fresh ? '' : text;
  if (key === ',') {
    if (base.includes(',')) return base;
    return base ? `${base},` : '0,';
  }
  const [int, dec] = base.split(',');
  if (dec !== undefined) {
    const room = 2 - dec.length;
    if (room <= 0) return base;
    return base + key.slice(0, room);
  }
  let nextInt = int === '0' ? '' : int;
  nextInt += key;
  nextInt = nextInt.replace(/^0+(?=\d)/, '');
  if (nextInt.length > MAX_INTEGER_DIGITS) return base;
  return nextInt;
}

/** Klavye tuşunu tuş takımı tuşuna çevirir (Backspace, Delete, rakam, virgül/nokta). */
export function keyFromEvent(key: string): KeypadKey | null {
  if (/^[0-9]$/.test(key)) return key as KeypadKey;
  if (key === ',' || key === '.' || key === 'Decimal') return ',';
  if (key === 'Backspace') return 'back';
  if (key === 'Delete') return 'clear';
  return null;
}

/** Kuruş → tuş takımı metni ("152,5" değil "152,50"). */
export function amountText(kurus: number): string {
  const lira = Math.floor(kurus / 100);
  const k = kurus % 100;
  return k ? `${lira},${String(k).padStart(2, '0')}` : String(lira);
}

export const parseAmount = (text: string): number | null => parseMoneyInput(text);

// ---- Bahşiş, para üstü ----

// Sunucu her tahsilatın sınırını aşağı yuvarlar. Seçilen bahşişi sessizce değiştirme.
export function exceededTipLimit(method: Method, amount: number, tip: number): number | null {
  if (!method.allowTip || method.tipMaxPercent == null || tip <= 0) return null;
  const max = tipFromPercent(amount, method.tipMaxPercent);
  return tip > max ? max : null;
}

export function tipFromPercent(base: number, percent: number): number {
  if (base <= 0 || percent <= 0) return 0;
  return Math.floor((base * percent) / 100);
}

/** Nakit: alınan − (tutar + bahşiş). Eksikse `short` eksik tutardır. */
export function cashChange(tendered: number, due: number, tip = 0): { change: number; short: number } {
  const need = due + tip;
  return tendered >= need ? { change: tendered - need, short: 0 } : { change: 0, short: need - tendered };
}

/**
 * Nakitte alınan, ödenecek tutardan azsa bu bir kısmi ödemedir (tutar = alınan):
 * kalan ne kadar kalacak? Kalem/bölme ödemesinde kısmi nakit olmaz (null).
 */
export function partialCash(tendered: number, due: number, remaining: number, mode: PayMode): { amount: number; leftAfter: number } | null {
  if (tendered <= 0 || tendered >= due) return null;
  if (mode === 'ITEMS' || mode === 'SPLIT') return null;
  return { amount: tendered, leftAfter: remaining - tendered };
}

/** Tutar kalandan fazla mı (istemci engeli; sunucu 422 PAYMENT_EXCEEDS_REMAINING). */
export const exceedsRemaining = (amount: number, remaining: number) => amount > remaining;

// ---- Ödeme biçimi ----

export interface PayIntent {
  splitLabel?: string;
  mode: PayMode;
  amount: number;
  lines?: { lineId: string; quantity: number }[];
}

/**
 * Ekrandaki duruma göre ödeme biçimi: kalem seçiliyse ITEMS; süren bölmede
 * pay tutarıyla SPLIT; kalanın tamamı FULL (kalem gönderilmez → indirimli
 * adisyon "kısmi" sayılmaz); aksi halde AMOUNT.
 */
export function payIntent(o: { remaining: number; amount: number | null; selection: Selection; lines: readonly TicketLine[]; splitShare: number | null }): PayIntent {
  if (o.selection.size) return { mode: 'ITEMS', amount: selectionTotal(o.lines, o.selection), lines: selectionLines(o.selection) };
  const amount = o.amount ?? o.splitShare ?? o.remaining;
  if (o.splitShare !== null && amount === o.splitShare) return { mode: 'SPLIT', amount };
  if (amount === o.remaining) return { mode: 'FULL', amount };
  return { mode: 'AMOUNT', amount };
}

// ---- Yöntemler ----

export { isTerminalMethod, isExternalCard, buttonMethod } from '../../../lib/posPaymentMethod';
/** Para üstü adımı: nakit ve "para üstü hesaplayıcı" bayrağı kapalı değil. */
export const usesCashStep = (m: Method) => m.kind === 'CASH' && m.showChangeCalculator !== false;
export const tipAllowed = (m: Method, s: Pick<PaySettings, 'tipsEnabled'>) => s.tipsEnabled && m.allowTip === true;
/** Özel akışlı türler (pencere ister): cari, sadakat, personel, ödenmez. */
export const SPECIAL_KINDS = new Set(['ACCOUNT', 'LOYALTY', 'STAFF_POINTS', 'UNPAID']);

export interface MethodState {
  method: Method;
  /** Pasifse nedeni. */
  disabled: string | null;
}

/**
 * Ödeme ekranında görünen yöntemler: Ödenmez yalnız POS_UNPAID ile, Cari
 * yalnız cari açıkken, Sadakat yalnız müşterili adisyonda. Sadakatli
 * adisyonda loyaltyAllowed=false yöntem pasif ve nedeni yazar.
 */
export function methodStates(methods: readonly Method[], o: { can: PayCan; hasCustomer: boolean; loyaltyTicket: boolean; tr?: (text: string, english: string) => string }): MethodState[] {
  const tr = o.tr ?? ((text: string) => text);
  const out: MethodState[] = [];
  for (const m of methods) {
    if (m.kind === 'UNPAID' && !o.can.unpaid) continue;
    if (m.kind === 'ACCOUNT' && m.provider !== 'GIFT_CARD' && !o.can.accountsEnabled) continue;
    if (m.kind === 'LOYALTY' && !o.hasCustomer) continue;
    let disabled: string | null = null;
    if (isExternalCard(m) && m.allowCloseWithoutIntegration === false)
      disabled = tr('Cihaz onayı zorunlu. Bağlı ödeme cihazı yok.', 'Device approval is required. No payment device is connected.');
    if (o.loyaltyTicket && m.loyaltyAllowed === false && m.kind !== 'LOYALTY') disabled = tr('Sadakat müşterili adisyonda bu yöntem kullanılamaz.', 'This method cannot be used on a ticket with a loyalty customer.');
    out.push({ method: m, disabled });
  }
  return out;
}

/** ≤ 4 yöntem doğrudan; fazlası ilk 3 + "Diğer ödemeler". */
export function splitDirect<T>(list: readonly T[], max = 4): { direct: T[]; more: T[] } {
  if (list.length <= max) return { direct: [...list], more: [] };
  return { direct: list.slice(0, max - 1), more: list.slice(max - 1) };
}

// Kısayol ve yedek tuşlar adisyon ve ödeme ekranlarında aynı yöntemlere gider.
export function fKeyMap(methods: readonly Method[]): Map<string, Method> {
  const keys = methodKeys(methods);
  const map = new Map<string, Method>();
  for (const method of methods) {
    const key = keys.get(method.id);
    if (key) map.set(key, method);
  }
  return map;
}

export const keyOf = (map: ReadonlyMap<string, Method>, m: Method) => [...map.entries()].find(([, x]) => x.id === m.id)?.[0];

/** Hızlı ödeme düğmeleri: ayar açık ve yöntem işaretliyse; eski pakette (bayrak yok) bütün yöntemler. */
export function fastMethods(methods: readonly Method[], s: Pick<PaySettings, 'fastPayment'>): Method[] {
  const legacy = methods.every((m) => m.fastPayment === undefined);
  if (legacy) return [...methods];
  if (!s.fastPayment) return [];
  return methods.filter((m) => m.fastPayment !== false && !SPECIAL_KINDS.has(m.kind));
}

// ---- Durum ----

export const STATUS_LABEL: Record<PaymentStatus, string> = {
  SUCCESS: 'Başarılı',
  PENDING: 'Bekliyor',
  FAILED: 'Başarısız',
  VOIDED: 'Silindi',
  PENDING_DEVICE_VOID: 'Cihazda iptal bekleniyor',
  RETURNED: 'İade edildi',
};

/** Ödeme durumunun terminalin dilindeki adı. */
export const statusText = (status: PaymentStatus, t: (tr: string, en: string) => string) => t(STATUS_LABEL[status], {
  SUCCESS: 'Successful', PENDING: 'Awaiting result', FAILED: 'Failed', VOIDED: 'Deleted', PENDING_DEVICE_VOID: 'Waiting for device cancellation', RETURNED: 'Refunded',
}[status]);

/** Açık adisyonda iade edilen paranın nereden çıkacağı (tek cümle). */
export function returnHint(p: Pick<TicketPayment, 'kind' | 'source' | 'tip' | 'provider'>, tr: (text: string, english: string) => string): string {
  const where = p.kind === 'CASH' ? tr('Para açık kasadan çıkar.', 'The money comes out of the open till.')
    : p.kind === 'ACCOUNT' && p.provider === 'GIFT_CARD' ? tr('Tutar hediye kartına geri yüklenir.', 'The amount goes back to the gift card.')
    : p.kind === 'ACCOUNT' ? tr('Tutar cari hesaptan geri alınır.', 'The amount is taken off the account.')
    : ['UNPAID', 'STAFF_POINTS', 'LOYALTY'].includes(p.kind) ? tr('Kasadan para çıkmaz.', 'No money leaves the till.')
    : p.source === 'TERMINAL' || p.source === 'QR' ? tr('İade ödeme cihazından yapılır.', 'The refund is made on the payment device.')
    : tr('İadeyi ödeme cihazından da yapın.', 'Make the refund on the payment device too.');
  return `${where} ${tr('Sayılmış kasa değişmez.', 'A till that was already counted does not change.')}${p.tip ? ` ${tr('Bahşiş iade edilmez.', 'The tip is not refunded.')}` : ''}`;
}

export const MODE_LABEL: Record<PayMode, string> = { FULL: 'Tam', AMOUNT: 'Kısmi', ITEMS: 'Kalem', SPLIT: 'Bölme' };

/** Yalnız bu oturumun taslak kalemleri değil, gönderilmemiş tüm kalemler (payRequiresSaved). */
export function draftNames(lines: readonly (TicketLine & { pending?: boolean })[], isDraft: (l: TicketLine) => boolean): string[] {
  return lines.filter((l) => l.pending || isDraft(l)).map((l) => l.name);
}

// ---- Hatalar ----

const PAY_ERRORS: Record<string, string> = {
  PAYMENT_EXCEEDS_REMAINING: 'Tutar kalan tutardan fazla olamaz.',
  TICKET_UNBALANCED: 'Ödenen tutar adisyon toplamını tutmuyor; kalan tutar ödenmeden adisyon kapanmaz.',
  PAYMENT_PENDING: 'Terminalde bekleyen ödeme var: önce sonucunu alın ya da iptal edin.',
  TICKET_OVERPAID: 'Adisyon toplamı ödenen tutarın altına düştü: önce fazla ödemeyi silin ya da iade edin.',
  LINE_PAID: 'Bu kalemin ödemesi alınmış; ödenmiş adet değiştirilemez.',
  POS_PAYMENT_NOT_ALLOWED: 'Ödeme alma yetkiniz yok.',
  ACCOUNTS_DISABLED: 'Cari hesap işletmede kapalı.',
  ACCOUNT_REQUIRED: 'Cari hesap seçin.',
  LOYALTY_WITH_DISCOUNT: 'Elle indirimli adisyonda sadakat ödemesi alınmaz.',
  METHOD_NOT_LOYALTY: 'Sadakat müşterili adisyonda bu yöntem kullanılamaz.',
  LOYALTY_NO_MEMBER: 'Adisyonda sadakat üyesi yok: önce müşteri ekleyin.',
  TERMINAL_UNAVAILABLE: 'Kart terminali bağlı değil ve bu yöntem entegrasyonsuz kapatılamaz.',
  PAYMENT_EDIT_TERMINAL: 'Cihaz onayı gereken ödemenin yöntemi değiştirilemez. Önce ödemeyi silin, sonra yeniden alın.',
  POS_SPLIT_INVALID: `Kişi sayısı ${MIN_SPLIT} ile ${MAX_SPLIT} arasında olmalı.`,
  CLOSING_LOCKED: 'Bu günün kasa kapanışı onaylanmış; ödeme eklenemez.',
  POS_TICKET_PAID: 'Ödemesi alınmış adisyon iptal edilemez; önce ödemeyi silin ya da iade edin.',
  POS_REFUND_INVALID: 'İade adedi geçersiz.',
  TICKET_CLOSED: 'Adisyon kapanmış; güncel hali yüklendi.',
};

/** Ödeme hatasının Türkçe metni: sunucunun mesajı önceliklidir (ACCOUNT_LIMIT, STAFF_POINTS_SHORT gibi ayrıntı taşır). */
export function payErrorText(err: unknown, t?: (tr: string, en: string, vars?: Record<string, string | number>) => string): string {
  const text = payErrorBase(err, t);
  return t ? posPhrase(text, t) : text;
}

function payErrorBase(err: unknown, t?: (tr: string, en: string, vars?: Record<string, string | number>) => string): string {
  // Kasa dilinde karşılığı olan metin (`details.words`: Türkçe ve İngilizce kalıp).
  const words = err instanceof ApiError ? (err.details as { words?: { tr: string; en: string; vars: Record<string, string> } } | undefined)?.words : undefined;
  if (t && words) return fillWords(t(words.tr, words.en), words.vars);
  // Network status 0 normally suggests retry. An uncertain payment must never do that.
  if (err instanceof ApiError && ['POS_PAY_UNKNOWN', 'POS_PAYMENT_ABANDONED', 'POS_OP_APPLIED'].includes(err.code ?? '')) return err.message;
  const code = errorCode(err);
  if (err instanceof ApiError && code === 'POS_DRAFT_LINES') return err.message || (t ? t('Kaydedilmemiş kalem var: önce kaydedin.', 'There are unsaved items: save them first.') : 'Kaydedilmemiş kalem var: önce kaydedin.');
  if (err instanceof ApiError && err.message && err.status >= 400 && err.status < 500 && code && !PAY_ERRORS[code]) return opsErrorText(err, t);
  if (code && PAY_ERRORS[code]) {
    // Sunucu ayrıntılı mesaj verdiyse (kalan limit, eksik puan) onu göster.
    const msg = err instanceof ApiError ? err.message : '';
    return msg && msg !== 'Bilgileri kontrol edin.' && code !== 'TICKET_CLOSED' ? msg : t ? t(PAY_ERRORS[code], PAY_ERROR_ENGLISH[code]) : PAY_ERRORS[code];
  }
  return opsErrorText(err, t);
}

/** "₺150,00 · kalan ₺50,00" */
export const paidNoticeText = (t: (tr: string, english: string, vars?: Record<string, string | number>) => string, amount: number, remaining: number, currency?: string) => (remaining > 0
  ? t('{paid} alındı · kalan {left}', '{paid} received · {left} remaining', { paid: fmtMoney(amount, currency), left: fmtMoney(remaining, currency) })
  : t('{paid} alındı.', '{paid} received.', { paid: fmtMoney(amount, currency) }));

/** Kasa ve ikinci pencere yalnız bekleyen ve süresi dolmamış ödeme kodunu gösterir. */
export function paymentQr(p: TicketPayment | null | undefined, now: number) {
  if (p?.status !== 'PENDING' || p.source !== 'QR' || !p.qrSvg || !p.qrExpiresAt || !(Date.parse(p.qrExpiresAt) > now)) return undefined;
  return { image: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(p.qrSvg), expiresAt: p.qrExpiresAt };
}
