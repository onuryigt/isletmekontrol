/**
 * Yerel merkez: ana kasa tarafı çekirdeği (docs/pos-cevrimdisi.md §23.4–§23.8).
 *
 * Saf mantık; adisyon modeli, kuyruk, saat ve kalıcılık dışarıdan verilir
 * (bağlama `runtime.ts` içinde yapılır). Gelen komutlar tek tek, geliş
 * sırasıyla işlenir. Aynı `opId` ikinci kez gelirse ilk sonuç döner; bu bilgi
 * `relaylog` deposunda 7 gün durur (sayfa yeniden yüklense de).
 *
 * Kiralamalar bellektedir: ana kasa yeniden başlarsa düşer, `boot` değişir ve
 * istemciler tam anlık görüntü alıp kiralamayı yeniden ister (§23.7).
 */
import { fmtMoney } from '../../../../lib/format';
import type { TicketLine } from '../../../../lib/pos';
import type { PosDb } from '../idb';
import { changesPrintedLine, KITCHEN_SENT_TEXT } from '../kitchenGuard';
import { WAITING_PIECE_TEXT } from '../moneyAccess';
import { isMoneyCommand } from '../moneyOps';
import { cmdLineId, isTmpLine, type OutboxEntry, tmpOwner } from '../outbox';
import { LINE_COMMANDS, lineUnchanged } from '../rebase';
import {
  type CommandRequest,
  type CommandResponse,
  type HubEntry,
  type HubErrorBody,
  type HubLease,
  type HubPrintReport,
  type HubRejectCode,
  type HubStatus,
  type HubTicket,
  type LockResponse,
  type RelayedOutboxEntry,
  type StateBroadcast,
  type StateQuery,
  APPROVAL_ONLINE_MESSAGE,
  entryFingerprint,
  HUB_LIMITS,
  type CloudPhase,
  HUB_MAX_V,
  HUB_MIN_V,
  HUB_PROTOCOL_V,
  hubError,
  parseCommandRequest,
  parseLockRequest,
  RELAYABLE_COMMANDS,
  TRANSIENT_REJECTS,
} from './protocol';

// ------------------------------------------------------------ relaylog

export interface RelayLogRecord {
  opId: string;
  fingerprint: string;
  terminalId: string;
  response: CommandResponse;
  /** ms */
  at: number;
}

export interface RelayLog {
  get(opId: string): Promise<RelayLogRecord | undefined>;
  put(rec: RelayLogRecord): Promise<void>;
  /** `before`'dan eski kayıtları siler; silinen sayısı. */
  prune(before: number): Promise<number>;
}

/** `relaylog` deposu (idb sürüm 2). */
export function idbRelayLog(db: PosDb): RelayLog {
  return {
    get: (opId) => db.get<RelayLogRecord>('relaylog', opId),
    put: async (rec) => {
      await db.put('relaylog', rec, rec.opId);
    },
    async prune(before) {
      const all = await db.getAll<RelayLogRecord>('relaylog');
      const old = all.filter((r) => !r || typeof r.at !== 'number' || r.at < before).map((r) => r?.opId).filter((k): k is string => !!k);
      if (old.length) await db.delete('relaylog', old);
      return old.length;
    },
  };
}

// ------------------------------------------------------------ durum yayını

/** Kanaldaki (`ik.pos.hub.state`) kayıt: C# uzun yoklamayı buradan besler. */
export interface HubStateRecord {
  v: number;
  boot: string;
  version: number;
  /** `since >= base` ise artımlı yanıt verilebilir; değilse tam görüntü. */
  base: number;
  hub: HubStatus;
  /** Açık adisyonlar; `ver` son değiştiği sürüm. */
  tickets: (HubTicket & { ver: number })[];
  /** Kapanan adisyonlar (pencere içindekiler). */
  removed: { id: string; ver: number }[];
}

/**
 * Kayıttan `GET /v1/durum` yanıtı. Kural basit tutuldu ki C# tarafı aynısını
 * yapabilsin: `boot` farklı, `since` yok, pencereden eski ya da ileride ise tam
 * görüntü; değilse `ver > since` olanlar.
 */
export function answerState(rec: HubStateRecord, q: StateQuery, app: string): StateBroadcast {
  const strip = ({ ver: _ver, ...t }: HubTicket & { ver: number }): HubTicket => t;
  const head = { v: HUB_PROTOCOL_V, app, boot: rec.boot, version: rec.version, hub: rec.hub };
  const full = q.since === undefined || q.boot !== rec.boot || q.since < rec.base || q.since > rec.version;
  if (full) return { ...head, full: true, tickets: rec.tickets.map(strip), removed: [] };
  const since = q.since!;
  return {
    ...head,
    full: false,
    from: since,
    tickets: rec.tickets.filter((t) => t.ver > since).map(strip),
    removed: rec.removed.filter((r) => r.ver > since).map((r) => r.id),
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Yayın durumu: sürüm numarası, değişiklik penceresi ve budama. */
export class HubState {
  private version = 0;
  private base = 0;
  private tickets = new Map<string, { t: HubTicket; ver: number }>();
  private removed: { id: string; ver: number }[] = [];
  private status: HubStatus;

  constructor(readonly boot: string, terminalId: string, private readonly window: number = HUB_LIMITS.changeWindow) {
    this.status = { terminalId, cloud: 'offline', pending: 0, conflicts: 0 };
  }

  get current(): number {
    return this.version;
  }

  has(id: string): boolean {
    return this.tickets.has(id);
  }

  ticket(id: string): HubTicket | undefined {
    return this.tickets.get(id)?.t;
  }

  /** Değişen adisyonlar ve kapananlar. Değişiklik yoksa sürüm artmaz. Yeni sürüm döner. */
  publish(upserts: HubTicket[], removedIds: string[] = []): number {
    for (const t of upserts) {
      const cur = this.tickets.get(t.id);
      if (cur && same(cur.t, t)) continue;
      this.version++;
      this.tickets.set(t.id, { t, ver: this.version });
      this.removed = this.removed.filter((r) => r.id !== t.id);
    }
    for (const id of removedIds) {
      if (!this.tickets.delete(id)) continue;
      this.version++;
      this.removed.push({ id, ver: this.version });
    }
    this.prune();
    return this.version;
  }

  /** Ana kasa bilgisi (bulut, bekleyen, çakışma) değişti: uzun yoklama erken dönsün. */
  setStatus(patch: Partial<Omit<HubStatus, 'terminalId'>>): number {
    const next = { ...this.status, ...patch };
    if (!same(next, this.status)) {
      this.status = next;
      this.version++;
      this.prune();
    }
    return this.version;
  }

  /** Yayını büyütmeyen budama: pencereden eski "kapandı" kayıtları atılır, `base` ilerler. */
  private prune() {
    const floor = this.version - this.window;
    if (floor <= this.base) return;
    this.base = floor;
    this.removed = this.removed.filter((r) => r.ver > floor);
  }

  record(): HubStateRecord {
    return {
      v: HUB_PROTOCOL_V,
      boot: this.boot,
      version: this.version,
      base: this.base,
      hub: this.status,
      tickets: [...this.tickets.values()].map(({ t, ver }) => ({ ...t, ver })),
      removed: [...this.removed],
    };
  }
}

// ------------------------------------------------------------ kiralama

export interface LeaseRecord {
  ticketId: string;
  terminalId: string;
  staffName: string;
  /** ms */
  until: number;
}

/** Adisyon düzenleme kiralamaları (yalnız bellek). */
export class LeaseTable {
  private leases = new Map<string, LeaseRecord>();

  constructor(private readonly leaseMs: number = HUB_LIMITS.leaseMs) {}

  /** Süresi dolanları düşürür; değişen adisyonlar. */
  sweep(now: number): string[] {
    const gone: string[] = [];
    for (const [id, l] of this.leases) if (l.until <= now) {
      this.leases.delete(id);
      gone.push(id);
    }
    return gone;
  }

  holder(ticketId: string, now: number): LeaseRecord | null {
    const l = this.leases.get(ticketId);
    return l && l.until > now ? l : null;
  }

  /**
   * Al ya da yenile: boşsa, süresi dolmuşsa ya da aynı cihazdaysa verilir.
   * Yenileme de alma gibidir (süresi dolmuş ama kimse almamış kiralama geri alınır).
   */
  take(ticketId: string, terminalId: string, staffName: string, now: number): { ok: boolean; lease: LeaseRecord } {
    const cur = this.holder(ticketId, now);
    if (cur && cur.terminalId !== terminalId) return { ok: false, lease: cur };
    const lease = { ticketId, terminalId, staffName, until: now + this.leaseMs };
    this.leases.set(ticketId, lease);
    return { ok: true, lease };
  }

  release(ticketId: string, terminalId: string, now: number): boolean {
    const cur = this.holder(ticketId, now);
    if (!cur || cur.terminalId !== terminalId) return false;
    this.leases.delete(ticketId);
    return true;
  }
}

export const toHubLease = (l: LeaseRecord | null): HubLease | null =>
  l ? { terminalId: l.terminalId, staffName: l.staffName, until: new Date(l.until).toISOString() } : null;

// ------------------------------------------------------------ base denetimi

/** Ana kasanın bildiği adisyon hali (runtime'ın yerel adisyonu). */
export interface HubTicketView {
  paymentBalance?: number;
  /** Yayına giden biçim (kilit alanı çekirdekçe doldurulur). */
  ticket: HubTicket;
  open: boolean;
  /** Kalem durumu (`base` denetimi için). */
  lines: Pick<TicketLine, 'id' | 'quantity' | 'note' | 'sent'>[];
}

export type BaseVerdict = { ok: true } | { ok: false; code: 'LINE_CHANGED' | 'TICKET_CLOSED'; message: string };

/**
 * Varsayılan `base` denetimi: `rebase.ts` kurallarının ana kasadaki karşılığı.
 * Eklemeli komutlar güncel halin üzerine uygulanır; kalem komutu ancak hedef
 * kalem duruyor ve komut anındaki haliyle aynıysa (`lineUnchanged`) kabul edilir.
 * Geçici kalem (`tmp-…`) ana kasanın kuyruğundaysa yerel adisyonda görünür.
 */
export function checkBase(entry: Pick<HubEntry, 'kind' | 'cmd' | 'base'>, view: HubTicketView | null): BaseVerdict {
  if (entry.kind === 'OPEN') return { ok: true };
  if (view && !view.open) return { ok: false, code: 'TICKET_CLOSED', message: 'Adisyon ana kasada kapanmış.' };
  if (entry.cmd?.type === 'DISCARD' && view?.lines.some(l => l.sent)) {
    return { ok: false, code: 'LINE_CHANGED', message: KITCHEN_SENT_TEXT };
  }
  if (!entry.cmd || !LINE_COMMANDS.has(entry.cmd.type)) return { ok: true };
  // Ana kasanın hiç bilmediği adisyon (ör. istemci buluttan açmıştı): karar
  // sunucuya kalır; eşitlemede çakışırsa çakışma ana kasada görünür (§23.7).
  if (!view) return { ok: true };
  const lineId = cmdLineId(entry.cmd);
  const line = view.lines.find((l) => l.id === lineId);
  // Önceki sürümün gönderdiği artışı imzalı komutun içinde değiştiremeyiz.
  // Sunucu eski satıra yapılan artışı otomatik basar. Yeni satır gerekir.
  if (line?.sent && (entry.cmd.type === 'SET_QUANTITY' || entry.cmd.type === 'UPDATE_LINE')
      && entry.cmd.quantity !== undefined && entry.cmd.quantity > line.quantity) {
    return { ok: false, code: 'LINE_CHANGED', message: 'Bu ürün mutfağa gönderildi. Ek adedi yeni ürün olarak girin.' };
  }
  if (line?.sent && changesPrintedLine(entry.cmd, line.quantity)) {
    return { ok: false, code: 'LINE_CHANGED', message: KITCHEN_SENT_TEXT };
  }
  // Kısmi ikramdan doğan parça buluta varınca yeni kimlik alır. O zamana kadar ona işlem yazılamaz.
  if (isTmpLine(lineId) && view.ticket.lineOps?.[tmpOwner(lineId!) ?? ''] === 'TREAT') {
    return { ok: false, code: 'LINE_CHANGED', message: WAITING_PIECE_TEXT };
  }
  if (!line && isTmpLine(lineId)) return { ok: false, code: 'LINE_CHANGED', message: 'Kalem ana kasada bulunamadı.' };
  if (!lineUnchanged(entry.base, line as TicketLine | undefined)) return { ok: false, code: 'LINE_CHANGED', message: 'Kalem bu arada değişmiş.' };
  return { ok: true };
}

// Bekleyen kesin kayıtlar adisyonda zaten yer alabilir. Bir kez daha düşmek
// yerine, kasanın gördüğü ödenen tutar için alt sınır olarak kullan.
export function otherTillTotal(entries: readonly Pick<OutboxEntry, 'cmd' | 'terminalId' | 'origin'>[], terminalId: string): number {
  let total = 0;
  for (const entry of entries) {
    if (entry.cmd?.type !== 'PAY' || (entry.origin?.terminalId ?? entry.terminalId) === terminalId) continue;
    const amount = entry.cmd.amount;
    if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount <= 0) return Infinity;
    total += amount;
    if (!Number.isSafeInteger(total)) return Infinity;
  }
  return total;
}

/**
 * §24: nakit ödemenin ana kasadaki denetimi. Ana kasa adisyonu bilmiyorsa ya da
 * ödeneni bilmiyorsa karar buluta kalır (null); bilmediği hesaba başka kasa
 * ödeme aldıysa (`otherPaid`) durur. Kalan = toplam − ödenen.
 */
export function payStale(cmd: Record<string, unknown>, view: HubTicketView | null, otherPaid = 0): string | null {
  const ticket = view?.ticket;
  if (ticket && (ticket.priceIncomplete || (ticket.lines.some(l => l.incomplete) &&
    (ticket.discount || ticket.discountTotal || ticket.treatTotal || ticket.serviceCharge || ticket.promoTotal ||
      ticket.lines.some(l => l.discount || l.treat || l.promo))))) {
    return 'Ana kasa hesap tutarını doğrulayamadı. Para almayın.';
  }
  // Başka kasanın ödeme kaydı varken eski bir adisyon kopyası da
  // ödenen payı göstermiyorsa yeni tahsilat için dayanak olamaz.
  const paid = view?.ticket.paid;
  if (otherPaid && (paid === undefined || !Number.isSafeInteger(paid) || paid < otherPaid)) {
    return 'Başka kasada bu hesaptan ödeme alınmış. Para almayın.';
  }
  if (!view || typeof paid !== 'number') return null;
  const incomplete = view.ticket.lines.some((l) => l.incomplete);
  if (incomplete && paid === 0) return null;
  const remaining = incomplete ? view.paymentBalance : Math.max(0, (view.ticket.net ?? view.ticket.total) - paid);
  if (incomplete && (remaining === undefined || !Number.isSafeInteger(remaining) ||
      !Number.isSafeInteger(cmd.expectedRemaining) || !Number.isSafeInteger(cmd.amount) || Number(cmd.amount) <= 0)) {
    return 'Ana kasa hesap tutarını doğrulayamadı. Para almayın.';
  }
  if (remaining === undefined) return 'Ana kasa hesap tutarını doğrulayamadı. Para almayın.';
  const amount = typeof cmd.amount === 'number' ? cmd.amount : 0;
  if (remaining === 0) return 'Bu adisyonun hesabı ödenmiş.';
  if (typeof cmd.expectedRemaining === 'number' && cmd.expectedRemaining !== remaining) return `Hesap değişmiş: kalan ${fmtMoney(remaining)}.`;
  if (amount > remaining) return `Tutar kalandan fazla: kalan ${fmtMoney(remaining)}.`;
  return null;
}

// ------------------------------------------------------------ çekirdek

export interface HubServerDeps {
  cloudPayment?: (entry: HubEntry, phase: CloudPhase) => Promise<boolean>;
  pendingAmount?: (terminalId: string, ticketId: string) => Promise<number | undefined>;
  /** Ana kasanın terminal kimliği ve görünen adı. */
  terminalId: string;
  name: string;
  app: string;
  /** Bu açılışın kimliği (yeniden başlayınca farklı). */
  boot: string;
  now: () => number;
  /** Ana kasanın şu anki taşıma dönemi (kabul edilen işleme yazılır). */
  epoch?: () => number | null;
  relayLog: RelayLog;
  /** Ana kasanın bildiği adisyon (yerel + sunucudan son bilinen). */
  ticket: (ticketId: string) => HubTicketView | null;
  /** Masadaki açık adisyon (varsa kimliği). */
  tableTicket: (tableId: string) => string | null;
  /** Ayar veya görünür hedef bilinmiyorsa taşıma kapalıdır. */
  moveTable?: (tableId: string, entry: HubEntry) => { multiTicket: boolean } | null;
  /** Kesintide indirim, ikram, iptal ve zayi: neden yapılamaz (yapılabiliyorsa null). Verilmezse kapalıdır. */
  money?: (entry: HubEntry) => string | null;
  /** Ana kasanın kuyruğunda bu `opId` var mı (relaylog yazılamadan kesilmişse). */
  queued: (opId: string) => boolean;
  /** Başka kasaların kuyruktaki kesin tahsilat toplamı, kuruş. */
  otherPayments?: (ticketId: string, terminalId: string) => number;
  otherPriceChanges?: (ticketId: string, terminalId: string) => boolean;
  /** Kuyruğa yaz (kalıcı). Kuyruk doluysa `OutboxFullError` (kod `POS_OUTBOX_FULL`) atar. */
  enqueue: (entry: RelayedOutboxEntry) => Promise<void>;
  /** Ana kasanın geçici numara sayacı (`Ç-n`). */
  assignTempNumber: () => Promise<number>;
  /** İsteğe bağlı `base` denetimi (varsayılan `checkBase`). */
  checkBase?: typeof checkBase;
  /**
   * Kuyruğa alınan mutfağa gönderim (SEND) için fiş: kim basar, ana kasa ne
   * basamaz (hemen) ve basım bitince son durum. Verilmezse ana kasa basmaz.
   */
  kitchen?: (entry: RelayedOutboxEntry) => HubKitchenJob | null;
  /**
   * §24: kabul edilen nakit ödeme işaretsiz geldiyse (fiş henüz basılmadı)
   * ana kasa onu buluta göndermeden işaret bekler (`awaitMarks`).
   */
  awaitPayMarks?: (entry: RelayedOutboxEntry) => Promise<void>;
  /**
   * §24: aynı ödeme işaretle yeniden geldi: dolu işaret cihazın bastığı fiştir;
   * boş liste "bu cihaz basamadı, ana kasa bassın" demektir (mutfak fişi yolu).
   */
  payMarks?: (opId: string, marks: string[]) => Promise<HubKitchenJob | null>;
  /** Tam ödenen adisyon kendiliğinden kapanır mı (işletme ayarı; verilmezse hayır). */
  autoClose?: () => boolean;
  /** Adisyon yalnız başka kasadan taşınan ödemeyle mi kapandı (sunucu ya da ana kasa kapatmadı). */
  closedByRelay?: (ticketId: string) => boolean;
  /** Bekleme (test için; varsayılan `setTimeout`). */
  wait?: (ms: number) => Promise<void>;
}

/** Ana kasanın kabul ettiği SEND'in fişi: yanıttaki ilk durum ve (sürüyorsa) son durum. */
export interface HubKitchenJob {
  report: HubPrintReport;
  done?: Promise<HubPrintReport>;
}

/** C# kabuğuna dönen yanıt: HTTP durumu + gövde. */
export interface HubReply<T> {
  status: number;
  body: T | HubErrorBody;
}

export class HubServer {
  readonly state: HubState;
  readonly leases = new LeaseTable();
  /** Bu açılışta kabul edilen ve henüz kapanmamış masa açılışları (masa → adisyon). */
  private opened = new Map<string, string>();
  /** §24: adisyon → ödeme ayırması (kasa, bitiş). */
  private payReservations = new Map<string, { terminalId: string; name: string; since: number; until: number; localOp?: string }>();
  private chain: Promise<unknown> = Promise.resolve();
  private lastPrune = 0;

  constructor(private readonly d: HubServerDeps) {
    this.state = new HubState(d.boot, d.terminalId);
  }

  /** Sırayla çalıştır (§23.7 "tek yazan"). */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  private moveRefusal(e: HubEntry, fromTableId: string | null, tableId: string, multiTicket: boolean, now: number) {
    const current = this.d.ticket(e.ticketId);
    const lease = this.leases.holder(e.ticketId, now);
    const pay = this.payReservations.get(e.ticketId);
    const busy = this.opened.get(tableId) ?? this.d.tableTicket(tableId);
    return !current?.open || current.ticket.tableId !== fromTableId || fromTableId === tableId
      ? 'Adisyonun yeri değişti. Masa planını kontrol edin.'
      : (lease && lease.terminalId !== e.origin.terminalId) || (pay && (pay.localOp || pay.until > now))
        ? 'Adisyonda başka bir işlem sürüyor.'
        : busy && multiTicket !== true ? 'Hedef masada açık adisyon var.' : null;
  }

  private recordTable(e: HubEntry) {
    if (e.cmd?.type === 'MOVE_TABLE') {
      const { fromTableId, tableId } = e.cmd;
      if (fromTableId && this.opened.get(fromTableId) === e.ticketId) this.opened.delete(fromTableId);
      this.opened.set(tableId, e.ticketId);
    }
    if (e.kind === 'OPEN' && e.open?.tableId) this.opened.set(e.open.tableId, e.ticketId);
  }

  /** Yerel yazma bitmeden diğer terminal aynı masaya karar veremez. */
  localTable<T>(e: HubEntry, multiTicket: boolean, commit: () => Promise<T>): Promise<
    { ok: true; value: T } | { ok: false; message: string }
  > {
    return this.serial(async () => {
      if (e.kind === 'OPEN' && e.open?.tableId) {
        const target = e.open.tableId;
        if (!multiTicket && (this.opened.get(target) || this.d.tableTicket(target))) {
          return { ok: false, message: 'Masada açık adisyon var.' };
        }
      } else if (e.cmd?.type === 'MOVE_TABLE' && e.cmd.fromTableId !== undefined && e.cmd.tableId) {
        const message = this.moveRefusal(e, e.cmd.fromTableId, e.cmd.tableId, multiTicket, this.d.now());
        if (message) return { ok: false, message };
      } else return { ok: false, message: 'Masa seçimi geçersiz.' };
      const value = await commit();
      this.recordTable(e);
      return { ok: true, value };
    });
  }

  private moneyRefusal(e: HubEntry, now: number): string | null {
    const lease = this.leases.holder(e.ticketId, now);
    const pay = this.payReservations.get(e.ticketId);
    if (pay && (pay.localOp || pay.until > now)) return 'Bu adisyonda ödeme alınıyor.';
    if (lease && lease.terminalId !== e.origin.terminalId) return 'Adisyonda başka bir işlem sürüyor.';
    return this.d.money ? this.d.money(e) : 'Bu işlem internet ister.';
  }

  /** Ana kasanın kendi indirimi ve iptali de öbür kasalarla aynı sırada denetlenir ve yazılır. */
  localMoney<T>(e: HubEntry, commit: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; message: string }> {
    return this.serial(async () => {
      const message = this.moneyRefusal(e, this.d.now());
      return message ? { ok: false, message } : { ok: true, value: await commit() };
    });
  }

  hello() {
    return {
      v: HUB_PROTOCOL_V,
      app: this.d.app,
      terminalId: this.d.terminalId,
      name: this.d.name,
      now: this.d.now(),
      minV: HUB_MIN_V,
      maxV: HUB_MAX_V,
      boot: this.state.boot,
      stateVersion: this.state.current,
    };
  }

  /** Runtime yerel adisyonlar değişince çağırır (kilit bilgisi burada eklenir). */
  publish(views: HubTicketView[], removed: string[] = []): number {
    const now = this.d.now();
    // Sunucu reddinden sonra eski hedef, kapanıştan sonra son masa serbesttir.
    // Kısmi yayında hiç adı geçmeyen adisyonların yerini değiştirme.
    const cleared = new Set(removed);
    const current = new Map(views.map(v => [v.ticket.id, v]));
    for (const [table, id] of this.opened) {
      const view = current.get(id);
      if (cleared.has(id) || (view && (!view.open || view.ticket.tableId !== table))) this.opened.delete(table);
    }
    return this.state.publish(
      views.filter((v) => v.open).map((v) => this.withLease(v.ticket, now)),
      [...removed, ...views.filter((v) => !v.open).map((v) => v.ticket.id)],
    );
  }

  private withLease(t: HubTicket, now: number): HubTicket {
    return { ...t, lockedBy: toHubLease(this.leases.holder(t.id, now)) };
  }

  /** Süresi dolan kiralamaları düşürür ve yayına yansıtır (runtime saniyede bir çağırabilir). */
  tick(): number {
    const now = this.d.now();
    const gone = this.leases.sweep(now).filter((id) => this.state.has(id));
    if (gone.length) this.state.publish(gone.map((id) => ({ ...this.state.ticket(id)!, lockedBy: null })));
    return this.state.current;
  }

  /** `GET /v1/durum`. */
  stateFor(q: StateQuery): StateBroadcast {
    this.tick();
    return answerState(this.state.record(), q, this.d.app);
  }

  /** `POST /v1/kilit`. */
  lock(raw: unknown): HubReply<LockResponse> {
    const p = parseLockRequest(raw);
    if (!p.ok) return { status: p.error === 'HUB_VERSION' ? 426 : 400, body: hubError(p.error, p.message, this.d.app) };
    const r = p.value;
    const now = this.d.now();
    this.tick();
    let ok: boolean;
    let lease: LeaseRecord | null;
    if (r.action === 'release') {
      ok = this.leases.release(r.ticketId, r.terminalId, now);
      lease = this.leases.holder(r.ticketId, now);
      ok = ok || !lease;
    } else {
      const t = this.leases.take(r.ticketId, r.terminalId, r.staffName, now);
      ok = t.ok;
      lease = t.lease;
    }
    const known = this.state.ticket(r.ticketId);
    if (known) this.state.publish([this.withLease(known, now)]);
    return {
      status: 200,
      body: { v: HUB_PROTOCOL_V, app: this.d.app, ok, ...(ok ? {} : { code: 'TICKET_LOCKED' as const }), ticketId: r.ticketId, lease: toHubLease(lease) },
    };
  }

  /**
   * `POST /v1/komut`. Mutfağa gönderimde ana kasa fişi basıyorsa sonuç kısa bir
   * süre (sıranın dışında) beklenir; basım sürerse yanıt "sürüyor" der ve son
   * durum ilk sonuç kaydına yazılır (tekrar gelen istek onu alır).
   */
  async command(raw: unknown): Promise<HubReply<CommandResponse>> {
    const p = parseCommandRequest(raw);
    if (!p.ok) return { status: p.error === 'HUB_VERSION' ? 426 : 400, body: hubError(p.error, p.message, this.d.app) };
    const { printing, ...reply } = await this.serial(() => this.apply(p.value));
    if (!printing) return reply;
    const opId = p.value.entry.opId;
    const final = printing
      .then(async (report) => {
        await this.serial(() => this.notePrint(opId, report));
        return report;
      })
      .catch(() => null);
    const wait = this.d.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const early = await Promise.race([final, wait(HUB_LIMITS.printWaitMs).then(() => null)]);
    return early ? { ...reply, body: { ...(reply.body as CommandResponse), print: early } } : reply;
  }

  /** Basım bitti: ilk sonuç kaydındaki fiş durumu güncellenir. */
  private async notePrint(opId: string, report: HubPrintReport) {
    const rec = await this.d.relayLog.get(opId);
    if (rec && rec.response.result !== 'rejected') await this.d.relayLog.put({ ...rec, response: { ...rec.response, print: report } });
  }

  private reply(entry: HubEntry, result: CommandResponse['result'], extra: Partial<CommandResponse> = {}): CommandResponse {
    return {
      v: HUB_PROTOCOL_V,
      app: this.d.app,
      opId: entry.opId,
      result,
      boot: this.state.boot,
      stateVersion: this.state.current,
      ...extra,
    };
  }

  private reject(entry: HubEntry, code: HubRejectCode, message: string, extra: Partial<CommandResponse> = {}): CommandResponse {
    return this.reply(entry, 'rejected', { code, message, ...extra });
  }

  private async apply(req: CommandRequest): Promise<HubReply<CommandResponse> & { printing?: Promise<HubPrintReport> }> {
    const e = req.entry;
    const now = this.d.now();
    await this.maybePrune(now);
    const fp = entryFingerprint(e);

    // 1. Aynı opId: ilk sonuç (yeniden yüklemeden sonra da).
    const seen = await this.d.relayLog.get(e.opId);
    // Çekim bildirimi ve iade/iptal sonucu adisyona komut yazmaz. Eski TICKET_CLOSED
    // yanıtı da aynı ayırmanın kimlik denetiminden geçmesine engel olmamalı.
    const cmd = e.cmd as unknown as Record<string, unknown> | undefined;
    const reviewOnly = e.kind === 'COMMAND' && cmd?.type === 'PAY' && cmd.reserve === true &&
      (cmd.cloudPhase === 'notice' || cmd.cloudPhase === 'charged' ||
       (cmd.cloudPhase === 'result' && ['REJECTED', 'FAILED', 'VOIDED', 'RETURNED'].includes(
          String((cmd.cloudResult as { status?: string } | undefined)?.status))));
    if (seen && !(reviewOnly && seen.fingerprint === fp && seen.terminalId === e.origin.terminalId &&
        seen.response.code === 'TICKET_CLOSED' && seen.response.result === 'rejected')) {
      if (seen.fingerprint !== fp) return { status: 200, body: this.reject(e, 'OP_ID_MISMATCH', 'Bu işlem kimliği başka bir içerikle kullanılmış.') };
      const first = seen.response;
      // §24: ödemenin fiş sonucu (aynı opId, işaretle): ana kasa kaydını tamamlar ya da fişi kendisi basar.
      const marks = (e.cmd as { localPrinted?: unknown } | undefined)?.localPrinted;
      let job: HubKitchenJob | null = null;
      if (first.result !== 'rejected' && e.cmd?.type === 'PAY' && Array.isArray(marks) && this.d.payMarks) {
        job = await this.d.payMarks(e.opId, marks as string[]).catch(() => null);
        if (job) {
          const view = this.d.ticket(e.ticketId);
          if (view) this.publish([view]);
        }
      }
      const body: CommandResponse =
        first.result === 'rejected'
          ? first
          : { ...first, result: 'duplicate', boot: this.state.boot, stateVersion: this.state.current, ticket: this.view(e.ticketId, now) ?? first.ticket, ...(job ? { print: job.report } : {}) };
      if (job?.done) return { status: 200, body, printing: job.done };
      return { status: 200, body };
    }
    if (this.d.queued(e.opId)) {
      // Kuyruğa yazıldı ama günlük yazılamadan kesildi: kabul edilmiş sayılır.
      const body = this.reply(e, 'duplicate', { ticket: this.view(e.ticketId, now) });
      await this.remember(e, fp, { ...body, result: 'accepted' }, now);
      return { status: 200, body };
    }

    // 2. İzin listesi.
    if (e.kind === 'COMMAND' && (!e.cmd || !RELAYABLE_COMMANDS.has(e.cmd.type))) {
      return this.finish(e, fp, now, this.reject(e, 'ONLINE_ONLY', 'Bu işlem ana kasa üzerinden yapılamaz; ana kasada ya da internet gelince yapın.'));
    }

    // 3. Masa doluluğu.
    let tempNumber: number | undefined;
    let hubExcess = 0;
    let hubUnverified = false;
    let hubOtherTill = false;
    if (e.kind === 'OPEN') {
      const tableId = e.open?.tableId;
      if (tableId) {
        const busy = this.opened.get(tableId) ?? this.d.tableTicket(tableId);
        if (busy && busy !== e.ticketId) {
          return this.finish(e, fp, now, this.reject(e, 'TABLE_BUSY', 'Masada açık adisyon var.', { tableTicketId: busy, ticket: this.view(busy, now) }));
        }
      }
    } else {
      if (e.cmd?.type === 'MOVE_TABLE') {
        const { tableId, fromTableId } = e.cmd;
        const target = tableId && this.d.moveTable?.(tableId, e);
        if (!target || fromTableId === undefined) {
          return this.finish(e, fp, now, this.reject(e, 'ONLINE_ONLY', 'Ana kasada bu masaya taşıma açık değil.'));
        }
        const refusal = this.moveRefusal(e, fromTableId, tableId, target.multiTicket, now);
        if (refusal) return this.finish(e, fp, now, this.reject(e, 'MOVE_REFUSED', refusal));
      }
      // 4. base denetimi.
      const verdict = (this.d.checkBase ?? checkBase)(e, this.d.ticket(e.ticketId));
      // Hesabı başka kasanın ödemesi bitirdiyse ödemeye aşağıdaki kalan denetimi karar verir: ayırma "hesap değişti" alır,
      // geç gelen kesin nakit kaydı yine yazılır (para alınmıştır, fazlası görünür).
      const late = !verdict.ok && verdict.code === 'TICKET_CLOSED' && e.cmd?.type === 'PAY' && !!this.d.closedByRelay?.(e.ticketId);
      if (!verdict.ok && verdict.code === 'TICKET_CLOSED' && reviewOnly) {
        return { status: 200, body: await this.reservePay(e, cmd, now) };
      }
      if (!verdict.ok && !late) return this.finish(e, fp, now, this.reject(e, verdict.code, verdict.message, { ticket: this.view(e.ticketId, now) }));
      if (isMoneyCommand(e.cmd)) {
        const refusal = this.moneyRefusal(e, now);
        if (refusal) return this.finish(e, fp, now, this.reject(e, 'MONEY_REFUSED', refusal, { ticket: this.view(e.ticketId, now) }));
      }
      // §24 iki aşama. 1) Ayırma (`reserve`): para alınmadan önce kalan ve kilit denetlenir,
      // kısa süreli ayırma tutulur; kuyruğa bir şey yazılmaz. 2) Kesin kayıt: para alınmıştır,
      // ana kasa reddetmez (karar bulutta: işlenir ya da kasa farkı); ayırma bırakılır.
      if (e.cmd?.type === 'PAY') {
        const cmd = e.cmd as unknown as Record<string, unknown>;
        if (cmd.reserve === true) return { status: 200, body: await this.reservePay(e, cmd, now) };
        // Eski bir cihaz uyarıdan sonra nakdi zaten almış olabilir. Orijinal tutar ve
        // imza aynen kayda girer. Adisyonda ve yayında yalnız kalana kadarını göster.
        const t = this.d.ticket(e.ticketId)?.ticket;
        const total = t?.net ?? t?.total;
        if (t && !t.priceIncomplete && t.lines.length && !t.lines.some(l => l.incomplete) &&
            typeof total === 'number' && Number.isSafeInteger(total) && total >= 0 &&
            typeof t.paid === 'number' && Number.isSafeInteger(t.paid) && t.paid >= 0 &&
            typeof cmd.amount === 'number' && Number.isSafeInteger(cmd.amount)) {
          hubExcess = Math.max(0, cmd.amount - Math.max(0, total - t.paid));
        } else {
          hubUnverified = true;
          const held = this.payReservations.get(e.ticketId);
          hubOtherTill = this.otherPaid(e) > 0 || (!!held && held.terminalId !== e.origin.terminalId && (!!held.localOp || held.until > now));
        }
        // Yalnız kendi ayırması bırakılır; başkasınınki süresine kadar (uyarı olarak) kalır.
        if (this.payReservations.get(e.ticketId)?.terminalId === e.origin.terminalId) this.payReservations.delete(e.ticketId);
      }
    }

    // 5. Kuyruğa al.
    if (e.kind === 'OPEN') tempNumber = await this.d.assignTempNumber();
    const queued: RelayedOutboxEntry = {
      opId: e.opId,
      terminalId: e.origin.terminalId,
      ticketId: e.ticketId,
      kind: e.kind,
      // İstemcinin verdiği geçici numara yok sayılır; numarayı ana kasa verir.
      ...(e.open ? { open: { ...e.open, tempNumber } } : {}),
      ...(e.cmd ? { cmd: e.cmd } : {}),
      ...(e.base ? { base: e.base } : {}),
      ...(e.discountRule ? { discountRule: e.discountRule } : {}),
      ...(e.waiterName ? { waiterName: e.waiterName } : {}),
      membershipId: e.membershipId,
      staffName: e.staffName,
      createdAt: e.createdAt,
      offline: true,
      origin: { ...e.origin, hubAt: this.d.now(), ...(typeof this.d.epoch?.() === 'number' ? { hubEpoch: this.d.epoch!()! } : {}) },
      relayed: true,
      ...(hubUnverified ? { hubUnverified: true as const } : {}),
      ...(hubOtherTill ? { hubOtherTill: true as const } : {}),
      ...(hubExcess > 0 ? { hubExcess } : {}),
      ...(this.closesBill(e, hubExcess) ? { closes: true as const } : {}),
    };
    try {
      await this.d.enqueue(queued);
    } catch (err) {
      // Onay reddi ağ zaman aşımı değildir. İç hata metnini veya komutu
      // yanıt ve tekrar günlüğüne kopyalamadan sabit bir gerekçe döndür.
      if ((err as { code?: string } | null)?.code === 'POS_OFFLINE_APPROVAL') {
        return { status: 200, body: this.reject(e, 'APPROVAL_ONLINE', APPROVAL_ONLINE_MESSAGE) };
      }
      if ((err as { code?: string } | null)?.code === 'POS_OUTBOX_FULL') {
        return { status: 200, body: this.reject(e, 'QUEUE_FULL', 'Ana kasanın kuyruğu dolu.') };
      }
      throw err;
    }
    this.recordTable(e);

    // 6. Mutfak fişi (yalnız ilk kabulde; tekrar gelen istek 1. adımda döner, yeniden basılmaz).
    let job: HubKitchenJob | null = null;
    // §24: ödeme buluta fiş sonucu (işaret ya da ana kasanın kararı) belli olmadan gitmez. Kesin kayıt
    // işareti taşır: hemen işlenir (boşsa fişi ana kasa basar). İşaretsiz eski istemci: en çok `payMarkWaitMs` beklenir.
    if (e.cmd?.type === 'PAY' && this.d.awaitPayMarks) {
      await this.d.awaitPayMarks(queued);
      const marks = (e.cmd as { localPrinted?: unknown }).localPrinted;
      if (Array.isArray(marks) && this.d.payMarks) job = await this.d.payMarks(e.opId, marks as string[]).catch(() => null);
    }
    if (e.kind === 'COMMAND' && e.cmd?.type === 'SEND' && this.d.kitchen) {
      try {
        job = this.d.kitchen(queued);
      } catch {
        job = { report: { by: 'hub', done: true, marks: [], missed: [{ station: 'Mutfak', reason: 'NO_KIT' }] } };
      }
    }

    // 7. Yayına yansıt: yanıttaki sürüm bu işlemi içerir.
    const view = this.d.ticket(e.ticketId);
    if (view) this.publish([view]);
    const reply = await this.finish(e, fp, now, this.reply(e, 'accepted', {
      ticket: this.view(e.ticketId, now),
      ...(tempNumber !== undefined ? { tempNumber } : {}),
      ...(hubUnverified ? { paymentUnverified: { otherTill: hubOtherTill } } : {}),
      ...(job ? { print: job.report } : {}),
    }));
    return job?.done ? { ...reply, printing: job.done } : reply;
  }

  /** Ödeme hesabı bitiriyorsa adisyon ana kasada da kapanır: ekranı açık kalan kasiyer ürün ekleyip yeniden para almasın. */
  private closesBill(e: HubEntry, excess: number): boolean {
    const cmd = e.cmd as { type?: string; amount?: unknown } | undefined;
    if (cmd?.type !== 'PAY' || !this.d.autoClose?.()) return false;
    const t = this.d.ticket(e.ticketId)?.ticket;
    const total = t ? t.net ?? t.total : 0;
    return !!t && total > 0 && !t.priceIncomplete && !t.lines.some((l) => l.incomplete) && typeof t.paid === 'number' &&
      typeof cmd.amount === 'number' && t.paid + cmd.amount - excess >= total;
  }

  private otherPaid(e: HubEntry): number {
    return this.d.otherPayments?.(e.ticketId, e.origin.terminalId) ?? 0;
  }

  private view(ticketId: string, now: number): HubTicket | null {
    const v = this.d.ticket(ticketId);
    return v ? this.withLease(v.ticket, now) : null;
  }

  /**
   * Ana kasanın kendi ödemesi de diğer cihazlarla aynı sırada ayrılır.
   * Yazıcı beklenirken sırayı tutma: diğer kasa zaman aşımına düşmeden PAY_BUSY almalı.
   * Son tutar denetimi ve kalıcı kayıt arasında başka komut işlenemez.
   */
  async localPayment<T>(entry: HubEntry, print: () => Promise<void>, commit: (remaining?: number) => Promise<T>): Promise<
    { ok: true; value: T } | { ok: false; response: CommandResponse; printed: boolean }
  > {
    const key = entry.ticketId;
    const cmd = entry.cmd as unknown as Record<string, unknown>;
    let initial: HubTicket | undefined;
    const check = async () => {
      const now = this.d.now();
      const view = this.d.ticket(key);
      initial = view?.ticket;
      if (view && !view.open) return this.reject(entry, 'TICKET_CLOSED', 'Adisyon ana kasada kapanmış.', { ticket: this.view(key, now) });
      return this.reservePay(entry, cmd, now);
    };
    const first = await this.serial(async () => {
      const reply = await check();
      if (reply.result === 'accepted') {
        const held = this.payReservations.get(key);
        if (held) held.localOp = entry.opId;
      }
      return reply;
    });
    if (first.result !== 'accepted') return { ok: false, response: first, printed: false };
    let deadline: ReturnType<typeof setTimeout> | undefined;
    try {
      // Kasa işi normalde en fazla 60 saniyede sonuçlanır. Yanıt hiç gelmezse
      // adisyonu kilitli bırakma ve geciken yazıcı cevabıyla tahsilat başlatma.
      const expired = new Promise<false>(resolve => {
        deadline = setTimeout(() => resolve(false), HUB_LIMITS.payReserveMs);
      });
      if (!await Promise.race([print().then(() => true), expired])) {
        return { ok: false, response: this.reject(entry, 'PAY_STALE', 'Fiş sonucu doğrulanamadı.'), printed: true };
      }
      return await this.serial(async () => {
        const now = this.d.now();
        const view = this.d.ticket(key);
        // Sadece fiş basılırken eklenen kesin ödemeler bakiyeyi azaltabilir.
        // Kalem veya fiyat değişimi, eksik fiyat ve ilk onay öncesindeki farklar engel kalır.
        const current = view?.ticket;
        const previous = initial;
        const paidOnly = previous && current && current.id === previous.id &&
          !previous.priceIncomplete && !current.priceIncomplete && !current.lines.some(l => l.incomplete) &&
          typeof current.paid === 'number' && typeof previous.paid === 'number' && current.paid > previous.paid &&
          (current.net ?? current.total) === (previous.net ?? previous.total) &&
          JSON.stringify(previous.lines) === JSON.stringify(current.lines) &&
          typeof cmd.amount === 'number' && cmd.amount > 0 && !cmd.matchLater && !cmd.approval &&
          (!cmd.mode || cmd.mode === 'AMOUNT') && !Array.isArray(cmd.lines);
        const remaining = paidOnly ? (current.net ?? current.total) - current.paid! : undefined;
        const stale = payStale(paidOnly ? { ...cmd, expectedRemaining: remaining } : cmd, view, this.otherPaid(entry));
        if (this.payReservations.get(key)?.localOp !== entry.opId || (view && !view.open) || stale) {
          const response = this.reject(entry, 'PAY_STALE', stale ?? 'Hesap değişti.', { ticket: this.view(key, now) });
          return { ok: false as const, response, printed: true };
        }
        return { ok: true as const, value: await commit(remaining) };
      });
    } finally {
      clearTimeout(deadline);
      if (this.payReservations.get(key)?.localOp === entry.opId) this.payReservations.delete(key);
    }
  }

  /**
   * Birlikte tahsilde ikinci adisyon: öteki kasalar tahsil edemesin diye ayrılır. `check`, ilk adisyonun
   * kaydı yazılırken (ana kasanın sırası elindeyken) hesabın hâlâ aynı olduğunu söyler.
   */
  async holdPayment(entry: HubEntry): Promise<{ check(): boolean; release(): void } | null> {
    const key = entry.ticketId;
    const cmd = entry.cmd as unknown as Record<string, unknown>;
    const mine = () => this.payReservations.get(key)?.localOp === entry.opId;
    const ok = await this.serial(async () => {
      if (!this.d.ticket(key)?.open || (await this.reservePay(entry, cmd, this.d.now())).result !== 'accepted') return false;
      const held = this.payReservations.get(key);
      if (held) held.localOp = entry.opId;
      return mine();
    });
    if (!ok) return null;
    return {
      check: () => {
        const view = this.d.ticket(key);
        return mine() && !!view?.open && !payStale(cmd, view, this.otherPaid(entry));
      },
      release: () => { if (mine()) this.payReservations.delete(key); },
    };
  }

  /** §24 ödeme ayırması (yalnız bellek; günlüğe ve kuyruğa yazılmaz). */
  private async reservePay(e: HubEntry, cmd: Record<string, unknown>, now: number): Promise<CommandResponse> {
    const who = e.origin.terminalId;
    const max = HUB_LIMITS.payReserveMaxMs;
    for (const [id, r] of this.payReservations) if (!r.localOp && r.until <= now && now >= r.since + 2 * max) this.payReservations.delete(id);
    // charged mevcut ayırmayı, notice önceden ayırma yapılmamış çekimi de işaretler. Hesap değişse de para çekilmiş olabilir.
    if (cmd.cloudPhase === 'charged' || cmd.cloudPhase === 'notice') {
      if (await this.d.cloudPayment?.(e, cmd.cloudPhase).catch(() => false)) return this.reply(e, 'accepted', { cloudHeld: true });
      return this.reject(e, 'PAY_STALE', 'Çekim bildirimi ayırmayla eşleşmedi.');
    }
    if (cmd.cloudPhase === 'result') {
      if (await this.d.cloudPayment?.(e, 'result').catch(() => false)) return this.reply(e, 'accepted', { cloudHeld: true });
      return this.reject(e, 'PAY_STALE', 'Ödeme sonucu ayırmayla eşleşmedi.');
    }
    const known = this.d.ticket(e.ticketId);
    // Çevrimiçi kartta kalanı cloudPayment güncel adisyondan doğrular.
    // Bellekteki eski fiyat bu kontrolü engellemesin. Yerel işlemler öncelikli.
    const online = cmd.cloudPhase === 'onlineHold';
    if ((!known || online) && this.d.otherPriceChanges?.(e.ticketId, who)) {
      return this.reject(e, 'PAY_STALE', 'Başka kasada adisyon değişti. Tutar doğrulanmadan para almayın.');
    }
    const stale = payStale(cmd, online ? null : known, this.otherPaid(e));
    if (stale) return this.reject(e, 'PAY_STALE', stale, { ticket: this.view(e.ticketId, now), ...(known ? {} : { paidElsewhere: true as const }) });
    if (cmd.cloudPhase === 'check') {
      // İkinci kasa yalnızca sorguyu hızlandırabilir. Kararı sunucu verir.
      if (await this.d.cloudPayment?.(e, 'check').catch(() => false)) return this.reply(e, 'accepted');
      return this.reject(e, 'PAY_STALE', 'Kart işlemi bulunamadı.');
    }
    if (cmd.cloudPhase === 'hold') {
      const t = known?.ticket;
      if (!known?.open || !t?.lines.length || t.lines.some(l => l.incomplete) ||
          !Number.isSafeInteger(t.paid) || (t.net ?? t.total) - t.paid! !== cmd.expectedRemaining ||
          Object.keys(t.paidOps ?? {}).length || this.otherPaid(e)) {
        return this.reject(e, 'PAY_STALE', 'Ana kasa kalanı doğrulayamadı. Kart çekmeyin.');
      }
    }
    const held = this.payReservations.get(e.ticketId);
    // Yazıcı yanıtı beklenen gerçek bir tahsilat, geçici bir ayırmadan farklıdır.
    if (held?.localOp) {
      return this.reject(e, 'PAY_BUSY', `Ana kasada ödeme işlemi sürüyor (${held.name}). İşlem bitene kadar para almayın.`, {
        ticket: this.view(e.ticketId, now), paymentInProgress: true, paymentTerminal: held.name,
      });
    }
    // Yeniden açıldığında bellekte ayırma kalmaz. Diske yazılmış fişin
    // sonucu bilinmeden diğer kasaya yeni bir tahsilat izni verilemez.
    if (this.d.pendingAmount) {
      let amount: number | undefined;
      let unreadable = false;
      try { amount = await this.d.pendingAmount(this.d.terminalId, e.ticketId); }
      catch { unreadable = true; }
      if (!unreadable && amount === cmd.amount && (cmd.cloudPhase === 'hold' || cmd.cloudPhase === 'onlineHold') &&
          await this.d.cloudPayment?.(e, 'check').catch(() => false)) {
        // İlk ayırmanın yanıtı yolda kalmış. Aynı işlemi yeniden ayırma.
        return this.reply(e, 'accepted', { cloudHeld: true });
      }
      if (unreadable || amount !== undefined) {
        return this.reject(e, 'PAY_BUSY', 'Ana kasada ödeme belirsiz. Tekrar para almayın.', {
          ticket: this.view(e.ticketId, now), paymentInProgress: true, paymentTerminal: this.d.name,
          paymentUncertain: true, pendingAmount: amount,
        });
      }
    }
    // Başka kasanın geçici ayırmasında kasiyerin o kasaya sorması gerekir.
    if (held && held.until > now && held.terminalId !== who) {
      return this.reject(e, 'PAY_BUSY', `Başka kasada (${held.name}) ödeme alınıyor olabilir. Önce oraya sorun.`, { ticket: this.view(e.ticketId, now) });
    }
    if (cmd.cloudPhase === 'hold' || cmd.cloudPhase === 'onlineHold') {
      if ((held && held.until > now) || !await this.d.cloudPayment?.(e, cmd.cloudPhase).catch(() => false)) {
        return this.reject(e, 'PAY_BUSY', 'Ana kasa tutarı veya bekleyen işlemleri doğrulayamadı. Kart çekmeyin. Bağlantıyı kontrol edip hesabı yenileyin.');
      }
      return this.reply(e, 'accepted', { cloudHeld: true });
    }
    // Aynı cihaz art arda yeniden ayırırsa süre uzar ama ilk ayırmadan en çok `payReserveMaxMs`;
    // sonra ayırma tutulmaz (adisyon süresiz kilitlenmez), bir süre sonra yeniden başlayabilir.
    const mine = held?.terminalId === who ? held : null;
    const since = mine ? mine.since : now;
    const until = Math.min(now + HUB_LIMITS.payReserveMs, since + max);
    const name = e.origin.terminalName?.trim() || e.staffName || 'başka kasa';
    if (!held || mine || held.until <= now) this.payReservations.set(e.ticketId, { terminalId: who, name, since, until: Math.max(until, mine?.until ?? 0) });
    return this.reply(e, 'accepted', { ticket: this.view(e.ticketId, now) });
  }

  private async finish(e: HubEntry, fp: string, now: number, body: CommandResponse): Promise<HubReply<CommandResponse>> {
    if (body.result !== 'rejected' || !TRANSIENT_REJECTS.has(body.code!)) await this.remember(e, fp, body, now);
    return { status: 200, body };
  }

  private async remember(e: HubEntry, fingerprint: string, response: CommandResponse, at: number) {
    await this.d.relayLog.put({ opId: e.opId, fingerprint, terminalId: e.origin.terminalId, response, at });
  }

  /** Günlük budaması (saatte bir, istek yolunda). */
  private async maybePrune(now: number) {
    if (now - this.lastPrune < 3600_000) return;
    this.lastPrune = now;
    await this.d.relayLog.prune(now - HUB_LIMITS.relayLogMs).catch(() => 0);
  }
}
