/**
 * Yerel merkez bağlantısı (docs/pos-cevrimdisi.md §23, dilim D): çekirdeği
 * (`server.ts`, `client.ts`, `channel.ts`) çalışan çevrimdışı katmana bağlar.
 *
 * - Kasa uygulaması yoksa (tarayıcı, telefon, eski kabuk) hiçbir şey yapmaz.
 * - `GET /pos/hub` yanıtı kabuğa `ik.pos.hub` ile iletilir; kabuk okuyup siler.
 *   Sayfa anahtarı (`secret` / `deviceKey`) bellekte de tutmaz: yalnız rol,
 *   dönem, ad, adres ve kapı (`HubInfo`).
 * - Ana kasa: kabuğun getirdiği istekleri yanıtlar, her yerel değişiklikte
 *   durumu yayınlar; başka cihazların işlemleri kuyruğa `relayed` olarak girer
 *   ve eşitleyici bunları `POST /pos/hub/replay` ile gönderir.
 * - İstemci: yol seçer (bulut / ana kasa / kendi kuyruğu); ana kasa yolunda
 *   kuyruğa aktarılabilir işlemler ana kasaya iletilir, kayıt kendi kuyruğunda
 *   kalır (`relay` işareti) ve internet gelince aynı `clientOpId` ile kendisi de
 *   gönderebilir (sunucu tek kaydeder).
 */
import type { Ticket, TicketCommand } from '../../../../lib/pos';
import { paymentPrintState, uncertainPrint, kitchenPlan, loadKit, receiptChange, receiptPlan, type LocalLine, type LocalTicket, markSent, printedMarks, unsentLines } from '../localPrint';
import { resolvePaymentPrint, ticketCommand, type HubPrintIntent, isTmpLine, type NewOutboxEntry, type Outbox, type OutboxEntry, type OutboxRelay, tmpOwner } from '../outbox';
import { printOnTill, tillAlive, type TillJob, type TillResult } from '../tillPrint';
import type { OpError } from '../rebase';
import { quoteMoney } from '../moneyAccess';
import { isMoneyCommand, isMoneyType } from '../moneyOps';
import { HUB_HANDOVER_CODES, HUB_READ_NEEDS_STAFF } from '../sync';
import { changesPrice } from '../../ticketPricing';
import { requiresOnlinePrice } from '../../automaticPricing';
import { unapplied } from '../../appliedOps';
import { fromHubTicket, type HubLocalTicket, type HubMenu, hubOptions, hubView, signedOpen, tipSeen } from './adapt';
import type { Snapshots } from '../snapshots';
import { ApiError } from '../../../../api/client';
import { canReadSnapshot } from '../../posApi';
import { clearHubInbox, clearStaleHubConfig, drainHubInbox, HUB_EVENT, localStorageRelay, readRelayLink, readRelayState, readShellStatus, shellSupportsHub, writeHubConfig, writeHubReply, writeHubState } from './channel';
import { blockedApproval, chooseRoute, HubLiveness, type HubLight, HubMirror, type HubRoute, hubRejectionToOpError, relayEntry, type RelayTransport, toHubEntry } from './client';
import { type CloudPhase, type HubStatus, type HubEntry, type CommandResponse, HUB_LIMITS, MAX_PRINT_MARKS, hubError, type HubLine, type HubPrintReport, type HubTicket, RELAYABLE_COMMANDS, relayablePay, type RelayedOutboxEntry, type StateQuery } from './protocol';
import { checkBase, otherTillTotal, type HubKitchenJob, HubServer, type HubTicketView, type RelayLog } from './server';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** `GET /pos/hub` yanıtı. `secret` / `deviceKey` yalnız kabuğa gider. */
export interface HubAssignment {
  hub: {
    role: 'hub' | 'client';
    terminalId: string;
    name: string | null;
    epoch: number;
    addresses?: unknown;
    port: number;
    secret?: string;
    deviceKey?: string;
    /** İşlem anahtarı (sır; yalnız kabuğa). */
    opKey?: string;
    /** Önceki dönem: ana kasa değişince eski anahtarlar bir süre geçerli (sırlar yalnız kabuğa). */
    prev?: { epoch?: number; terminalId?: string; deviceKey?: string; secret?: string } | null;
  } | null;
}

/** Sayfada tutulan (sır içermeyen) bilgi. */
export interface HubInfo {
  role: 'hub' | 'client';
  terminalId: string;
  name: string | null;
  epoch: number;
  addresses: string[];
  port: number;
}

export function publicHubInfo(h: NonNullable<HubAssignment['hub']>): HubInfo {
  return {
    role: h.role === 'hub' ? 'hub' : 'client',
    terminalId: String(h.terminalId),
    name: typeof h.name === 'string' ? h.name : null,
    epoch: Number(h.epoch) || 0,
    addresses: Array.isArray(h.addresses) ? h.addresses.filter((a): a is string => typeof a === 'string') : [],
    port: Number(h.port) || 0,
  };
}

export interface HubSnapshot {
  moveTable?: true;
  /** İstemci: ana kasa kesintide indirim, ikram, iptal ve zayi alabiliyor. */
  moneyOps?: true;
  setWaiter?: true;
  directCard?: true;
  unsettled?: HubStatus['unsettled'];
  orderTypes?: true;
  role: 'none' | 'hub' | 'client';
  /** Ana kasanın adı (istemcide) ya da bu kasanın adı (ana kasada). */
  hubName: string | null;
  /** İstemci: ana kasa göstergesi; ana kasa ve rolsüz: null. */
  light: HubLight | null;
  /** İstemci: işlemlerin şu anki yolu. */
  route: HubRoute | null;
  /** Ana kasa: son bir dakikada istek gönderen cihaz sayısı. */
  devices: number;
  /** Ana kasa: buluta aktarılmayı bekleyen başka cihaz işlemleri. */
  pending: number;
  /** Ana kasa: buluta aktarılamayan (kayıtlı) başka cihaz işlemleri. */
  conflicts: number;
  /**
   * Ana kasa: bekleyen aktarımlardan görünür nedenle duranlar (ana kasa
   * değişti / anahtar yenilendi / adisyon okunamıyor). `pending` içinde sayılır.
   */
  waiting: number;
  /** İstemci: ana kasa yayınındaki açık adisyonlar. */
  tickets: HubTicket[];
  /** Kasa uygulamasının bildirdiği sorun (ör. `HUB_PORT_BUSY`) ve metni. */
  shellCode: string | null;
  shellMessage: string | null;
  /**
   * Ana kasa: başka cihazın mutfağa gönderiminde basılamayan son fiş (istasyon,
   * adisyon, cihaz · personel); internet gelince sunucudan basılır. Yoksa null.
   */
  printIssue: string | null;
}

const NONE: HubSnapshot = { role: 'none', hubName: null, light: null, route: null, devices: 0, pending: 0, conflicts: 0, waiting: 0, tickets: [], shellCode: null, shellMessage: null, printIssue: null };

export interface HubLinkDeps {
  moveTable?: (tableId: string, entry: HubEntry) => { multiTicket: boolean } | null;
  locate?: import('../../ticketPrices').LocateTable;
  /** Tam ödenen adisyon kendiliğinden kapanır mı (işletme ayarı). */
  autoClose?: () => boolean;
  cloudPayment?: (entry: HubEntry, phase: CloudPhase) => Promise<boolean>;
  pendingAmount?: (terminalId: string, ticketId: string) => Promise<number | undefined>;
  app: string;
  store?: Store;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  terminalId: () => string;
  roleOwner?: () => string;
  snapshots?: Pick<Snapshots, 'saveHubRole' | 'loadHubRole'> & Partial<Pick<Snapshots, 'knownHubClient'>>;
  /** Kasa ayar kaydındaki isteğe bağlı şube. */
  branchId?: () => string | undefined;
  fetchAssignment: () => Promise<HubAssignment>;
  /** Bu cihazın bulut bağlantısı (Connectivity). */
  cloudReachable: () => boolean;
  outbox: Outbox;
  relayLog: RelayLog;
  /** Ana kasa: kuyruğa yaz (eşitleyici üzerinden; kuyruk doluysa POS_OUTBOX_FULL). */
  enqueueRelayed: (e: NewOutboxEntry) => Promise<void>;
  assignTempNumber: () => Promise<number>;
  knownTicket: (id: string) => Ticket | undefined;
  /** Sunucudan bilinen açık adisyonlar (yayın için). */
  knownTickets: () => Ticket[];
  /** Kuyruktaki açılıştan yerel adisyon. */
  localTicket: (e: OutboxEntry) => Ticket & { tempNumber?: number };
  itemName: (id: string) => string | undefined;
  /** Ana kasa: kendi menü paketi (başka cihazın kalemlerini tamamlamak için; yoksa yalın). */
  menu?: (table: boolean, tableId?: string | null) => HubMenu | undefined;
  /** Ana kasa: eşitleyicinin bildiği geçici kalem → sunucu kalemi. */
  lineAlias?: (tmp: string) => string | undefined;
  /** İstemci: ana kasa kaydı reddetti (kalıcı, görünür kayıt). */
  reject: (seq: number, err: OpError) => Promise<void>;
  /** Yol değişti: eşitleyici yeniden baksın. */
  kick: () => void;
  newId: () => string;
  /** Testte sahte kanal. */
  transport?: RelayTransport;
  /** Bu cihazın görünen adı (ana kasanın bastığı mutfak fişinde yazar). */
  terminalName?: () => string | null | undefined;
  /** Kullanıcıya kısa bildirim (ana kasada basılamayan fiş, istemcide fişin durumu). */
  notify?: (severity: 'info' | 'warning', text: string) => void;
  /** İkinci kasa: ana kasa, alınan ödemenin tutarını doğrulayamadı. */
  unverifiedPayment?(entry: OutboxEntry, otherTill: boolean): void;
  /**
   * İstemci: işlem bulutta uygulanmış mı (`GET /pos/ops/:id`; bilinmiyorsa null). Ana
   * kasanın fiş sonucu gelmeyen gönderimi için: uygulanmışsa (ana kasa aktarmış) kendi
   * kuyruğundan gitmesi `duplicate` olur, fiş yeniden basılmaz.
   */
  opApplied?: (opId: string) => Promise<boolean | null>;
  /** Kasa uygulamasıyla yazdırma (testte sahte; varsayılan `printOnTill`). */
  printTill?: (jobs: TillJob[]) => Promise<Record<string, TillResult>>;
  /** Yanıtta basım sonucunu bekleme (testte sahte; varsayılan `setTimeout`). */
  printWait?: (ms: number) => Promise<void>;
}

/** Ana kasanın son basım sorununun ekranda kalma süresi. */
const PRINT_ISSUE_MS = 15 * 60_000;

const DEVICE_WINDOW_MS = 60_000;
/** İstemci: ana kasadaki fiş sonucunu en çok bu kadar bekler; sonra belirsiz uyarısıyla kendisi gönderir. */
export const HUB_PRINT_UNSURE_MS = 30 * 60_000;

/** Görünür nedenle bekleyen aktarım (çakışma değil). */
const WAITING_CODES = new Set([...HUB_HANDOVER_CODES, HUB_READ_NEEDS_STAFF]);
const CONFIG_TTL_MS = 30_000;

export class HubLink {
  private info: HubInfo | null = null;
  private owner = '';
  private generation = 0;
  private restoring = false;
  private verifyClient = false;
  private waitingForShell = false;
  private server: HubServer | null = null;
  private readonly paying = new Set<string>();
  readonly liveness = new HubLiveness();
  readonly mirror = new HubMirror();
  private routeNow: HubRoute | null = null;
  private lastLinkAt = 0;
  private firstProbeUntil = 0;
  private lastStateKey = '';
  private devices = new Map<string, number>();
  private published = new Set<string>();
  private dirty = true;
  private lastStatus = '';
  private epochSeenAt: number | null = null;
  // Oturum kapanır veya cihazın ana kasa bağlantısı değişirse eski aktarım
  // aynı işlem kimliğiyle yeni ekrana gelen yanıtı okuyamaz.
  private relaySession = new AbortController();
  private pumping: Promise<void> | null = null;
  /** Ana kasa: fişi basılmakta olan aktarılmış SEND'ler (bitene kadar buluta gönderilmez). */
  private printing = new Set<string>();
  private recovering = false;
  private settling = false;
  private printIssue: { at: number; text: string } | null = null;
  private timers: ReturnType<typeof setInterval>[] = [];
  private unsub: (() => void) | null = null;
  private listeners = new Set<() => void>();
  private snap: HubSnapshot = NONE;
  private readonly store: Store;
  private readonly now: () => number;
  private readonly transport: RelayTransport;
  private moveTable: HubLinkDeps['moveTable'];

  /** Aktif kişinin gördüğü plan ve yetki değiştiğinde eski izin de kalkar. */
  bindTableMoves(check: NonNullable<HubLinkDeps['moveTable']>) {
    this.moveTable = check;
    this.dirty = true;
    return () => {
      if (this.moveTable === check) {
        this.moveTable = undefined;
        this.dirty = true;
      }
    };
  }

  constructor(private readonly d: HubLinkDeps) {
    this.moveTable = d.moveTable;
    this.store = d.store ?? localStorage;
    this.now = d.now ?? Date.now;
    this.transport = d.transport ?? localStorageRelay({ store: this.store, now: this.now, sleep: d.sleep });
  }

  /** Kasa uygulaması yerel merkezi destekliyor mu (değilse bütün yol kapalı). */
  available(): boolean {
    return shellSupportsHub(this.now(), this.store);
  }

  get role(): HubSnapshot['role'] {
    return this.info?.role ?? 'none';
  }

  get lacksCustomItems(): boolean {
    return this.role === 'client' && this.mirror.hub?.customItems !== true;
  }

  get lacksOrderTypes(): boolean {
    return this.role === 'client' && this.mirror.hub?.orderTypes !== true;
  }

  get route(): HubRoute | null {
    return this.info?.role === 'client' ? this.routeNow : null;
  }

  snapshot(): HubSnapshot {
    return this.snap;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private emit() {
    const n = this.now();
    const client = this.info?.role === 'client';
    const relayed = this.d.outbox.entries().filter((e) => e.relayed);
    const shell = readShellStatus(this.store);
    const next: HubSnapshot = !this.info
      ? NONE
      : {
          role: this.info.role,
          ...(this.directCard && { directCard: true as const, unsettled: this.mirror.hub?.unsettled }),
          ...(client && this.mirror.hub?.moveTable === true ? { moveTable: true as const } : {}),
          ...(client && this.mirror.hub?.moneyOps === true ? { moneyOps: true as const } : {}),
          ...(client && this.mirror.hub?.setWaiter === true ? { setWaiter: true as const } : {}),
          ...(client && !this.lacksOrderTypes ? { orderTypes: true as const } : {}),
          hubName: this.info.name,
          light: client ? this.liveness.light(n) : null,
          route: client ? this.routeNow : null,
          devices: [...this.devices.values()].filter((at) => n - at <= DEVICE_WINDOW_MS).length,
          pending: relayed.filter((e) => e.state !== 'conflict').length,
          conflicts: relayed.filter((e) => e.state === 'conflict').length,
          waiting: relayed.filter((e) => e.state !== 'conflict' && !!e.lastError?.code && WAITING_CODES.has(e.lastError.code)).length,
          tickets: client ? this.mirror.list() : [],
          shellCode: shell?.code ?? null,
          shellMessage: shell?.code ? shell.message ?? null : null,
          printIssue: this.info.role === 'hub' && this.printIssue && n - this.printIssue.at <= PRINT_ISSUE_MS ? this.printIssue.text : null,
        };
    const same = JSON.stringify(next) === JSON.stringify(this.snap);
    if (same) return;
    this.snap = next;
    for (const fn of [...this.listeners]) fn();
  }

  // ------------------------------------------------------------ rol

  forgetRole() {
    ++this.generation;
    this.verifyClient = this.restoring = this.waitingForShell = false;
    this.owner = '';
    this.setInfo(null);
  }

  /** Yenilenen ekranda bağlantı kurulmadan eski bakiyeyi kesin kabul etme. */
  get needsPaymentCheck() {
    return this.restoring || this.verifyClient ||
      (!this.info && this.available() && readShellStatus(this.store)?.role === 'client');
  }

  async refresh(): Promise<void> {
    const device = this.d.terminalId();
    const owner = this.d.roleOwner?.() ?? device;
    if (owner !== this.owner) {
      this.forgetRole();
      this.owner = owner;
    }
    const generation = ++this.generation;
    const current = () => generation === this.generation && this.d.terminalId() === device;
    if (!this.available() && this.info?.role === 'hub' && this.info.terminalId === device && this.paying.size) return;
    this.waitingForShell = !this.available();
    this.restoring = false;
    if (this.waitingForShell || !device) {
      this.setInfo(null);
      // Ekran kasa uygulamasından önce hazır olabilir. Kayıtlı görevi çalıştırma,
      // yalnızca bilinen ikinci kasanın eski bakiyeden tahsilatını önle.
      if (device && this.d.snapshots && !this.verifyClient) {
        this.restoring = true;
        try {
          const cached = await this.d.snapshots.loadHubRole(owner, device);
          const client = cached?.role === 'client' || (!cached && await this.d.snapshots.knownHubClient?.(owner));
          if (current() && client) this.verifyClient = true;
        } finally {
          if (current()) this.restoring = false;
        }
      }
      return;
    }
    this.restoring = !!this.d.snapshots && !this.info;
    // Rol kaydı yoksa veya eskimişse uygulamanın ikinci kasa işaretini
    // tek kasa kabul etme. Yetkili yanıt gelene kadar bu koruma sürer.
    if (!this.info && readShellStatus(this.store)?.role === 'client') this.verifyClient = true;
    try {
      const res = await this.d.fetchAssignment();
      if (!current()) return;
      const hub = res && typeof res === 'object' ? res.hub ?? null : null;
      const info = hub ? publicHubInfo(hub) : null;
      this.verifyClient = false;
      writeHubConfig(device, hub, this.now(), this.store, this.d.branchId?.());
      this.setInfo(info);
      await this.d.snapshots?.saveHubRole(owner, info);
    } catch (error) {
      if (!current()) return;
      if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
        this.setInfo(null);
        await this.d.snapshots?.saveHubRole(owner, null);
        return;
      }
      if (this.info || !this.d.snapshots || !canReadSnapshot(error)) return;
      const info = await this.d.snapshots.loadHubRole(owner, device);
      if (!info) {
        const client = await this.d.snapshots.knownHubClient?.(owner);
        if (current() && client) this.verifyClient = true;
        return;
      }
      if (!current() || !this.available()) return;
      const shell = readShellStatus(this.store);
      if (shell?.code === 'HUB_EPOCH' || (shell?.role === 'client' && info.role === 'hub')) return;
      this.verifyClient = info.role === 'client';
      this.setInfo(info);
      // Kabuğa eksik yapılandırma yazılmaz. Yerel bağlantıyı ilk ödemeden önce oku.
      if (info.role === 'client') await this.slow();
    } finally {
      if (current()) this.restoring = false;
    }
  }

  private setInfo(info: HubInfo | null) {
    const prev = this.info;
    this.info = info;
    if (prev?.role !== info?.role || prev?.terminalId !== info?.terminalId || prev?.epoch !== info?.epoch) {
      if (prev?.role === 'client' && !this.relaySession.signal.aborted) {
        this.relaySession.abort();
        this.relaySession = new AbortController();
      }
      this.server = null;
      this.routeNow = null;
      this.lastLinkAt = 0;
      this.firstProbeUntil = this.now() + 3_000;
      this.lastStateKey = '';
      this.mirror.reset();
      this.published.clear();
      this.dirty = true;
      if (info?.role === 'hub') {
        clearHubInbox(this.store);
        this.server = new HubServer({
          cloudPayment: this.d.cloudPayment,
          pendingAmount: this.d.pendingAmount,
          terminalId: info.terminalId,
          name: info.name ?? 'Ana kasa',
          app: this.d.app,
          boot: this.d.newId(),
          now: this.now,
          epoch: () => this.info?.epoch ?? null,
          relayLog: this.d.relayLog,
          ticket: (id) => this.view(id),
          moveTable: (tableId, entry) => this.moveTable?.(tableId, entry) ?? null,
          money: (entry) => this.moneyRefusal(entry),
          tableTicket: (tableId) => this.tableTicket(tableId),
          queued: (opId) => !!this.d.outbox.byOp(opId),
          otherPriceChanges: (ticketId, terminalId) => this.d.outbox.forTicket(ticketId)
            .some(e => e.cmd && changesPrice(e.cmd) && (e.origin?.terminalId ?? e.terminalId) !== terminalId),
          otherPayments: (ticketId, terminalId) => otherTillTotal(this.d.outbox.forTicket(ticketId), terminalId),
          enqueue: (e) => this.d.enqueueRelayed(e),
          autoClose: () => this.d.autoClose?.() !== false,
          closedByRelay: (ticketId) => {
            const closing = this.d.outbox.forTicket(ticketId).filter((e) => e.closes);
            return closing.length > 0 && closing.every((e) => e.relayed) && (this.d.knownTicket(ticketId)?.status ?? 'OPEN') === 'OPEN';
          },
          assignTempNumber: () => this.d.assignTempNumber(),
          checkBase: (entry, view) => {
            const lid = entry.cmd && 'lineId' in entry.cmd ? (entry.cmd as { lineId?: string }).lineId : undefined;
            // Geçici kalem de ana kasanın mutfak durumuyla denetlenir.
            if (isTmpLine(lid) && this.d.outbox.byOp(tmpOwner(lid!) ?? '')) return checkBase(entry, view);
            // Ekleme çoktan eşitlendi: geçici kalem sunucudaki kalemle denetlenir
            // (kayıt imzalı gövdesiyle, `tmp-…` kimliğiyle kuyruğa girer).
            const real = isTmpLine(lid) ? this.d.lineAlias?.(lid!) : undefined;
            if (real && entry.cmd) {
              const base = entry.base?.lineId === lid ? { ...entry.base, lineId: real } : entry.base;
              return checkBase({ ...entry, cmd: { ...entry.cmd, lineId: real } as typeof entry.cmd, base }, view);
            }
            return checkBase(entry, view);
          },
          kitchen: (e) => this.kitchen(e),
          awaitPayMarks: async (e) => {
            const cur = this.d.outbox.byOp(e.opId);
            if (cur) await this.d.outbox.update(cur.seq, { awaitMarks: this.now() });
          },
          payMarks: (opId, marks) => this.payMarks(opId, marks),
          wait: this.d.printWait,
        });
        // Kasa bu açılışın `boot`'unu görene kadar 503 döner: durum hemen yazılır.
        this.publish(this.server, '');
      }
      this.d.kick();
    }
    this.emit();
  }

  // ------------------------------------------------------------ döngü

  start() {
    if (this.timers.length) return;
    if (this.relaySession.signal.aborted) this.relaySession = new AbortController();
    this.unsub = this.d.outbox.subscribe(() => {
      this.dirty = true;
    });
    // Kasa yeni istek yazınca `ik-hub` olayı; olay kaçarsa saniyede bir yoklama.
    if (typeof window !== 'undefined') {
      const on = () => void this.fast();
      window.addEventListener(HUB_EVENT, on);
      const off = this.unsub;
      this.unsub = () => {
        off?.();
        window.removeEventListener(HUB_EVENT, on);
      };
    }
    this.timers.push(setInterval(() => void this.fast(), 1_000));
    this.timers.push(setInterval(() => void this.slow(), 3_000));
    this.timers.push(setInterval(() => void this.refresh(), 10 * 60_000));
  }

  stop() {
    ++this.generation;
    this.relaySession.abort();
    for (const t of this.timers.splice(0)) clearInterval(t);
    this.unsub?.();
    this.unsub = null;
  }

  /** Ana kasa: istekleri yanıtla, değişiklikleri yayınla. */
  async fast(): Promise<void> {
    if (this.info?.role !== 'hub' || !this.server) return;
    const server = this.server;
    for (const item of drainHubInbox(this.store)) {
      const n = this.now();
      const reply = await this.answer(server, item.path, item.body, item.device).catch(() => ({ status: 503, body: hubError('HUB_NOT_READY', 'Ana kasa isteği işleyemedi.', this.d.app) }));
      writeHubReply(item.requestId, reply, n, this.store);
    }
    const relayed = this.d.outbox.entries().filter((e) => e.relayed);
    const status = `${this.d.cloudReachable()}:${relayed.length}:${relayed.filter((e) => e.state === 'conflict').length}`;
    if (status !== this.lastStatus) this.dirty = true;
    if (this.dirty) this.publish(server, status);
  }

  private async answer(server: HubServer, path: string, body: unknown, device?: string | null): Promise<{ status: number; body: unknown }> {
    if (typeof device === 'string' && device) this.devices.set(device, this.now());
    switch (path) {
      case '/v1/komut': {
        const r = await server.command(body);
        this.dirty = true;
        return r;
      }
      case '/v1/kilit':
        return server.lock(body);
      case '/v1/merhaba':
        return { status: 200, body: server.hello() };
      case '/v1/durum':
        return { status: 200, body: server.stateFor((body ?? {}) as StateQuery) };
      default:
        return { status: 404, body: hubError('HUB_BAD_REQUEST', 'Bilinmeyen istek.', this.d.app) };
    }
  }

  private ticketIds(): Set<string> {
    const ids = new Set<string>();
    for (const t of this.d.knownTickets()) if (t.status === 'OPEN') ids.add(t.id);
    for (const e of this.d.outbox.entries()) if (e.kind === 'OPEN') ids.add(e.ticketId);
    return ids;
  }

  /** Ana kasanın bildiği adisyon (sunucu hali + kuyruk). */
  view(id: string, next?: OutboxEntry): HubTicketView | null {
    const queue = this.d.outbox.forTicket(id);
    const entries = next ? [...queue, next] : queue;
    const open = entries.find((e) => e.kind === 'OPEN');
    const base = this.d.knownTicket(id) ?? (open ? this.d.localTicket(open) : undefined);
    if (!base) return null;
    const menu = this.d.menu?.(!!base.tableId, base.tableId);
    const view = hubView(base, entries.filter((e) => e.kind === 'COMMAND'), this.d.itemName, menu, this.d.locate);
    if (view.open && requiresOnlinePrice(menu?.pricing)) {
      view.ticket.priceIncomplete = true;
      delete view.ticket.net;
      delete view.ticket.remaining;
    }
    return view;
  }

  /** Kesintide indirim, ikram, iptal ve zayi: ana kasanın bildiği hesapla aynı tutarı veriyor mu. */
  private moneyRefusal(e: HubEntry): string | null {
    const queue = this.d.outbox.forTicket(e.ticketId);
    const ticket = this.view(e.ticketId)?.ticket;
    if (!ticket || !isMoneyCommand(e.cmd)) return 'Ana kasa bu adisyonu tanımıyor.';
    if (ticket.net === undefined || ticket.paid === undefined) return 'Ana kasa hesap tutarını doğrulayamadı.';
    const lineId = e.cmd.lineId && this.d.lineAlias?.(e.cmd.lineId) || e.cmd.lineId;
    const cmd = { ...e.cmd, ...(lineId ? { lineId } : {}) } as typeof e.cmd;
    const quote = quoteMoney(cmd, fromHubTicket(ticket), queue, e.discountRule);
    if ('reason' in quote) return quote.reason;
    if (quote.amount !== e.cmd.offlineAmount) return 'Tutar ana kasadakinden farklı. Adisyonu yeniden açıp tekrar deneyin.';
    const after = this.view(e.ticketId, { ...e, cmd, terminalId: e.origin.terminalId, offline: true, seq: Number.MAX_SAFE_INTEGER, state: 'queued', attempts: 0 } as unknown as OutboxEntry);
    return after?.ticket.net === undefined ? 'İşlemden sonraki tutar ana kasada kesin hesaplanamıyor.' : null;
  }

  private tableTicket(tableId: string): string | null {
    for (const id of this.ticketIds()) {
      const v = this.view(id);
      if (v?.open && v.ticket.tableId === tableId) return id;
    }
    return null;
  }

  private publish(server: HubServer, status: string) {
    this.dirty = false;
    this.lastStatus = status;
    const ids = this.ticketIds();
    const views = [...ids].map((id) => this.view(id)).filter((v): v is HubTicketView => !!v);
    const removed = [...this.published].filter((id) => !ids.has(id));
    this.published = new Set(views.filter((v) => v.open).map((v) => v.ticket.id));
    const relayed = this.d.outbox.entries().filter((e) => e.relayed);
    server.state.setStatus({
      moveTable: this.moveTable ? true : undefined,
      moneyOps: true,
      setWaiter: true,
      customItems: true,
      orderTypes: true,
      ...(this.d.cloudPayment ? { cloudReservations: true as const, chargeNotice: true as const, onlineNotice: true as const, onlineHold: true as const, settlementProof: true as const } : {}),
      unsettled: this.d.outbox.entries().map(({ ticketId, opId }) => ({ ticketId, opId })),
      cloud: this.d.cloudReachable() ? 'online' : 'offline',
      pending: relayed.filter((e) => e.state !== 'conflict').length,
      conflicts: relayed.filter((e) => e.state === 'conflict').length,
    });
    server.publish(views, removed);
    writeHubState(server.state.record(), this.store);
    this.emit();
  }

  /** İstemci: yayın, canlılık, yol; ana kasa yolundaysa kuyruğu ilet. Ana kasa: anahtar temizliği. */
  async slow(): Promise<void> {
    clearStaleHubConfig(this.now(), CONFIG_TTL_MS, this.store);
    await this.recoverPrints();
    if (this.waitingForShell && this.available() && this.d.terminalId()) {
      await this.refresh();
      return;
    }
    // Önceki görevin fiş bekleyişi görevle birlikte kaybolmaz.
    if (!this.info) return this.settlePrints();
    if (!this.available()) {
      // Kasa uygulaması yazıcıyı beklerken canlılık bildirimi gecikebilir.
      // Kimlik ve görev değişiklikleri yine setInfo üzerinden işlenir.
      if (this.info.role === 'hub' && this.paying.size) return;
      this.waitingForShell = true;
      this.setInfo(null);
      return this.settlePrints();
    }
    this.epochCheck();
    if (this.info.role === 'hub') {
      this.server?.tick();
      await this.settlePrints();
      this.dirty = true;
      this.emit();
      return;
    }
    this.readChannel();
    const next = chooseRoute({ hubReachable: this.liveness.reachable(this.now()), hub: this.mirror.hub, cloudReachable: this.d.cloudReachable() });
    if (next !== this.routeNow) {
      this.routeNow = next;
      this.d.kick();
    }
    this.emit();
    if (next === 'hub') await this.pump();
    await this.settlePrints();
  }

  /** Aynı kayıt, hem cihazdaki yazıcıyı hem de yeniden açılışta kurtarmayı korur. */
  async withLocalPrint<T>(opId: string, execute: () => Promise<T>): Promise<T> {
    this.printing.add(opId);
    try {
      return await execute();
    } finally {
      this.printing.delete(opId);
      this.d.kick();
      if (this.routeNow === 'hub') void this.pump();
    }
  }

  /**
   * Yarıda kalmış basım (sayfa ya da kasa basarken kapandı). Fiş yeniden
   * basılmaz: işaret yazılır, ilk sonuç kaydı "belirsiz" olur ve uyarı gösterilir —
   * çift fiş yerine tek uyarı (§23.9 "Mutfak fişi").
   */
  private async recoverPrints() {
    if (this.recovering) return;
    this.recovering = true;
    try {
      for (const e of this.d.outbox.entries()) {
        const intent = e.hubPrint;
        if (intent?.state !== 'printing' || this.printing.has(e.opId)) continue;
        const cmd = e.cmd ?? (intent.localSend ? { type: 'SEND' as const, holdCourses: false } : null);
        if (!cmd) continue;
        const own = (cmd as { localPrinted?: string[] }).localPrinted;
        // Hesap fişini istemci, mutfağı ana kasa basmış olabilir. İkisini de koru.
        const marks = [...new Set([...(own ?? []), ...intent.marks])];
        const kitchenCheck = cmd.type === 'PAY' && intent.lines.length > 0;
        await this.d.outbox.update(e.seq, {
          ...(marks.length ? { cmd: { ...cmd, localPrinted: marks } as TicketCommand } : {}),
          hubPrint: { ...intent, marks, state: 'unsure' },
        });
        markSent(e.ticketId, intent.lines as LocalLine[], this.store);
        const report: HubPrintReport = { by: 'hub', done: true, unsure: true, marks, missed: [], ...(kitchenCheck ? { kitchenCheck } : {}) };
        const rec = await this.d.relayLog.get(e.opId).catch(() => undefined);
        if (rec && rec.response.result !== 'rejected') await this.d.relayLog.put({ ...rec, response: { ...rec.response, print: report } });
        const checkText = kitchenCheck ? ' Mutfakta kontrol edin.' : '';
        this.printIssue = { at: this.now(), text: `${intent.label}: basım yarıda kaldı.${checkText}` };
        this.d.notify?.('warning', cmd.type === 'PAY'
          ? `Ödeme fişi belirsiz · ${intent.label}. Kasa basarken kapandı. Tekrar basmadan önce yazıcıyı kontrol edin.${checkText}`
          : `Mutfak fişi belirsiz · ${intent.label}: kasa basarken kapandı, yeniden basılmadı. Mutfakta kontrol edin.`);
        this.dirty = true;
      }
    } finally {
      this.recovering = false;
    }
  }

  /**
   * İstemci: fişi ana kasada basılırken yanıtı gelen (sonuç bilinmeyen) gönderimler.
   * Ana kasaya ulaşılıyorsa yeniden sorulur (aynı işlem ilk sonucu alır); ulaşılamıyor
   * ve internet varsa bulut sorulur: işlem ana kasadan gelmişse kendi kuyruğundan
   * gitmesi `duplicate` olur. `HUB_PRINT_UNSURE_MS` geçerse belirsiz uyarısıyla bırakılır.
   */
  private async settlePrints() {
    const terminalId = this.d.terminalId();
    if (this.settling || !terminalId) return;
    this.settling = true;
    try {
      for (const e of this.d.outbox.entries()) {
        const since = e.relay?.relayState === 'relayed' ? e.relay.printPending : undefined;
        if (since === undefined || e.relayed || e.terminalId !== terminalId || (e.state !== 'queued' && e.state !== 'conflict')) continue;
        if (terminalId !== this.d.terminalId()) return;
        if (this.now() - since >= HUB_PRINT_UNSURE_MS) {
          await this.clearPrintPending(e);
          this.d.notify?.('warning', 'Mutfak fişinin ana kasada basılıp basılmadığı öğrenilemedi; sunucudan basılabilir. Mutfakta kontrol edin.');
          continue;
        }
        if (e.state === 'queued' && this.info?.role === 'client' && this.liveness.reachable(this.now()) &&
            (!e.relay?.printHub || e.relay.printHub === this.info.terminalId)) {
          await this.relayOne(e, true);
          continue;
        }
        if (this.d.cloudReachable() && this.d.opApplied) {
          const applied = await this.d.opApplied(e.opId).catch(() => null);
          if (applied) await this.clearPrintPending(e);
        }
      }
    } finally {
      this.settling = false;
    }
    this.emit();
  }

  private async clearPrintPending(e: OutboxEntry) {
    const cur = this.d.outbox.byOp(e.opId);
    if (!cur?.relay || cur.terminalId !== this.d.terminalId() || cur.seq !== e.seq ||
        cur.relay.printPending !== e.relay?.printPending || cur.relay.requestId !== e.relay?.requestId) return;
    const { printPending: _done, printHub: _hub, ...relay } = cur.relay;
    await this.d.outbox.update(cur.seq, { relay });
    this.d.kick();
  }

  /**
   * Kasa uygulaması anahtar döneminin tutmadığını bildirdi (`HUB_EPOCH`): kalıcı
   * değil. Rol yeniden alınır ve kabuğa yazılır (aynı bildirim için bir kez).
   */
  private epochCheck() {
    const shell = readShellStatus(this.store);
    if (shell?.code !== 'HUB_EPOCH' || shell.at === this.epochSeenAt) return;
    this.epochSeenAt = shell.at ?? null;
    void this.refresh();
  }

  private readChannel() {
    const link = readRelayLink(this.store);
    if (link && link.at !== this.lastLinkAt && (!link.hubTerminalId || link.hubTerminalId === this.info?.terminalId)) {
      this.lastLinkAt = link.at;
      if (link.ok) this.liveness.ok(link.at, link.latencyMs);
      else this.liveness.fail();
    }
    const state = readRelayState(this.store);
    if (state) {
      const key = `${(state as { boot?: unknown }).boot}:${(state as { version?: unknown }).version}:${(state as { from?: unknown }).from}`;
      if (key !== this.lastStateKey) {
        this.lastStateKey = key;
        this.mirror.apply(state, this.now());
      }
    }
  }

  // ------------------------------------------------------------ istemci

  // ------------------------------------------------------------ mutfak fişi

  /**
   * Ana kasa: başka cihazdan gelen mutfağa gönderimin (SEND) fişi.
   * - İstemci kendi bastıysa (`localPrinted`): basılmaz, işaret olduğu gibi buluta gider.
   * - Ana kasanın interneti varsa: basılmaz, sunucu basar.
   * - Değilse ana kasa kendi yazdırma paketiyle (§22 akışı ve yönlendirmesi)
   *   basar: yalnız kesintide eklenip henüz basılmamış kalemler; fişte asıl
   *   cihazın ve personelin adı, geçici numara yazar. Basılan yazıcılar kayda
   *   `localPrinted` olarak yazılır; basılamayanlar (paketinde olmayan yazıcı,
   *   yazıcı hatası) yazılmaz ve internet gelince sunucudan basılır. Basım
   *   bitene kadar kayıt buluta gönderilmez (`holds`).
   */
  private kitchen(e: RelayedOutboxEntry): HubKitchenJob {
    const cmd = e.cmd as TicketCommand & { localPrinted?: string[]; lineIds?: string[] };
    if (cmd.localPrinted?.length) return { report: { by: 'client', done: true, marks: [...cmd.localPrinted], missed: [] } };
    if (this.d.cloudReachable()) return { report: { by: 'server', done: true, marks: [], missed: [] } };
    const nothing: HubKitchenJob = { report: { by: 'none', done: true, marks: [], missed: [] } };
    const all = this.d.outbox.forTicket(e.ticketId);
    const stored = this.d.outbox.byOp(e.opId);
    const open = all.find((x) => x.kind === 'OPEN');
    const base = this.d.knownTicket(e.ticketId) ?? (open ? this.d.localTicket(open) : undefined);
    if (!base) return nothing;
    // Bu gönderimden önceki kayıtlarla adisyon: önceki gönderimlerin kalemleri basılmış sayılır.
    const before = all.filter((x) => x.kind === 'COMMAND' && x.opId !== e.opId && (!stored || x.seq < stored.seq));
    const view = hubView(base, before, this.d.itemName, this.d.menu?.(!!base.tableId, base.tableId), this.d.locate);
    const only = cmd.lineIds?.length ? new Set(cmd.lineIds) : null;
    // Sunucudaki kalemlerin mutfak durumu bilinmez (§22): yalnız kesintide eklenenler.
    const fresh = view.ticket.lines.filter((l) => !l.sent && isTmpLine(l.id) && (!only || only.has(l.id))).map(kitchenLine);
    const lines = unsentLines(e.ticketId, fresh, this.store, before);
    if (!lines.length) return nothing;
    const label = view.ticket.label;
    const who = [e.origin.terminalName, e.staffName].filter(Boolean).join(' · ');
    const kit = loadKit(this.store);
    if (!kit || !tillAlive(this.store, this.now())) {
      const report: HubPrintReport = { by: 'hub', done: true, marks: [], missed: [{ station: 'Mutfak', reason: 'NO_KIT' }] };
      this.notePrintIssue(label, who, report);
      return { report };
    }
    const dest = view.ticket.tableId;
    const t = (dest && dest !== base.tableId ? { ...base, tableId: dest, tableName: view.ticket.label,
      areaName: this.d.locate?.(dest)?.areaName ?? null, orderType: 'DINE_IN' } : base) as Ticket & { tempNumber?: number; ticketNote?: string | null };
    const ticket: LocalTicket = {
      id: t.id, number: t.number ?? 0, tempNumber: t.tempNumber ?? null, orderType: t.orderType ?? (t.tableId ? 'DINE_IN' : 'QUICK'),
      tableId: t.tableId ?? null, tableName: t.tableName ?? null, areaName: t.areaName ?? null, guestCount: t.guestCount ?? null,
      waiterName: t.waiterName ?? null, customerName: t.customerName ?? null, ticketNote: t.ticketNote ?? null,
      openedAt: t.openedAt ?? new Date(this.now()).toISOString(), total: view.ticket.total,
      subtotal: view.ticket.subtotal, treatTotal: view.ticket.treatTotal, serviceChargeTotal: view.ticket.serviceCharge?.amount,
      discount: view.ticket.discount, discountTotal: view.ticket.discountTotal, promoTotal: view.ticket.promoTotal,
    };
    const plan = kitchenPlan(kit, e.opId, ticket, lines, e.staffName, new Date(this.now()), { terminalName: e.origin.terminalName ?? null });
    const missed: HubPrintReport['missed'] = plan.missed.map((m) => ({ station: m.station, reason: 'NO_PRINTER' }));
    if (!plan.jobs.length) {
      const report: HubPrintReport = { by: missed.length ? 'hub' : 'none', done: true, marks: [], missed };
      this.notePrintIssue(label, who, report);
      return { report };
    }
    const stationName = new Map(kit.stations.map((s) => [s.id, s.name]));
    const print = this.d.printTill ?? ((jobs: TillJob[]) => printOnTill(jobs, { store: this.store, now: this.now }));
    this.printing.add(e.opId);
    const intent: HubPrintIntent = {
      state: 'printing',
      marks: printedMarks(plan.jobs, Object.fromEntries(plan.jobs.map((j) => [j.id, { ok: true }]))),
      routes: plan.routes,
      lines: lines.map((l) => ({ id: l.id, quantity: l.quantity })),
      label,
      at: this.now(),
    };
    const done = (async (): Promise<HubPrintReport> => {
      // Niyet basımdan ÖNCE kalıcı yazılır: basarken kapanırsa açılışta yeniden basılmaz.
      const pre = this.d.outbox.byOp(e.opId);
      if (pre) await this.d.outbox.update(pre.seq, { hubPrint: intent });
      let results: Record<string, TillResult> = {};
      try {
        results = await print(plan.jobs);
      } catch {
        results = {};
      }
      // Yanıt yoksa fiş çıkmış olabilir. Yalnız kesin teslim edilemeyen işi sunucuya bırak.
      const guarded = { ...results };
      const unknown = plan.jobs.filter(j => uncertainPrint(results[j.id]));
      for (const j of unknown) guarded[j.id] = { ok: true, at: this.now() };
      const marks = printedMarks(plan.jobs, guarded);
      if (marks.length) markSent(e.ticketId, lines, this.store);
      const failed = [...new Set(plan.jobs.filter((j) => !guarded[j.id]?.ok).map((j) => {
        const sid = kit.printers.find((p) => p.id === j.printer.id)?.stationId;
        return (sid && stationName.get(sid)) || j.printer.name;
      }))].map((station) => ({ station, reason: 'FAILED' as const }));
      const cur = this.d.outbox.byOp(e.opId);
      if (cur) {
        await this.d.outbox.update(cur.seq, {
          ...(cur.cmd && marks.length ? { cmd: { ...cur.cmd, localPrinted: marks } as TicketCommand } : {}),
          hubPrint: { ...intent, state: unknown.length ? 'unsure' : 'done', marks },
        });
      }
      const report: HubPrintReport = { by: 'hub', done: true, ...(unknown.length ? { unsure: true, kitchenCheck: true } : {}), marks, missed: [...missed, ...failed] };
      this.notePrintIssue(label, who, report);
      return report;
    })().finally(() => {
      this.printing.delete(e.opId);
      this.dirty = true;
      this.emit();
      this.d.kick();
    });
    return { report: { by: 'hub', done: false, marks: [], missed }, done };
  }

  /**
   * §24 ana kasa: ikinci kasanın ödemesi için fiş sonucu geldi.
   * - Mutfak işareti yalnız onu basan yazıcıya aittir. Hesap fişi diğer istasyonları kapsamaz.
   * - Boş liste: cihaz basamadı. Ana kasanın interneti varsa sunucu basar; yoksa
   *   ana kasa kapanış fişini mutfak fişi yoluyla basar (niyet basımdan önce
   *   kalıcı, yarıda kalırsa yeniden basılmaz). Çekmece açılmaz: para ödemeyi
   *   alan cihazdadır. Basamazsa görünür uyarı; fişi internet gelince sunucu basar.
   * Bekleme bitmişse (ya da kayıt gitmişse) bir şey yapılmaz.
   */
  private async payMarks(opId: string, marks: string[]): Promise<HubKitchenJob | null> {
    const job = await this.payMarksJob(opId, marks);
    // Son durum ilk sonuç kaydına yazılır: cihaz yeniden sorunca (`printPending`) işareti alır.
    const keep = async (report: HubPrintReport) => {
      const rec = await this.d.relayLog.get(opId).catch(() => undefined);
      if (rec && rec.response.result !== 'rejected') await this.d.relayLog.put({ ...rec, response: { ...rec.response, print: report } });
    };
    if (job?.report.done) await keep(job.report);
    if (job?.done) void job.done.then(keep, () => undefined);
    return job;
  }

  private async payMarksJob(opId: string, marks: string[]): Promise<HubKitchenJob | null> {
    const e = this.d.outbox.byOp(opId);
    if (!e?.relayed || !e.awaitMarks || !e.cmd || e.cmd.type !== 'PAY') return null;
    const cmd = e.cmd as TicketCommand & { amount?: number; tip?: number; tendered?: number; paymentMethodId?: string; localPrinted?: string[] };
    const reported = marks.filter(m => m.includes(':KITCHEN:'));
    const clientKitchen = new Set(reported.map(m => m.split(':')[0]));
    const release = async (report: HubPrintReport, label?: string, who?: string): Promise<HubKitchenJob> => {
      const cur = this.d.outbox.byOp(opId);
      if (cur) await this.d.outbox.update(cur.seq, {
        ...(marks.length ? { cmd: { ...cmd, localPrinted: [...marks] } as TicketCommand } : {}),
        awaitMarks: undefined,
      });
      if (marks.length) report = { ...report, marks: [...marks], by: report.by === 'none' ? 'client' : report.by };
      if (label !== undefined) this.notePrintIssue(label, who ?? '', report, 'Fiş');
      this.d.kick();
      return { report };
    };
    // Kasa farkını satış gibi gösteren bir fiş veya ikinci çekmece açılışı üretme.
    if (e.hubExcess) return release({ by: 'none', done: true, marks: [], missed: [] });
    if (this.d.cloudReachable()) return release({ by: 'server', done: true, marks: [], missed: [] });
    const all = this.d.outbox.forTicket(e.ticketId);
    const open = all.find((x) => x.kind === 'OPEN');
    const base = this.d.knownTicket(e.ticketId) ?? (open ? this.d.localTicket(open) : undefined);
    const who = [e.origin?.terminalName, e.staffName].filter(Boolean).join(' · ');
    if (!base) return release({ by: 'none', done: true, marks: [], missed: [] });
    const before = all.filter((x) => x.kind === 'COMMAND' && x.seq < e.seq);
    const view = hubView(base, before, this.d.itemName, this.d.menu?.(!!base.tableId, base.tableId), this.d.locate);
    // Fiyatı bilemeyen ana kasa tahminî fiş basmasın. Bulut eşitlemesinde kesin tutar kullanılacak.
    if (view.ticket.priceIncomplete) return release({ by: 'none', done: true, marks: [], missed: [] });
    const label = view.ticket.label;
    const kit = loadKit(this.store);
    if (!kit || !tillAlive(this.store, this.now())) return release({ by: 'hub', done: true, marks: [], missed: [{ station: 'Fiş', reason: 'NO_KIT' }] }, label, who);
    const amount = cmd.amount ?? 0;
    const remaining = Math.max(0, view.ticket.total - (view.ticket.paid ?? 0));
    const closes = amount >= remaining;
    const dest = view.ticket.tableId;
    const t = (dest && dest !== base.tableId ? { ...base, tableId: dest, tableName: view.ticket.label,
      areaName: this.d.locate?.(dest)?.areaName ?? null, orderType: 'DINE_IN' } : base) as Ticket & { tempNumber?: number; ticketNote?: string | null };
    const prior = unapplied(t, before).flatMap(entry => {
      const p = ticketCommand(entry);
      if (p?.type !== 'PAY' || !p.amount) return [];
      const method = kit.methods.find(x => x.id === p.paymentMethodId);
      return [{ name: method?.name ?? 'Ödeme', paymentCurrency: entry.paymentCurrency, amount: p.amount, tip: p.tip, tendered: p.tendered,
        change: receiptChange(p.tendered, p.amount, p.tip) }];
    });
    const ticket: LocalTicket = {
      currency: t.currency,
      paidTotal: view.ticket.paid, tipTotal: tipSeen(view.ticket, new Set()),
      localReceiptDeferred: !!view.ticket.paid && view.ticket.paidConfirmed !== true,
      payments: [...(t.payments ?? []), ...prior],
      id: t.id, number: t.number ?? 0, tempNumber: t.tempNumber ?? null, orderType: t.orderType ?? (t.tableId ? 'DINE_IN' : 'QUICK'),
      tableId: t.tableId ?? null, tableName: t.tableName ?? null, areaName: t.areaName ?? null, guestCount: t.guestCount ?? null,
      waiterName: t.waiterName ?? null, customerName: t.customerName ?? null, ticketNote: t.ticketNote ?? null, boardingPass: t.boardingPass ?? null,
      openedAt: t.openedAt ?? new Date(this.now()).toISOString(), total: view.ticket.total,
      subtotal: view.ticket.subtotal, treatTotal: view.ticket.treatTotal, serviceChargeTotal: view.ticket.serviceCharge?.amount,
      discount: view.ticket.discount, discountTotal: view.ticket.discountTotal, promoTotal: view.ticket.promoTotal,
    };
    const lines: LocalLine[] = view.ticket.lines.map((l) => ({
      id: l.id, menuItemId: l.menuItemId ?? null, name: l.name, quantity: l.quantity, unitPrice: l.unitPrice ?? (l.quantity ? Math.round((l.total ?? 0) / l.quantity) : 0),
      treat: !!l.treat, discount: l.treat ? 0 : Math.max(0, (l.total ?? 0) - (l.net ?? l.total ?? 0)),
      total: l.total ?? 0, taxRateBp: l.taxRateBp ?? 0, note: l.note, children: hubOptions(l),
    }));
    const m = kit.methods.find((x) => x.id === cmd.paymentMethodId);
    const change = receiptChange(cmd.tendered, amount, cmd.tip);
    // İstemcinin ödemenin yanında basmadığı mutfak fişini ayır. Önceki PAY ve
    // SEND kayıtları hubView içinde, yazıcıdaki adetler unsentLines içinde düşülür.
    const when = new Date(this.now());
    const kitchen = (rows: HubLine[]) => {
      const fresh = unsentLines(e.ticketId, rows.map(kitchenLine), this.store, before);
      const plan = kitchenPlan(kit, opId, ticket, fresh, e.staffName, when, { terminalName: e.origin?.terminalName ?? null });
      // Aynı yazıcının parçalı fişlerini birlikte karşılaştır. Miktarlar
      // tutmazsa kasalar birbirinin yerine yeni bir baskı başlatmasın.
      const covered = plan.jobs.filter(j => clientKitchen.has(j.printer.id));
      const expected = printedMarks(covered, Object.fromEntries(covered.map(j => [j.id, { ok: true }])));
      const mismatch = expected.some(mark => {
        const prefix = mark.split(':')[0] + ':KITCHEN:';
        return reported.some(m => m.startsWith(prefix) && m !== mark);
      });
      return {
        fresh, mismatch,
        jobs: plan.jobs.filter(j => !clientKitchen.has(j.printer.id)),
        missed: plan.missed.filter(m => !clientKitchen.has(m.printerId)),
      };
    };
    const plan = kitchen(view.ticket.lines.filter(l => l.sent === false || (l.sent == null && isTmpLine(l.id))));
    const old = kitchen(view.ticket.lines.filter(l => l.sent == null && !isTmpLine(l.id)));
    const mismatch = plan.mismatch || old.mismatch;
    const check = mismatch ? { kitchenCheck: true, kitchenQuantityMismatch: true }
      : old.jobs.length || old.missed.length ? { kitchenCheck: true, kitchenHistoryUnknown: true } : {};
    const missed: HubPrintReport['missed'] = plan.missed.map(m => ({ station: m.station, reason: 'NO_PRINTER' }));
    // Çekmeceyi yalnız parayı alan cihaz açar. İstemcinin kendi fişini tekrarlama.
    const hasReceipt = marks.some(mark => mark.endsWith(':RECEIPT'));
    const bill = hasReceipt ? null : receiptPlan(kit, opId, ticket, lines, [{
      name: m?.name ?? 'Nakit', amount, tip: cmd.tip, paymentCurrency: e.paymentCurrency, tendered: cmd.tendered ?? null, change, printReceipt: m?.printReceipt ?? true, openDrawer: false,
    }], e.staffName, closes, when);
    if (bill?.deferred) missed.push({ station: 'Kapanış fişi', reason: 'FAILED' });
    const jobs = [...plan.jobs, ...(bill?.jobs ?? [])];
    if (!jobs.length) return release({
      by: missed.length || check.kitchenCheck ? 'hub' : 'none', done: true, marks: [], missed, ...check,
    }, label, who);
    const planned = paymentPrintState(jobs, {});
    const kitchenMarks = printedMarks(plan.jobs, Object.fromEntries(plan.jobs.map(j => [j.id, { ok: true }])));
    const intent: HubPrintIntent = {
      state: 'printing', marks: [...new Set([...marks, ...planned.marks, ...kitchenMarks])],
      lines: plan.jobs.length ? plan.fresh.map(l => ({ id: l.id, quantity: l.quantity })) : [],
      label: `${label} fişi`, at: this.now(),
    };
    // Birleşik işaretler aktarım sınırını aşacaksa istemcinin bastıklarını
    // koru. İşaretlenemeyecek ek baskıları başlatma, istasyonları bildir.
    if (intent.marks.length > MAX_PRINT_MARKS) {
      const printers = new Set(jobs.map(j => j.printer.name));
      return release({
        by: 'hub', done: true, marks: [], missed: [...missed, ...Array.from(printers, station => ({ station, reason: 'FAILED' as const }))],
        ...check,
      }, label, who);
    }
    const print = this.d.printTill ?? ((j: TillJob[]) => printOnTill(j, { store: this.store, now: this.now }));
    this.printing.add(opId);
    // Niyet basımdan ÖNCE kalıcı: basarken kapanırsa yeniden basılmaz (`recoverPrints`).
    try {
      await this.d.outbox.update(e.seq, { hubPrint: intent, pendingPaymentPrint: planned.pending, awaitMarks: undefined });
    } catch (error) {
      this.printing.delete(opId);
      throw error;
    }
    const done = (async (): Promise<HubPrintReport> => {
      let results: Record<string, TillResult> = {};
      try {
        results = await print(jobs);
      } catch {
        results = {};
      }
      // Gerçek sonucu geç yanıt için sakla. Yeniden basmayı önleyen
      // işaretlerde ise fiş ve mutfak işlerinin ikisini de koru.
      const uncertain = jobs.filter(j => uncertainPrint(results[j.id]));
      const kitchenPending = uncertain.some(j => j.kind === 'KITCHEN');
      const billPending = uncertain.some(j => j.kind === 'RECEIPT');
      const { pending } = paymentPrintState(jobs, results);
      const guarded = { ...results };
      for (const j of uncertain) guarded[j.id] = { ok: true, at: this.now() };
      const combined = [...marks, ...printedMarks(jobs, guarded)];
      if (plan.jobs.some(j => guarded[j.id]?.ok)) markSent(e.ticketId, plan.fresh, this.store);
      const cur = this.d.outbox.byOp(opId);
      if (cur?.cmd) await this.d.outbox.update(cur.seq, {
        ...(combined.length ? { cmd: { ...cur.cmd, localPrinted: combined } as TicketCommand } : {}),
        pendingPaymentPrint: pending.length ? pending : undefined,
        hubPrint: { ...intent, state: uncertain.length ? 'unsure' : 'done', marks: combined },
      });
      const failed = jobs.filter(j => !results[j.id]?.ok && !uncertainPrint(results[j.id]))
        .map(j => ({ station: (j.kind === 'KITCHEN' ? 'Mutfak · ' : '') + j.printer.name, reason: 'FAILED' as const }));
      const report: HubPrintReport = {
        by: 'hub', done: true, marks: combined, missed: [...missed, ...failed],
        ...(billPending ? { unsure: true } : {}),
        ...check, ...(kitchenPending ? { kitchenCheck: true, kitchenHistoryUnknown: false } : {}),
      };
      if (billPending) {
        const text = label + ': Ödeme fişi sonucu belirsiz. Otomatik tekrarlanmaz. Tekrar göndermeden önce kontrol edin.';
        this.printIssue = { at: this.now(), text };
        this.d.notify?.('warning', text);
      }
      this.notePrintIssue(label, who, report, 'Fiş');
      return report;
    })().finally(() => {
      this.printing.delete(opId);
      this.dirty = true;
      this.emit();
      this.d.kick();
    });
    return { report: { by: 'hub', done: false, marks: [], missed: [] }, done };
  }

  private notePrintIssue(label: string, who: string, r: HubPrintReport, what = 'Mutfak fişi') {
    if (!r.missed.length && !r.kitchenCheck) return;
    const text = `${label}${who ? ` (${who})` : ''}: ${missedText(r)}`;
    const message = `${what} · ${text}`;
    this.printIssue = { at: this.now(), text: message };
    this.d.notify?.('warning', message);
    this.emit();
  }

  /** Eşitleyici bu kaydı şimdilik göndermesin mi (ana kasa yolunda ya da ana kasaya iletildi). */
  /** §24: fiş sonucu süresinde gelmeyen ödemeler (uyarı bir kez). */
  private unsureMarks = new Set<string>();

  holds(e: OutboxEntry): boolean {
    // Ana kasa: fişi basılan aktarılmış gönderim, işareti yazılana kadar bekler
    // (yarıda kalan basım açılışta `recoverPrints` ile kapanır).
    if (this.printing.has(e.opId) || e.hubPrint?.state === 'printing') return true;
    // §24: ödemenin fiş sonucu bekleniyor (en çok `payMarkWaitMs`; sonra fişi sunucu basar).
    if (e.relayed && e.awaitMarks) {
      if (this.now() - e.awaitMarks < HUB_LIMITS.payMarkWaitMs) return true;
      // Süre doldu: kayıt buluta gider (para kaybolmaz); fişin durumu bilinmiyor, kasiyer uyarılır.
      if (!this.unsureMarks.has(e.opId)) {
        this.unsureMarks.add(e.opId);
        const who = [e.origin?.terminalName, e.staffName].filter(Boolean).join(' · ');
        this.d.notify?.('warning', `Fiş belirsiz${who ? ` (${who})` : ''}: ödemenin fişi basıldı mı bilinmiyor; internet gelince sunucu fişi yeniden basabilir, kontrol edin.`);
        void this.d.outbox.update(e.seq, { awaitMarks: undefined }).catch(() => undefined);
      }
    }
    // İstemci: ana kasadaki fişin sonucu bilinmiyor; kesinleşene kadar kendi kuyruğundan gitmez.
    if (e.relay?.relayState === 'relayed' && e.relay.printPending !== undefined) return true;
    if (this.info?.role !== 'client') return false;
    if (e.relay?.relayState === 'relayed') return this.routeNow !== 'cloud';
    return this.routeNow === 'hub' && relayable(e);
  }

  /** Ana kasa yolunda: aktarılabilir kayıtları sırayla iletir (adisyon başına sıra korunur). */
  async pump(): Promise<void> {
    if (this.info?.role !== 'client') return;
    if (this.pumping) return this.pumping;
    this.pumping = this.flushQueue();
    try {
      await this.pumping;
    } finally {
      this.pumping = null;
    }
  }

  private readonly approvalWarnings = new WeakSet<OutboxEntry>();

  private async flushQueue(): Promise<void> {
    const { signal } = this.relaySession;
    const stopped = new Set<string>();
    for (const e of this.d.outbox.entries()) {
      if (signal.aborted || this.routeNow !== 'hub') break;
      if (stopped.has(e.ticketId)) continue;
      if (e.relay?.relayState === 'relayed') continue;
      if (e.hubPrint?.state === 'printing' || this.printing.has(e.opId) || e.state !== 'queued' || !relayable(e)) {
        stopped.add(e.ticketId);
        continue;
      }
      // Eski ana kasaya geçildiyse bu adisyonu buluta bırak. Diğer masalar devam eder.
      if ((e.cmd?.type === 'MOVE_TABLE' && this.mirror.hub?.moveTable !== true) ||
          (isMoneyCommand(e.cmd) && this.mirror.hub?.moneyOps !== true) ||
          (e.cmd?.type === 'SET_WAITER' && this.mirror.hub?.setWaiter !== true) ||
          (this.lacksOrderTypes && e.cmd?.type === 'SET_INFO' && e.cmd.typeName !== undefined) ||
          (this.lacksCustomItems && e.cmd?.type === 'ADD_ITEM' && e.cmd.customItem)) {
        stopped.add(e.ticketId);
        continue;
      }
      const ok = await this.relayOne(e);
      if (!ok) stopped.add(e.ticketId);
    }
  }

  /** Yeni payı ayırmadan önce bu adisyonun önceki ödemesinin ana kasaya ulaşmasını bekle. */
  private async previousPaymentSent(ticketId: string, timeoutMs: number): Promise<boolean> {
    const waiting = () => this.d.outbox.forTicket(ticketId).some(e =>
      e.cmd?.type === 'PAY' && relayable(e) && e.relay?.relayState !== 'relayed');
    if (!waiting()) return true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = async () => {
      // Sürmekte olan tur ödemeden önce başlamış olabilir. Bitince kuyruğu tekrar oku.
      if (this.pumping) await this.pumping;
      if (waiting()) await this.pump();
      return this.routeNow === 'hub' && !waiting();
    };
    try {
      return await Promise.race([
        flush().catch(() => false),
        new Promise<false>(resolve => { timer = setTimeout(() => resolve(false), timeoutMs); }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** `reask`: iletilmiş kayıt yeniden sorulur (ana kasa aynı işleme ilk sonucunu, son fiş durumuyla verir). */
  private async relayOne(e: OutboxEntry, reask = false): Promise<boolean> {
    // Gönderilen karar ve diske yazılan karar aynı olmalı.
    const printHub = this.info?.terminalId;
    const printPatch = resolvePaymentPrint(e, this.store);
    const entry = toHubEntry({ ...e, ...printPatch });
    if (entry.open) entry.open = signedOpen(entry.open);
    const name = this.d.terminalName?.()?.trim();
    if (name) entry.origin.terminalName = name.slice(0, 80);
    const previous = reask && e.relay ? { ...e.relay, relayState: 'sending' as const, requestId: this.d.newId(), maybeRelayed: true } : e.relay;
    const { signal } = this.relaySession;
    const out = blockedApproval(e) ?? await relayEntry(entry, previous, {
      signal,
      transport: this.transport,
      liveness: this.liveness,
      app: this.d.app,
      now: this.now,
      sleep: this.d.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
      newRequestId: this.d.newId,
      persist: async (opId, mark) => {
        const cur = this.d.outbox.byOp(opId);
        const pending = cur?.relay?.printPending;
        if (cur) await this.d.outbox.update(cur.seq, {
          ...(cur.pendingPaymentPrint ? printPatch : {}),
          relay: { ...(mark as OutboxRelay), ...(pending !== undefined ? { printPending: pending, printHub: cur.relay?.printHub } : {}) },
        });
      },
      keepGoing: () => (reask ? this.liveness.reachable(this.now()) : this.routeNow === 'hub') && this.d.outbox.byOp(e.opId)?.state === 'queued',
    });
    if (signal.aborted) return false;
    this.emit();
    if (out.kind === 'relayed') {
      const cur = this.d.outbox.byOp(e.opId);
      // Ana kasanın verdiği geçici numara (imzaya girmez).
      if (cur?.open && out.response.tempNumber) await this.d.outbox.update(cur.seq, { open: { ...cur.open, tempNumber: out.response.tempNumber } });
      // Parayı alan kasa da tutarın doğrulanamadığını görür (yeniden sorulan kayıtta bir daha değil).
      if (!reask && out.response.paymentUnverified && cur?.cmd?.type === 'PAY') {
        this.d.unverifiedPayment?.(cur, out.response.paymentUnverified.otherTill === true);
      }
      const print = out.response.print;
      if (print && (cur?.cmd?.type === 'SEND' || cur?.cmd?.type === 'PAY')) {
        // Ana kasanın bastığı fişin işareti bu kayda da yazılır (zarf alanı): kayıt
        // internet gelince buradan giderse sunucu aynı fişi yeniden basmaz.
        const own = (cur.cmd as { localPrinted?: string[] }).localPrinted;
        if (print.by === 'hub' && print.marks.length && (!own?.length || cur.cmd.type === 'PAY')) {
          await this.d.outbox.update(cur.seq, { cmd: { ...cur.cmd, localPrinted: [...print.marks] } as TicketCommand });
        }
        // Basım sürüyor: sonuç kesinleşene kadar kayıt kendi kuyruğundan işaretsiz gitmez.
        const pending = print.by === 'hub' && !print.done;
        const after = this.d.outbox.byOp(e.opId);
        if (after?.relay && pending !== (after.relay.printPending !== undefined)) {
          const { printPending: _old, printHub: _hub, ...relay } = after.relay;
          await this.d.outbox.update(after.seq, { relay: pending ? { ...relay, printPending: this.now(), printHub } : relay });
          if (!pending) this.d.kick();
        }
        const note = describeHubPrint(print, cur?.cmd?.type === 'PAY');
        if (note && !(reask && pending)) this.d.notify?.(note.severity, note.text);
      }
      return true;
    }
    if (out.kind === 'blocked') {
      // Onay içeren eski kaydı tekrar diske yazma.
      if (!this.approvalWarnings.has(e)) {
        this.approvalWarnings.add(e);
        this.d.notify?.('warning', out.error.message);
      }
      return false;
    }
    if (out.kind === 'rejected') {
      const cur = this.d.outbox.byOp(e.opId);
      if (cur) await this.d.reject(cur.seq, hubRejectionToOpError(out.response));
      return false;
    }
    if (out.kind === 'incompatible') {
      this.routeNow = this.d.cloudReachable() ? 'cloud' : 'local';
      this.d.kick();
    }
    return false;
  }

  /** Yerel açılış ve taşıma da gelen isteklerle aynı sıradadır. */
  async localTable<T>(draft: NewOutboxEntry, multiTicket: boolean, commit: () => Promise<T>): Promise<T> {
    const server = this.server;
    if (!server || this.role !== 'hub') throw new ApiError(409, 'Ana kasa hazır değil.');
    const result = await server.localTable(toHubEntry(draft), multiTicket, async () => {
      if (server !== this.server || draft.terminalId !== this.d.terminalId()) {
        throw new ApiError(409, 'Ana kasa değişti. Masa seçimini yenileyin.');
      }
      return commit();
    });
    if (!result.ok) throw new ApiError(409, result.message, draft.kind === 'OPEN' ? 'TABLE_OCCUPIED' : 'MOVE_REFUSED');
    this.dirty = true;
    return result.value;
  }

  /** Ana kasanın kendi indirimi, ikramı, iptali ve zayisi: öbür kasaların işlemleriyle aynı sırada. */
  async localMoney<T>(draft: NewOutboxEntry, commit: () => Promise<T>): Promise<T> {
    const server = this.server;
    if (!server || this.role !== 'hub') throw new ApiError(409, 'Ana kasa hazır değil.');
    const result = await server.localMoney(toHubEntry(draft), async () => {
      if (server !== this.server || draft.terminalId !== this.d.terminalId()) throw new ApiError(409, 'Ana kasa değişti. İşlemi yeniden açın.');
      return commit();
    });
    if (!result.ok) throw new ApiError(409, result.message, 'MONEY_REFUSED');
    this.dirty = true;
    return result.value;
  }

  /** Ana kasanın kendi ödemesi cihazlar arası ayırmayı atlayamaz. */
  async localPayment<T>(draft: NewOutboxEntry, print: () => Promise<void>, commit: (remaining?: number) => Promise<T>) {
    const server = this.server;
    if (!server || this.info?.role !== 'hub') return null;
    const entry = toHubEntry(draft);
    entry.origin.terminalName = this.info.name ?? 'Ana kasa';
    this.paying.add(draft.opId);
    try {
      return await server.localPayment(entry, print, async (remaining) => {
        if (server !== this.server) return null;
        return commit(remaining);
      });
    } finally {
      this.paying.delete(draft.opId);
    }
  }

  /** Ana kasada birlikte tahsil edilen ikinci adisyonu ayırır. */
  async holdPayment(draft: NewOutboxEntry) {
    const server = this.server;
    if (!server || this.info?.role !== 'hub') return null;
    const entry = toHubEntry(draft);
    entry.origin.terminalName = this.info.name ?? 'Ana kasa';
    this.paying.add(draft.opId);
    const held = await server.holdPayment(entry).catch(() => null);
    if (!held) {
      this.paying.delete(draft.opId);
      return null;
    }
    return {
      check: () => server === this.server && held.check(),
      release: () => { held.release(); this.paying.delete(draft.opId); },
    };
  }

  // İlk kanal okumasına bir tarama süresi tanı. Ulaşılamayan ana kasa,
  // bilinen bekleyen işlem yoksa çevrimiçi kart satışını kilitlememeli.
  get directCard() {
    const now = this.now();
    return this.role === 'client' && this.route === 'cloud' && !this.needsPaymentCheck &&
      now >= this.firstProbeUntil && !this.liveness.reachable(now);
  }

  /** Son yayının bağlantı durumu eski olabilir. Hesabın bekleyen işlemi ancak
   * sunucu aynı işlem kimliğini doğruladığında veya yeni yayınla kalkar. */
  unsettledTicket(ticket: Pick<Ticket, 'id' | 'appliedOps'>) {
    const status = this.mirror.hub;
    const applied = new Set(ticket.appliedOps?.map(id => id.toLowerCase()));
    const missing = (id: string) => !applied.has(id.toLowerCase());
    if (Object.keys(this.mirror.get(ticket.id)?.paidOps ?? {}).some(missing)) return true;
    // Eski ana kasa işlem listesini göndermezse bekleyen tutarı yok sayma.
    if (!Array.isArray(status?.unsettled)) return !!(status?.pending || status?.conflicts);
    return status.unsettled.some(op => !op || typeof op.ticketId !== 'string' || typeof op.opId !== 'string' ||
      (op.ticketId === ticket.id && missing(op.opId)));
  }

  get onlineHoldReady() {
    return this.onlineNoticeReady && !!this.mirror.hub?.onlineHold;
  }

  get onlineNoticeReady() {
    return this.route === 'cloud' && !!this.mirror.hub?.onlineNotice && this.liveness.reachable(this.now());
  }

  /**
   * §24 istemci, 1. aşama: kasiyer parayı almadan ÖNCE ana kasadan kısa süreli
   * ödeme ayırması istenir (ayrı kimlikle; ana kasada ödeme oluşmaz, kuyruğa yazılmaz).
   * - `accepted`: kalan tutuyor, ayırma tutuldu (`payReserveMs`; kesin kayıt gelmezse düşer).
   * - `rejected`: adisyon kapanmış / kalan değişmiş / başka kasada ödeme alınıyor; para alınmaz.
   * - `unreachable`: yanıt yok; ödeme cihaz kuyruğunda bekler.
   * 2. aşama kesin kayıttır: para alındıktan sonra kuyruktaki kayıt fiş işaretiyle
   * (`localPrinted`) ana kasaya gönderilir (`sendPay`).
   */
  async payCheck(e: NewOutboxEntry, timeoutMs: number = HUB_LIMITS.payCheckMs, cloudPhase?: CloudPhase): Promise<
    | { kind: 'accepted'; response: CommandResponse }
    | { kind: 'rejected'; response: CommandResponse }
    | { kind: 'unreachable' }
    | { kind: 'waiting' }
  > {
    // Bulut yolunda normal satış ve nakit komutu iletilmez.
    const connected = () => cloudPhase === 'onlineHold' ? this.onlineHoldReady :
      this.route === 'hub' || ((cloudPhase === 'notice' || cloudPhase === 'result') && this.onlineNoticeReady) ||
      ((cloudPhase === 'check' || cloudPhase === 'charged') && this.onlineHoldReady);
    if (!connected() || !e.cmd || !relayablePay(e.cmd as unknown as Record<string, unknown>)) return { kind: 'unreachable' };
    const { signal } = this.relaySession;
    if (signal.aborted || !await this.previousPaymentSent(e.ticketId, timeoutMs)) return { kind: 'waiting' };
    const entry = toHubEntry({ ...e, opId: cloudPhase ? e.opId : this.d.newId(), cmd: { ...e.cmd, reserve: true, ...(cloudPhase ? { cloudPhase } : {}) } as unknown as TicketCommand });
    const name = this.d.terminalName?.()?.trim();
    if (name) entry.origin.terminalName = name.slice(0, 80);
    const deadline = this.now() + timeoutMs;
    const out = await relayEntry(entry, undefined, {
      signal,
      transport: this.transport,
      liveness: this.liveness,
      app: this.d.app,
      now: this.now,
      sleep: (ms) => (this.d.sleep ?? ((x: number) => new Promise<void>((r) => setTimeout(r, x))))(Math.max(0, Math.min(ms, deadline - this.now()))),
      newRequestId: this.d.newId,
      persist: async () => {},
      keepGoing: () => connected() && this.now() < deadline,
      timeoutMs: Math.max(200, timeoutMs),
      retryMs: [250, 500],
    }).catch(() => null);
    if (signal.aborted) return { kind: 'waiting' };
    this.emit();
    if (out?.kind === 'relayed') return { kind: 'accepted', response: out.response };
    if (out?.kind === 'rejected') return { kind: 'rejected', response: out.response };
    return { kind: 'unreachable' };
  }

  /**
   * §24 istemci, 2. aşama: para alındı, kayıt kuyrukta (fiş işaretiyle). Kesin kayıt
   * hemen ana kasaya gönderilir; ulaşmazsa kuyruk yeniden dener (aynı `opId`, tek sayılır).
   */
  async sendPay(opId: string): Promise<void> {
    const e = this.d.outbox.byOp(opId);
    if (!e?.cmd || e.cmd.type !== 'PAY' || e.state !== 'queued' || e.relay?.relayState === 'relayed' || this.routeNow !== 'hub') return;
    // afterAdd aynı anda sırayı çalıştırabilir. Ödemeyi ikinci bir yoldan göndermeyin.
    if (this.pumping) await this.pumping.catch(() => undefined);
    const latest = this.d.outbox.byOp(opId);
    if (latest?.state === 'queued' && latest.relay?.relayState !== 'relayed') await this.pump().catch(() => undefined);
  }

  /**
   * §24 istemci: kabul edilen ödemenin fiş sonucu ana kasaya bildirilir (aynı
   * `opId`, `localPrinted` ile). Boş liste: bu cihaz basamadı, ana kasa bassın.
   * Arka planda; ulaşılamazsa ana kasa bir süre bekler, sonra fişi sunucu basar.
   */
  async sendPayMarks(opId: string): Promise<void> {
    const e = this.d.outbox.byOp(opId);
    if (!e?.cmd || e.cmd.type !== 'PAY' || e.relay?.relayState !== 'relayed') return;
    const cmd = e.cmd as TicketCommand & { localPrinted?: string[] };
    const entry = toHubEntry({ ...e, cmd: { ...cmd, localPrinted: cmd.localPrinted ?? [] } as TicketCommand });
    const name = this.d.terminalName?.()?.trim();
    if (name) entry.origin.terminalName = name.slice(0, 80);
    const printHub = this.info?.terminalId;
    const deadline = this.now() + HUB_LIMITS.payMarkWaitMs / 2;
    const out = await relayEntry(entry, { ...e.relay, relayState: 'sending', requestId: this.d.newId(), maybeRelayed: true }, {
      signal: this.relaySession.signal,
      transport: this.transport,
      liveness: this.liveness,
      app: this.d.app,
      now: this.now,
      sleep: this.d.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
      newRequestId: this.d.newId,
      persist: async () => {},
      keepGoing: () => this.now() < deadline && this.liveness.reachable(this.now()),
    }).catch(() => null);
    const print = out?.kind === 'relayed' ? out.response.print : undefined;
    if (print?.by === 'hub') {
      const cur = this.d.outbox.byOp(opId);
      // Ana kasanın bastığı fişin işareti bu kayda da yazılır: kayıt kendi kuyruğundan giderse sunucu yeniden basmaz.
      if (cur?.cmd && print.marks.length) await this.d.outbox.update(cur.seq, { cmd: { ...cur.cmd, localPrinted: [...print.marks] } as TicketCommand });
      if (!print.done) {
        // Basım sürüyor: sonuç gelene kadar kayıt kendi kuyruğundan işaretsiz gitmez (çift fiş olmasın).
        const after = this.d.outbox.byOp(opId);
        if (after?.relay) await this.d.outbox.update(after.seq, { relay: { ...after.relay, printPending: after.relay.printPending ?? this.now(), printHub: after.relay.printHub ?? printHub } });
        this.d.notify?.('info', 'Fiş ana kasada basılıyor.');
      }
      else {
        const note = describeHubPrint(print, true);
        if (note) this.d.notify?.(note.severity, note.text);
      }
    }
  }

  /** İstemci: ana kasa yayınındaki adisyonlar (kendi kuyruğundaki açılışlar hariç). */
  hubTickets(): HubLocalTicket[] {
    if (this.info?.role !== 'client') return [];
    const own = this.d.outbox.entries();
    const ownOps = new Set(own.map((e) => e.opId));
    const ownOpens = new Set(own.filter((e) => e.kind === 'OPEN').map((e) => e.ticketId));
    return this.mirror.list().filter((h) => !ownOpens.has(h.id) && !this.d.knownTicket(h.id)).map((h) => fromHubTicket(h, ownOps));
  }

  hubTicket(id: string): HubLocalTicket | null {
    return this.hubTickets().find((t) => t.id === id) ?? null;
  }

  /** Taşıma onaylanıp yayın gelmeden hedef masanın fiyatıyla satış veya tahsilat başlatma. */
  movePending(ticketId: string): boolean {
    return this.d.outbox.forTicket(ticketId).some(e => e.cmd?.type === 'MOVE_TABLE' && !e.relayed &&
      (this.role === 'client' || !!e.relay) && this.relayStatus(e) !== 'settled');
  }

  /** Kaydın ana kasa durumu (ekranda "Ana kasada" rozeti). */
  relayStatus(e: Pick<OutboxEntry, 'relay'>): 'sending' | 'relayed' | 'settled' | null {
    if (!e.relay) return null;
    if (e.relay.relayState !== 'relayed') return 'sending';
    return this.mirror.settled(e.relay) ? 'settled' : 'relayed';
  }
}

/**
 * Ana kasa üzerinden gidebilir mi (açılış, kuyruğa yazılabilir komutlar,
 * mutfağa gönderim ve kesintide tutarla alınan nakit ödeme, §24). Kendi yazıcısından basılmış gönderim de
 * (`localPrinted`) gider: ana kasa onu basmaz, işaretiyle taşır.
 */
export function relayable(e: Pick<OutboxEntry, 'kind' | 'cmd' | 'relayed' | 'noRelay'>): boolean {
  if (e.relayed || e.noRelay) return false;
  if (e.kind === 'OPEN') return true;
  if (e.cmd?.type === 'MOVE_TABLE') return e.cmd.fromTableId !== undefined;
  if (e.cmd?.type === 'PAY') return relayablePay(e.cmd as unknown as Record<string, unknown>);
  if (e.cmd && isMoneyType(e.cmd.type)) return isMoneyCommand(e.cmd);
  return !!e.cmd && RELAYABLE_COMMANDS.has(e.cmd.type);
}

/** Ana kasanın basamadıkları, ekranda okunacak biçimde. */
export function missedText(r: Pick<HubPrintReport, 'missed' | 'kitchenCheck' | 'kitchenHistoryUnknown' | 'kitchenQuantityMismatch'>): string {
  if (r.kitchenCheck) {
    const failed = r.missed.length ? ' ' + missedText({ missed: r.missed }) : '';
    if (r.kitchenQuantityMismatch) return 'Kasaların bildirdiği miktarlar farklı. Yeniden göndermeden önce miktarı mutfakta kontrol edin.' + failed;
    if (r.kitchenHistoryUnknown) return 'Önceki ürünlerin gönderim bilgisi yok. Yeniden göndermeden önce mutfakta kontrol edin.' + failed;
    return 'Mutfak fişinin durumu belirsiz. Tekrar göndermeden önce mutfakta kontrol edin.' + failed;
  }
  if (r.missed.some((m) => m.reason === 'NO_KIT')) return 'ana kasa fiş basamıyor (yazdırma paketi yok ya da kasa uygulaması yanıt vermiyor); fiş internet gelince basılacak.';
  const names = [...new Set(r.missed.map((m) => m.station))].join(', ');
  return `${names} basılamadı; bu fiş internet gelince basılacak.`;
}

/** İstemci: ana kasanın yanıtındaki mutfak fişi durumu (yoksa bildirim yok). */
export function describeHubPrint(r: HubPrintReport, payment = false): { severity: 'info' | 'warning'; text: string } | null {
  if (payment) {
    const alerts = [];
    if (r.unsure) alerts.push('Ana kasada ödeme fişi sonucu belirsiz. Otomatik tekrarlanmaz. Tekrar göndermeden önce kontrol edin.');
    if (r.missed.length || r.kitchenCheck) alerts.push(`Ödeme fişi (ana kasa): ${missedText(r)}`);
    if (alerts.length) return { severity: 'warning', text: alerts.join(' ') };
    return null;
  }
  if (r.missed.length || r.kitchenCheck) return { severity: 'warning', text: `Mutfak fişi (ana kasa): ${missedText(r)}` };
  if (r.unsure) return { severity: 'warning', text: 'Mutfak fişi belirsiz: ana kasa basarken kapandı. Mutfakta kontrol edin.' };
  if (r.by === 'hub') return { severity: 'info', text: r.done ? 'Mutfak fişi ana kasada basıldı.' : 'Mutfak fişi ana kasada basılıyor.' };
  if (r.by === 'server') return { severity: 'info', text: 'Mutfak fişi ana kasaya iletildi; sunucudan basılacak.' };
  return null;
}

/** Yayındaki kalem → mutfak fişi kalemi (seçenekler ad olarak). */
function kitchenLine(l: HubLine): LocalLine {
  return {
    id: l.id, menuItemId: l.menuItemId ?? null, name: l.name, quantity: l.quantity, unitPrice: l.unitPrice ?? 0, total: l.total ?? 0,
    taxRateBp: l.taxRateBp ?? 0, note: l.note, children: hubOptions(l),
  };
}

/** Ana kasanın kuyruğuna girecek kayıt (yalnız `origin` ve `relayed` ek). */
export type { RelayedOutboxEntry };
