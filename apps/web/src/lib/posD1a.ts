/**
 * D1a: satış ekranı geriye dönük düzeltmelerinin saf mantığı ve tipleri —
 * önceki adisyonlar (D1-2), ödeme kısayolları ve hızlı ödeme (D1-10),
 * personel oturumunun sunucuda bitirilmesi kuyruğu (D1-13), üç parçalı
 * durum göstergesi (D1-15).
 */
import type { PaymentKind } from './pos';
import { amountRange, SALE_MARKS, type SaleMark, searchAmount } from './saleSearch';
import { currentLocale, t as translate, tx } from '../i18n';

// ---- D1-2: önceki adisyonlar ----

export interface ReceiptRow {
  currency?: string | null;
  id: string;
  number: number;
  status: 'PAID' | 'CANCELLED' | 'OPEN';
  tableName: string | null;
  areaName: string | null;
  customerLabel: string | null;
  customerName: string | null;
  guestCount: number | null;
  items: { name: string; quantity: number }[];
  itemCount: number;
  productTotal: number;
  total: number;
  paymentTotal: number;
  refundedTotal?: number;
  netTotal?: number;
  changeGiven: number;
  paymentDiff: number;
  paymentNames: string[];
  openedAt: string;
  openedByName: string;
  closedAt: string | null;
  closedByName: string | null;
  waiterName: string | null;
  terminalName: string | null;
  /** POS-10b: adisyon çevrimdışı açıldı ya da ödemesi çevrimdışı alındı. */
  offline?: boolean;
}

export interface ReceiptPage {
  from: string;
  to: string;
  page: number;
  pageSize: number;
  total: number;
  pages: number;
  summary: { currency?: string | null; refundedTotal?: number; netTotal?: number; paidCount: number; total: number; paidTotal: number };
  rows: ReceiptRow[];
}

export interface ReceiptEvent {
  id: string;
  type: string;
  label: string;
  actorName: string;
  createdAt: string;
  payload: unknown;
  amount?: number | null;
}

export interface ReceiptEntry {
  lineId: string;
  byName: string;
  at: string;
  round: number | null;
  deviceTime: boolean;
}

export interface ReceiptDetail extends ReceiptRow {
  ticket: import('./pos').Ticket;
  removedLines: { id: string; name: string; quantity: number; total: number; removedAt: string; removedByName: string | null; addedByName: string }[];
  /** Kalemi kim, ne zaman, kaçıncı siparişte girdi; `deviceTime`: kesintide girildi, saat cihazın. */
  entries?: ReceiptEntry[];
  events: ReceiptEvent[];
  priceChanges: ReceiptEvent[];
  can: { reprint: boolean; reopen: boolean; refund?: boolean; refundByApproval?: boolean; };
}

/** Süzgeçler (adreste Türkçe anahtarlarla durur). */
export interface ReceiptFilter {
  from: string;
  to: string;
  table: string;
  staff: string;
  method: string;
  status: '' | 'PAID' | 'CANCELLED';
  number: string;
  /** POS-10b: çevrimdışı işaretli adisyonlar. */
  offline: '' | 'only' | 'exclude';
  /** Yazıldığı gibi durur ("250,00"); yalnız `amount` doluysa tam eşleşir. */
  amount: string;
  amountTo: string;
  marks: SaleMark[];
  page: number;
}

const URL_KEYS: Record<keyof ReceiptFilter, string> = { from: 'bas', to: 'bit', table: 'masa', staff: 'personel', method: 'yontem', status: 'durum', number: 'no', offline: 'cevrimdisi', amount: 'tutar', amountTo: 'ust', marks: 'ozellik', page: 'sayfa' };
export const HISTORY_SCREEN = 'onceki';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Fiş, olay günlüğü ve başlık aynı şube saatini kullanır. */
export function branchTime(iso: string | Date, timeZone?: string): string {
  return new Date(iso).toLocaleTimeString(currentLocale(), { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
}

/** Bugün YYYY-AA-GG (verilirse şubenin saat diliminde, yoksa cihazın). */
export function localDay(d = new Date(), timeZone?: string): string {
  if (timeZone) {
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
    } catch {
      /* bilinmeyen saat dilimi: cihazın günü */
    }
  }
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function shiftDay(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return localDay(new Date(y, m - 1, d + n));
}

/** Varsayılan süzgeç: bugün (şubenin saat diliminde). */
export function defaultFilter(now = new Date(), timeZone?: string): ReceiptFilter {
  const today = localDay(now, timeZone);
  return { from: today, to: today, table: '', staff: '', method: '', status: '', number: '', offline: '', amount: '', amountTo: '', marks: [], page: 1 };
}

/** Son satışlardan geçmişe geçince: son 30 gün. Aranan satış bugünün değildir. */
export function searchFilter(now = new Date(), timeZone?: string): ReceiptFilter {
  const f = defaultFilter(now, timeZone);
  return { ...f, from: shiftDay(f.to, -29) };
}

/** Adresten süzgeç (geçersiz değerler varsayılana düşer). */
export function filterFromSearch(search: string, now = new Date(), timeZone?: string): ReceiptFilter {
  const p = new URLSearchParams(search);
  const f = defaultFilter(now, timeZone);
  const get = (k: keyof ReceiptFilter) => p.get(URL_KEYS[k])?.trim() ?? '';
  if (DAY.test(get('from'))) f.from = get('from');
  if (DAY.test(get('to'))) f.to = get('to');
  f.table = get('table');
  f.staff = get('staff');
  f.method = get('method');
  const st = get('status');
  f.status = st === 'PAID' || st === 'CANCELLED' ? st : '';
  f.number = /^\d{1,8}$/.test(get('number')) ? get('number') : '';
  const off = get('offline');
  f.offline = off === 'only' || off === 'exclude' ? off : '';
  if (searchAmount(get('amount')) !== null) f.amount = get('amount');
  if (searchAmount(get('amountTo')) !== null) f.amountTo = get('amountTo');
  const marks = get('marks').split(',');
  f.marks = SALE_MARKS.map((m) => m.key).filter((k) => marks.includes(k));
  const page = Number(get('page'));
  f.page = Number.isInteger(page) && page > 0 ? page : 1;
  return f;
}

/** Süzgeci adrese yazar (varsayılan değerler yazılmaz); diğer parametreler korunur. */
export function filterToSearch(f: ReceiptFilter, current: string, extra: Record<string, string | null> = {}, now = new Date(), timeZone?: string): string {
  const p = new URLSearchParams(current);
  const d = defaultFilter(now, timeZone);
  for (const k of Object.keys(URL_KEYS) as (keyof ReceiptFilter)[]) {
    const v = String(f[k] ?? '');
    if (v && v !== String(d[k])) p.set(URL_KEYS[k], v);
    else p.delete(URL_KEYS[k]);
  }
  for (const [k, v] of Object.entries(extra)) {
    if (v) p.set(k, v);
    else p.delete(k);
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** Süzgeç → API sorgusu. */
export function filterToQuery(f: ReceiptFilter, pageSize: number): string {
  const q = new URLSearchParams({ ...(f.from ? { from: f.from } : {}), ...(f.to ? { to: f.to } : {}), page: String(f.page), pageSize: String(pageSize) });
  if (f.table) q.set('table', f.table);
  if (f.staff) q.set('staff', f.staff);
  if (f.method) q.set('method', f.method);
  if (f.status) q.set('status', f.status);
  if (f.number) q.set('number', f.number);
  if (f.offline) q.set('offline', f.offline);
  for (const [k, v] of Object.entries(amountRange(f.amount, f.amountTo))) q.set(k, v);
  for (const k of f.marks) q.set(k, 'yes');
  return q.toString();
}

/** Ürünler sütunu: "2× Çay, Simit +3". */
export function itemsText(items: { name: string; quantity: number }[], max = 3): string {
  const fmt = (i: { name: string; quantity: number }) => `${i.quantity !== 1 ? `${String(i.quantity).replace('.', ',')}× ` : ''}${i.name}`;
  const shown = items.slice(0, max).map(fmt).join(', ');
  return items.length > max ? `${shown} +${items.length - max}` : shown;
}

/** Ödeme ≠ tutar rozeti metni (fazla / eksik). */
export function diffBadge(diff: number): { kind: 'over' | 'under'; label: string } | null {
  if (!diff) return null;
  return diff > 0 ? { kind: 'over', label: translate('Fazla ödeme') } : { kind: 'under', label: translate('Eksik ödeme') };
}

// ---- D1-10: kısayol tuşları ve hızlı ödeme ----

export const PAYMENT_SHORTCUTS = ['F1', 'F3', 'F5', 'F8', 'F9', 'F10', 'F11', 'F12'] as const;

type KeyedMethod = { id: string; kind: PaymentKind; shortcutKey?: string | null; shortcut?: string | null };

/**
 * Yöntem → kısayol tuşu. Panelde verilen tuşlar esastır; hiçbir yönteme
 * verilmemişse F8 ilk nakde, F9 ilk karta gider (POS-1 davranışı).
 */
export function methodKeys(methods: readonly KeyedMethod[]): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set<string>();
  for (const m of methods) {
    // F2 arama, F4/F6 POS-4 işlemleri, F7 ödeme ekranı: eski kayıtta kalmış olsa da yönteme verilmez.
    const key = (m.shortcutKey ?? m.shortcut)?.toUpperCase();
    if (key && !used.has(key) && (PAYMENT_SHORTCUTS as readonly string[]).includes(key)) {
      out.set(m.id, key);
      used.add(key);
    }
  }
  const fallback = (key: string, kind: PaymentKind) => {
    if (used.has(key)) return;
    const m = methods.find((x) => x.kind === kind && !out.has(x.id));
    if (m) {
      out.set(m.id, key);
      used.add(key);
    }
  };
  fallback('F8', 'CASH');
  fallback('F9', 'CARD');
  return out;
}

/** Tuş → yöntem. */
export function methodForKey<M extends KeyedMethod>(methods: readonly M[], key: string): M | undefined {
  const keys = methodKeys(methods);
  return methods.find((m) => keys.get(m.id) === key);
}

/**
 * Ödeme penceresi açılmadan tek dokunuşla tam tutar mı alınır:
 * hızlı ödeme yöntemi; ya da onay kapalıyken para üstü hesaplayıcısız
 * yöntem; ya da (POS-1b) hesaplayıcısı kapalı nakit.
 */
export function payDirectly(m: { kind: PaymentKind; fastPayment?: boolean; showChangeCalculator?: boolean }, confirmPayment: boolean): boolean {
  const calculator = m.kind === 'CASH' && m.showChangeCalculator !== false;
  if (m.fastPayment) return true;
  if (calculator) return false;
  if (m.kind === 'CASH') return true;
  return !confirmPayment;
}

// ---- D1-13: oturumu sunucuda bitirme kuyruğu ----

const END_KEY = 'pos.sessionEnds';
const END_MAX = 20;

function readEnds(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(END_KEY) ?? '[]') as unknown;
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string').slice(-END_MAX) : [];
  } catch {
    return [];
  }
}
function writeEnds(list: string[]) {
  try {
    if (list.length) localStorage.setItem(END_KEY, JSON.stringify(list.slice(-END_MAX)));
    else localStorage.removeItem(END_KEY);
  } catch {
    /* depolama yok: kuyruk tutulamaz */
  }
}

export const pendingSessionEnds = () => readEnds();
export const clearSessionEnds = () => writeEnds([]);

/** Ağ hatası mı (yeniden denenmeli). */
export type IsNetworkError = (err: unknown) => boolean;

/**
 * Oturumu sunucuda bitirir. Ağ yoksa (ya da istek ağ hatasıyla düşerse)
 * jeton kuyruğa yazılır; ilk bağlantıda `flushSessionEnds` gönderir.
 * Ekran her durumda hemen kilitlenir (çağıran beklemez).
 */
export async function endSession(token: string, send: (token: string) => Promise<unknown>, isNetwork: IsNetworkError, online = typeof navigator === 'undefined' || navigator.onLine !== false): Promise<'sent' | 'queued' | 'dropped'> {
  if (!online) {
    writeEnds([...readEnds().filter((t) => t !== token), token]);
    return 'queued';
  }
  try {
    await send(token);
    return 'sent';
  } catch (err) {
    if (isNetwork(err)) {
      writeEnds([...readEnds().filter((t) => t !== token), token]);
      return 'queued';
    }
    return 'dropped';
  }
}

/** Kuyruktaki bitirme isteklerini gönderir; ağ hatası verenler kuyrukta kalır. */
export async function flushSessionEnds(send: (token: string) => Promise<unknown>, isNetwork: IsNetworkError): Promise<number> {
  const list = readEnds();
  if (!list.length) return 0;
  const keep: string[] = [];
  let sent = 0;
  for (const t of list) {
    try {
      await send(t);
      sent++;
    } catch (err) {
      if (isNetwork(err)) keep.push(t);
    }
  }
  // Gönderim sırasında yeni eklenenler korunur.
  const added = readEnds().filter((t) => !list.includes(t));
  writeEnds([...keep, ...added]);
  return sent;
}

// ---- D1-15: üç parçalı durum göstergesi ----

export type InternetState = 'ok' | 'degraded' | 'offline';
/** none: kurulu değil; unknown: kurulu ama durumu henüz izlenmiyor (POS-6/POS-9). */
export type DeviceState = 'ok' | 'down' | 'none' | 'unknown';

export interface StatusParts {
  internet: InternetState;
  bridge: DeviceState;
  device: DeviceState;
  /** Kuyrukta gönderilmeyi bekleyen işlem sayısı (çevrimdışıyken gösterilir). */
  queued?: number;
}

export type StatusPart = 'internet' | 'bridge' | 'device';

export interface StatusSummary {
  /** En öncelikli sorun (internet > köprü > cihaz) ya da null. */
  alert: { part: StatusPart; severity: 'error' | 'warning'; text: string } | null;
  parts: { key: StatusPart; label: string; state: InternetState | DeviceState; text: string }[];
}

const DEVICE_TEXT: Record<DeviceState, string> = { ok: tx('bağlı'), down: tx('bağlantı yok'), none: tx('tanımlı değil'), unknown: tx('izlenmiyor') };

export function statusSummary(s: StatusParts, names: { bridge?: string | null } = {}): StatusSummary {
  const parts: StatusSummary['parts'] = [
    { key: 'internet', label: translate('İnternet'), state: s.internet, text: (s.internet === 'ok' ? translate('bağlı, canlı') : s.internet === 'degraded' ? translate('bağlı; canlı akış koptu, 5 sn\'de bir yenileniyor') : translate('bağlantı yok')) + (s.queued ? translate(' · kuyrukta {queued} işlem', { queued: s.queued }) : '') },
    // Köprü yeteneğini bildirmedikçe (POS-6 Y-1) "köprü yok" sayılır.
    { key: 'bridge', label: translate('Yazıcı köprüsü'), state: s.bridge, text: s.bridge === 'ok' || s.bridge === 'down' ? `${names.bridge ? `${names.bridge}: ` : ''}${translate(DEVICE_TEXT[s.bridge])}` : names.bridge ? translate('köprü yok ({ad} yetenek bildirmedi)', { ad: names.bridge }) : translate('köprü yok') },
    { key: 'device', label: translate('Ödeme cihazı / ÖKC'), state: s.device, text: s.device === 'none' ? translate('tanımlı değil (POS-9)') : translate(DEVICE_TEXT[s.device]) },
  ];
  let alert: StatusSummary['alert'] = null;
  if (s.internet === 'offline') alert = { part: 'internet', severity: 'error', text: s.queued ? translate('Çevrimdışı · kuyrukta {queued} işlem', { queued: s.queued }) : translate('Çevrimdışı') };
  else if (s.internet === 'degraded') alert = { part: 'internet', severity: 'warning', text: translate('Yeniden bağlanıyor') };
  else if (s.bridge === 'down') alert = { part: 'bridge', severity: 'warning', text: translate('Yazıcı köprüsü yok') };
  else if (s.device === 'down') alert = { part: 'device', severity: 'warning', text: translate('Ödeme cihazı yok') };
  return { alert, parts };
}
