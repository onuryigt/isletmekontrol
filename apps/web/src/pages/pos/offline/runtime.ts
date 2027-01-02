import { moveDropText, pendingTableId } from './tableMove';
import { waiterDropText, withHubWaiter, withPendingWaiter } from './waiter';
import { tableArea, locateTable } from '../ticketPrices';
import { APP_HEADERS } from '../../../config';
import { paymentProof, transferredPaymentProof } from './paymentProof';
import { externalRecord, type RecordOptions, recordTaken } from './externalReview';
import { consistentBalance, ResultQueue, partialSettlement, settlementProof } from './hub/cloudResult';
import type { CloudResult } from './hub/protocol';
import { fillWords } from '../terminalDictionary';
import { openingService, trackPriceLifetime, type PriceRules } from '../automaticPricing';
/**
 * POS-10a: çevrimdışı çalışmanın parçalarını bir araya getirir (çerçeveden
 * bağımsız). Satış ekranı (`PosScreen`) bir tane oluşturur; React tarafı
 * `OfflineContext` ile okur.
 */
import { KitchenResume, type KitchenIntent } from './kitchenResume';
import { isMoneyCommand } from './moneyOps';
import { QUEUEABLE_COMMANDS } from './rebase';
import { kitchenSend } from './kitchenGuard';
import { forgetSent, loadKit, saveKit } from './localPrint';
import { ApiError } from '../../../api/client';
import { fmtRecordedMoney, recordedCurrency } from '../../../lib/format';
import { type PrintDriver, type PrintJob, PrintQueue, printJobId, statusFromServer } from './printQueue';
import type { StaffSession, Ticket, TicketCommand } from '../../../lib/pos';
import { cachedMenuRevision, POS_PACKAGE_KEY, readCachedPackage, readTerminalToken } from '../../../lib/posTerminal';
import { createPosApi, newOpId, POS_VERSION, type PosApi, validPrintRevision } from '../posApi';
import { Connectivity, type ConnectivityOptions, type ConnSnapshot } from './connectivity';
import { createPosDb, type PosDb } from './idb';
import { PrintReviews, type PrintReview } from './printReview';
import { clearPins } from './offlinePin';
import { addSentVersion, type NewOutboxEntry, Outbox, OUTBOX_LIMIT, OUTBOX_WARN, type OutboxEntry, OutboxFullError } from './outbox';
import { ticketLabel } from './labels';
import { droppedNotesText } from '../droppedNotes';
import { Snapshots } from './snapshots';
import { remainingPaymentId, type OpStatus, type SendOutcome, SyncEngine, type SyncEvent } from './sync';
import { SyncLog, type SyncReport } from './syncLog';
import type { HubMenu } from './hub/adapt';
import { HubLink } from './hub/link';
import { idbRelayLog } from './hub/server';

// applied:false only means no event yet. Allow in-flight PAYs to settle before a manual review.
function missingCloseRoute(err: unknown, id: string) {
  if (!(err instanceof ApiError) || err.status !== 404 || err.code) return false;
  const body = err.details as { statusCode?: number; message?: string } | undefined;
  const path = '/pos/ops/' + encodeURIComponent(id) + '/abandon';
  return body?.statusCode === 404 && (body.message === 'Cannot POST ' + path || body.message === 'Cannot POST /api' + path);
}

const dropText = (e: OutboxEntry, t: Ticket, reason: string) => (e.cmd?.type === 'SET_WAITER' ? waiterDropText : moveDropText)(t, reason);
const PAYMENT_REVIEW_DELAY_MS = 120_000;
type SettlementCheck = { opId: string; ticketId: string; version: number };
type LostPayment = { paymentCurrency?: string; methodId?: string; tip?: number; amount?: number; card?: boolean; terminalId?: string; opId: string; ticketId: string; label: string; at: string; membershipId: string };

type ServerPrintJob = NonNullable<OpStatus['print']>['jobs'][number];
const UNCERTAIN = 'Teslim belirsiz. Çıktıyı kontrol edin.';
const AUTO_RETRY = 'Otomatik baskı denemesi bekleniyor. Tekrar göndermeyin.';
const CHECK_PRINT = 'Baskı durumu doğrulanamadı. Çıktıyı ve yazıcı kuyruğunu kontrol edin.';

function printBlock(jobs: ServerPrintJob[]) {
  if (jobs.some(j => j.errorCode === 'DELIVERY_UNKNOWN')) return UNCERTAIN;
  if (jobs.some(j => j.retrying || j.nextAttemptAt)) return AUTO_RETRY;
  if (jobs.some(j => !validPrintRevision(j.revision))) return CHECK_PRINT;
  return null;
}

function printRetryError(reason: unknown) {
  if (reason instanceof ApiError) {
    if (reason.code === 'POS_PRINT_UNCERTAIN') return UNCERTAIN;
    if (reason.code === 'POS_PRINT_RETRYING') return AUTO_RETRY;
    if (reason.code === 'POS_PRINT_CHANGED') return 'Baskı durumu değişti. Güncel fişi kontrol edin.';
  }
  return CHECK_PRINT;
}


/** §24 kasa farkı nedenleri (ana kasa bildirimi). */
const HELD_TEXT: Record<string, string> = {
  OVERPAID: 'fazla tahsilat',
  TICKET_CLOSED: 'adisyon kapanmıştı',
  DAY_CLOSED: 'iş günü kapanmıştı',
  UNAUTHORIZED: 'personelin ödeme alma yetkisi yok',
  DRAWER_REQUIRED: 'kasa oturumu kapalıydı',
};
export interface OfflinePolicy {
  /** false: çevrimdışı satış kapalı (kuyruğa alınmaz, eski davranış). */
  enabled: boolean;
  /** Bu süreden uzun kesintide yeni adisyon açılmaz (dk). */
  maxMinutes: number;
  /** POS-10b: kesikken nakit ödeme ve adisyon kapama (sunucu varsayılanı açık). */
  allowCash: boolean;
  /** POS-10b: kesikken bağımsız cihazdan çekilen kart "sonra eşle" (varsayılan kapalı). */
  cardLater: boolean;
  /** POS-10b: kesikken eklenip ödenmeyen ürünler bağlantı gelince mutfağa: AUTO ya da ASK (kasiyere sorulur). */
  kitchenOnSync: 'AUTO' | 'ASK';
}

export const DEFAULT_OFFLINE_POLICY: OfflinePolicy = { enabled: true, maxMinutes: 240, allowCash: true, cardLater: false, kitchenOnSync: 'ASK' };

/** Sunucudan gelen (eski sunucuda olmayabilir) çevrimdışı ayarı. */
export function offlinePolicyOf(raw: unknown): OfflinePolicy {
  const o = (raw ?? {}) as Partial<OfflinePolicy>;
  const max = typeof o.maxMinutes === 'number' && o.maxMinutes > 0 ? o.maxMinutes : DEFAULT_OFFLINE_POLICY.maxMinutes;
  return { enabled: o.enabled !== false, maxMinutes: max, allowCash: o.allowCash !== false, cardLater: o.cardLater === true, kitchenOnSync: o.kitchenOnSync === 'AUTO' ? 'AUTO' : 'ASK' };
}

/** POS-10b: şube kasasının son bilinen durumu (POS-8). */
export type DrawerState = 'open' | 'closed' | 'none' | null;

/** Yerel (sunucuya henüz ulaşmamış) adisyon. */
export type LocalTicket = Ticket & { localOnly?: true; tempNumber?: number };

export type UiEvent =
  | { type: 'paymentTransferred'; ticketId: string; opId: string }
  | { type: 'paymentReviewed'; opId: string; terminalId: string }
  | { type: 'toast'; severity: 'info' | 'success' | 'warning' | 'error'; text: string; /** Öteki dillerde: İngilizce kalıp ve yerine konacaklar. */ words?: { tr: string; en: string; vars: Record<string, string> }; /** Kasiyer kapatana kadar durur. */ sticky?: true }
  | { type: 'conflict'; entry: OutboxEntry }
  | { type: 'auth'; membershipId: string; staffName: string }
  | { type: 'remap'; from: string; to: string }
  | { type: 'moved'; from: string; to: string };

export interface RuntimeOptions {
  /** Ham fetch (testlerde sahte sunucu). */
  fetchImpl?: typeof fetch;
  apiBase: string;
  /** undefined: tarayıcının IndexedDB'si; null: bellek. */
  idbFactory?: IDBFactory | null;
  backoffBaseMs?: number;
  connectivity?: Partial<Omit<ConnectivityOptions, 'probe'>>;
  getDeviceToken(): string | null;
  /** O an girişli personelin oturumu (rapor gönderimi için). */
  getSessionToken(): string | null;
}

const TOKENS_KEY = 'ik.pos.tokens';
const TEMP_KEY = 'tempSeq';
/** Eşitlenmiş geçici kalemlerin sunucu kimlikleri (`meta` deposunda). */
const LINE_ALIAS_KEY = 'lineAliases';

/** Kuyruktaki işlemleri gönderecek personel jetonları (sekmede; düz jeton zaten sessionStorage'da). */
class TokenRegistry {
  private map: Record<string, { token: string; expiresAt: string }> = {};
  constructor() {
    try {
      this.map = JSON.parse(sessionStorage.getItem(TOKENS_KEY) ?? '{}') ?? {};
    } catch {
      this.map = {};
    }
  }
  private save() {
    try {
      sessionStorage.setItem(TOKENS_KEY, JSON.stringify(this.map));
    } catch {
      /* bellekte */
    }
  }
  set(s: StaffSession) {
    this.map[s.staff.membershipId] = { token: s.sessionToken, expiresAt: s.expiresAt };
    this.save();
  }
  get(membershipId: string): string | null {
    return this.map[membershipId]?.token ?? null;
  }
  forget(membershipId: string) {
    delete this.map[membershipId];
    this.save();
  }
  /** Kuyrukta işi kalmayan personelin jetonu tutulmaz. */
  prune(keep: Set<string>, current: string | null) {
    let changed = false;
    for (const id of Object.keys(this.map)) {
      if (id !== current && !keep.has(id)) {
        delete this.map[id];
        changed = true;
      }
    }
    if (changed) this.save();
  }
  clear() {
    this.map = {};
    this.save();
  }
}

function cmdText(cmd: TicketCommand | undefined, names: (id: string) => string | undefined, currency?: string): string {
  if (!cmd) return 'işlem';
  switch (cmd.type) {
    case 'ADD_ITEM': {
      const n = cmd.customItem?.name || (cmd.menuItemId && names(cmd.menuItemId)) || (cmd.barcode ? `barkod ${cmd.barcode}` : 'ürün');
      const q = cmd.units?.length ?? cmd.quantity ?? 1;
      return `${q !== 1 ? `${q} × ` : ''}${n} ekleme`;
    }
    case 'SEND':
      return 'mutfağa gönderme (kasadan basıldı)';
    case 'SET_QUANTITY':
      return `adet ${cmd.quantity}`;
    case 'UPDATE_LINE':
      return 'kalem seçimi';
    case 'SET_NOTE':
      return 'kalem notu';
    case 'REMOVE_LINE':
      return 'kalem çıkarma';
    case 'TREAT':
    case 'VOID_LINE':
    case 'WASTE_LINE':
    case 'DISCOUNT': {
      const name = { TREAT: 'ikram', VOID_LINE: 'kalem iptali', WASTE_LINE: 'zayi', DISCOUNT: 'indirim' }[cmd.type];
      return isMoneyCommand(cmd) ? `${name} ${fmtRecordedMoney(cmd.offlineAmount, currency)}` : name;
    }
    case 'SET_CUSTOMER':
      return 'müşteri';
    case 'SET_INFO':
      return 'kişi sayısı / müşteri adı';
    case 'SET_STAGE':
      return cmd.stage === 'BILL' ? 'hesap isteği' : 'masa durumu';
    case 'SET_WAITER':
      return 'garson değişikliği';
    case 'SET_TICKET_NOTE':
      return 'adisyon notu';
    case 'DISCARD':
      return 'boş adisyonu kapatma';
    case 'PAY':
      return cmd.matchLater ? `kart ödemesi (sonra eşle) ${fmtRecordedMoney(cmd.amount ?? 0, currency)}` : `nakit ödeme ${fmtRecordedMoney(cmd.amount ?? 0, currency)}${cmd.tendered ? ` (alınan ${fmtRecordedMoney(cmd.tendered, currency)})` : ''}`;
    default:
      return cmd.type;
  }
}

export { ticketLabel };

/**
 * Cihazda tek gönderici: aynı tarayıcıdaki sekmeler kuyruğu aynı anda
 * göndermesin (`navigator.locks`, yoksa kilitsiz — tek sekme varsayılır).
 */
export function deviceLock(locks: LockManager | undefined = typeof navigator !== 'undefined' ? navigator.locks : undefined): (<T>(fn: () => Promise<T>) => Promise<T | null>) | undefined {
  if (!locks || typeof locks.request !== 'function') return undefined;
  return <T,>(fn: () => Promise<T>) => locks.request('ik-pos-outbox', { ifAvailable: true }, async (lock) => (lock ? fn() : null)) as Promise<T | null>;
}

// Aynı ödeme için ağdan gelen sonuç ile sunucudan doğrulanan sonucu eşleştir.
// Alan sırası eski terminallerin kalıcı alındı kayıtlarıyla aynı kalmalı.
function receiptIdentity(row: Pick<PrintReview, 'opId' | 'ticketId' | 'originTerminalId' | 'membershipId' | 'amount' | 'methodId' | 'expectedRemaining'>, result: CloudResult) {
  return JSON.stringify([row.opId, row.ticketId, row.originTerminalId, row.membershipId, row.amount, row.methodId,
    row.expectedRemaining, result.status, result.status === 'REJECTED' ? null : [result.paymentId, result.version, result.remaining]]);
}

/** Birlikte tahsil edilecek öteki adisyon: kalanı ya da neden seçilemediği. */
export type TogetherDue = { remaining: number; payments: Pick<Ticket['payments'][number], 'kind' | 'status' | 'amount'>[] } | { reason: 'AMOUNT' | 'KITCHEN' | 'PAYMENT' | 'GUESTS' | 'SPLIT' | 'DELIVERY' };

export class OfflineRuntime {
  readonly db: PosDb;
  readonly printReviews: PrintReviews;
  readonly outbox: Outbox;
  readonly snapshots: Snapshots;
  readonly log: SyncLog;
  readonly conn: Connectivity;
  readonly engine: SyncEngine;
  /** Yerel merkez (kasa uygulaması yoksa etkisiz). */
  readonly hub: HubLink;
  readonly results: ResultQueue;
  /** POS-10b: çevrimdışı işlemlerin yazdırma kuyruğu (cihazda izlenir; basım sunucuda). */
  readonly prints: PrintQueue;
  /** POS-10b: işin sunucudaki hali (testte sahte yazıcı verilebilir). */
  printDriver: PrintDriver;
  /** POS-10b: bağlantı gelince mutfağa gönderilmeyi bekleyen adisyonlar (kesikte ürün eklendi). */
  private kitchenEpoch = 0;
  private kitchenStore?: KitchenResume;
  private kitchenIntents = new Map<string, KitchenIntent>();
  private recovered = new Set<string>();
  // Yalnız bu oturum sırasında eşitlenen iş otomatik gönderilebilir.
  private kitchenHandoff = new Map<string, string>();
  private kitchenDenied = new Set<string>();
  private kitchenWait = new Set<string>();
  private kitchenListeners = new Set<() => void>();
  private kitchenSnap: string[] = [];
  private lastQueueReport = '';
  private queueGeneration = 0;
  private queuePaused = false;
  private readonly queueReporter = newOpId();
  private queueChain: Promise<void> = Promise.resolve();
  private queueReportDue = 0;
  private queueReportTimer: ReturnType<typeof setTimeout> | null = null;
  private printTimer: ReturnType<typeof setInterval> | null = null;
  /**
   * POS-8 + POS-10b: şube kasasının son bilinen durumu (sunucu nakdi açık kasa
   * olmadan almaz). Kesikken nakit yalnız son eşitlemede kasa açıksa alınır;
   * `none`: eski sunucu (kasa ucu yok, kural yok); `null`: hiç öğrenilmedi.
   */
  drawer: { state: DrawerState; at: string | null } = { state: null, at: null };
  // Sınır bilgisi cihazda saklanmaz ve çevrimdışı ödeme iznini değiştirmez.
  cashWarning = false;
  private cashCheck = 0;
  private resetCashWarning() {
    this.cashCheck++;
    this.setCashWarning(false);
  }
  private setCashWarning(over: boolean) {
    if (this.cashWarning === over) return;
    this.cashWarning = over;
    for (const fn of [...this.drawerListeners]) fn();
  }
  private drawerListeners = new Set<() => void>();
  /** Bağlantı izleyicisinden geçen fetch: sonuçları bildirir, deneme kipinde keser. */
  readonly fetch: typeof fetch;
  private tokens = new TokenRegistry();
  private ticketListeners = new Set<(t: Ticket) => void>();
  private uiListeners = new Set<(e: UiEvent) => void>();
  private policyListeners = new Set<() => void>();
  private stops: (() => void)[] = [];
  private tempChain: Promise<unknown> = Promise.resolve();
  private itemNames = new Map<string, string>();
  /** Yazdırma paketinin son istendiği an (10 dakikada bir tazelenir). */
  private kitNextAt = 0;
  private kitRequest = 0;
  private reportFlight?: Promise<void>;
  private revoking = new Set<string>();
  private pendingReports: SyncReport[] = [];
  /** Kilitte iptali ertelenen oturumlar (jeton → personel). */
  private revokes = new Map<string, string>();
  private lastState: ConnSnapshot['state'];
  private started = false;
  private initialTickets: Promise<void> = Promise.resolve();

  /** Açılıştaki sunucu yanıtını kuyrukla birleştirmeden önce eski bakiyeleri öğren. */
  async waitForTicketHistory() {
    await Promise.all([this.outbox.ready, this.initialTickets]);
  }
  private onNoticeLogin?: () => void;
  private waitingForFirstReply = false;
  get running() { return this.started; }
  terminalId = '';
  private terminalCurrency?: string;
  private hubOwner = '';
  staff: { membershipId: string; name: string } | null = null;
  policy: OfflinePolicy = DEFAULT_OFFLINE_POLICY;
  canTakeover = false;
  readonly onDrawer = (fn: () => void): (() => void) => {
    this.drawerListeners.add(fn);
    return () => {
      this.drawerListeners.delete(fn);
    };
  };
  /** POS-10b: terminal ayarı "Ödeme tamamlanınca adisyonu kapat" (kuyruktaki ödeme yerelde kapatır mı). */
  autoCloseOnPaid = true;

  constructor(private readonly o: RuntimeOptions) {
    const raw = o.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
    this.db = createPosDb(o.idbFactory);
    this.printReviews = new PrintReviews(this.db, id => this.engine.ticketAlias(id));
    this.outbox = new Outbox(this.db, id => this.engine.ticketAlias(id));
    this.snapshots = new Snapshots(this.db);
    this.log = new SyncLog(this.db);
    this.conn = new Connectivity({
      probe: async () => {
        const response = await raw(`${o.apiBase}/health`, { cache: 'no-store', headers: { ...APP_HEADERS, Accept: 'application/json' }, signal: AbortSignal.timeout(5000) });
        return response.status < 500;
      },
      internetProbe: async () => {
        const response = await raw('/icons/icon.svg', { method: 'HEAD', cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(2500) });
        return response.ok && !!response.headers.get('content-type')?.includes('image/svg');
      },
      browserOnline: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
      ...o.connectivity,
    });
    this.fetch = this.conn.wrapFetch(raw, o.apiBase);
    this.lastState = this.conn.state;
    this.engine = new SyncEngine({
      outbox: this.outbox,
      backoffBaseMs: o.backoffBaseMs,
      tokenFor: (m) => this.tokens.get(m),
      isOffline: () => this.conn.offline,
      canTakeover: () => this.canTakeover,
      onTicket: (t) => this.serverTicket(t),
      beforeRemove: async (entry, ticket, dropped) => {
        if (dropped) {
          await this.log.add('report', dropText(entry, ticket, dropped.message));
          return;
        }
        if (this.terminalId !== entry.terminalId || entry.relayed) return;
        const store = this.kitchenStore;
        if (!store) return;
        if (ticket.status !== 'OPEN' || entry.cmd?.type === 'SEND') {
          // Ödemenin kuyruktan çıkışı isteğe bağlı temizliğe bağlı kalmasın.
          await store.clearThrough(ticket).catch(() => undefined);
          return;
        }
        if (!entry.offline || !entry.cmd) return;
        if (entry.cmd.type !== 'ADD_ITEM') {
          if (!QUEUEABLE_COMMANDS.has(entry.cmd.type)) return;
          if (!(await store.list(entry.membershipId)).some(row => row.id === ticket.id)) return;
        }
        const row = await store.record(entry, ticket, newOpId());
        if (!row || store !== this.kitchenStore || !this.staff) return;
        if (this.staff.membershipId !== row.member) {
          this.kitchenHandoff.set(row.id, row.op);
        } else {
          this.kitchenIntents.set(row.id, row);
          this.recovered.delete(row.id);
        }
      },
      finishTransfer: (entry) => this.snapshots.finishTransfer(entry.ticketId,
        key => this.outbox.finishVerifiedPayment(entry, key)),
      onEvent: (e) => this.onSyncEvent(e),
      newId: newOpId,
      assignTempNumber: () => this.assignTempNumber(),
      exclusive: deviceLock(),
      anyToken: () => this.o.getSessionToken(),
      holdEntry: (e) => this.waitingForFirstReply || this.hub.holds(e),
      isHub: () => this.hub.role === 'hub',
      // Geçici kalem eşlemesi sayfa yenilense de kalır (aktarılmış komutun imza eşlemesi için).
      aliasStore: {
        load: async () => (await this.db.get<[string, string][]>('meta', LINE_ALIAS_KEY).catch(() => null)) ?? [],
        save: async (pairs) => {
          await this.db.put('meta', pairs, LINE_ALIAS_KEY).catch(() => undefined);
        },
      },
      transport: {
        open: (body, token) => this.api(token).openTicketRaw(body),
        command: (id, body, token) => this.api(token).command(id, body),
        replay: (ops, token) => this.api(token).replay(ops),
        hubReplay: (ops, sentAt) => this.api(null).hubReplay(ops, sentAt),
        hubTickets: (ids) => this.api(null).hubTickets(ids),
        getTicket: (id, token) => this.api(token).getTicket(id),
        takeover: (id, token) => this.api(token).lock(id, true),
        tableTicket: async (tableId, token) => {
          const f = await this.api(token).floor();
          const hit = f.areas.flatMap((a) => a.tables).find((t) => t.id === tableId)?.tickets[0];
          return hit ? this.api(token).getTicket(hit.id) : null;
        },
        opStatus: (opId, token) => this.api(token).opStatus(opId),
        cashDiff: (body, token) => this.api(token).cashDiff(body),
      },
    });
    this.hub = new HubLink({
      app: String(POS_VERSION),
      terminalId: () => this.terminalId,
      roleOwner: () => this.hubOwner,
      snapshots: this.snapshots,
      fetchAssignment: () => this.api(null).hub(),
      cloudPayment: async (e, phase) => {
        const terminalId = this.terminalId;
        const originTerminalId = e.origin.terminalId;
        const paymentCurrency = this.terminalCurrency;
        if (e.cmd?.type !== 'PAY' || !e.cmd.amount || !originTerminalId || !terminalId) return false;
        const { amount, paymentMethodId, expectedRemaining } = e.cmd;
        const receiptKey = 'cloudReceipt:' + terminalId;
        if (phase === 'result') {
          const result = (e.cmd as { cloudResult?: CloudResult }).cloudResult;
          if (!result) return false;
          const identity = receiptIdentity({ opId: e.opId, ticketId: e.ticketId, originTerminalId,
            membershipId: e.membershipId, amount, methodId: paymentMethodId, expectedRemaining }, result);
          const seen = await this.db.get<string[]>('meta', receiptKey);
          const row = (await this.printReviews.list(terminalId)).find(r => r.opId === e.opId);
          if (!row) {
            if (this.terminalId !== terminalId) return false;
            if (seen?.includes(identity)) return true;
            // Ayırma reddedilmiş olabilir. Olmayan ayırmaya yalnızca olumsuz
            // sonuç kaydedilir. Geciken aynı ayırma artık kilit oluşturamaz.
            if (result.status !== 'REJECTED') return false;
            const ids = await this.db.updateMeta<string[]>(receiptKey, (items = []) =>
              items.some(item => JSON.parse(item)[0] === e.opId) ? items : [...items.slice(-511), identity]);
            return ids.includes(identity);
          }
          if (this.terminalId !== terminalId || row.awaitingDeviceReport || row.abandonBy || row.ticketId !== e.ticketId || row.originTerminalId !== originTerminalId ||
              row.membershipId !== e.membershipId || row.amount !== amount || row.methodId !== e.cmd.paymentMethodId ||
              row.expectedRemaining !== e.cmd.expectedRemaining) return false;
          if (row.external === 'CHARGED' && result.status !== 'SUCCESS') {
            // Cihaz iadesinin nedeni başka kasada yapılmış bir indirim olabilir.
            // Eski tutara yeniden izin vermeden önce sunucudaki adisyonu yayınla.
            const token = this.o.getSessionToken();
            if (!token || this.offline) return false;
            const ticket = await this.api(token).getTicket(e.ticketId);
            const known = this.engine.knownTicket(e.ticketId);
            if (this.terminalId !== terminalId || this.o.getSessionToken() !== token ||
                ticket.id !== e.ticketId || !Number.isSafeInteger(ticket.version) ||
                (result.status !== 'REJECTED' && ticket.version < result.version) ||
                (known && ticket.version < known.version)) return false;
            await this.publishSettlement(ticket);
          }
          if (result.status === 'SUCCESS') {
            const base = this.engine.knownTicket(e.ticketId);
            const methodId = e.cmd.paymentMethodId;
            const method = readCachedPackage(terminalId, base?.tableId ? 'DINE_IN' : 'TAKEAWAY')?.paymentMethods?.find(m => m.id === methodId)
              ?? loadKit()?.methods?.find(m => m.id === methodId);
            const updated = base && partialSettlement(base, e, result, method);
            // Kilitli ana kasa yeni hesabı hiç görmemiş olabilir. Yalnız
            // ayırmayla eşleşen kısmi tahsilatı alındı say, sahte hesap üretme.
            if (base && !updated) return false;
            if (!base && (!result.paymentId?.trim() || !Number.isSafeInteger(result.version) || result.version <= 0 ||
                !Number.isSafeInteger(result.remaining) || result.remaining <= 0 ||
                !Number.isSafeInteger(expectedRemaining) || result.remaining + amount !== expectedRemaining ||
                (result.proof && result.proof.total - result.proof.paid !== expectedRemaining))) return false;
            await this.db.updateMeta<SettlementCheck[]>('hubChecks:' + terminalId, (rows = []) =>
              rows.some(r => r.opId === e.opId) ? rows : [...rows, { opId: e.opId, ticketId: e.ticketId, version: result.version }]);
            if (updated) await this.publishSettlement(updated);
          }
          await this.db.updateMeta<string[]>(receiptKey, (ids = []) => [...ids.slice(-511), identity]);
          await this.printReviews.remove(terminalId, e.opId);
          this.printReviews.refresh();
          return true;
        }
        // Sonucu işlenmiş bir ayırmanın gecikmiş tekrarı hesabı yeniden kilitlemesin.
        const receipts = await this.db.get<string[]>('meta', receiptKey);
        if (receipts?.some(identity => JSON.parse(identity)[0] === e.opId)) return false;
        if (phase === 'notice' || phase === 'charged') {
          if (phase === 'notice') {
            if (this.terminalId !== terminalId || !this.db.persistent || !paymentMethodId || !expectedRemaining || amount <= 0) return false;
            // Ana kasa bu adisyonu hiç görmemiş olabilir. Yalnız doğrulama kaydı oluştur.
            await this.printReviews.restore({
              terminalId, paymentCurrency, originTerminalId, originTerminalName: e.origin.terminalName?.trim(), opId: e.opId, ticketId: e.ticketId, methodId: paymentMethodId, expectedRemaining,
              membershipId: e.membershipId, staffName: e.staffName, ticket: this.ticketName(e.ticketId),
              card: true, confirmation: true, amount, at: new Date().toISOString(), external: 'CHARGED',
            });
          }
          if (this.terminalId !== terminalId) return false;
          return this.printReviews.noteRemoteCharge(terminalId, r => !!r.confirmation && r.opId === e.opId &&
            r.ticketId === e.ticketId && r.originTerminalId === originTerminalId && r.amount === amount &&
            r.membershipId === e.membershipId && r.methodId === paymentMethodId && r.expectedRemaining === expectedRemaining);
        }
        if (phase === 'check') {
          const rows = await this.printReviews.list(terminalId);
          if (!rows.some(r => r.confirmation && !r.abandonBy && r.opId === e.opId && r.ticketId === e.ticketId &&
              r.originTerminalId === originTerminalId && r.amount === amount && r.membershipId === e.membershipId &&
              r.methodId === paymentMethodId && r.expectedRemaining === expectedRemaining)) return false;
          this.printReviews.refresh();
          return true;
        }
        if (phase === 'onlineHold') {
          // İkinci kasa güncel tutarı kendi oturumuyla doğruladı. Ana kasada
          // oturum veya okuma yetkisi olmayabilir. Yerel çakışma denetimi hep geçerli.
          const token = this.o.getSessionToken();
          const available = () => this.terminalId === terminalId && !this.offline &&
            this.db.persistent && !this.outbox.forTicket(e.ticketId).length;
          if (!available() || !Number.isSafeInteger(expectedRemaining) || !expectedRemaining ||
              !Number.isSafeInteger(amount) || amount <= 0 || amount > expectedRemaining) return false;
          if (token) {
            try {
              const fresh = await this.api(token).getTicket(e.ticketId);
              if (fresh.id !== e.ticketId || fresh.status !== 'OPEN' || fresh.pendingTotal || !fresh.lines.length ||
                  (fresh.remaining ?? fresh.total - fresh.paidTotal) !== expectedRemaining) return false;
              const known = this.engine.knownTicket(e.ticketId);
              if (!available() || this.o.getSessionToken() !== token || (known && fresh.version < known.version)) return false;
              if (known && fresh.version > known.version) await this.publishSettlement(fresh);
            } catch (err) {
              if (!(err instanceof ApiError && err.status === 403)) throw err;
            }
            if (!available() || this.o.getSessionToken() !== token) return false;
          }
        }
        await this.printReviews.begin({
          terminalId, paymentCurrency, originTerminalId, originTerminalName: e.origin.terminalName?.trim(), opId: e.opId, ticketId: e.ticketId, methodId: e.cmd.paymentMethodId, expectedRemaining: e.cmd.expectedRemaining,
          membershipId: e.membershipId, staffName: e.staffName, ticket: this.ticketName(e.ticketId),
          card: true, confirmation: true, amount, at: new Date().toISOString(),
        });
        this.printReviews.finish(e.opId);
        return true;
      },
      pendingAmount: (terminalId, ticketId) => this.printReviews.pendingAmount(terminalId, ticketId),
      cloudReachable: () => !this.conn.offline,
      outbox: this.outbox,
      relayLog: idbRelayLog(this.db),
      enqueueRelayed: async (incoming) => {
        // Ana kasa kendi şubesinin birimini kaydeder. Sonraki ayar değişikliği eski tutarı değiştirmez.
        const e = incoming.cmd?.type === 'PAY' ? { ...incoming, paymentCurrency: this.terminalCurrency } : incoming;
        try {
          await this.engine.enqueue(e);
          if (e.hubUnverified && e.cmd?.type === 'PAY') this.unverifiedPayment(e, !!e.hubOtherTill);
          if (e.hubExcess && e.cmd?.type === 'PAY') {
            const text = `${this.ticketName(e.ticketId)} · ${fmtRecordedMoney(e.hubExcess, e.paymentCurrency)} fazla tahsilat. ${e.origin?.terminalName ?? 'Diğer kasa'} üzerinden ${fmtRecordedMoney(e.cmd.amount ?? 0, e.paymentCurrency)} alındı. İki kasayı kontrol edin. Tekrar para almayın.`;
            void this.log.add('conflict', `${text} · Adisyon ${e.ticketId} · İşlem ${e.opId}`);
            this.ui({ type: 'toast', severity: 'warning', text });
          }
        } catch (err) {
          throw this.fullError(err);
        }
      },
      autoClose: () => this.autoCloseOnPaid,
      assignTempNumber: () => this.assignTempNumber(),
      knownTicket: (id) => this.engine.knownTicket(id),
      knownTickets: () => this.engine.knownTickets(),
      localTicket: (e) => this.localTicket(e),
      itemName: (id) => this.itemNames.get(id),
      locate: id => this.tableInfo(id),
      menu: (table, id) => {
        const cached = this.hubMenu(table);
        if (!cached?.catalog) return cached;
        return { ...cached, catalog: { ...cached.catalog, locate: key => this.tableInfo(key), areaId: tableArea(this.snapshots.peek('floor'), id ?? null) } };
      },
      lineAlias: (tmp) => {
        const real = this.engine.alias(tmp);
        return real === tmp ? undefined : real;
      },
      reject: (seq, err) => this.engine.rejectFromHub(seq, err),
      unverifiedPayment: (e, otherTill) => this.unverifiedPayment(e, otherTill),
      kick: () => this.engine.kick(),
      newId: newOpId,
      // Ana kasanın bastığı mutfak fişinde bu cihazın adı (yazdırma paketindeki ad).
      terminalName: () => loadKit()?.terminalName,
      notify: (severity, text) => this.ui({ type: 'toast', severity, text }),
      opApplied: async (opId) => {
        const token = this.o.getSessionToken();
        if (!token) return null;
        const st = await this.api(token).opStatus(opId).catch(() => null);
        return st?.clientOpId === opId && typeof st.applied === 'boolean' ? st.applied : null;
      },
    });
    this.results = new ResultQueue(this.db, this.hub, () => this.terminalId);
    this.prints = new PrintQueue(this.db);
    // Kısmi iadeden sonra fiş eski fark kaydına değil, kalan
    // ödemenin işlem kimliğine bağlanır. Yeniden açılışta da izlenir.
    const printStatus = async (api: PosApi, job: PrintJob) => {
      let id = job.opId;
      const read = async (opId: string) => {
        const result = await api.opStatus(opId).catch(() => null);
        if (!result || typeof result.applied !== 'boolean' || (result.clientOpId != null && result.clientOpId !== opId)
          || (result.print != null && !Array.isArray(result.print.jobs))) throw new Error(CHECK_PRINT);
        return result;
      };
      let st = await read(id);
      for (let depth = 0; job.kind === 'RECEIPT' && !st.applied && st.cashDiff?.reason === 'OVERPAID'; depth++) {
        if (depth === 16) throw new Error('Ödeme zincirini kontrol edin.');
        id = remainingPaymentId(id);
        st = await read(id);
      }
      return st;
    };
    this.printDriver = {
      check: async (job: PrintJob) => {
        const st = await printStatus(this.api(this.o.getSessionToken()), job);
        const jobs = st.print?.jobs ?? [];
        const failed = jobs.filter((j) => j.status === 'FAILED');
        return { status: statusFromServer(st.applied || !!st.cashDiff, jobs), error: failed.length ? (printBlock(failed) ?? 'Yazıcı hatası.') : null };
      },
      retry: async (job: PrintJob) => {
        const api = this.api(this.o.getSessionToken());
        const st = await printStatus(api, job);
        const jobs = st.print?.jobs ?? [];
        const failed = jobs.filter((j) => j.status === 'FAILED');
        if (!st.applied || !failed.length) return statusFromServer(st.applied || !!st.cashDiff, jobs);
        if (new Set(jobs.map(j => j.id)).size !== jobs.length || failed.some(j => typeof j.id !== 'string' || !j.id.trim())) {
          throw new Error(CHECK_PRINT);
        }
        // Her yazıcının en son okunan sürümünü kullan. Tek bir belirsiz teslim bile
        // varsa diğer yazıcıların kabulü tüm grubun gönderildiği anlamına gelmez.
        const results = await Promise.allSettled(failed.map(async j => {
          if (!validPrintRevision(j.revision) || printBlock([j])) return;
          const ack = await api.retryPrintJob(j.id, j.revision);
          if (ack?.id !== j.id || !['PENDING', 'DISPATCHED', 'PRINTED'].includes(ack.status) || ack.retrying || ack.errorCode) {
            throw new Error(CHECK_PRINT);
          }
        }));
        const blocked = printBlock(failed);
        const errors = results.flatMap(r => r.status === 'rejected' ? [printRetryError(r.reason)] : []);
        if (blocked || errors.length) throw new Error(errors.includes(UNCERTAIN) ? UNCERTAIN : blocked ?? errors[0]);
        return 'sent';
      },
    };
  }

  /** Belirli personelin jetonuyla API (kuyruk gönderimi). */
  api(token: string | null): PosApi {
    return createPosApi({ fetchImpl: this.fetch, getDeviceToken: this.o.getDeviceToken, getSessionToken: () => token });
  }

  get offline(): boolean {
    return this.conn.offline;
  }

  start() {
    if (this.started) return;
    this.started = true;
    this.resumeKitchen();
    this.waitingForFirstReply = this.conn.snapshot().lastOnlineAt === null;
    this.engine.start();
    this.conn.start();
    this.hub.start();
    let announcing = false;
    let queued = false;
    const announce = async () => {
      if (!this.staff || this.hub.role !== 'client') return;
      if (announcing) { queued = true; return; }
      announcing = true;
      try {
        do {
          queued = false;
          await this.announceInterruptedCharges();
        } while (queued && this.started);
      } finally { announcing = false; }
    };
    let checking = false;
    const checkResults = async () => {
      if (checking || !this.staff || this.hub.role !== 'client') return;
      checking = true;
      try {
        if (this.offline) return;
        for (const { hold, paymentId } of await this.results.pending()) {
          const token = this.o.getSessionToken();
          if (!token || hold.terminalId !== this.terminalId || hold.membershipId !== this.staff?.membershipId) continue;
          const st = await this.api(token).opStatus(hold.opId).catch(() => null);
          if (!this.started || this.terminalId !== hold.terminalId || this.o.getSessionToken() !== token ||
              st?.clientOpId !== hold.opId || st.applied !== true || st.cashDiff || st.cashDiffRest || st.abandoned ||
              (st.type && st.type !== 'PAY') || (st.ticketId && st.ticketId !== hold.ticketId) ||
              st.ticket?.id !== hold.ticketId || st.payment?.id !== paymentId ||
              !st.ticket.payments.some(p => p.id === paymentId && p.status === st.payment?.status && p.amount === st.payment?.amount)) continue;
          await this.results.observe(st.ticket);
        }
      } finally { checking = false; }
    };
    // Bağlantı ve çekim farklı sırada gelebilir. İkisi de hazır olur olmaz
    // ana kasayı uyar. Her adisyon güncellemesinde sonuç sorgusu başlatma.
    const noticeTarget = () => (this.hub.route === 'hub' || this.hub.onlineNoticeReady) &&
      this.hub.mirror.hub?.cloudReservations ? this.hub.mirror.hub.terminalId : undefined;
    let lastTarget: string | undefined;
    const onRouteChange = () => {
      const target = noticeTarget();
      if (target === lastTarget) return;
      lastTarget = target;
      if (target) void announce().catch(() => {});
    };
    this.stops.push(this.hub.subscribe(onRouteChange));
    const onNotice = () => {
      if (noticeTarget()) void announce().catch(() => {});
    };
    this.onNoticeLogin = onNotice;
    this.stops.push(() => { this.onNoticeLogin = undefined; });
    this.stops.push(this.printReviews.onChange(source => {
      if (source === 'route') return;
      onNotice();
      if (this.hub.onlineNoticeReady) void checkResults().catch(() => {});
    }));
    onRouteChange();
    const sendResults = setInterval(() => {
      void announce().catch(() => {});
      void checkResults().catch(() => {});
      void this.results.flush().catch(() => {});
    }, 5000);
    this.stops.push(() => clearInterval(sendResults));
    this.stops.push(() => this.hub.stop());
    // Ana kasada başka cihazın masası için kendi planı (masa adı) baştan bellekte olsun.
    void this.snapshots.load('floor').catch(() => null);
    this.stops.push(this.conn.subscribe((s) => this.onConn(s)));
    if (typeof window !== 'undefined') {
      const on = () => this.conn.setBrowserOnline(true);
      const off = () => this.conn.setBrowserOnline(false);
      const menuChanged = (e: StorageEvent) => {
        if (!e.key || e.key.startsWith(POS_PACKAGE_KEY)) this.menuCache = null;
      };
      window.addEventListener('storage', menuChanged);
      this.stops.push(() => window.removeEventListener('storage', menuChanged));
      window.addEventListener('online', on);
      window.addEventListener('offline', off);
      this.stops.push(() => {
        window.removeEventListener('online', on);
        window.removeEventListener('offline', off);
      });
    }
    // Tarayıcının ilk 'online' bilgisi buluta erişimi kanıtlamaz. Eski adisyonları
    // geçici olarak 'sending' durumuna sokup kesintide satırları kilitleme.
    this.initialTickets = Promise.all([this.snapshots.openTickets(), this.snapshots.closedTickets()]).then((lists) => lists.flat().forEach((t) => this.engine.noteTicket(t)));
    void this.waitForTicketHistory().then(() => {
      if (!this.started) return;
      if (!this.outbox.size) this.waitingForFirstReply = false;
      else if (!this.conn.offline) {
        if (this.waitingForFirstReply) void this.conn.probeNow();
        else this.engine.kick();
      }
    });
    // POS-10b: kuyruk özeti sunucuya (gün sonu uyarısı); yazdırma kuyruğu izlenir.
    this.stops.push(this.outbox.subscribe(() => this.scheduleQueueReport()));
    void this.db
      .get<{ state: DrawerState; at: string | null }>('meta', 'drawer')
      .then((d) => {
        if (d && this.drawer.at === null) this.setDrawer(d);
      })
      .catch(() => undefined);
    this.scheduleQueueReport();
    // Firma paneli on beş dakikadan eski raporu güncel kabul etmez.
    const heartbeat = setInterval(() => void this.reportQueue(true), 9 * 60_000);
    this.stops.push(() => clearInterval(heartbeat));
    this.printTimer = setInterval(() => {
      void this.refreshPrints();
      if (this.hub.role === 'hub' && !this.offline) void this.checkLostOps();
      void this.refreshPrintKit();
    }, 10_000);
    this.stops.push(() => {
      if (this.printTimer) clearInterval(this.printTimer);
      if (this.queueReportTimer) clearTimeout(this.queueReportTimer);
    });
  }

  stop() {
    this.started = false;
    this.kitchenEpoch++;
    this.kitRequest++;
    this.kitNextAt = 0;
    this.resetQueueReport();
    for (const s of this.stops.splice(0)) s();
    this.conn.stop();
    this.engine.stop();
  }

  // ---- Personel ve jetonlar ----

  /** Girişli personel (çevrimiçi ya da çevrimdışı giriş). */
  registerSession(s: StaffSession) {
    this.resetCashWarning();
    this.tokens.set(s);
    this.queuePaused = false;
    this.resetQueueReport();
    this.staff = { membershipId: s.staff.membershipId, name: s.staff.name };
    this.resetKitchen();
    this.resumeKitchen();
    this.onNoticeLogin?.();
    void this.engine.reauth(s.staff.membershipId);
    void this.flushReports();
    void this.refreshDrawer();
  }

  // ---- POS-8 kasası (POS-10b) ----

  private setDrawer(d: { state: DrawerState; at: string | null }) {
    if (d.state === this.drawer.state && d.at === this.drawer.at) return;
    this.drawer = d;
    for (const fn of [...this.drawerListeners]) fn();
  }

  /** Sunucudan öğrenilen kasa durumu (durum ucu, ödeme yanıtı, `DRAWER_REQUIRED`). Cihazda saklanır. */
  noteDrawer(state: Exclude<DrawerState, null>) {
    if (state !== 'open') this.resetCashWarning();
    const d = { state, at: new Date().toISOString() };
    this.setDrawer(d);
    void this.db.put('meta', d, 'drawer').catch(() => undefined);
  }

  /** Bağlantı varken kasa durumunu sorar (girişte ve her eşitleme sonunda). */
  async refreshDrawer() {
    if (this.conn.offline) return;
    const token = this.o.getSessionToken();
    if (!token) return;
    const check = ++this.cashCheck;
    const current = () => check === this.cashCheck && token === this.o.getSessionToken();
    try {
      const r = await this.api(token).drawer.get<{ open: boolean; cashLimit?: { over: boolean } }>('/drawers/status');
      if (!current()) return;
      this.setCashWarning(r.open && r.cashLimit?.over === true);
      this.noteDrawer(r.open ? 'open' : 'closed');
    } catch (err) {
      // Eski sunucu (uç yok): kasa kuralı da yok.
      if (current() && err instanceof ApiError && err.status === 404 && !err.code) this.noteDrawer('none');
    }
  }

  /** Kuyruk gönderimi için başka personelin jetonu (PIN sorulup alındı). */
  registerToken(s: StaffSession) {
    this.tokens.set(s);
    void this.engine.reauth(s.staff.membershipId);
    void this.flushReports();
  }

  setStaff(staff: { membershipId: string; name: string } | null) {
    if (staff?.membershipId !== this.staff?.membershipId) {
      this.resetCashWarning();
      this.resetKitchen();
    }
    this.staff = staff;
    this.resumeKitchen();
  }

  /**
   * D1-13 ile POS-10a: kilitte personel oturumu sunucuda da biter (`POST
   * /pos/terminal/logout`). Kişinin kuyrukta gönderilmemiş işi varsa ya da
   * bağlantı yoksa iptal ertelenir; kuyruk o jetonla gönderilince / bağlantı
   * gelince yapılır (yoksa kuyruk PIN beklerdi).
   */
  /** Personelin kuyrukta gönderilmemiş işi var mı. */
  hasQueuedFor(membershipId: string): boolean {
    return this.outbox.entries().some((e) => e.membershipId === membershipId);
  }

  revokeOnLock(membershipId: string, token: string) {
    this.revokes.set(token, membershipId);
    void this.flushRevokes();
  }

  private async flushRevokes() {
    if (this.conn.offline) return;
    for (const [token, membershipId] of [...this.revokes]) {
      if (this.outbox.entries().some((e) => e.membershipId === membershipId)) continue;
      if (this.revoking.has(token) || !this.revokes.has(token)) continue;
      this.revoking.add(token);
      try {
        // D1-13 ucu: `DELETE /pos/session` (jeton başlıkta).
        await this.api(null).endSession(token);
      } catch (err) {
        if (!(err instanceof ApiError) || err.status === 0 || err.status >= 500) continue; // sonra yeniden
      } finally { this.revoking.delete(token); }
      this.revokes.delete(token);
      if (this.tokens.get(membershipId) === token) this.tokens.forget(membershipId);
    }
  }

  /**
   * Ekran kilitlendi: kuyrukta işi olmayan personelin jetonu sekmeden silinir
   * (kuyruğu bekleyenlerinki, gönderim için kalır; bkz. docs/pos-cevrimdisi.md §6).
   */
  onLock() {
    this.queuePaused = true;
    this.resetQueueReport(false);
    this.staff = null;
    this.resetKitchen();
    // Kilitli terminal diğer kasalara fiyat vermeye devam eder.
    // Yalnız şubenin fiyat kuralları kalır, personel yetkileri saklanmaz.
    this.tokens.prune(new Set(this.outbox.entries().map((x) => x.membershipId)), null);
  }

  // Z sonrasında sunucu bu terminalin tüm önceki oturumlarını iptal eder.
  // Gönderilmemiş kayıtlar korunur, eşitleme için yeniden PIN gerekir.
  onDayEnd() {
    this.queuePaused = true;
    this.resetQueueReport(false);
    this.tokens.clear();
    this.revokes.clear();
    this.notePricing(null, true);
    this.noteDrawer('closed');
  }

  setTerminal(id: string, scope?: { accountId?: string; businessId?: string; currency?: string }) {
    this.terminalCurrency = id ? recordedCurrency(scope?.currency) ?? undefined : undefined;
    const owner = JSON.stringify([scope?.accountId, scope?.businessId, id]);
    if (id === this.terminalId && owner === this.hubOwner) return;
    this.pendingReports = [];
    this.reportFlight = undefined;
    this.kitRequest++;
    this.kitNextAt = 0;
    this.hubOwner = owner;
    this.kitchenEpoch++;
    this.terminalId = id;
    this.kitchenWait.clear();
    this.kitchenStore = id ? new KitchenResume(this.db, 'kitchen:' + owner) : undefined;
    this.resetKitchen();
    this.resumeKitchen();
    if (id) this.lostWrite = this.lostWrite.then(async () => {
      await this.db.ready;
      for (const op of await this.listLost()) {
        if (this.terminalId !== id || this.hubOwner !== owner) return;
        if (op.terminalId !== id || !op.amount || !op.membershipId || !op.opId || !op.ticketId) continue;
        await this.printReviews.restore({ ...op, ticket: this.ticketName(op.ticketId), terminalId: id, amount: op.amount, card: !!op.card });
      }
    }).catch(() => undefined);
    this.notePricing(null);
    this.menuCache = null;
    this.resetQueueReport();
    void this.hub.refresh();
  }

  setPolicy(p: OfflinePolicy) {
    if (p.enabled === this.policy.enabled && p.maxMinutes === this.policy.maxMinutes && p.allowCash === this.policy.allowCash && p.cardLater === this.policy.cardLater && p.kitchenOnSync === this.policy.kitchenOnSync) return;
    this.policy = p;
    for (const fn of [...this.policyListeners]) fn();
  }

  onPolicy(fn: () => void): () => void {
    this.policyListeners.add(fn);
    return () => {
      this.policyListeners.delete(fn);
    };
  }

  pricing: PriceRules | null = null;
  private priceListeners = new Set<() => void>();
  readonly onPricing = (fn: () => void) => {
    this.priceListeners.add(fn);
    return () => { this.priceListeners.delete(fn); };
  };

  // Yalnız bu işletmenin aynı terminaline ait şube kurallarını geri yükle.
  // Kişisel yetkiler hiçbir zaman bu kayda girmez.
  async restorePricing(terminalCurrency?: string) {
    const owner = this.hubOwner;
    if (!owner) return;
    const cached = await this.snapshots.load(`pricing:${owner}`);
    if (owner !== this.hubOwner || !cached?.policy || cached.fetchedAt == null || cached.expiresAt == null) return;
    const now = Date.now();
    if (!Number.isFinite(cached.fetchedAt) || !Number.isFinite(cached.expiresAt) || cached.fetchedAt > now || cached.expiresAt <= now ||
        (this.pricing?.fetchedAt ?? 0) >= cached.fetchedAt) return;
    // Eski kayıtta eksik olan yalnız birimi tamamla, geçerlilik süresini yenileme.
    this.notePricing({ ...cached, currency: cached.currency ?? terminalCurrency });
  }

  notePricing(next: PriceRules | null, fromServer = false) {
    if (!next && !this.pricing && !fromServer) return;
    if (next) {
      const { serviceChargeType, serviceChargeValue, serviceChargeOrderTypes, serviceChargeAuto } = next.policy;
      const fetchedAt = next.fetchedAt ?? Date.now();
      const previous = this.pricing;
      this.pricing = { offline: this.offline, policy: { serviceChargeType, serviceChargeValue, serviceChargeOrderTypes, serviceChargeAuto },
        currency: next.currency, autoPromotions: next.autoPromotions, fetchedAt,
        expiresAt: Math.min(next.expiresAt ?? Infinity, fetchedAt + this.policy.maxMinutes * 60_000) };
      if (fromServer) trackPriceLifetime(this.pricing, previous);
    } else this.pricing = null;
    if (fromServer && this.hubOwner) void this.snapshots.save(`pricing:${this.hubOwner}`, this.pricing);
    this.menuCache = null;
    for (const fn of this.priceListeners) fn();
  }

  private menuCache: { revision: number; table: boolean; at: number; menu: HubMenu | undefined } | null = null;

  /**
   * Ana kasa: başka cihazın kalemlerini tamamlamak için kendi menü paketi
   * (kasada saklanan son paket; en çok 30 sn'de bir yeniden okunur).
   */
  private hubMenu(table: boolean): HubMenu | undefined {
    const n = Date.now();
    if (!this.terminalId) return undefined;
    const revision = cachedMenuRevision();
    if (this.menuCache && this.menuCache.table === table && this.menuCache.revision === revision && n - this.menuCache.at < 30_000) return this.menuCache.menu;
    const terminal = this.terminalId;
    const pkg = readCachedPackage(terminal, table ? 'DINE_IN' : 'TAKEAWAY');
    const menu: HubMenu | undefined = pkg || this.pricing ? {
      catalog: pkg ? { menu: pkg, byChannel: dine => dine === table ? pkg :
        readCachedPackage(terminal, dine ? 'DINE_IN' : 'TAKEAWAY') ?? undefined } : undefined,
      pricing: this.pricing, items: new Map((pkg?.items ?? []).map(i => [i.id, i])), groups: new Map((pkg?.optionGroups ?? []).map(g => [g.id, g])) } : undefined;
    this.menuCache = { revision, table, at: n, menu };
    return menu;
  }

  /** Masa planındaki masa adı ve bölümü (son bilinen plan; imzaya girmez). */
  private tableInfo(tableId: string | null | undefined): { tableName: string; areaName: string; areaId: string } | null {
    return tableId ? locateTable(this.snapshots.peek('floor'), tableId) : null;
  }

  /** Günlükte ürün adı için. */
  setItemNames(items: { id: string; name: string }[]) {
    for (const i of items) this.itemNames.set(i.id, i.name);
  }

  describe(e: Pick<OutboxEntry, 'kind' | 'cmd' | 'open' | 'paymentCurrency' | 'conflict'>): string {
    if (e.kind === 'OPEN') return e.open?.tableName ? `${e.open.tableName} masasını açma` : 'adisyon açma';
    return cmdText(e.cmd, (id) => this.itemNames.get(id), e.conflict?.pay?.currency ?? e.paymentCurrency);
  }

  // ---- Adisyonlar ----

  onTicket(fn: (t: Ticket) => void): () => void {
    this.ticketListeners.add(fn);
    return () => {
      this.ticketListeners.delete(fn);
    };
  }

  /** Ekrana gelen sunucu hali (canlı akış, kira, liste): eşitleyici ve anlık görüntü tazelenir. `false`: şimdilik alınmadı (`beforeOwnOps`). */
  noteTicket(t: Ticket): boolean {
    if (this.beforeOwnOps(t) !== t) {
      // Kuyruk eşitlenince sunucunun son hali zaten gelir.
      if (!this.conn.offline) this.engine.kick();
      return false;
    }
    this.engine.noteTicket(t);
    if (t.payments?.length && this.hub.role === 'client') void this.results.observe(t).catch(() => {});
    void this.snapshots.saveTicket(t);
    return true;
  }

  /**
   * Yanıtı kaybolmuş bir işlem sunucuda uygulanmış olabilir: yeni sunucu hali onu zaten içerir,
   * kuyruktaki kayıt da üstüne eklenirse aynı ürün iki kez sayılır. O kayıt eşitlenene kadar bilinen
   * önceki hal kullanılır. Kapanış ve başka kasanın ödemesi beklemeden gösterilir.
   */
  beforeOwnOps(t: Ticket): Ticket {
    const known = this.engine.knownTicket(t.id);
    if (!known || known.version >= t.version || known.status !== 'OPEN' || t.status !== 'OPEN' ||
      (known.paidTotal ?? 0) !== (t.paidTotal ?? 0) || (known.pendingTotal ?? 0) !== (t.pendingTotal ?? 0)) return t;
    const entries = this.outbox.forTicket(t.id);
    // Eski kuyrukta hangi sürümün ekleme öncesine ait olduğu bilinmiyor.
    // Son sunucu halini göster. İşlem listesi yoksa ödeme kilidini görünüm koyar.
    if (entries.some(e => addSentVersion(e) === null)) return t;
    const unsure = entries.some((e) => e.kind === 'COMMAND' && e.maybeSent && !e.relayed && !e.relay &&
      e.cmd?.type !== 'PAY' && (e.state === 'queued' || e.state === 'sending'));
    return unsure ? known : t;
  }

  private serverTicket(t: Ticket) {
    void this.snapshots.saveTicket(t);
    for (const fn of [...this.ticketListeners]) fn(t);
  }

  /** Kuyruktaki açılıştan yerel adisyon (sunucuya henüz ulaşmadı). */
  localTicket(e: OutboxEntry): LocalTicket {
    const o = e.open!;
    // Başka cihazdan aktarılan açılışta masa adı yok (imzalı alanlar yalnız kimlikler): kendi planından.
    const table = o.tableName ? null : this.tableInfo(o.tableId);
    const orderType = o.tableId ? 'DINE_IN' : 'TAKEAWAY';
    const serviceCharge = openingService(this.pricing?.policy, orderType, o.guestCount);
    return {
      id: e.ticketId,
      number: 0,
      tempNumber: o.tempNumber,
      localOnly: true,
      status: 'OPEN',
      version: 0,
      orderType,
      ...(serviceCharge ? { serviceCharge, needsGuestCount: serviceCharge.guestCountMissing } : {}),
      openedAt: e.createdAt,
      openedByName: e.staffName,
      closedAt: null,
      closedByName: null,
      // Başka cihazdan aktarılan adisyon: hangi cihazın olduğu (masasızda adın parçası).
      terminalName: e.relayed ? e.origin?.terminalName?.trim() || null : null,
      businessDate: null,
      total: 0,
      taxTotal: 0,
      paidTotal: 0,
      changeGiven: 0,
      itemCount: 0,
      customerLabel: null,
      hasSale: false,
      lines: [],
      payments: [],
      tableId: o.tableId ?? null,
      tableName: o.tableName ?? table?.tableName ?? null,
      areaName: o.areaName ?? table?.areaName ?? null,
      guestCount: o.guestCount ?? null, ...(o.guests ? { guests: o.guests } : {}),
      customerName: o.customerName ?? null,
      waiterMembershipId: e.membershipId,
      waiterName: e.staffName,
      billRequestedAt: null,
      payingAt: null,
      lastOrderAt: null,
      lock: null,
    };
  }

  /**
   * Alınan ödemenin tutarı ana kasada doğrulanamadı (iki kasada da gösterilir).
   * Güçlü uyarı yalnız başka kasa da bu hesaptan aldıysa ya da ayırdıysa: olağan ilk ödemede çıkarsa kimse dikkate almaz.
   */
  private unverifiedPayment(e: Pick<OutboxEntry, 'opId' | 'ticketId' | 'cmd' | 'paymentCurrency'>, otherTill: boolean) {
    const [tr, en] = otherTill
      ? ['{hesap} · {tutar} tahsilat kaydedildi. Hesap tutarı doğrulanamadı. Başka kasa da ödeme almış olabilir. Tekrar para almayın. Ana kasada menüyü yenileyip ödeme geçmişini kontrol edin.',
        '{hesap} · {tutar} payment saved. The bill total could not be verified. Another till may also have taken a payment. Do not collect again. Refresh the menu on the main till and check the payment history.']
      : ['{hesap} · {tutar} tahsilat kaydedildi. Hesap tutarı doğrulanamadı. Ana kasada menüyü yenileyin.',
        '{hesap} · {tutar} payment saved. The bill total could not be verified. Refresh the menu on the main till.'];
    const vars = { hesap: this.ticketName(e.ticketId), tutar: fmtRecordedMoney((e.cmd?.type === 'PAY' && e.cmd.amount) || 0, e.paymentCurrency) };
    const text = fillWords(tr, vars);
    void this.log.add('conflict', `${text} · Adisyon ${e.ticketId} · İşlem ${e.opId}`);
    this.ui({ type: 'toast', severity: 'warning', text, words: { tr, en, vars }, ...(otherTill ? { sticky: true as const } : {}) });
  }

  /** Eski sekmenin belleği, başka sekmenin daha yeni adisyonunu gölgelememeli. */
  async latestCachedTicket(id: string, fallback?: Ticket, options?: { requireListed?: boolean }): Promise<Ticket | null> {
    const [open, closed] = await Promise.all([this.snapshots.ticket(id), this.snapshots.closedTickets()]);
    let latest = fallback ?? null;
    for (const t of [this.engine.knownTicket(id), open, closed.find(t => t.id === id)]) {
      if (t && (!latest || t.version > latest.version ||
          (t.version === latest.version && latest.status === 'OPEN'))) latest = t;
    }
    if (options?.requireListed && !open && latest?.status === 'OPEN') return null;
    return latest;
  }

  /** Kesintide bu kasadan başka bir adisyonla birlikte nakit alınabilir mi (ikinci kasa önce ana kasaya sorar, orada kapalı). */
  get canPayTogether(): boolean {
    return this.offline && this.policy.enabled && this.policy.allowCash && this.db.persistent && this.hub.role !== 'client' && !this.hub.needsPaymentCheck;
  }

  /**
   * Birlikte tahsil edilecek adisyonun kalanı; kesin bilinmiyorsa ya da başka bir işi bekliyorsa nedeni.
   * `version`: masa planında görünen sürüm. Cihazdaki kopya ondan eskiyse tutara güvenilmez.
   * `mine`: bu tahsilatın kendi kayıt numarası; kendi yarım fiş kaydı engel sayılmaz.
   */
  async togetherDue(id: string, version = 0, mine?: string): Promise<TogetherDue> {
    const entries = this.outbox.forTicket(id);
    const opened = entries.some(e => e.kind === 'OPEN');
    if (!opened) {
      const latest = await this.latestCachedTicket(id, undefined, { requireListed: true });
      if (!latest || latest.status !== 'OPEN' || latest.version < version) return { reason: 'AMOUNT' };
      this.engine.noteTicket(latest);
    }
    // Yanıtı kaybolan ya da fişi yarım kalan ödeme ekrandaki hesapta nasıl durduruyorsa burada da durdurur.
    const ticket = this.engine.ticketAlias(id);
    const uncertain = await Promise.all([this.listLost(), this.printReviews.verify(this.terminalId, id, mine)])
      .then(([lost]) => lost.some(op => this.engine.ticketAlias(op.ticketId) === ticket), () => true);
    return uncertain ? { reason: 'PAYMENT' } : this.togetherNow(id);
  }

  /** Aynı denetim, beklemeden: kayıt yazılmadan hemen önce de bakılır. Bağlantının durumu sonucu değiştirmez. */
  togetherNow(id: string): TogetherDue {
    const entries = this.outbox.forTicket(id);
    const known = this.engine.knownTicket(id);
    if (this.hasLostPayment(id) || entries.some(e => e.state === 'conflict' || e.hubPrint?.state === 'printing') || this.outbox.closedTickets().has(id) ||
        known?.pendingTotal || known?.payingAt) return { reason: 'PAYMENT' };
    if (known?.split) return { reason: 'SPLIT' };
    if (known?.orderType === 'DELIVERY') return { reason: 'DELIVERY' };
    const view = this.hub.view(id);
    const t = view?.ticket;
    const menu = this.hubMenu(!!known?.tableId)?.items;
    const items = [...(known?.lines ?? []).map(l => l.menuItemId), ...entries.map(e => e.cmd?.type === 'ADD_ITEM' ? e.cmd.menuItemId : null)];
    if (known?.needsGuestCount || known?.requiresPackageMember || items.some(item => !!item && menu?.get(item)?.isPackage)) return { reason: 'GUESTS' };
    if (!view?.open || !t || t.priceIncomplete || t.clockIssue || !t.lines.length || t.lines.some(l => l.incomplete) ||
        known?.localPriceIssue || !Number.isSafeInteger(t.net) || !Number.isSafeInteger(t.paid)) return { reason: 'AMOUNT' };
    if (view.lines.some(l => !l.sent)) return { reason: 'KITCHEN' };
    const remaining = t.net! - t.paid!;
    if (remaining <= 0) return { reason: 'PAYMENT' };
    // Nakit sınırı bu cihazın kuyruğunda bekleyen nakdi de sayar.
    const methods = this.hubMenu(!!known?.tableId)?.catalog?.menu.paymentMethods;
    const queued = entries.flatMap(e => e.cmd?.type === 'PAY' && methods?.some(m => m.id === (e.cmd as { paymentMethodId?: string }).paymentMethodId && m.kind === 'CASH')
      ? [{ kind: 'CASH' as const, status: 'PENDING' as const, amount: e.cmd.amount ?? 0 }] : []);
    return { remaining, payments: [...(known?.payments ?? []), ...queued] };
  }

  /** Kesintide adisyonun güncel garsonu: ana kasanın bildirdiği, sonra bu cihazın kuyruğundaki seçim. */
  withWaiter<T extends Ticket>(t: T): T {
    return withPendingWaiter(this.offline && this.hub.role === 'client' ? withHubWaiter(t, this.hub.mirror.get(t.id)) : t, this.outbox.entries());
  }

  /** Panel ve çakışma ekranı için adisyonun adı ("Masa 3 · #12", "Ç-2"). */
  ticketName(id: string): string {
    const k = this.engine.knownTicket(id);
    const entries = this.outbox.forTicket(id);
    const open = entries.find(e => e.kind === 'OPEN');
    const initial = k ?? open?.open;
    const dest = pendingTableId(initial?.tableId, entries);
    const table = (dest === (initial?.tableId ?? null) ? initial?.tableName : null) ?? this.tableInfo(dest)?.tableName;
    if (k) return `${table ? `${table} · ` : ''}#${k.number}`;
    if (open) {
      const device = open.relayed && !table ? open.origin?.terminalName?.trim() : undefined;
      return `${table ? `${table} · ` : device ? `${device} · ` : ''}${open.open?.tempNumber ? `Ç-${open.open.tempNumber}` : 'yeni adisyon'}`;
    }
    return 'Adisyon';
  }

  /** Masa planı: kesintide açılan adisyonun ekrandaki hesapla aynı tutarı; kesin değilse yok. */
  localTotal(id: string): number | undefined {
    const ticket = this.hub.view(id)?.ticket;
    return ticket && !ticket.priceIncomplete ? ticket.net ?? ticket.total : undefined;
  }

  /** Sunucuya ulaşmamış açılışlar (yerel adisyonlar). */
  localTickets(): LocalTicket[] {
    return [
      ...this.outbox
        .entries()
        .filter((e) => e.kind === 'OPEN')
        .map((e) => this.localTicket(e)),
      // İkinci kasa: ana kasanın bildiği, bu cihazın görmediği adisyonlar.
      ...this.hub.hubTickets(),
    ];
  }

  /** Kesinti süresi (dk); kesinti yoksa 0. */
  outageMinutes(): number {
    const o = this.log.currentOutage();
    return o && this.conn.offline ? (Date.now() - Date.parse(o.startedAt)) / 60_000 : 0;
  }

  private policyError(): ApiError | null {
    if (!this.policy.enabled) return new ApiError(0, 'Bu işletmede çevrimdışı satış kapalı. Bağlantı gelince yeniden deneyin.', 'POS_OFFLINE_DISABLED');
    return null;
  }

  /** Yeni adisyon açılışını kuyruğa yazar (çevrimdışı ya da çevrimiçi hızlı satış). */
  async newOpenEntry(spec: { tableId?: string; tableName?: string | null; areaName?: string | null; guestCount?: number; guests?: import('../../../lib/pos').GuestMix; customerName?: string }, offline: boolean): Promise<NewOutboxEntry> {
    if (offline) {
      const err = this.policyError();
      if (err) throw err;
      if (this.outageMinutes() > this.policy.maxMinutes) {
        throw new ApiError(0, `Çevrimdışı süre sınırı (${this.policy.maxMinutes} dk) doldu: bağlantı gelene kadar yeni adisyon açılamaz. Açık adisyonlara ekleme sürer; kuyruk korunuyor.`, 'POS_OFFLINE_LIMIT');
      }
    }
    const staff = this.staff;
    if (!staff) throw new ApiError(401, 'Oturum düştü. PIN ile yeniden giriş yapın.', 'POS_SESSION_REQUIRED');
    const id = newOpId();
    return {
      opId: newOpId(),
      terminalId: this.terminalId,
      ticketId: id,
      kind: 'OPEN',
      open: { id, ...spec, ...(offline ? { tempNumber: await this.assignTempNumber() } : {}) },
      membershipId: staff.membershipId,
      staffName: staff.name,
      createdAt: new Date().toISOString(),
      offline,
    };
  }

  /** Masayı / hızlı satışı yerelde açar (kesikken). */
  async openLocal(spec: { tableId?: string; tableName?: string | null; areaName?: string | null; guestCount?: number; guests?: import('../../../lib/pos').GuestMix; customerName?: string }, multiTicket = false): Promise<LocalTicket> {
    const role = this.hub.role;
    const entry = await this.newOpenEntry(spec, true);
    const commit = () => {
      if (role !== this.hub.role || this.staff?.membershipId !== entry.membershipId || this.terminalId !== entry.terminalId) {
        throw new ApiError(409, 'Kasa veya personel değişti. İşlemi yeniden başlatın.');
      }
      return this.enqueue(entry);
    };
    const stored = role === 'hub' && spec.tableId ? await this.hub.localTable(entry, multiTicket, commit) : await commit();
    return this.localTicket(stored);
  }

  /** Komutu kuyruğa yazar (kuyruk doluysa açık hata). */
  async enqueue(entry: NewOutboxEntry): Promise<OutboxEntry> {
    try {
      const stored = await this.engine.enqueue(entry);
      this.afterAdd(stored);
      return stored;
    } catch (err) {
      throw this.fullError(err);
    }
  }

  /** Etkileşimli: çevrimiçiyken sunucunun yanıtını bekler; ağ yoksa "kuyrukta" ile hemen döner. */
  async submit(entry: NewOutboxEntry, also?: NewOutboxEntry): Promise<{ stored: OutboxEntry; outcome: Promise<SendOutcome> }> {
    if (this.conn.offline) {
      const err = this.policyError();
      if (err) throw err;
    }
    try {
      const r = await this.engine.submit(entry, also);
      this.afterAdd(r.stored);
      const second = also && this.outbox.byOp(also.opId);
      if (second) this.afterAdd(second);
      return r;
    } catch (err) {
      throw this.fullError(err);
    }
  }

  private fullError(err: unknown): unknown {
    if (err instanceof OutboxFullError) {
      void this.log.add('full', `Kuyruk dolu (${OUTBOX_LIMIT}): yeni işlem reddedildi.`);
      return new ApiError(0, err.message, err.code);
    }
    return err;
  }

  private afterAdd(e: OutboxEntry) {
    if (this.hub.route === 'hub') void this.hub.pump();
    if (this.conn.offline) {
      this.log.beginOutage(this.conn.testMode);
      void this.log.add('queued', `${e.staffName}: ${this.describe(e)} kuyruğa alındı.`);
    }
    const n = this.outbox.size;
    if (n === OUTBOX_WARN || (n > OUTBOX_WARN && n % 25 === 0)) {
      this.ui({ type: 'toast', severity: 'warning', text: `Kuyruk dolmak üzere: ${n}/${OUTBOX_LIMIT} işlem. Bağlantı gelene kadar yeni işlemleri azaltın.` });
    }
  }

  // ---- Bağlantı, deneme kipi, rapor ----

  setTestMode(on: boolean) {
    if (on === this.conn.testMode) return;
    if (on) {
      this.log.beginOutage(true);
      void this.log.add('test_start', `Çevrimdışı deneme kipi başladı${this.staff ? ` (${this.staff.name})` : ''}.`);
    } else void this.log.add('test_end', 'Çevrimdışı deneme kipi bitti.');
    this.conn.setTestMode(on);
  }

  syncNow() {
    if (this.conn.offline) void this.conn.probeNow();
    void this.engine.wake();
  }

  private onConn(s: ConnSnapshot) {
    if (this.waitingForFirstReply && s.lastOnlineAt !== null) {
      this.waitingForFirstReply = false;
      if (s.state !== 'offline' && this.outbox.size) this.engine.kick();
    }
    if (this.pricing && this.pricing.offline !== this.offline) {
      this.pricing.offline = this.offline;
      this.menuCache = null;
      for (const fn of this.priceListeners) fn();
    }
    const prev = this.lastState;
    this.lastState = s.state;
    if (s.state === 'offline' && prev !== 'offline') {
      this.resetCashWarning();
      if (!this.log.currentOutage()) this.resetTempIfIdle();
      this.log.beginOutage(s.testMode);
      void this.engine.markOffline();
      void this.log.add('offline', s.testMode ? 'Deneme: bağlantı yapay olarak kesildi.' : `Bağlantı koptu. ${s.reason}`);
      this.ui({ type: 'toast', severity: 'warning', text: 'Çevrimdışı: satış sürüyor, işlemler kuyruğa yazılıyor. Tükendi bilgisi eski olabilir.' });
    } else if (prev === 'offline' && s.state !== 'offline') {
      this.resetQueueReport();
      void this.log.add('online', 'Bağlantı geldi; kuyruk gönderiliyor.');
      const n = this.outbox.size;
      this.ui({ type: 'toast', severity: 'success', text: n ? `Bağlantı geldi: kuyruktaki ${n} işlem gönderiliyor.` : 'Bağlantı geldi.' });
      void this.engine.wake();
      this.resumeKitchen();
      void this.checkLostOps();
      void this.refreshDrawer();
      // Kısa kesintide canlı akış kopmayabilir. Boş yöntemlerle ilk tahsilatı
      // bekletmeden yazıcı ve çekmece ayarlarını yeniden iste.
      if (loadKit()?.methods?.length === 0) void this.refreshPrintKit(true);
      void this.hub.refresh();
    }
  }

  private ui(e: UiEvent) {
    for (const fn of [...this.uiListeners]) fn(e);
  }

  onUi(fn: (e: UiEvent) => void): () => void {
    this.uiListeners.add(fn);
    return () => {
      this.uiListeners.delete(fn);
    };
  }

  private onSyncEvent(e: SyncEvent) {
    switch (e.type) {
      case 'hubMoveRejected': {
        const text = (e.entry.cmd?.type === 'SET_WAITER' ? 'Garson değiştirilmedi. ' : 'Masa taşınmadı. ') + e.message;
        void this.log.add('report', this.describe(e.entry) + ' · ' + text);
        this.ui({ type: 'toast', severity: 'warning', text });
        break;
      }
      case 'hubMoneyRejected': {
        const text = `Yapılmadı: ${this.describe(e.entry)}. ${e.message}`;
        void this.log.add('report', text);
        this.ui({ type: 'toast', severity: 'warning', text });
        break;
      }
      case 'moveDropped':
        this.ui({ type: 'toast', severity: 'warning', text: dropText(e.entry, e.ticket, e.reason.message) });
        break;
      case 'sent':
        if (this.log.currentOutage() || e.entry.offline) void this.log.add('sent', `${this.describe(e.entry)} gönderildi (${ticketLabel(e.ticket)}${e.duplicate ? ', sunucuda zaten vardı' : ''}).`);
        // POS-10b: kesikte eklenen ürün, adisyon açık kaldıysa bağlantı gelince mutfağa (ayara göre).
        if (e.entry.offline && e.entry.cmd?.type === 'ADD_ITEM' && e.ticket.status === 'OPEN' &&
            (!this.kitchenStore || e.entry.relayed || (e.entry.terminalId === this.terminalId && this.staff?.membershipId === e.entry.membershipId))) this.kitchenWait.add(e.ticket.id);
        // Kesikte kasadan basılıp kuyruğa yazılan gönderim de mutfağa gitmiş sayılır.
        if (e.entry.cmd?.type === 'SEND' || e.ticket.status !== 'OPEN') {
          this.kitchenWait.delete(e.ticket.id);
          this.kitchenIntents.delete(e.ticket.id);
          this.recovered.delete(e.ticket.id);
        }
        if (e.entry.cmd?.type === 'PAY' || e.entry.cmd?.type === 'SEND') {
          // İlk fiş eşitlenirken sıradaki basılmış kalemlerin izini silme.
          if (!this.outbox.entries().some(x => x.ticketId === e.entry.ticketId && kitchenSend(x.cmd))) forgetSent(e.entry.ticketId);
        }
        {
          // k5-kapanis (9): kuyruktan eşitlenen kalemin notundan kapsam dışı hazır not ayıklandı.
          const dropped = droppedNotesText(e.droppedNotes);
          if (dropped) {
            void this.log.add('report', `${ticketLabel(e.ticket)}: ${dropped}`);
            // Her ürünün bilgisi ayrı parça: öteki dillerde cümle cümle çevrilir.
            const parts = (e.droppedNotes ?? []).flatMap(d => droppedNotesText([d]) ?? []);
            const pattern = `{adisyon}: ${parts.map((_, i) => `{n${i}}`).join(' ')}`;
            this.ui({ type: 'toast', severity: 'info', text: `${ticketLabel(e.ticket)}: ${dropped}`, words: { tr: pattern, en: pattern, vars: { adisyon: ticketLabel(e.ticket), ...Object.fromEntries(parts.map((p, i) => [`n${i}`, p])) } } });
          }
        }
        break;
      case 'retry':
        if (e.entry.attempts === 1) {
          this.log.beginOutage(this.conn.testMode);
          void this.log.add('queued', `${e.entry.staffName}: ${this.describe(e.entry)} gönderilemedi, kuyrukta (${e.error.message}).`);
        }
        break;
      case 'opened':
        void this.log.add('opened', `Çevrimdışı adisyon ${e.tempNumber ? `Ç-${e.tempNumber}` : ''} sunucuda #${e.number} oldu.`);
        if (e.tempNumber) this.ui({ type: 'toast', severity: 'success', text: `Ç-${e.tempNumber} → #${e.number}: çevrimdışı açılan adisyon sunucuya ulaştı.` });
        this.ui({ type: 'remap', from: e.from, to: e.ticketId });
        break;
      case 'remap':
        void this.prints.rewriteTicket(e.from, e.to);
        if (this.kitchenWait.delete(e.from)) this.kitchenWait.add(e.to);
        this.ui({ type: 'remap', from: e.from, to: e.to });
        break;
      case 'cashdiff':
        void this.log.add('resolved', `Kasa farkı (${this.staff?.name ?? 'personel'}): ${this.describe(e.entry)} için kaydedilen fark — ${fmtRecordedMoney(e.amount, e.entry.conflict?.pay?.currency ?? e.entry.paymentCurrency)} ${e.resolution === 'REFUNDED' ? 'müşteriye iade edildi' : 'kasada fazla'}.`);
        break;
      case 'paymentVerified': {
        if (e.transferred) this.ui({ type: 'paymentTransferred', ticketId: e.entry.ticketId, opId: e.entry.opId });
        const detail = e.entry.conflict?.code === 'POS_OP_APPLIED' ? e.entry.conflict.message : undefined;
        const text = {
          paid: 'Ödeme adisyona daha önce işlenmiş. Kasa farkı yazılmadı. Yeniden para almayın veya iade yapmayın.',
          refunded: 'İade kaydı doğrulandı. Müşteriye ikinci kez para vermeyin.',
          voided: 'Ödeme iptal edilmiş. Güncel adisyonu ve kasa hareketlerini kontrol edin.',
          kept: 'Tutar kasa farkına kaydedilmiş. Yeniden para almayın.',
          partialKept: 'Ödemenin bir kısmı adisyona, kalanı kasa farkına kaydedilmiş. Yeniden para almayın.',
          partialRefund: 'Ödemenin bir kısmı adisyona kaydedilmiş, kalanı iade edilmiş. Tekrar iade yapmayın.',
        }[e.outcome] + (detail ? ' ' + detail : '');
        void this.log.add('resolved', `${this.describe(e.entry)} · ${e.entry.staffName} · ${e.entry.opId} · ${text}`);
        this.ui({ type: 'toast', severity: 'warning', text: `${this.ticketName(e.entry.ticketId)} · ${text}` });
        break;
      }
      case 'hubpay': {
        const money = (n: number) => fmtRecordedMoney(n, e.entry.conflict?.pay?.currency ?? e.entry.paymentCurrency);
        // §24: ana kasa (ve kayıt) için kısa bilgi: hesap değişmişti ya da fazla tahsilat kasa farkına yazıldı.
        const who = `${e.entry.origin?.terminalName ?? this.ticketName(e.entry.ticketId)} · ${e.entry.staffName}`;
        const text = e.manager
          ? `Yöneticide: ${who} — ${this.describe(e.entry)} bulutta işlenemedi (${e.manager.message}). Kayıt kuyruktan çıktı, bu günlükte duruyor; para izi panelde (kasa farkı / denetim kaydı). Yönetici çözecek.`
          : e.hubRejected
          ? `Ana kasa ödemeyi almadı (${e.hubRejected.message}). ${this.describe(e.entry)} bu cihazda kayıtlı; internet gelince buluta gider. Parayı yeniden tahsil etmeyin.`
          : e.held?.resolution === 'REFUNDED'
          ? `${who} · ${money(e.held.amount)} için iade kayıtlı. İkinci kez para vermeyin.`
          : e.held
          ? `${who}: ${this.describe(e.entry)} — ${e.held.applied ? `${money(e.held.applied)} adisyona işlendi, ` : ''}${money(e.held.amount)} kasa farkına yazıldı (${HELD_TEXT[e.held.reason] ?? e.held.reason}). Para almadan veya iade yapmadan önce kasa hareketlerini kontrol edin.`
          : e.rebased
            ? `${who}: hesap değişmişti, ödeme ${money(e.rebased.amount)} ile işlendi (güncel kalan ${money(e.rebased.remaining)}${e.rebased.change ? `, para üstü ${money(e.rebased.change)}` : ''}).`
            : '';
        if (text) {
          const warn = !!(e.held || e.hubRejected || e.manager);
          void this.log.add(warn ? 'conflict' : 'resolved', text);
          this.ui({ type: 'toast', severity: warn ? 'warning' : 'info', text });
        }
        break;
      }
      case 'probed':
        void this.log.add('report', e.applied ? `${this.describe(e.entry)}: sunucu bu işlem kimliğinin uygulandığını doğruladı.` : `${this.describe(e.entry)}: sunucuda bu işlem kimliğiyle uygulanmış kayıt yok.`);
        break;
      case 'conflict':
        void this.log.add('conflict', `Çakışma: ${this.describe(e.entry)} (${e.entry.staffName}) — ${e.conflict.message}`);
        this.ui({ type: 'conflict', entry: e.entry });
        break;
      case 'auth':
        void this.log.add('auth', `${e.staffName}: ${e.count} işlem için PIN gerekli (oturum düştü).`);
        this.ui({ type: 'auth', membershipId: e.membershipId, staffName: e.staffName });
        break;
      case 'resolved': {
        // 'sent' bildiriminden önce yalnızca yeniden gönderim kararı kesinleşti.
        const actions: Partial<Record<typeof e.option, string>> = {
          apply_mine: 'değişiklik yeniden gönderilecek',
          takeover: 'adisyon devralındı, işlem yeniden gönderilecek',
          add_to_table_ticket: 'işlemler masadaki adisyonun kuyruğuna taşındı',
          pay_apply: 'ödeme güncel kalan üzerinden yeniden gönderilecek',
          pay_part_refunded: 'iade sonrası kalan ödeme yeniden gönderilecek',
        };
        const action = actions[e.option] ?? 'işlem yeniden denenecek';
        void this.log.add('resolved', `Çakışma kararı (${this.staff?.name ?? 'personel'}): ${this.describe(e.entry)} — ${action}.`);
        break;
      }
      case 'discarded':
        for (const x of e.entries) {
          void this.log.add('discarded', `Vazgeçildi (${this.staff?.name ?? 'personel'}): ${x.staffName} · ${this.describe(x)} · ${new Date(x.createdAt).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}${e.reason === 'keep_server' ? ' — sunucudaki hal korundu' : ''}.`);
        }
        break;
      case 'moved':
        void this.log.add('resolved', `Kuyruktaki ${e.count} işlem yeni adisyona (Ç-${e.tempNumber}) aktarıldı.`);
        this.ui({ type: 'toast', severity: 'info', text: `Kuyruktaki ürünler yeni adisyona aktarıldı: Ç-${e.tempNumber}.` });
        this.ui({ type: 'moved', from: e.from, to: e.to });
        break;
      case 'drained':
        if (!this.conn.offline) void this.completeDrain();
        // Eski kasadan geç gelen olay raporu bitirebilir, yeni oturumun ayarlarını yenileyemez.
        if (this.started && !this.conn.offline) void this.afterDrain();
        this.tokens.prune(new Set(this.outbox.entries().map((x) => x.membershipId)), this.staff?.membershipId ?? null);
        break;
      case 'lines':
        break;
    }
  }

  private async completeDrain() {
    // Son raporlar aynı oturumu kullanır. Ağ takılırsa kilit iptalini bekletme.
    const reports = this.finishOutage();
    if (!this.revokes.size) return reports;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.allSettled([reports, this.reportQueue()]),
        new Promise<void>(resolve => { timer = setTimeout(resolve, 3000); }),
      ]);
    } finally {
      clearTimeout(timer);
      await this.flushRevokes();
    }
  }

  /** Kesinti bitti ve kuyruk boşaldı (ya da yalnız çakışma kaldı): rapor gider. */
  private async finishOutage() {
    if (this.outbox.entries().some((e) => e.state === 'queued')) return;
    const r = this.log.endOutage();
    if (r) this.pendingReports.push(r);
    await this.flushReports();
  }

  private flushReports(): Promise<void> {
    if (this.reportFlight) return this.reportFlight;
    if (!this.pendingReports.length || this.conn.offline) return Promise.resolve();
    const flight = this.sendReports(this.pendingReports).finally(() => {
      if (this.reportFlight === flight) this.reportFlight = undefined;
    });
    this.reportFlight = flight;
    return flight;
  }

  private async sendReports(batch: SyncReport[]) {
    while (batch.length && batch === this.pendingReports) {
      const r = batch[0];
      const token = this.o.getSessionToken();
      if (!token) return;
      try {
        await this.api(token).syncReport(r);
      } catch (err) {
        if (err instanceof ApiError && [400, 404, 413, 422].includes(err.status)) {
          // Kalıcı ret veya eski sunucu. Yalnızca yerel günlük kalır.
          batch.shift();
          continue;
        }
        if (token !== this.o.getSessionToken() && err instanceof ApiError && err.status === 401) continue;
        return;
      }
      if (batch !== this.pendingReports) return;
      this.pendingReports.shift();
      void this.log.add('report', `Eşitleme raporu gönderildi (${r.queued} kuyruğa alındı, ${r.sent} gönderildi, ${r.conflicts} çakışma${r.test ? ', deneme' : ''}).`);
    }
  }

  private assignTempNumber(): Promise<number> {
    const run = this.tempChain.then(async () => {
      const key = `${TEMP_KEY}:${this.terminalId}`;
      const cur = (await this.db.get<number>('meta', key).catch(() => 0)) ?? 0;
      const next = cur + 1;
      await this.db.put('meta', next, key).catch(() => undefined);
      return next;
    });
    this.tempChain = run.catch(() => undefined);
    return run;
  }

  /** Eşleme kaldırıldı: bu cihazdaki bütün çevrimdışı veriler silinir. */
  async forgetDevice() {
    this.hub.forgetRole();
    this.tokens.clear();
    await Promise.all([this.snapshots.clear(), clearPins(this.db), this.outbox.clear(), this.log.clear(), this.prints.clear()]);
  }

  // ---- POS-10b: yanıtı kaybolan (nakit dışı) ödemeler ----

  // Keep unresolved payments in memory too if a storage write fails. Serialize just
  // the record updates, never a network request, so another ticket can still pay.
  private readonly lostPayments = new Map<string, LostPayment>();
  private lostWrite = Promise.resolve();
  private checkingLost: Promise<void> | null = null;

  private async listLost() {
    const stored = await this.db.get<LostPayment[]>('meta', 'lostOps');
    const merged = new Map((stored ?? []).map(op => [op.opId, op]));
    for (const [id, op] of this.lostPayments) merged.set(id, op);
    return [...merged.values()];
  }

  private updateLost(remove: Set<string>) {
    this.lostWrite = this.lostWrite.then(async () => {
      const remaining = (await this.listLost()).filter(op => !remove.has(op.opId));
      await this.db.put('meta', remaining, 'lostOps');
      for (const id of remove) this.lostPayments.delete(id);
    }).catch(() => undefined);
    return this.lostWrite;
  }

  async rememberLostOp(op: LostPayment) {
    this.lostPayments.set(op.opId, op);
    await this.updateLost(new Set());
    if (op.terminalId && op.amount && this.db.persistent) {
      try {
        await this.printReviews.restore({ ...op, ticket: this.ticketName(op.ticketId), terminalId: op.terminalId,
          amount: op.amount, card: !!op.card, confirmation: true });
      } catch { /* Kayıp ödeme kaydı ve sekme koruması devam eder. */
        return false;
      }
    }
    void this.log.add('queued', op.label + ' · Ödeme sonucu bilinmiyor. Yeniden tahsil etmeyin.');
    return true;
  }

  /** A new tap on an unresolved ticket only checks the old operation. Never turn
   * that same gesture into a second PAY, even if the old response has just arrived. */
  hasLostPayment(ticketId: string) {
    return [...this.lostPayments.values()].some(op => op.ticketId === ticketId);
  }

  async paymentReviewApprovers(member: string, terminalId: string, action: 'CHARGE_RECORD' | 'PAYMENT_ABANDONED' = 'PAYMENT_ABANDONED') {
    const token = this.o.getSessionToken();
    const valid = () => token && token === this.o.getSessionToken() && this.staff?.membershipId === member &&
      this.terminalId === terminalId && !this.offline;
    if (!valid()) throw new Error();
    const result = await this.api(token).approvers(action);
    if (!valid()) throw new Error();
    return result;
  }

  async verifyBeforePayment(ticketId: string) {
    if (!this.hasLostPayment(ticketId)) await this.printReviews.verify(this.terminalId, ticketId);
    const blocked = () => new ApiError(409, 'Önceki ödemenin sonucu bilinmiyor. Yeniden tahsil etmeyin. Bağlantıyı ve ödeme geçmişini kontrol edin.', 'POS_PAY_UNKNOWN');
    const unresolved = async () => {
      try { return (await this.listLost()).some(op => op.ticketId === ticketId); }
      catch { throw blocked(); }
    };
    if (!await unresolved()) return;
    await this.checkLostOps();
    if (await unresolved()) throw blocked();
    throw new ApiError(409, 'Önceki işlem sorgulandı. Yeni tahsilat yapılmadı. Adisyonu ve ödeme geçmişini kontrol edin.', 'POS_PAY_REVIEW');
  }

  // İşlem sorgusu tahsilat yapmaz. Tek başına bir "bulunamadı" yanıtı
  // yeni tahsilat izni değildir; yalnız elle kontrol seçeneğini açabilir.
  private chargeHold(row: PrintReview): NewOutboxEntry | undefined {
    return row.external && row.methodId && row.expectedRemaining ? {
      terminalId: row.terminalId, opId: row.opId, ticketId: row.ticketId, membershipId: row.membershipId,
      staffName: row.staffName || (this.staff?.membershipId === row.membershipId ? this.staff.name : 'Kasiyer'), kind: 'COMMAND', offline: false, createdAt: row.at,
      cmd: { type: 'PAY', mode: 'AMOUNT', amount: row.amount, paymentMethodId: row.methodId, expectedRemaining: row.expectedRemaining },
    } : undefined;
  }

  // Kart onayı sırasında bulut kaybolduysa ana kasa yolu sonradan açılabilir.
  // Yalnız bekleyen çekimi bildir. Yeni tahsilat veya baskı başlatma.
  private async announceInterruptedCharges() {
    const terminalId = this.terminalId;
    const member = this.staff?.membershipId;
    const reachable = () => this.hub.route === 'hub' || this.hub.onlineNoticeReady;
    if (!member || !terminalId || !reachable() || !this.hub.mirror.hub?.cloudReservations) return;
    for (const row of await this.printReviews.interrupted(terminalId)) {
      const hubId = this.hub.mirror.hub?.terminalId;
      if (!hubId || hubId === terminalId || row.external !== 'CHARGED' || row.originTerminalId || row.returnedBy || row.abandonBy ||
          (row.chargeNotified && row.notifiedHubId === hubId) || this.outbox.byOp(row.opId)) continue;
      const hold = this.chargeHold(row);
      const current = () => this.started && this.terminalId === terminalId && this.staff?.membershipId === member && reachable() &&
        this.hub.mirror.hub?.terminalId === hubId;
      if (!hold || !current()) continue;
      // Çekilmiş kart için yeni ayırma isteme. Eski ana kasada ancak
      // önceden ayrılmış bir işlemin onayı "charged" ile iletilebilir.
      if (this.hub.mirror.hub?.onlineNotice || !row.reservedHub || row.notifyingHub || (row.notifiedHubId && row.notifiedHubId !== hubId)) {
        if ((!row.reservedHub || row.notifyingHub) && !await this.printReviews.routeCharge(row, false)) continue;
        if (!current()) continue;
        const reply = await this.hub.payCheck(hold, undefined, 'notice').catch(() => null);
        if (current() && reply?.kind === 'accepted' && reply.response.cloudHeld && reply.response.opId === hold.opId) {
          await this.printReviews.routeCharge(row, true);
          await this.printReviews.chargeDelivered(row, hubId);
        }
        continue;
      }
      if (!current() || !this.hub.mirror.hub?.chargeNotice) continue;
      const reply = await this.hub.payCheck(hold, undefined, 'charged').catch(() => null);
      if (current() && reply?.kind === 'accepted' && reply.response.cloudHeld && reply.response.opId === hold.opId) {
        await this.printReviews.chargeDelivered(row, hubId);
      }
    }
  }

  private async pendingRemoteHold(row: PrintReview) {
    if (!row.originTerminalId || row.originTerminalId === row.terminalId || !row.card || !row.confirmation ||
        !row.methodId || !row.membershipId || row.external || row.abandonBy || row.returnedBy || row.reservedHub ||
        !Number.isSafeInteger(row.amount) || row.amount <= 0 || !Number.isSafeInteger(row.expectedRemaining) ||
        row.amount > (row.expectedRemaining ?? 0) || this.outbox.byOp(row.opId)) return false;
    return (await this.printReviews.interrupted(row.terminalId)).some(r =>
      r.opId === row.opId && r.ticketId === row.ticketId && r.originTerminalId === row.originTerminalId &&
      r.membershipId === row.membershipId && r.methodId === row.methodId && r.amount === row.amount &&
      r.expectedRemaining === row.expectedRemaining && r.card && r.confirmation && !r.external &&
      !r.returnedBy && !r.abandonBy && !r.closingExternal);
  }

  async recordExternal(row: PrintReview, member: string, options: RecordOptions = {}) {
    const remote = !!row.originTerminalId;
    const other = remote || member !== row.membershipId;
    if (remote && (row.originTerminalId === row.terminalId || !row.card || !row.confirmation ||
        row.reservedHub || row.closingExternal || row.tip || row.recovery || this.outbox.byOp(row.opId))) return false;
    const pending = remote && !row.external && await this.pendingRemoteHold(row);
    if (other && !pending && (row.external !== 'CHARGED' || !row.membershipId)) return false;
    const token = this.o.getSessionToken();
    const current = () => !!token && this.o.getSessionToken() === token && this.staff?.membershipId === member &&
      this.terminalId === row.terminalId && !this.offline &&
      !this.outbox.forTicket(row.ticketId).length && !this.hub.mirror.get(row.ticketId)?.priceIncomplete;
    if (!current() || (!pending && !row.external) || row.returnedBy || row.abandonBy || (!remote && !row.recovery)) return false;
    if (!pending) await this.printReviews.markCharged(row, other);
    let supportsStarter = false;
    const probe = (status: OpStatus) => { supportsStarter = status.acceptsStartedBy === true; };
    if (!current() || await this.inspectPaymentReview(row, member, false, undefined, false, probe) !== 'missing' ||
        !current() || (other && !supportsStarter)) return false;
    const api = this.api(token);
    const ticket = await api.getTicket(row.ticketId);
    if (!current()) return false;
    // Kaynak kasa sadece tutarı iletti. Tutar ve güncel bakiye önce gösterilir.
    // Aynı kasiyer başka kasaya geçmiş olsa da yetkili PIN onayı gerekir.
    const candidate: PrintReview = remote ? { ...row, external: 'CHARGED', scope: undefined, recovery: { mode: 'AMOUNT', tip: 0 } } : row;
    const body = externalRecord(candidate, ticket, options, other);
    if (remote && (!options.accepted || !options.approval?.membershipId || !options.approval.pin)) return false;
    if (!body || !current()) return false;
    // Yalnız daha önce çekilmiş harici kartı kaydet. Aynı anahtarı gönder;
    // sunucu entegre cihaza dönüşen yöntemi ve eski sürümü reddeder.
    // Sorgu sırasında başka sekmede cihaz iadesi yapılmış olabilir.
    if (pending) {
      // Önizleme ve reddedilen PIN, çekim kanıtı değildir.
      if (!await this.pendingRemoteHold(row)) return false;
    } else await this.printReviews.markCharged(row, true, true);
    const charged: PrintReview = { ...row, external: 'CHARGED' };
    if (!current()) return false;
    await recordTaken(api, row.ticketId, body);
    if (!current() || await this.inspectPaymentReview(charged, member) !== 'recorded' || !current()) return false;
    if (ticket.split?.mode === 'ITEMS' || row.recovery?.allocated) {
      const tr = 'Tutar kişiye veya ürüne yazılmadı. Kalanı tutarla kapatın.';
      this.ui({ type: 'toast', severity: 'warning', text: tr,
        words: { tr, en: 'No item or guest allocation. Settle the rest by amount.', vars: {} } });
    }
    await this.finishPaymentReview(charged);
    this.printReviews.refresh();
    return true;
  }

  canRecoverCash(row: PrintReview, member: string, allowOther = false) {
    if ((!allowOther && row.membershipId !== member) || !row.membershipId || !row.confirmation || !row.methodId || row.card || row.external ||
        row.abandonBy || row.returnedBy || row.originTerminalId || row.reservedHub ||
        !Number.isSafeInteger(row.amount) || row.amount <= 0 ||
        !Number.isSafeInteger(row.tip ?? 0) || (row.tip ?? 0) < 0) return false;
    if (row.tendered !== undefined && (!Number.isSafeInteger(row.tendered) || row.tendered < row.amount + (row.tip ?? 0))) return false;
    const share = row.cashShare;
    if (share) return row.simpleCash === false && Number.isSafeInteger(share.parts) && share.parts >= 2 &&
      Number.isSafeInteger(share.paidParts) && share.paidParts >= 0 && share.paidParts < share.parts &&
      row.amount === share.nextShare && row.expectedRemaining != null;
    if (row.simpleCash === false) return false;
    // Önceki sürümde nakit işareti yoktu. Yöntemi tahmin etme.
    return row.simpleCash === true || (['DINE_IN', 'TAKEAWAY'] as const).some(mode =>
      readCachedPackage(row.terminalId, mode)?.paymentMethods?.some(m => m.id === row.methodId && m.kind === 'CASH'));
  }

  async recoverCash(row: PrintReview, member: string, options: RecordOptions = {}) {
    const token = this.o.getSessionToken();
    const other = member !== row.membershipId;
    const current = () => !!token && this.o.getSessionToken() === token && this.staff?.membershipId === member &&
      this.terminalId === row.terminalId && !this.offline && !this.outbox.forTicket(row.ticketId).length &&
      !this.hub.mirror.get(row.ticketId)?.priceIncomplete && this.canRecoverCash(row, member, true);
    let supportsStarter = false;
    const probe = (status: OpStatus) => { supportsStarter = status.acceptsCashStarter === true; };
    if (!row.methodId || !current() || await this.inspectPaymentReview(row, member, false, undefined, false, probe) !== 'missing' ||
        !current() || (other && !supportsStarter)) return false;
    const api = this.api(token);
    const ticket = await api.getTicket(row.ticketId);
    const left = ticket.remaining ?? ticket.total - ticket.paidTotal;
    if (!current() || ticket.id !== row.ticketId || ticket.pendingTotal || ticket.localPriceIssue ||
        ticket.needsGuestCount || !Number.isSafeInteger(ticket.version) || !Number.isSafeInteger(left) || left < 0) return false;
    const share = row.cashShare;
    const keepShare = !!share && ticket.split?.mode === 'EQUAL' && ticket.split.parts === share.parts &&
      ticket.split.paidParts === share.paidParts && ticket.split.nextShare === share.nextShare && row.expectedRemaining === left;
    const allocationChanged = !keepShare && (!!share || !!ticket.split);
    const balanceKey = (version: number, remaining: number) =>
      JSON.stringify([row.opId, member, row.methodId, row.amount, row.tip, ticket.id, version, remaining, ticket.split, share]);
    if (ticket.status !== 'OPEN' || left < row.amount) {
      options.onChange?.({ key: '', remaining: left, allocated: false, manualCash: true });
      return false;
    }
    if (allocationChanged || (row.expectedRemaining != null && row.expectedRemaining !== left) || options.accepted) {
      const key = balanceKey(ticket.version, left);
      if (key !== options.accepted) {
        options.onChange?.({ key, remaining: left, allocated: allocationChanged, split: ticket.split?.mode });
        return false;
      }
    }
    const stored = (await this.printReviews.interrupted(row.terminalId)).find(item => item.opId === row.opId);
    if (!stored || !current() || !this.canRecoverCash(stored, member, true) || stored.ticketId !== row.ticketId ||
        stored.tendered !== row.tendered || stored.membershipId !== row.membershipId || stored.expectedRemaining !== row.expectedRemaining ||
        JSON.stringify(stored.cashShare) !== JSON.stringify(share) ||
        stored.methodId !== row.methodId || stored.amount !== row.amount || stored.tip !== row.tip || stored.at !== row.at) return false;
    // Aynı işlem anahtarını koru. Pay ve kasiyer devri sunucuda çevrimiçi denetlenir.
    try {
      await recordTaken(api, row.ticketId, { type: 'PAY', mode: keepShare ? 'SPLIT' : 'AMOUNT',
        ...(row.tendered !== undefined && { tendered: row.tendered }),
        ...(!share && !allocationChanged && !other && { offline: true, clientAt: row.at }),
        ...(other && { startedByMembershipId: row.membershipId, ...(options.approval && { approval: options.approval }) }),
        version: ticket.version, clientOpId: row.opId, amount: row.amount, paymentMethodId: row.methodId,
        expectedRemaining: left, ...(row.tip && { tip: row.tip }) });
    } catch (err) {
      if (!other || !(err instanceof ApiError) || err.status !== 409 || err.code !== 'POS_CASH_AMOUNT_CHANGED' ||
          !options.onChange || !current()) throw err;
      // Sunucunun hata içindeki tutarı yeni tahsilat tutarı değildir.
      const fresh = await api.getTicket(row.ticketId);
      const remaining = fresh.remaining ?? fresh.total - fresh.paidTotal;
      if (!current() || fresh.id !== row.ticketId || fresh.status !== 'OPEN' ||
          !Number.isSafeInteger(remaining) || remaining < 0 || !Number.isSafeInteger(fresh.version)) throw err;
      options.onChange({ key: balanceKey(fresh.version, remaining), remaining, allocated: false, cashConflict: true });
      return false;
    }
    if (!current() || await this.inspectPaymentReview(row, member) !== 'recorded' || !current()) return false;
    await this.finishPaymentReview(row);
    this.printReviews.refresh();
    return true;
  }

  async cannotRecordCharge(row: PrintReview, member: string) {
    const token = this.o.getSessionToken();
    const current = () => this.terminalId === row.terminalId && this.staff?.membershipId === member &&
      this.o.getSessionToken() === token && !this.offline &&
      !this.outbox.forTicket(row.ticketId).length;
    if (!token || !current() || row.originTerminalId || row.external !== 'CHARGED' || !row.confirmation) return false;
    if (row.returnedBy) return true;
    const ticket = await this.api(token).getTicket(row.ticketId);
    if (!current() || ticket.id !== row.ticketId || ticket.pendingTotal) return false;
    const left = ticket.remaining ?? ticket.total - ticket.paidTotal;
    return ticket.status === 'PAID' || ticket.status === 'CANCELLED' || ticket.status === 'MERGED' ||
      (ticket.status === 'OPEN' && Number.isSafeInteger(left) && left >= 0 && left < row.amount);
  }

  async hideReleasedTicket(ticketId: string, staff: NonNullable<OfflineRuntime['staff']>, version: number) {
    if (this.staff !== staff || this.outbox.forTicket(ticketId).length) return;
    const known = this.engine.knownTicket(ticketId);
    if (known?.status !== 'OPEN' || known.version !== version) return;
    this.engine.forgetTransferredTicket(ticketId);
    await this.snapshots.removeTicket(ticketId, version);
  }

  private async paymentTransferred(ticketId: string, opId: string, current: () => boolean, paid: boolean) {
    if (!current() || this.outbox.forTicket(ticketId).length) return false;
    await this.snapshots.removeTicket(ticketId);
    if (!current() || this.outbox.forTicket(ticketId).length) return false;
    this.engine.forgetTransferredTicket(ticketId);
    this.ui({ type: 'paymentTransferred', ticketId, opId });
    if (!paid) return true;
    const tr = 'Ödeme işlendi. Adisyon başka bir görevliye geçti. Tekrar tahsil etmeyin.';
    const en = 'Payment recorded. Another staff member now has the ticket. Do not collect again.';
    this.ui({ type: 'toast', severity: 'warning', text: tr, sticky: true, words: { tr, en, vars: {} } });
    return true;
  }

  async inspectPaymentReview(row: PrintReview, member: string, abandon = false, approval?: { membershipId: string; pin: string }, returned = false, onStatus?: (status: OpStatus) => void) {
    const token = this.o.getSessionToken();
    const staff = this.staff;
    const current = () => this.terminalId === row.terminalId && staff === this.staff && staff?.membershipId === member &&
      this.o.getSessionToken() === token && !this.offline;
    if (!token || !current()) return 'unknown';
    // Önceki sürüm ana kasadan uzak işlem için kapatma kararı saklayabiliyordu.
    // Kasiyer değişmiş olsa da yalnız bu kararı kaldır, ödeme kilidini koru.
    if (row.originTerminalId && row.abandonBy) {
      await this.printReviews.rejectDeferredClose(row);
      if (!current()) return 'unknown';
    }
    const api = this.api(token);
    const ticketId = this.engine.ticketAlias(row.ticketId);
    const checkedAt = Date.now();
    let status = await api.opStatus(row.opId).catch(() => null);
    if (!current() || status?.clientOpId !== row.opId || (status.ticketId && status.ticketId !== ticketId) ||
        (status.type && status.type !== 'PAY')) return 'unknown';
    if (status.hidden && (status.ticket !== null || status.ticketId !== ticketId ||
        (!status.applied && !status.abandoned))) return 'unknown';
    // Düz kapatma cihazda paranın geri verildiğini kanıtlamaz. Yeni sunucuda
    // iki kasa da aynı yetkili beyanını okur; bu uç bankaya iade göndermez.
    const charged = row.external === 'CHARGED' && row.confirmation;
    const needsReport = charged && returned && abandon && status.acceptsDeviceReturn === true;
    if (charged && status.applied === false && !status.payment && !status.cashDiff && !status.cashDiffRest &&
        !status.print && (!status.ticket || status.ticket.id === ticketId) &&
        (needsReport || status.abandoned?.returnedOnDevice)) {
      if (!status.abandoned?.returnedOnDevice) {
        if (!approval?.membershipId || !approval.pin || this.outbox.byOp(row.opId) ||
            (status.abandoned ? status.ticketId !== ticketId || !status.abandoned.at : status.ticket ||
              !(Date.now() - Date.parse(row.at) >= PAYMENT_REVIEW_DELAY_MS))) return 'unknown';
        // Sunucu yanıtı kaybolursa kaydı ödeme olarak yeniden göndermeyi önle.
        const reportId = newOpId();
        await this.printReviews.confirmDeviceReturn(row, member, true, reportId);
        if (!current()) {
          await this.printReviews.undoDeclinedReport(row, reportId);
          return 'unknown';
        }
        try {
          status = await api.abandonPayment(row.opId, { ticketId, startedByMembershipId: row.membershipId,
            amount: row.amount, approval, returnedOnDevice: true });
        } catch (err) {
          if (err instanceof ApiError && [400, 403, 404, 423].includes(err.status)) {
            await this.printReviews.undoDeclinedReport(row, reportId);
          }
          throw err;
        }
        if (!current() || status?.clientOpId !== row.opId || status.ticketId !== ticketId ||
            (status.type && status.type !== 'PAY')) return 'unknown';
        if (status.applied === true) return 'reviewReturn';
      }
      const report = status.abandoned?.returnedOnDevice;
      if (status.applied !== false || status.ticketId !== ticketId || status.payment || status.print ||
          status.cashDiff || status.cashDiffRest || (status.ticket && status.ticket.id !== ticketId) ||
          !status.abandoned?.at || !report || typeof report.at !== 'string' || !Number.isFinite(Date.parse(report.at)) ||
          typeof report.byName !== 'string' || !report.byName.trim() ||
          typeof report.approvedBy !== 'string' || !report.approvedBy.trim()) return 'unknown';
      if (status.hidden) {
        if (status.ticket !== null || !await this.paymentTransferred(ticketId, row.opId, current, false)) return 'unknown';
      } else if (row.originTerminalId) {
        const ticket = await api.getTicket(ticketId);
        if (!current() || ticket.id !== ticketId || !Number.isSafeInteger(ticket.version) ||
            ticket.version < (this.engine.knownTicket(ticketId)?.version ?? 0)) return 'unknown';
        await this.publishSettlement(ticket, current);
      }
      return current() ? 'reversed' : 'unknown';
    }
    if (charged && status.applied === false && status.acceptsDeviceReturn === true &&
        status.abandoned?.at && status.ticketId === ticketId && !status.payment && !status.cashDiff && !status.cashDiffRest) {
      onStatus?.(status);
      return 'closedCharge';
    }
    if (status.applied === false && ((returned && approval) || (row.awaitingDeviceReport && !status.acceptsDeviceReturn))) return 'unknown';
    if (status.applied === false && !status.abandoned && !status.ticket && !status.payment && !status.cashDiff && !status.cashDiffRest && !status.print &&
        !this.outbox.byOp(row.opId) && (Date.now() - Date.parse(row.at) >= PAYMENT_REVIEW_DELAY_MS ||
          (charged && row.unsentCharge && row.reservedHub && !row.originTerminalId && !abandon))) {
      if (row.external === 'ASK' && row.closingExternal && row.lastCloseAt !== undefined) {
        const cutoff = checkedAt - PAYMENT_REVIEW_DELAY_MS;
        if (row.lastCloseAt <= cutoff) {
          const reset = await this.printReviews.reopenExternalReview(row, cutoff);
          return reset && current() ? 'missing' : 'unknown';
        }
        // Otomatik tekrar son deneme zamanını öteleyip incelemeyi kilitlemesin.
        if (row.abandonBy && Number(row.closingExternal) >= 2) return 'unknown';
      }
      if (!abandon) {
        onStatus?.(status);
        return 'missing';
      }
      // Kaynak kasa kayıpsa yalnız çevrimiçi yönetici kararıyla aynı anahtarı kapat.
      if (row.originTerminalId && (!approval?.membershipId || !approval.pin || !status.acceptsStartedBy ||
          !await this.pendingRemoteHold(row) || !current())) return 'unknown';
      if (row.external === 'CHARGED') {
        if (!returned || row.membershipId !== member || !await this.cannotRecordCharge(row, member) || !current()) return 'unknown';
        await this.printReviews.confirmDeviceReturn(row, member);
        if (!current()) return 'unknown';
      } else if (returned) return 'unknown';
      const claimed = row.external === 'ASK';
      if (claimed && !await this.printReviews.claimExternalClose(row)) return 'unknown';
      if (!current()) {
        if (claimed) await this.printReviews.undoExternalClose(row);
        return 'unknown';
      }
      try {
        status = await api.abandonPayment(row.opId, { ticketId, startedByMembershipId: row.membershipId, amount: row.amount, ...(approval ? { approval } : {}) });
      } catch (err) {
        // Eski sunucuda yalnız sahibinin elle reddettiği çekim sorusu yerelde kapanabilir.
        // Genel 404, yetki hatası veya başka şubenin görünmeyen işlemi yeterli değil.
        if (claimed && current() && row.confirmation && row.card && !row.originTerminalId && !row.abandonBy &&
            !row.closingExternal && !row.returnedBy && !approval && row.membershipId === member &&
            !status.type && !status.ticketId && !status.acceptsStartedBy && missingCloseRoute(err, row.opId)) {
          const hold = this.chargeHold(row);
          const ticket = await api.getTicket?.(ticketId).catch(() => null);
          const probe = current() && ticket?.id === ticketId && !ticket.appliedOps?.some(id => id.toLowerCase() === row.opId.toLowerCase())
            ? await api.opStatus(row.opId).catch(() => null) : null;
          if (hold && current() && probe?.clientOpId === row.opId && probe.applied === false &&
              !probe.acceptsStartedBy && !probe.ticketId && !probe.type && !probe.ticket && !probe.abandoned &&
              !probe.payment && !probe.print && !probe.cashDiff && !probe.cashDiffRest && !this.outbox.byOp(row.opId) &&
              await this.printReviews.sealLocalRejection(row) && current()) {
            if (row.reservedHub) await this.results.save(hold, { status: 'REJECTED' });
            return 'localRejected';
          }
        }
        if (err instanceof ApiError && [400, 403, 404].includes(err.status)) {
          if (claimed) await this.printReviews.undoExternalClose(row, true);
          else if (row.abandonBy) await this.printReviews.rejectDeferredClose(row);
        }
        throw err;
      }
      if (!current() || status?.clientOpId !== row.opId) return 'unknown';
    }
    const reported = returned || !!row.returnedBy;
    const reversed = status.payment?.status === 'RETURNED' || (reported && status.payment?.status === 'VOIDED');
    if (reported && status.applied && !reversed) return 'reviewReturn';
    // Yöntemi olan satırın kanıtı aşağıda görünür veya devredilmiş adisyona göre doğrulanır.
    if (reversed && !row.methodId) {
      const payment = status.payment;
      const matches = status.ticket?.payments?.filter(p => p.id === payment?.id);
      if (!payment?.id || row.card || row.external || payment.kind !== 'CASH' || status.ticketId !== ticketId || status.abandoned || (status.type && status.type !== 'PAY') ||
          !matches || matches.length !== 1 || matches[0].kind !== 'CASH' ||
          matches[0].amount !== row.amount || matches[0].status !== payment.status) return 'unknown';
    }
    if ((status.ticketId && status.ticketId !== ticketId) || (status.ticket && status.ticket.id !== ticketId)) return 'unknown';
    if (status.cashDiff || status.cashDiffRest) {
      onStatus?.(status);
      return 'difference';
    }
    const hold = row.reservedHub ? this.chargeHold(row) : undefined;
    if (row.reservedHub && !hold) return 'unknown';
    if (status.applied === false && status.abandoned?.at && status.ticketId === ticketId && !status.payment) {
      if (row.originTerminalId) {
        const saved = (await this.printReviews.list(row.terminalId)).find(r => r.opId === row.opId);
        if (!current() || !saved || saved.external === 'CHARGED') return 'unknown';
      }
      if (row.external) {
        const decision = await this.printReviews.guardAbandoned(row);
        if (!current() || decision === 'unknown') return 'unknown';
        if (decision === 'charged') {
          if (!returned || !abandon || row.membershipId !== member || !row.confirmation) return 'closedCharge';
          await this.printReviews.confirmDeviceReturn(row, member);
          if (!current()) return 'unknown';
        }
      }
      if (status.hidden && (status.ticket !== null || !await this.paymentTransferred(ticketId, row.opId, current, false))) return 'unknown';
      if (hold) await this.results.save(hold, { status: 'REJECTED' });
      return 'abandoned';
    }
    if (status.hidden) {
      // Ana kasadaki ayırma için kalan tutar ve sürüm de gerekir. Gizli
      // yanıttan bu bilgileri tahmin edip ayırmayı kapatma.
      if (hold || !transferredPaymentProof(status, ticketId, row.methodId, row.amount, row.tip ?? row.recovery?.tip) ||
          !await this.paymentTransferred(ticketId, row.opId, current, status.payment?.status === 'SUCCESS') || !current()) return 'unknown';
      if (reversed) return 'reversed';
      return status.payment?.status === 'VOIDED' ? 'failed' : 'recorded';
    }
    if (status.applied !== true || !status.ticket || !status.payment?.id || status.payment.amount !== row.amount) return 'unknown';
    // Kasalar arası ayırmayı açmadan önce bakiyeyi doğrula. Tek kasa
    // işlem sorgusu yalnız işlem kimliği ve sürümüyle de dönebilir.
    if ((hold || row.originTerminalId) && status.payment.status === 'SUCCESS' && !consistentBalance(status.ticket)) return 'unknown';
    // Ana kasaya gelen ayırma yalnız ödeme tutarını taşır. Bahşişi kaynak kasa doğrular.
    if (row.methodId && !paymentProof(status, ticketId, row.methodId, row.amount, row.originTerminalId ? null : row.tip ?? row.recovery?.tip)) return 'unknown';
    if (hold) {
      const payment = status.payment;
      const item = status.ticket.payments.find(p => p.id === payment.id);
      if (!item || !row.methodId || item.amount !== row.amount || item.status !== payment.status) return 'unknown';
      const remaining = status.ticket.remaining ?? status.ticket.total - status.ticket.paidTotal;
      if (item.status === 'FAILED' || item.status === 'VOIDED' || item.status === 'RETURNED' || (item.status === 'SUCCESS' && remaining > 0)) {
        const proof = item.status === 'SUCCESS' && this.hub.mirror.hub?.settlementProof ? settlementProof(status.ticket, item.id) : undefined;
        await this.results.save(hold, { status: item.status, paymentId: item.id, version: status.ticket.version, remaining, ...(proof && { proof }) }, item.tip);
      }
    }
    if (!current()) return 'unknown';
    await this.publishSettlement(status.ticket, current);
    if (!current()) return 'unknown';
    // Fiş incelemesi, uzak kasanın sonucu ulaşmadan kapanabilir. Yeniden gelen
    // bildirimi ancak sunucuda doğrulanıp yerelde saklanan aynı pay için onayla.
    if (row.originTerminalId && row.methodId && row.expectedRemaining && status.payment.status === 'SUCCESS') {
      const remaining = status.ticket.remaining ?? status.ticket.total - status.ticket.paidTotal;
      // Tam ödemede de alındıyı sakla. Geciken çekim bildirimi kapanan incelemeyi yeniden açmasın.
      if (remaining >= 0 && Number.isSafeInteger(remaining) && Number.isSafeInteger(status.ticket.version)) {
        const identity = receiptIdentity(row, { status: 'SUCCESS', paymentId: status.payment.id, version: status.ticket.version, remaining });
        await this.db.updateMeta<string[]>('cloudReceipt:' + row.terminalId, (ids = []) =>
          ids.some(item => JSON.parse(item)[0] === row.opId) ? ids : [...ids.slice(-511), identity]);
        if (!current()) return 'unknown';
      }
    }
    if (reversed) return 'reversed';
    if (status.payment.status === 'SUCCESS') return 'recorded';
    if (status.payment.status === 'FAILED' || status.payment.status === 'VOIDED') return 'failed';
    return 'unknown';
  }

  // Ana kasadaki eski bakiye yeni bir ayırmaya açılmadan önce güncellenir.
  private async publishSettlement(ticket: Ticket, current?: () => boolean) {
    this.engine.noteTicket(ticket);
    const latest = this.engine.knownTicket(ticket.id) ?? ticket;
    await this.snapshots.saveTicket(latest);
    if (current && !current()) return;
    this.outbox.touch();
    for (const fn of [...this.ticketListeners]) fn(latest);
  }

  async finishPaymentReview(row: PrintReview) {
    await this.updateLost(new Set([row.opId]));
    await this.printReviews.remove(row.terminalId, row.opId, row);
    this.ui({ type: 'paymentReviewed', opId: row.opId, terminalId: row.terminalId });
  }

  async checkLostOps() {
    if (this.conn.offline) return;
    this.checkingLost ??= this.resolveLost().catch(() => undefined).finally(() => { this.checkingLost = null; });
    return this.checkingLost;
  }

  private async resolveLost() {
    const resolved = new Set<string>();
    // Kilit veya yeniden giriş aynı kasiyerle bile yeni bir oturum başlatır.
    // Eski oturumun cevabını yeni ekrana ya da başka terminale taşıma.
    const staff = this.staff;
    const token = this.o.getSessionToken();
    const terminal = this.terminalId;
    const owner = this.hubOwner;
    const current = () => !!token && token === this.o.getSessionToken() && staff === this.staff &&
      terminal === this.terminalId && owner === this.hubOwner && !this.queuePaused && !this.offline;
    if (!current()) return;
    for (const op of await this.listLost()) {
      try {
        if (!current()) break;
        if (op.terminalId && op.terminalId !== terminal) continue;
        // Eski, terminal bilgisi olmayan kayıtlar da etkin kasiyerle çelişmemeli.
        if (staff ? op.membershipId !== staff.membershipId : terminal || op.terminalId) continue;
        const st = await this.api(token).opStatus(op.opId);
        if (!current()) break;
        if (op.terminalId && (await this.printReviews.list(op.terminalId)).some(row => row.opId === op.opId && (row.returnedBy || row.reservedHub || row.external))) continue;
        if (!current()) break;
        if (st?.clientOpId !== op.opId || (st.hidden && !staff) || st.cashDiff || st.cashDiffRest || (st.ticketId && st.ticketId !== op.ticketId)) continue;
        const transferred = transferredPaymentProof(st, op.ticketId, op.methodId, op.amount, op.tip);
        if (st.hidden && st.applied && !transferred) continue;
        if (!transferred && st.applied && op.methodId && !paymentProof(st, op.ticketId, op.methodId, op.amount, op.tip)) continue;
        if (st.applied && (!st.payment?.id || !['SUCCESS', 'FAILED', 'VOIDED', 'RETURNED'].includes(st.payment.status) ||
          (st.payment.status === 'RETURNED' && !op.methodId) ||
          (op.amount !== undefined && op.amount !== st.payment.amount))) continue;
        if (transferred) {
          if (!await this.paymentTransferred(op.ticketId, op.opId, current, st.payment?.status === 'SUCCESS') || !current()) continue;
        } else if (st.applied === true && st.ticket?.id === op.ticketId) {
          await this.publishSettlement(st.ticket, current);
          if (!current()) break;
          this.ui({ type: 'toast', severity: 'warning', text: op.label + ' · İşlem kaydı bulundu. Yeniden tahsil etmeyin. Ödeme durumunu kontrol edin.' });
          void this.log.add('sent', op.label + ' · İşlem kaydı bulundu (' + ticketLabel(st.ticket) + ').');
        } else if (st.applied === false && st.abandoned?.at && st.ticketId === op.ticketId && !st.payment && (!st.ticket || st.ticket.id === op.ticketId)) {
          if (st.hidden && (st.ticket !== null || !await this.paymentTransferred(op.ticketId, op.opId, current, false))) continue;
          this.ui({ type: 'toast', severity: 'warning', text: op.label + ' · İşlem sunucuda alınmadı olarak kapatıldı.' });
          void this.log.add('discarded', op.label + ' · İşlem sunucuda kapatıldı.');
        } else continue;
        if (op.terminalId) await this.printReviews.remove(op.terminalId, op.opId);
        else if (this.lostPayments.has(op.opId)) this.printReviews.clearConfirmation(this.terminalId, op.opId);
        resolved.add(op.opId);
      } catch { /* Keep unresolved until a later independent status check. */ }
    }
    if (resolved.size) await this.updateLost(resolved);
    if (!current() || !terminal) return;
    const key = 'hubChecks:' + terminal;
    for (const row of await this.db.get<SettlementCheck[]>('meta', key) ?? []) {
      if (!current()) return;
      const st = await this.api(token).opStatus(row.opId).catch(() => null);
      if (st?.clientOpId !== row.opId || st.applied !== true || st.cashDiff || st.cashDiffRest || !st.payment?.id ||
          !['SUCCESS', 'FAILED', 'VOIDED'].includes(st.payment.status) ||
          st.ticket?.id !== row.ticketId || st.ticket.version < row.version) continue;
      if (!current()) return;
      await this.publishSettlement(st.ticket, current);
      if (!current()) return;
      await this.db.updateMeta<SettlementCheck[]>(key, (rows = []) => rows.filter(r => r.opId !== row.opId));
    }
  }

  // ---- POS-10b: yazdırma kuyruğu, mutfağa gönderme, kuyruk özeti ----

  /** Kuyruktaki ödemenin yazdırması (fiş ve ödemeyle mutfağa giden ürünler; sunucu aynı anahtarla basar). */
  trackPayPrint(entry: Pick<OutboxEntry, 'opId' | 'ticketId'>, label: string) {
    return this.prints.add({ id: printJobId(entry.opId, 'RECEIPT'), opId: entry.opId, kind: 'RECEIPT', ticketId: entry.ticketId, label });
  }

  async refreshPrints() {
    if (this.conn.offline || !this.o.getSessionToken()) return;
    if (!this.prints.list().some((j) => j.status !== 'printed' && j.status !== 'none')) return;
    await this.prints.refresh(this.printDriver);
  }

  /** Mutfağa gönderilmeyi bekleyen adisyonlar (ayar ASK). */
  kitchenPending(): string[] {
    return this.kitchenSnap;
  }

  onKitchen(fn: () => void): () => void {
    this.kitchenListeners.add(fn);
    return () => {
      this.kitchenListeners.delete(fn);
    };
  }

  private resetKitchen() {
    // Kalıcı işleri yeni görevli için depodan yeniden doğrula.
    for (const id of this.kitchenIntents.keys()) this.kitchenWait.delete(id);
    this.kitchenHandoff.clear();
    this.kitchenDenied.clear();
    this.recovered.clear();
    this.kitchenIntents.clear();
    this.emitKitchen([]);
  }

  private resumeKitchen() {
    const store = this.kitchenStore;
    const member = this.staff?.membershipId;
    const current = this.kitchenSession();
    if (!store || !member || !current() || this.conn.offline) return;
    return this.restoreKitchen(store, member, current).catch(() => undefined);
  }

  private kitchenChanged() {
    const tr = 'Adisyon değişti. Mutfağa gönderilmemiş ürünleri adisyondan kontrol edin.';
    this.ui({ type: 'toast', severity: 'warning', text: tr,
      words: { tr, en: 'The ticket changed. Check the ticket for items not sent to the kitchen.', vars: {} } });
  }

  private takeKitchenHandoff(row: KitchenIntent) {
    return this.kitchenHandoff.get(row.id) === row.op && this.kitchenHandoff.delete(row.id);
  }

  private kitchenAccessDenied(err: unknown, row: KitchenIntent) {
    if (!(err instanceof ApiError) || (err.status !== 403 && err.status !== 404)) return false;
    this.takeKitchenHandoff(row);
    if (this.kitchenIntents.get(row.id) === row) {
      this.kitchenIntents.delete(row.id);
      this.kitchenWait.delete(row.id);
      this.recovered.delete(row.id);
      this.emitKitchen();
    }
    if (!this.kitchenDenied.has(row.op)) {
      this.kitchenDenied.add(row.op);
      const tr = 'Mutfağa gönderilmeyen sipariş var. Adisyona erişebilen bir görevliyle giriş yapın.';
      this.ui({ type: 'toast', severity: 'warning', text: tr,
        words: { tr, en: 'An order is waiting for the kitchen. Sign in with access to the ticket.', vars: {} } });
    }
    return true;
  }

  private async restoreKitchen(store: KitchenResume, member: string, current: () => boolean) {
    await this.outbox.ready;
    const restored: string[] = [];
    // Kasa aynı, görevli farklı olabilir. Normal adisyon okuması görünürlük
    // yetkisini güncel oturumla denetler. Yerel kopyadan yetki çıkarılmaz.
    for (const row of await store.list()) {
      if (!current() || this.staff?.membershipId !== member || this.conn.offline) return;
      if (this.kitchenIntents.has(row.id) || this.kitchenWait.has(row.id) || this.outbox.forTicket(row.id).length) continue;
      try {
        await this.printReviews.verify(this.terminalId, row.id);
        if (!current()) return;
        let t: Ticket;
        try {
          t = await this.api(this.o.getSessionToken()).getTicket(row.id);
        } catch (err) {
          if (!current()) return;
          this.kitchenAccessDenied(err, row);
          continue;
        }
        if (!current() || this.conn.offline) return;
        if (t.id !== row.id || this.kitchenIntents.has(row.id) || this.kitchenWait.has(row.id) || this.outbox.forTicket(row.id).length) continue;
        if (t.status !== 'OPEN' || !t.lines.some(l => l.sent === false)) {
          this.takeKitchenHandoff(row);
          await store.remove(row);
          continue;
        }
        if (t.version !== row.version) {
          if (t.version > row.version) {
            this.takeKitchenHandoff(row);
            this.kitchenChanged();
            await store.remove(row);
          }
          continue;
        }
        this.engine.noteTicket(t);
        this.kitchenIntents.set(row.id, row);
        this.kitchenDenied.delete(row.op);
        const fresh = this.takeKitchenHandoff(row);
        if (!fresh) this.recovered.add(row.id);
        this.kitchenWait.add(row.id);
        if (!fresh || this.policy.kitchenOnSync !== 'AUTO') restored.push(row.id);
      } catch { /* Erişilemeyen adisyonun içeriğini yerel kopyadan açma. */ }
    }
    if (current() && restored.length) {
      this.emitKitchen([...this.kitchenSnap, ...restored]);
    }
  }

  private kitchenReady(id: string) {
    const ticketId = this.engine.ticketAlias(id);
    return this.kitchenWait.has(id) && !this.printReviews.inProgress(this.terminalId, ticketId) &&
      !this.outbox.entries().some(e => this.engine.ticketAlias(e.ticketId) === ticketId);
  }

  private emitKitchen(ready = this.kitchenSnap) {
    const next = [...new Set(ready)].filter(id => this.kitchenReady(id));
    if (next.length === this.kitchenSnap.length && next.every((id, i) => this.kitchenSnap[i] === id)) return;
    this.kitchenSnap = next;
    for (const fn of [...this.kitchenListeners]) fn();
  }

  /** Bağlantı geldi ve kuyruk boşaldı: yazdırmalar yoklanır; kesikte eklenen ürünler mutfağa (AUTO) ya da sorulur (ASK). */
  /** Kesikte kasanın fişi kendisi basabilmesi için gerekenleri tazeler (çevrimiçiyken). */
  async refreshPrintKit(force = false) {
    if (force) {
      // Yeni ayar gelince eski istek artık bu terminalin paketini değiştiremez.
      this.kitNextAt = 0;
      this.kitRequest++;
    }
    const token = this.o.getSessionToken();
    const now = Date.now();
    if (this.conn.offline || !token || now < this.kitNextAt) return;
    const device = this.o.getDeviceToken();
    if (!device || device !== readTerminalToken()) return;
    this.kitNextAt = now + 600_000;
    const request = ++this.kitRequest;
    try {
      const before = loadKit()?.at;
      const kit = await this.api(token).printKit();
      const commit = () => {
        if (request !== this.kitRequest || device !== this.o.getDeviceToken() ||
            device !== readTerminalToken()) return;
        // Diğer sekme beklerken yazdıysa dönüş sırasına değil, sunucunun paket saatine bak.
        const current = loadKit()?.at;
        if (current && current !== before && Date.parse(current) >= Date.parse(kit.at)) return;
        saveKit(kit);
      };
      const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
      if (locks?.request) await locks.request('ik.pos.printkit.write', commit);
      else commit();
    } catch (err) {
      // Ağ hatasında normal on dakikalık süreyi bekleme. Kuyruk boşaldıkça da istek yağdırma.
      if (request === this.kitRequest && (err instanceof TypeError ||
          (err instanceof ApiError && (err.status === 0 || err.status >= 500)))) {
        this.kitNextAt = now + 10_000;
      }
    }
  }

  // Kuyruk ve adisyon okumaları sürerken kilit, eşleme veya görevli değişebilir.
  private kitchenSession() {
    const epoch = this.kitchenEpoch;
    const staff = this.staff;
    const token = this.o.getSessionToken();
    const device = this.o.getDeviceToken();
    const terminal = this.terminalId;
    return () => this.started && epoch === this.kitchenEpoch && this.terminalId === terminal &&
      !!staff && staff === this.staff && !!token && token === this.o.getSessionToken() &&
      !!device && device === this.o.getDeviceToken();
  }

  private async afterDrain() {
    void this.refreshPrintKit();
    void this.refreshPrints();
    void this.refreshDrawer();
    void this.checkLostOps();
    const session = this.kitchenSession();
    const restoring = this.resumeKitchen();
    if (this.kitchenHandoff.size) {
      await restoring;
      if (!session()) return;
    }
    if (!this.kitchenWait.size) return this.emitKitchen([]);
    // Ödeme fişi sonuçlanmadan PAY kuyruğa girmez. Bu aralıkta veya
    // yarım kalan bir ödemede aynı ürünleri yeniden gönderme ya da önerme.
    const terminalId = this.terminalId;
    const current = this.kitchenSession();
    const reviews = await this.printReviews.list(terminalId).catch(() => null);
    if (!current()) return;
    if (!reviews || this.conn.offline) return this.emitKitchen([]);
    const held = new Set(reviews.map(row => this.engine.ticketAlias(row.ticketId)));
    const ready = [...this.kitchenWait].filter(id => !held.has(this.engine.ticketAlias(id)) && this.kitchenReady(id));
    if (this.policy.kitchenOnSync === 'AUTO') {
      for (const id of ready) {
        if (!current()) return;
        if (this.recovered.has(id)) continue;
        await this.sendKitchen(id).catch(() => undefined);
      }
      if (!current()) return;
    }
    this.emitKitchen(ready);
  }

  /** Adisyonun kayda geçmemiş ürünlerini mutfağa gönderir (POS-6 `SEND`; anahtar yazdırma kuyruğunda izlenir). */
  async sendKitchen(ticketId: string): Promise<void> {
    const token = this.o.getSessionToken();
    if (this.conn.offline) throw new ApiError(0, 'İnternet gerekli: mutfağa gönderme bağlantı gelince yapılır.', 'OFFLINE');
    if (!this.kitchenReady(ticketId)) return this.emitKitchen();
    const current = this.kitchenSession();
    if (!current()) return;
    const api = this.api(token);
    const terminalId = this.terminalId;
    const intent = this.kitchenIntents.get(ticketId);
    let t: Ticket;
    try {
      t = await api.getTicket(ticketId);
    } catch (err) {
      if (!current() || this.kitchenIntents.get(ticketId) !== intent) return;
      if (intent && this.kitchenAccessDenied(err, intent)) return;
      throw err;
    }
    if (!current() || this.kitchenIntents.get(ticketId) !== intent) return;
    const store = this.kitchenStore;
    if (intent && store) {
      const stillPending = (await store.list(intent.member)).some(row => row.op === intent.op);
      if (!current() || this.conn.offline || !this.kitchenReady(ticketId) || this.kitchenIntents.get(ticketId) !== intent) return;
      // Aynı oturumda da başka kasa yeni kalem eklemiş olabilir. SEND tüm adisyonu kapsar.
      if (!stillPending || t.id !== ticketId || t.version !== intent.version || !t.lines.some(l => l.sent === false)) {
        if (stillPending && t.id === ticketId && t.version > intent.version && t.status === 'OPEN' && t.lines.some(l => l.sent === false)) {
          this.kitchenChanged();
          void store.remove(intent).catch(() => undefined);
        }
        this.kitchenWait.delete(ticketId);
        this.recovered.delete(ticketId);
        this.kitchenIntents.delete(ticketId);
        return this.emitKitchen();
      }
    }
    // Sunucu yanıtı beklenirken ödeme başlamış ya da başka bir eşitleme
    // bu adisyonu göndermiş olabilir. Komuttan hemen önce yeniden doğrula.
    try {
      await this.printReviews.verify(terminalId, ticketId);
    } catch (err) {
      this.emitKitchen(this.kitchenSnap.filter(id => id !== ticketId));
      throw err;
    }
    if (!current()) return;
    if (this.conn.offline || !this.kitchenReady(ticketId)) return this.emitKitchen();
    if (this.kitchenIntents.get(ticketId) !== intent) return;
    this.kitchenWait.delete(ticketId);
    if (t.status !== 'OPEN') return this.emitKitchen();
    const opId = intent?.op ?? newOpId();
    try {
      const res = await api.command(ticketId, { type: 'SEND', clientOpId: opId, version: t.version });
      if (intent) {
        await store?.remove(intent).catch(() => undefined);
        if (this.kitchenIntents.get(ticketId) === intent) {
          this.kitchenIntents.delete(ticketId);
          this.recovered.delete(ticketId);
        }
      }
      this.serverTicket(res.ticket);
      await this.prints.add({ id: printJobId(opId, 'KITCHEN'), opId, kind: 'KITCHEN', ticketId, label: `${ticketLabel(res.ticket)} · mutfağa gönderildi` });
      void this.log.add('sent', `${ticketLabel(res.ticket)}: kesikte eklenen ürünler mutfağa gönderildi.`);
    } catch (err) {
      if (current() && intent && this.kitchenIntents.get(ticketId) === intent && this.kitchenAccessDenied(err, intent)) return;
      // Gönderilecek ürün yok (ödemeyle zaten gitti) ya da mutfak kapalı: sessizce biter.
      if (!(err instanceof ApiError) || err.status === 0 || err.status >= 500) {
        if (current() && this.kitchenIntents.get(ticketId) === intent) this.kitchenWait.add(ticketId);
        throw err;
      }
    } finally {
      this.emitKitchen();
    }
  }

  /** Bu adisyonu mutfağa göndermeyi bırak (kasiyer "Gönderme" dedi). */
  skipKitchen(ticketId: string) {
    const row = this.kitchenIntents.get(ticketId);
    this.kitchenIntents.delete(ticketId);
    if (row) void this.kitchenStore?.remove(row).catch(() => undefined);
    this.recovered.delete(ticketId);
    this.kitchenWait.delete(ticketId);
    void this.log.add('discarded', `${this.ticketName(ticketId)}: kesikte eklenen ürünler mutfağa gönderilmedi (${this.staff?.name ?? 'personel'} gönderme dedi).`);
    this.emitKitchen();
  }

  private resetQueueReport(schedule = true) {
    this.queueGeneration++;
    this.lastQueueReport = '';
    if (this.queueReportTimer) clearTimeout(this.queueReportTimer);
    this.queueReportTimer = null;
    if (schedule) this.scheduleQueueReport();
  }

  private scheduleQueueReport(delay = 1500) {
    if (!this.started || this.queuePaused) return;
    // Yoğun satışta her işlem sayacı başa sarmasın. Yeni işlem yalnızca
    // daha geç planlanan bir yeniden denemeyi öne çekebilir.
    const due = Date.now() + delay;
    if (this.queueReportTimer) {
      if (this.queueReportDue <= due) return;
      clearTimeout(this.queueReportTimer);
    }
    this.queueReportDue = due;
    this.queueReportTimer = setTimeout(() => {
      this.queueReportTimer = null;
      void this.reportQueue();
    }, delay);
  }

  /** Karşılaştırma ve yazım aynı sırada. Bir ödeme raporu beklerken
   * kuyruk yeniden boşalsa bile boşluk önceki onayla karıştırılmaz. */
  reportQueue(force = false): Promise<void> {
    const generation = this.queueGeneration;
    const active = () => this.started && !this.queuePaused && generation === this.queueGeneration && !this.conn.offline && !!this.terminalId;
    const send = async () => {
      if (!active() || !this.o.getSessionToken()) return;
      await this.outbox.flush();
      // Başka sekmede yazılan/silinen işlemleri de kapsa. Depo okunamazsa
      // hatalı bir boş kuyruk raporu yerine yeniden dene.
      const rows = await this.db.getAll<OutboxEntry>('outbox');
      if (!active()) return;
      const entries = rows.filter(e => e.terminalId === this.terminalId);
      const pays = entries.filter(e => e.cmd?.type === 'PAY');
      const body = {
        pending: entries.length,
        payments: pays.length,
        paymentTotal: pays.reduce((a, e) => a + (e.cmd?.type === 'PAY' ? e.cmd.amount ?? 0 : 0), 0),
        oldestAt: entries.length ? entries.reduce((m, e) => e.createdAt < m ? e.createdAt : m, entries[0].createdAt) : null,
      };
      const key = JSON.stringify(body);
      // Diğer sekmenin son bildirimi bizim yerel önbelleğimizi geçersiz kılar.
      // Depoya ödeme veya oturum bilgisi yerine yalnızca rastgele sekme kimliği yaz.
      const ownerKey = 'queueReportOwner';
      if (!force && key === this.lastQueueReport &&
          (!this.db.persistent || await this.db.get('meta', ownerKey) === this.queueReporter)) return;
      if (this.db.persistent) await this.db.put('meta', this.queueReporter, ownerKey);
      const token = this.o.getSessionToken();
      if (!active() || !token || !this.o.getDeviceToken()) return;
      await this.api(token).queueStatus(body);
      if (active()) this.lastQueueReport = key;
    };
    this.queueChain = this.queueChain.then(async () => {
      if (!active()) return;
      await this.db.ready;
      const locks = typeof navigator !== 'undefined' && this.db.persistent ? navigator.locks : undefined;
      if (locks?.request) await locks.request('ik-pos-queue-report', send);
      else await send();
    }).catch(() => {
      if (!active()) return;
      // Yanıt kaybolmuş olsa da sunucu raporu işlemiş olabilir.
      this.lastQueueReport = '';
      if (!this.queueReportTimer) this.scheduleQueueReport(15_000);
    });
    return this.queueChain;
  }

  /** Yeni kesinti: kuyrukta geçici numaralı açılış kalmadıysa sayaç baştan (Ç-1). */
  private resetTempIfIdle() {
    const run = this.tempChain.then(async () => {
      if (this.outbox.entries().some((e) => e.kind === 'OPEN' && e.open?.tempNumber)) return;
      await this.db.put('meta', 0, `${TEMP_KEY}:${this.terminalId}`).catch(() => undefined);
    });
    this.tempChain = run.catch(() => undefined);
  }
}
