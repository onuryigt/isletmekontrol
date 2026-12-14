/**
 * POS-10a: çevrimdışı çalışmanın parçalarını bir araya getirir (çerçeveden
 * bağımsız). Satış ekranı (`PosScreen`) bir tane oluşturur; React tarafı
 * `OfflineContext` ile okur.
 */
import { ApiError } from '../../../api/client';
import type { StaffSession, Ticket, TicketCommand } from '../../../lib/pos';
import { createPosApi, newOpId, type PosApi } from '../posApi';
import { Connectivity, type ConnectivityOptions, type ConnSnapshot } from './connectivity';
import { createPosDb, type PosDb } from './idb';
import { clearPins } from './offlinePin';
import { type NewOutboxEntry, Outbox, OUTBOX_LIMIT, OUTBOX_WARN, type OutboxEntry, OutboxFullError } from './outbox';
import { ticketLabel } from './labels';
import { Snapshots } from './snapshots';
import { type SendOutcome, SyncEngine, type SyncEvent } from './sync';
import { SyncLog, type SyncReport } from './syncLog';

export interface OfflinePolicy {
  /** false: çevrimdışı satış kapalı (kuyruğa alınmaz, eski davranış). */
  enabled: boolean;
  /** Bu süreden uzun kesintide yeni adisyon açılmaz (dk). */
  maxMinutes: number;
  /** POS-10b: çevrimdışı nakit. */
  allowCash: boolean;
}

export const DEFAULT_OFFLINE_POLICY: OfflinePolicy = { enabled: true, maxMinutes: 240, allowCash: false };

/** Sunucudan gelen (eski sunucuda olmayabilir) çevrimdışı ayarı. */
export function offlinePolicyOf(raw: unknown): OfflinePolicy {
  const o = (raw ?? {}) as Partial<OfflinePolicy>;
  const max = typeof o.maxMinutes === 'number' && o.maxMinutes > 0 ? o.maxMinutes : DEFAULT_OFFLINE_POLICY.maxMinutes;
  return { enabled: o.enabled !== false, maxMinutes: max, allowCash: !!o.allowCash };
}

/** Yerel (sunucuya henüz ulaşmamış) adisyon. */
export type LocalTicket = Ticket & { localOnly?: true; tempNumber?: number };

export type UiEvent =
  | { type: 'toast'; severity: 'info' | 'success' | 'warning' | 'error'; text: string }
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

function cmdText(cmd: TicketCommand | undefined, names: (id: string) => string | undefined): string {
  if (!cmd) return 'işlem';
  switch (cmd.type) {
    case 'ADD_ITEM': {
      const n = (cmd.menuItemId && names(cmd.menuItemId)) || (cmd.barcode ? `barkod ${cmd.barcode}` : 'ürün');
      const q = cmd.units?.length ?? cmd.quantity ?? 1;
      return `${q !== 1 ? `${q} × ` : ''}${n} ekleme`;
    }
    case 'SET_QUANTITY':
      return `adet ${cmd.quantity}`;
    case 'UPDATE_LINE':
      return 'kalem seçimi';
    case 'SET_NOTE':
      return 'kalem notu';
    case 'REMOVE_LINE':
      return 'kalem çıkarma';
    case 'SET_CUSTOMER':
      return 'müşteri';
    case 'SET_INFO':
      return 'kişi sayısı / müşteri adı';
    case 'SET_STAGE':
      return cmd.stage === 'BILL' ? 'hesap isteği' : 'masa durumu';
    case 'SET_TICKET_NOTE':
      return 'adisyon notu';
    case 'DISCARD':
      return 'boş adisyonu kapatma';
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

export class OfflineRuntime {
  readonly db: PosDb;
  readonly outbox: Outbox;
  readonly snapshots: Snapshots;
  readonly log: SyncLog;
  readonly conn: Connectivity;
  readonly engine: SyncEngine;
  /** Bağlantı izleyicisinden geçen fetch: sonuçları bildirir, deneme kipinde keser. */
  readonly fetch: typeof fetch;
  private tokens = new TokenRegistry();
  private ticketListeners = new Set<(t: Ticket) => void>();
  private uiListeners = new Set<(e: UiEvent) => void>();
  private policyListeners = new Set<() => void>();
  private stops: (() => void)[] = [];
  private tempChain: Promise<unknown> = Promise.resolve();
  private itemNames = new Map<string, string>();
  private pendingReports: SyncReport[] = [];
  /** Kilitte iptali ertelenen oturumlar (jeton → personel). */
  private revokes = new Map<string, string>();
  private lastState: ConnSnapshot['state'];
  private started = false;
  terminalId = '';
  staff: { membershipId: string; name: string } | null = null;
  policy: OfflinePolicy = DEFAULT_OFFLINE_POLICY;
  canTakeover = false;

  constructor(private readonly o: RuntimeOptions) {
    const raw = o.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
    this.db = createPosDb(o.idbFactory);
    this.outbox = new Outbox(this.db);
    this.snapshots = new Snapshots(this.db);
    this.log = new SyncLog(this.db);
    this.conn = new Connectivity({
      probe: async () => {
        await raw(`${o.apiBase}/health`, { cache: 'no-store', headers: { Accept: 'application/json' } });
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
      onEvent: (e) => this.onSyncEvent(e),
      newId: newOpId,
      assignTempNumber: () => this.assignTempNumber(),
      exclusive: deviceLock(),
      transport: {
        open: (body, token) => this.api(token).openTicketRaw(body),
        command: (id, body, token) => this.api(token).command(id, body),
        replay: (ops, token) => this.api(token).replay(ops),
        getTicket: (id, token) => this.api(token).getTicket(id),
        takeover: (id, token) => this.api(token).lock(id, true),
        tableTicket: async (tableId, token) => {
          const f = await this.api(token).floor();
          const hit = f.areas.flatMap((a) => a.tables).find((t) => t.id === tableId)?.tickets[0];
          return hit ? this.api(token).getTicket(hit.id) : null;
        },
      },
    });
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
    this.engine.start();
    this.conn.start();
    this.stops.push(this.conn.subscribe((s) => this.onConn(s)));
    if (typeof window !== 'undefined') {
      const on = () => this.conn.setBrowserOnline(true);
      const off = () => this.conn.setBrowserOnline(false);
      window.addEventListener('online', on);
      window.addEventListener('offline', off);
      this.stops.push(() => {
        window.removeEventListener('online', on);
        window.removeEventListener('offline', off);
      });
    }
    // Sayfa yenilendiyse: açık adisyonların son hali eşitleyiciye, bekleyen kuyruk hemen denenir.
    void Promise.all([this.outbox.ready, this.snapshots.openTickets().then((list) => list.forEach((t) => this.engine.noteTicket(t)))]).then(() => {
      if (this.outbox.size && !this.conn.offline) this.engine.kick();
    });
  }

  stop() {
    this.started = false;
    for (const s of this.stops.splice(0)) s();
    this.conn.stop();
    this.engine.stop();
  }

  // ---- Personel ve jetonlar ----

  /** Girişli personel (çevrimiçi ya da çevrimdışı giriş). */
  registerSession(s: StaffSession) {
    this.tokens.set(s);
    this.staff = { membershipId: s.staff.membershipId, name: s.staff.name };
    void this.engine.reauth(s.staff.membershipId);
  }

  /** Kuyruk gönderimi için başka personelin jetonu (PIN sorulup alındı). */
  registerToken(s: StaffSession) {
    this.tokens.set(s);
    void this.engine.reauth(s.staff.membershipId);
  }

  setStaff(staff: { membershipId: string; name: string } | null) {
    this.staff = staff;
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
      try {
        // D1-13 ucu: `DELETE /pos/session` (jeton başlıkta).
        await this.api(null).endSession(token);
      } catch (err) {
        if (!(err instanceof ApiError) || err.status === 0 || err.status >= 500) continue; // sonra yeniden
      }
      this.revokes.delete(token);
      if (this.tokens.get(membershipId) === token) this.tokens.forget(membershipId);
    }
  }

  /**
   * Ekran kilitlendi: kuyrukta işi olmayan personelin jetonu sekmeden silinir
   * (kuyruğu bekleyenlerinki, gönderim için kalır; bkz. docs/pos-cevrimdisi.md §6).
   */
  onLock() {
    this.staff = null;
    this.tokens.prune(new Set(this.outbox.entries().map((x) => x.membershipId)), null);
  }

  setTerminal(id: string) {
    this.terminalId = id;
  }

  setPolicy(p: OfflinePolicy) {
    if (p.enabled === this.policy.enabled && p.maxMinutes === this.policy.maxMinutes && p.allowCash === this.policy.allowCash) return;
    this.policy = p;
    for (const fn of [...this.policyListeners]) fn();
  }

  onPolicy(fn: () => void): () => void {
    this.policyListeners.add(fn);
    return () => {
      this.policyListeners.delete(fn);
    };
  }

  /** Günlükte ürün adı için. */
  setItemNames(items: { id: string; name: string }[]) {
    for (const i of items) this.itemNames.set(i.id, i.name);
  }

  describe(e: Pick<OutboxEntry, 'kind' | 'cmd' | 'open'>): string {
    if (e.kind === 'OPEN') return e.open?.tableName ? `${e.open.tableName} masasını açma` : 'adisyon açma';
    return cmdText(e.cmd, (id) => this.itemNames.get(id));
  }

  // ---- Adisyonlar ----

  onTicket(fn: (t: Ticket) => void): () => void {
    this.ticketListeners.add(fn);
    return () => {
      this.ticketListeners.delete(fn);
    };
  }

  /** Ekrana gelen sunucu hali (canlı akış, kira, liste): eşitleyici ve anlık görüntü tazelenir. */
  noteTicket(t: Ticket) {
    this.engine.noteTicket(t);
    void this.snapshots.saveTicket(t);
  }

  private serverTicket(t: Ticket) {
    void this.snapshots.saveTicket(t);
    for (const fn of [...this.ticketListeners]) fn(t);
  }

  /** Kuyruktaki açılıştan yerel adisyon (sunucuya henüz ulaşmadı). */
  localTicket(e: OutboxEntry): LocalTicket {
    const o = e.open!;
    return {
      id: e.ticketId,
      number: 0,
      tempNumber: o.tempNumber,
      localOnly: true,
      status: 'OPEN',
      version: 0,
      orderType: o.tableId ? 'DINE_IN' : 'TAKEAWAY',
      openedAt: e.createdAt,
      openedByName: e.staffName,
      closedAt: null,
      closedByName: null,
      terminalName: null,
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
      tableName: o.tableName ?? null,
      areaName: o.areaName ?? null,
      guestCount: o.guestCount ?? null,
      customerName: o.customerName ?? null,
      waiterMembershipId: e.membershipId,
      waiterName: e.staffName,
      billRequestedAt: null,
      payingAt: null,
      lastOrderAt: null,
      lock: null,
    };
  }

  /** Panel ve çakışma ekranı için adisyonun adı ("Masa 3 · #12", "Ç-2"). */
  ticketName(id: string): string {
    const k = this.engine.knownTicket(id);
    if (k) return `${k.tableName ? `${k.tableName} · ` : ''}#${k.number}`;
    const open = this.outbox.entries().find((e) => e.ticketId === id && e.kind === 'OPEN');
    if (open) return `${open.open?.tableName ? `${open.open.tableName} · ` : ''}${open.open?.tempNumber ? `Ç-${open.open.tempNumber}` : 'yeni adisyon'}`;
    return 'Adisyon';
  }

  /** Sunucuya ulaşmamış açılışlar (yerel adisyonlar). */
  localTickets(): LocalTicket[] {
    return this.outbox
      .entries()
      .filter((e) => e.kind === 'OPEN')
      .map((e) => this.localTicket(e));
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
  async newOpenEntry(spec: { tableId?: string; tableName?: string | null; areaName?: string | null; guestCount?: number; customerName?: string }, offline: boolean): Promise<NewOutboxEntry> {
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
  async openLocal(spec: { tableId?: string; tableName?: string | null; areaName?: string | null; guestCount?: number; customerName?: string }): Promise<LocalTicket> {
    const entry = await this.newOpenEntry(spec, true);
    const stored = await this.enqueue(entry);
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
  async submit(entry: NewOutboxEntry): Promise<{ stored: OutboxEntry; outcome: Promise<SendOutcome> }> {
    if (this.conn.offline) {
      const err = this.policyError();
      if (err) throw err;
    }
    try {
      const r = await this.engine.submit(entry);
      this.afterAdd(r.stored);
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
    const prev = this.lastState;
    this.lastState = s.state;
    if (s.state === 'offline' && prev !== 'offline') {
      if (!this.log.currentOutage()) this.resetTempIfIdle();
      this.log.beginOutage(s.testMode);
      void this.engine.markOffline();
      void this.log.add('offline', s.testMode ? 'Deneme: bağlantı yapay olarak kesildi.' : `Bağlantı koptu. ${s.reason}`);
      this.ui({ type: 'toast', severity: 'warning', text: 'Çevrimdışı: satış sürüyor, işlemler kuyruğa yazılıyor. Tükendi bilgisi eski olabilir.' });
    } else if (prev === 'offline' && s.state !== 'offline') {
      void this.log.add('online', 'Bağlantı geldi; kuyruk gönderiliyor.');
      const n = this.outbox.size;
      this.ui({ type: 'toast', severity: 'success', text: n ? `Bağlantı geldi: kuyruktaki ${n} işlem gönderiliyor.` : 'Bağlantı geldi.' });
      void this.engine.wake();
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
      case 'sent':
        if (this.log.currentOutage() || e.entry.offline) void this.log.add('sent', `${this.describe(e.entry)} gönderildi (${ticketLabel(e.ticket)}${e.duplicate ? ', sunucuda zaten vardı' : ''}).`);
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
        this.ui({ type: 'remap', from: e.from, to: e.to });
        break;
      case 'conflict':
        void this.log.add('conflict', `Çakışma: ${this.describe(e.entry)} (${e.entry.staffName}) — ${e.conflict.message}`);
        this.ui({ type: 'conflict', entry: e.entry });
        break;
      case 'auth':
        void this.log.add('auth', `${e.staffName}: ${e.count} işlem için PIN gerekli (oturum düştü).`);
        this.ui({ type: 'auth', membershipId: e.membershipId, staffName: e.staffName });
        break;
      case 'resolved':
        void this.log.add('resolved', `Çakışma çözüldü (${this.staff?.name ?? 'personel'}): ${this.describe(e.entry)} — ${e.option === 'apply_mine' ? 'değişiklik yeniden uygulandı' : e.option === 'takeover' ? 'adisyon devralındı' : e.option === 'retry' ? 'yeniden denenecek' : 'masadaki adisyona eklendi'}.`);
        break;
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
        if (!this.conn.offline) void this.finishOutage();
        void this.flushRevokes();
        this.tokens.prune(new Set(this.outbox.entries().map((x) => x.membershipId)), this.staff?.membershipId ?? null);
        break;
      case 'lines':
        break;
    }
  }

  /** Kesinti bitti ve kuyruk boşaldı (ya da yalnız çakışma kaldı): rapor gider. */
  private async finishOutage() {
    if (this.outbox.entries().some((e) => e.state === 'queued')) return;
    const r = this.log.endOutage();
    if (r) this.pendingReports.push(r);
    await this.flushReports();
  }

  private async flushReports() {
    while (this.pendingReports.length) {
      const r = this.pendingReports[0];
      try {
        await this.api(this.o.getSessionToken()).syncReport(r);
      } catch (err) {
        if (err instanceof ApiError && err.status > 0 && err.status < 500) {
          // 404 (eski sunucu) ya da reddedildi: rapor bırakılır, günlük cihazda kalır.
        } else return;
      }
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
    this.tokens.clear();
    await Promise.all([this.snapshots.clear(), clearPins(this.db), this.outbox.clear(), this.log.clear()]);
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
