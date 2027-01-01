/**
 * POS-10a: eşitleyici (docs/pos-cevrimdisi.md §1–3). Kuyruğu adisyon
 * adisyon, SIRAYLA gönderir:
 *
 * - Birden çok hazır işlem varsa toplu uç `POST /pos/replay` (en çok 100);
 *   sunucu bu ucu bilmiyorsa (404) işlemler tek tek eski uçlarla gider.
 * - Her işlem AYNI clientOpId ile gider; sunucu tekrarı tek uygular.
 * - Ağ hatası / 5xx: kayıt silinmez, artan beklemeyle (1, 2, 4 … 30 sn) ve
 *   bağlantı gelince hemen yeniden denenir.
 * - Kuyruktaki eklemenin geçici kalem kimliği (`tmp-…`) sunucunun kalem
 *   kimliğiyle eşlenir ve sonraki komutlar yeniden yazılır.
 * - 409'da `rebase` kuralına göre yeniden uygulanır; uygulanamayan kayıt
 *   çakışma olur ve o adisyonun sonraki işlemleri bekler (diğerleri sürer).
 * - 401: kayıtlar `auth` durumuna geçer; o personelin PIN'i istenir.
 *
 * Ekrandaki etkileşimli komutlar (`submit`) çevrimiçiyken eskisi gibi
 * sunucunun yanıtını bekler; ağ hatasında kuyrukta kalır ve hemen "kuyrukta"
 * diye çözülür (kasiyer beklemez).
 */
import { operationQuote } from './operationQuote';
import { moveDropText } from './tableMove';
import { ApiError } from '../../../api/client';
import type { DroppedNote, Ticket, TicketCommand, TicketResult } from '../../../lib/pos';
import { mergeUnits } from '../../../lib/posOptions';
import { isMoneyCommand } from './moneyOps';
import { kitchenSend, movedKitchenMarks } from './kitchenGuard';
import { printedAtTill, remapPrinted } from './localPrint';
import { discardRows, paymentDecisionKey, resolvePaymentPrint, cmdLineId, cmdLineRefs, isTmpLine, movedFromHub, type NewOutboxEntry, type Outbox, type OutboxEntry, relinkPatch, tmpOwner } from './outbox';
import { CASH_DECISION_NOTICE, type ConflictInfo, type ConflictOption, LINE_COMMANDS, lineUnchanged, type OpError, paymentReview, rebase, ticketNoteChanged, toOpError, writesLineNote } from './rebase';
import { transferredPaymentProof } from './paymentProof';
import { losesSent } from './snapshots';

export const REPLAY_MAX = 100;
export const BACKOFF_MAX_MS = 30_000;
const MAX_REBASES = 3;

export interface OpenBody {
  clientOpId: string;
  id?: string;
  tableId?: string;
  guestCount?: number; guests?: import('../../../lib/pos').GuestMix;
  customerName?: string;
  offline?: true;
  clientAt?: string;
  tempNumber?: number;
}

export type ReplayCommandBody = TicketCommand & { clientOpId: string; version: number; offline?: true; clientAt?: string; pricedAt?: string };

/** Yerel merkez: aktarılan işlemin asıl cihazı ve personeli (`POST /pos/hub/replay`). */
export interface ReplayOrigin {
  terminalId: string;
  membershipId: string;
  staffName?: string;
  deviceTime?: string;
  sig: string;
  /** İmzalayan cihaz anahtarının dönemi (varsa olduğu gibi aktarılır). */
  epoch?: number;
  lines?: { tmp: string; id: string }[];
  hubAt?: number;
  hubEpoch?: number;
}

export type ReplayOp = ({ kind: 'OPEN'; body: OpenBody } | { kind: 'COMMAND'; ticketId: string; body: ReplayCommandBody }) & { origin?: ReplayOrigin };

/** Eşitleyicinin aktarılmış (başka cihazdan gelen) kayıtlar için kullandığı jeton yerine geçen işaret. */
export const HUB_RELAY_TOKEN = '\u0000hub';

/** Aktarım ucunun işlem başına hata kodları: kullanıcıya açık metin, kayıt çakışma listesinde kalır. */
const HUB_CODE_TEXT: Record<string, string> = {
  HUB_SIG_INVALID: 'imzası doğrulanamadı',
  HUB_ORIGIN_FOREIGN: 'gönderen cihaz bu şubenin terminali değil',
  HUB_STAFF_NOT_ALLOWED: 'personel bu şubede etkin değil ya da işlemin yapıldığı cihazda internet varken PIN ile giriş kaydı yok (o cihazda bir kez internet varken giriş yapmalı)',
  HUB_ONLINE_ONLY: 'bu işlem ana kasa üzerinden aktarılamaz',
  HUB_ORIGIN_REQUIRED: 'köken bilgisi eksik',
  HUB_BAD_OP: 'işlem eksik',
  HUB_NOT_HUB: 'bu kasa artık şubenin ana kasası değil',
  HUB_EPOCH: 'ana kasa anahtarı yenilendi',
};

/** Aktarılan kaydın hatası: kaynağı ve nedeni kasiyere açık yazılır. */
export function relayedError(err: OpError, e: Pick<OutboxEntry, 'staffName'>): OpError {
  const why = (err.code && HUB_CODE_TEXT[err.code]) || err.message || 'bulut kabul etmedi';
  return { ...err, message: `Başka kasadan gelen işlem (${e.staffName}) buluta aktarılamadı: ${why}.` };
}

/**
 * Ana kasa değişti ya da anahtar dönemi yenilendi: kesin ret değil. Kayıt
 * silinmez, çakışmaya düşmez; görünür biçimde bekler ve aralıklı yeniden
 * denenir (sunucu eski ana kasaya sınırlı süre izin verir).
 */
export const HUB_HANDOVER_CODES = new Set(['HUB_NOT_HUB', 'HUB_EPOCH']);
/** Ana kasa değişince yeniden deneme aralığı. */
export const HUB_HANDOVER_RETRY_MS = 60_000;
/** Kilit ekranındaki ana kasa adisyonu okuyamadığında yeniden bakma aralığı. */
export const HUB_READ_RETRY_MS = 30_000;
/** Aktarılan kaydın adisyonu terminal kimliğiyle okunamıyor (sunucuda böyle bir uç yok). */
export const HUB_READ_NEEDS_STAFF = 'HUB_READ_NEEDS_STAFF';
/** `POST /pos/hub/tickets` bir istekte en çok bu kadar adisyon sorar (sunucu sınırı). */
export const HUB_TICKETS_MAX = 100;

/**
 * Aktarılmış kaydın çakışmasında sunulamayan seçenekler: imzalanan gövdeyi
 * (adisyon kimliği dahil) değiştirir ya da asıl personelin oturumunu ister.
 */
const ORIGIN_ONLY_OPTIONS = new Set<ConflictOption>(['to_new_ticket', 'add_to_table_ticket', 'takeover']);
export const AT_ORIGIN_TEXT = 'Asıl cihazda çözülecek.';

/** Aktarılmış kaydın çakışması: ana kasada görünür kalır, taşıma asıl cihazın kopyasıyla yapılır. */
export function relayedConflict<T extends Pick<ConflictInfo, 'options' | 'message'>>(c: T): T & { atOrigin?: true } {
  const options = c.options.filter((o) => !ORIGIN_ONLY_OPTIONS.has(o));
  if (options.length === c.options.length) return c;
  return { ...c, options: options.length ? options : ['discard'], message: `${c.message} ${AT_ORIGIN_TEXT}`, atOrigin: true };
}

/** §24: `POS_HUB_PAY_RACE` en çok bu kadar kendiliğinden yeniden denenir. */
export const PAY_RACE_MAX_ATTEMPTS = 5;

export const RELAYED_PAY_TEXT = 'Para alınmış ödeme: silinemez; asıl cihazda ya da yönetici çözecek.';

/** §24: aktarılmış ödemenin çakışması: "at/sil" yok, yalnız yeniden dene. */
export function relayedPayConflict<T extends Pick<ConflictInfo, 'options' | 'message'>>(c: T): T & { atOrigin: true } {
  const options = c.options.filter((o) => o !== 'discard' && !ORIGIN_ONLY_OPTIONS.has(o));
  return { ...c, options: options.length ? options : ['retry'], message: c.message.includes(RELAYED_PAY_TEXT) ? c.message : `${c.message} ${RELAYED_PAY_TEXT}`, atOrigin: true };
}

type MoveDrop = { code: string; message: string };

export interface ReplayResult {
  dropped?: MoveDrop;
  opId: string;
  status: 'ok' | 'duplicate' | 'error' | 'skipped';
  ticket?: Ticket;
  /** ADD_ITEM: sunucunun eklediği / birleştirdiği üst kalemler, sırayla (tekrar gelen istekte de). */
  addedLineIds?: string[];
  /** k5-kapanis (9): sunucunun ayıkladığı kapsam dışı hazır notlar (yalnız varsa). */
  droppedNotes?: DroppedNote[];
  error?: OpError;
  /** §24: ana kasadan gelen nakdin işlenemeyen kısmı kasa farkına yazıldı. */
  held?: { applied: number; amount: number; reason: string; cashDiffId: string; resolution?: string };
  /** §24: ana kasadan gelen nakit güncel kalanla işlendi. */
  rebased?: { amount: number; expectedRemaining: number | null; remaining: number; change: number };
}

/** POS-10b: `GET /pos/ops/:clientOpId` yanıtı. */
export interface OpStatus {
  hidden?: boolean;
  acceptsStartedBy?: boolean;
  acceptsCashStarter?: boolean;
  acceptsDeviceReturn?: boolean;
  abandoned?: { at: string; byName: string; returnedOnDevice?: { at: string; byName: string; approvedBy: string } | null };
  clientOpId: string;
  applied: boolean;
  type?: string;
  ticketId?: string;
  ticket?: Ticket | null;
  payment?: { id: string; originalPaymentMethodId?: string | null; paymentMethodId?: string | null; tip?: number; kind: string; name: string; amount: number; tendered: number | null; change: number; status: string; offline: boolean; matchStatus: string | null } | null;
  cashDiffRest?: OpStatus['cashDiff'];
  cashDiff?: { id: string; amount: number; resolution: string; reason: string } | null;
  print?: { status: string; jobs: { id: string; kind: string; status: string; revision?: string; errorCode?: string | null; retrying?: boolean; nextAttemptAt?: string | null; printerName: string | null; error: string | null }[] } | null;
}

/** POS-10b: `POST /pos/offline/cash-diffs` gövdesi. */
export interface CashDiffBody {
  clientOpId: string;
  ticketId?: string;
  paymentMethodId?: string;
  amount: number;
  resolution: 'REFUNDED' | 'KEPT';
  reason: 'TICKET_CLOSED' | 'AMOUNT_CHANGED' | 'OVERPAID';
  note?: string;
  clientAt?: string;
}

export interface SyncTransport {
  open(body: OpenBody, token: string): Promise<TicketResult>;
  command(ticketId: string, body: ReplayCommandBody, token: string): Promise<TicketResult & { addedLineIds?: string[] }>;
  replay(ops: ReplayOp[], token: string): Promise<{ results: ReplayResult[] }>;
  /** Yerel merkez: ana kasanın taşıdığı işlemler (terminal anahtarıyla; personel oturumu gerekmez). */
  hubReplay?(ops: ReplayOp[], sentAt: number): Promise<{ results: ReplayResult[] }>;
  /**
   * Ana kasa: aktarılacak adisyonların yalnız sürümü ve durumu, terminal
   * kimliğiyle (`POST /pos/hub/tickets`; personel oturumu gerekmez).
   */
  hubTickets?(ids: string[]): Promise<{ tickets: { id: string; version: number; status: string }[] }>;
  getTicket(id: string, token: string): Promise<Ticket>;
  /** Devral. */
  takeover(id: string, token: string): Promise<{ ticket: Ticket }>;
  /** Masadaki açık adisyon (masa dolu çakışmasında). */
  tableTicket(tableId: string, token: string): Promise<Ticket | null>;
  /** POS-10b: işlem bu anahtarla uygulandı mı (yanıtı kaybolan ödeme yeniden gönderilmeden önce). Eski sunucuda yok (404). */
  opStatus?(opId: string, token: string): Promise<OpStatus>;
  /** POS-10b: kasa farkı kaydı (tekil, `clientOpId`). */
  cashDiff?(body: CashDiffBody, token: string): Promise<unknown>;
}

export type SyncEvent =
  /** k5-kapanis (9): `droppedNotes` yalnız sonucu bekleyen ekran yokken (kuyruktan sonradan giden işlem) dolar. */
  | { type: 'hubMoveRejected'; entry: OutboxEntry; message: string }
  | { type: 'hubMoneyRejected'; entry: OutboxEntry; message: string }
  | { type: 'moveDropped'; entry: OutboxEntry; ticket: Ticket; reason: MoveDrop }
  | { type: 'sent'; entry: OutboxEntry; ticket: Ticket; duplicate: boolean; droppedNotes?: DroppedNote[] }
  | { type: 'remap'; from: string; to: string }
  | { type: 'opened'; from: string; ticketId: string; tempNumber?: number; number: number }
  | { type: 'lines'; ticketId: string; map: Record<string, string> }
  | { type: 'retry'; entry: OutboxEntry; error: OpError }
  | { type: 'conflict'; entry: OutboxEntry; conflict: ConflictInfo }
  | { type: 'auth'; membershipId: string; staffName: string; count: number }
  | { type: 'resolved'; entry: OutboxEntry; option: ConflictOption }
  | { type: 'discarded'; entries: OutboxEntry[]; reason: ConflictOption | 'auth' }
  | { type: 'moved'; from: string; to: string; tempNumber: number; count: number }
  /** POS-10b: kuyruktaki ödeme kasa farkına yazıldı (adisyona işlenmedi). */
  | { type: 'cashdiff'; entry: OutboxEntry; amount: number; resolution: 'REFUNDED' | 'KEPT' }
  /** §24: ana kasadan gelen nakit güncel kalanla işlendi ya da (kısmen) kasa farkına yazıldı. */
  | { type: 'hubpay'; entry: OutboxEntry; held?: NonNullable<ReplayResult['held']>; rebased?: NonNullable<ReplayResult['rebased']>; hubRejected?: OpError; manager?: OpError }
  | { type: 'paymentVerified'; entry: OutboxEntry; transferred?: true; outcome: 'paid' | 'refunded' | 'voided' | 'kept' | 'partialKept' | 'partialRefund' }
  /** Yanıtı kaybolmuş olabilecek işlem sunucuya soruldu. */
  | { type: 'probed'; entry: OutboxEntry; applied: boolean }
  | { type: 'drained'; remaining: number };

export type SendOutcome = { status: 'ok'; ticket: Ticket; /** Sunucu yanıtının tamamı (POS-4b `campaignChoices`, `undo` …). */ result?: TicketResult } | { status: 'queued'; entry: OutboxEntry | undefined };

export interface SyncDeps {
  outbox: Outbox;
  transport: SyncTransport;
  /** Kaydı oluşturan personelin oturum jetonu (yoksa `auth`). */
  tokenFor(membershipId: string): string | null;
  isOffline(): boolean;
  canTakeover(): boolean;
  /** Sunucudan gelen her güncel adisyon. */
  onTicket(t: Ticket): void;
  beforeRemove?(entry: OutboxEntry, ticket: Ticket, dropped?: MoveDrop): Promise<void>;
  /** Ödeme ve adisyon kopyasını aynı işlemde doğrulayıp kaldır. */
  finishTransfer?(entry: OutboxEntry): Promise<boolean>;
  onEvent(e: SyncEvent): void;
  newId(): string;
  assignTempNumber(): Promise<number>;
  backoffBaseMs?: number;
  backoffMaxMs?: number;
  now?(): number;
  /**
   * Cihazda tek gönderici (sekmeler arası; `navigator.locks`). Kilit başka
   * sekmedeyse `null` döner ve bu tur atlanır.
   */
  exclusive?<T>(fn: () => Promise<T>): Promise<T | null>;
  /** Aktarılmış kaydın adisyonunu okumak için (kendi personeli yoksa) girişli personelin jetonu. */
  anyToken?(): string | null;
  /** Yerel merkez (istemci): kayıt ana kasa yolunda; bu turda gönderilmez, adisyonu bekler. */
  holdEntry?(e: OutboxEntry): boolean;
  /**
   * Geçici kalem → sunucu kalemi eşlemesinin kalıcı yeri. Sayfa yenilense de
   * ana kasa, eklemesi çoktan eşitlenmiş `tmp-…` kalemli aktarılmış komutu
   * çevirebilsin (imza eşlemesiyle birlikte).
   */
  aliasStore?: { load(): Promise<[string, string][]>; save(pairs: [string, string][]): Promise<void> };
  /**
   * Bu cihaz şu an şubenin ana kasası mı (yerel merkez). Ana kasası değiştirilen
   * eski ana kasa, elindeki aktarılmış kayıtları sunucunun tanıdığı süre boyunca
   * göndermeyi sürdürür; süre dolunca (`HUB_NOT_HUB`, artık ana kasa değilken)
   * kayıtlar "asıl cihazda çözülecek" olarak kalır.
   */
  isHub?: () => boolean;
}

/** Kalıcı kalem eşlemesinde tutulan en çok kayıt. */
const ALIAS_KEEP = 2000;

interface Waiter {
  resolve(o: SendOutcome): void;
  reject(err: unknown): void;
}

/** Eklemenin ürettiği geçici kalem kimlikleri (iyimser görünümle aynı sıra). */
export function tmpIdsOf(cmd: Extract<TicketCommand, { type: 'ADD_ITEM' }>, opId: string): string[] {
  return cmd.units?.length ? mergeUnits(cmd.units).map((_, k) => `tmp-${opId}-${k}`) : [`tmp-${opId}`];
}

/**
 * Geçici kalem → sunucu kalemi. Sunucu `addedLineIds` verdiyse (POS-10a) yalnız
 * o kullanılır. Eski sunucuda yedek: komuttan hemen önceki TAM hal (kalemli,
 * sürümü bir eksik) ile fark; emin olunamıyorsa (tekrar, özet, sürüm atlamış)
 * eşleme yapılmaz — o kaleme bağlı komut çakışma olarak sorulur.
 */
export function lineMapFor(
  prev: Ticket | null | undefined,
  next: Ticket,
  cmd: Extract<TicketCommand, { type: 'ADD_ITEM' }>,
  opId: string,
  addedLineIds: string[] | undefined,
  duplicate: boolean,
): Record<string, string> {
  const tmpIds = tmpIdsOf(cmd, opId);
  if (addedLineIds?.length) {
    const map: Record<string, string> = {};
    tmpIds.forEach((tmp, k) => {
      const id = addedLineIds[k] ?? addedLineIds[addedLineIds.length - 1];
      if (id) map[tmp] = id;
    });
    return map;
  }
  if (duplicate || !prev || !Array.isArray(prev.lines) || !Array.isArray(next.lines) || prev.version !== next.version - 1) return {};
  if (cmd.customItem) return {}; // Katalog kimliği yok. Yalnız addedLineIds güvenilir.
  return mapAddedLines(prev, next, cmd, opId);
}

/** Ekleme sonrası geçici kalem kimliklerinin sunucudaki karşılıkları (fark ile; eski sunucu yedeği). */
export function mapAddedLines(prev: Ticket | null | undefined, next: Ticket, cmd: Extract<TicketCommand, { type: 'ADD_ITEM' }>, opId: string): Record<string, string> {
  const tmpIds = cmd.units?.length ? mergeUnits(cmd.units).map((_, k) => `tmp-${opId}-${k}`) : [`tmp-${opId}`];
  const prevQty = new Map((prev?.lines ?? []).map((l) => [l.id, l.quantity]));
  const sameItem = (l: { menuItemId: string | null }) => !cmd.menuItemId || l.menuItemId === cmd.menuItemId;
  const fresh = next.lines.filter((l) => !prevQty.has(l.id) && sameItem(l));
  const grown = next.lines.filter((l) => prevQty.has(l.id) && sameItem(l) && l.quantity > (prevQty.get(l.id) ?? 0));
  const map: Record<string, string> = {};
  tmpIds.forEach((tmp, k) => {
    const target = fresh[k] ?? grown[0] ?? fresh[fresh.length - 1];
    if (target) map[tmp] = target.id;
  });
  return map;
}

export function backoffMs(attempts: number, base = 1000, max = BACKOFF_MAX_MS): number {
  return Math.min(max, base * 2 ** Math.max(0, attempts - 1));
}

const isApiNotFoundRoute = (err: unknown) => err instanceof ApiError && err.status === 404 && !err.code;
const isUuid = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

/** v4 işlem kimliğinden kalan ödeme zinciri. v8 alanında son 48 bit
 * her kısmi iadede bir artar. Kesintiden sonra da aynı kimlik türetilir. */
export function remainingPaymentId(opId: string): string {
  if (!isUuid(opId)) throw new ApiError(400, 'Ödeme işlem kimliği geçersiz.', 'POS_PAYMENT_ID_INVALID');
  const seq = (parseInt(opId.slice(-12), 16) + 1) % 2 ** 48;
  return opId.slice(0, 14) + '8' + opId.slice(15, -12) + seq.toString(16).padStart(12, '0');
}

/** Eksik toplu yanıtta kuyruk zamanlayıcısız kalmasın. Aynı anahtarlarla yeniden denenecek. */
function completeReplay(batch: OutboxEntry[], results: ReplayResult[]): boolean {
  if (!Array.isArray(results) || !results.some(r => r.status !== 'skipped')) return false;
  return batch.every(e => {
    const result = results.find(r => r.opId === e.opId);
    switch (result?.status) {
      case 'skipped': return true;
      case 'error': return !!result.error;
      case 'ok':
      case 'duplicate': return !!result.ticket;
      default: return false;
    }
  });
}

/** Kesintide yapılmış, tutarı değiştirmeyen işlem: uygulanamazsa düşer, arkasındaki nakit durmaz. */
const droppable = (e: OutboxEntry) => e.offline && (e.cmd?.type === 'MOVE_TABLE' || e.cmd?.type === 'SET_WAITER');

export class SyncEngine {
  private known = new Map<string, Ticket>();
  /** Ana kasa, kilit ekranı: adisyonun yalnız sürümü (`hubTickets`); yalnız aktarım gövdesi için. */
  private heads = new Map<string, { version: number; status: string }>();
  private aliases = new Map<string, string>();
  private ticketAliases = new Map<string, string>();
  private waiters = new Map<string, Waiter>();
  private running: Promise<void> | null = null;
  private again = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private replaySupported = true;
  private stopped = false;
  private markChain: Promise<unknown> = Promise.resolve();
  /** Bir sonraki denemeden önce sunucuya sorulmuş işlem anahtarları. */
  private probed = new Set<string>();
  /** Kalıcı kalem eşlemesi yüklendi (yoksa hemen). */
  private readonly aliasesReady: Promise<void>;
  private aliasSave: Promise<unknown> = Promise.resolve();

  constructor(private readonly d: SyncDeps) {
    this.aliasesReady = d.aliasStore
      ? d.aliasStore
          .load()
          .then((pairs) => {
            for (const [tmp, real] of pairs ?? []) if (isTmpLine(tmp) && typeof real === 'string' && !this.aliases.has(tmp)) this.aliases.set(tmp, real);
          })
          .catch(() => undefined)
      : Promise.resolve();
  }

  /** Eşlenen geçici kalemler (bellek + kalıcı). */
  private rememberAliases(map: Record<string, string>) {
    for (const [tmp, real] of Object.entries(map)) this.aliases.set(tmp, real);
    const store = this.d.aliasStore;
    if (!store) return;
    while (this.aliases.size > ALIAS_KEEP) this.aliases.delete(this.aliases.keys().next().value as string);
    const pairs = [...this.aliases.entries()].filter(([tmp]) => isTmpLine(tmp));
    this.aliasSave = this.aliasSave.then(() => store.save(pairs)).catch(() => undefined);
  }

  /** Kaydın kalem kimlikleri bilinen sunucu kimliklerine (aktarılmışsa imza eşlemesiyle). */
  private relinked<T extends Pick<OutboxEntry, 'cmd' | 'base' | 'origin'>>(e: T): T {
    const p = relinkPatch(e, (id) => this.aliases.get(id));
    return p ? { ...e, ...p } : e;
  }

  private now() {
    return this.d.now?.() ?? Date.now();
  }

  /** Bilinen son sunucu hali (yalnız daha yeni sürüm alınır). */
  noteTicket(t: Ticket) {
    const prev = this.known.get(t.id);
    if (!prev || t.version > prev.version || (t.version === prev.version && !losesSent(prev, t))) this.known.set(t.id, t);
  }

  forgetTransferredTicket(id: string) {
    this.known.delete(id);
  }

  knownTicket(id: string): Ticket | undefined {
    return this.known.get(id);
  }

  /** Bilinen bütün sunucu halleri (yerel merkez yayını). */
  knownTickets(): Ticket[] {
    return [...this.known.values()];
  }

  /** Yerel merkez: ana kasa kaydı kesin reddetti; kayıt görünür çakışma olur (sonsuz denenmez). */
  async rejectFromHub(seq: number, err: OpError): Promise<void> {
    const e = this.d.outbox.find(seq);
    if (!e || e.state === 'sending') return;
    // Sadece açık ret. Yanıtsız veya kimliği çakışan işlemi kendiliğinden silme.
    if (droppable(e) && (e.cmd?.type !== 'MOVE_TABLE' || e.cmd.fromTableId !== undefined) &&
        (err.code === 'MOVE_REFUSED' || err.code === 'ONLINE_ONLY' || err.code === 'TICKET_CLOSED')) {
      await this.d.outbox.remove(e.seq);
      this.d.onEvent({ type: 'hubMoveRejected', entry: e, message: err.message });
      this.settle(e.opId, { error: new ApiError(err.status, err.message, err.code) });
      return;
    }
    // Ana kasa hesabı değiştirmedi, para da alınmadı: kasiyer güncel hesapla yeniden dener.
    if (isMoneyCommand(e.cmd) && (err.code === 'MONEY_REFUSED' || err.code === 'TICKET_VERSION' || err.code === 'TICKET_CLOSED')) {
      await this.d.outbox.remove(e.seq);
      this.d.onEvent({ type: 'hubMoneyRejected', entry: e, message: err.message });
      this.settle(e.opId, { error: new ApiError(409, err.message, err.code) });
      return;
    }
    // §24: ana kasanın reddettiği nakit ödeme silinemez (para alınmıştır); kendi
    // kuyruğunda kalır, internet gelince buluta gider (fazlası kasa farkı olur).
    if (e.cmd?.type === 'PAY') {
      await this.d.outbox.updateMany([seq], () => ({ noRelay: true, relay: undefined }));
      const cur = this.d.outbox.find(seq) ?? e;
      this.d.onEvent({ type: 'hubpay', entry: cur, hubRejected: err });
      return;
    }
    await this.toConflict(e, err, { kind: 'rejected', options: ['discard'] });
  }

  /** Eşitlenmiş geçici kalemin sunucudaki kimliği. */
  alias(lineId: string): string {
    return this.aliases.get(lineId) ?? lineId;
  }

  /** İstemci kimlikli adisyonun sunucudaki kimliği (sunucu kimliği kabul etmediyse). */
  ticketAlias(id: string): string {
    return this.ticketAliases.get(id) ?? id;
  }

  /** Komuttaki eşlenmiş geçici kalemler (`lineId`, `lineIds`). Aktarılmış kayıt için değil: `relinked`. */
  aliasCmd(cmd: TicketCommand): TicketCommand {
    return relinkPatch({ cmd }, (id) => this.aliases.get(id))?.cmd ?? cmd;
  }

  /** Ekran bu işlemin sonucunu bekliyor mu. */
  isAwaited(opId: string): boolean {
    return this.waiters.has(opId);
  }

  get busy(): boolean {
    return !!this.running;
  }

  /** Kuyruğa girerken: sunucu kimliği, kesikse `offline` işareti ve açılışın geçici numarası. */
  private async prepare(entry: NewOutboxEntry): Promise<NewOutboxEntry> {
    await this.aliasesReady;
    const offline = entry.offline || this.d.isOffline();
    let open = entry.open;
    if (entry.kind === 'OPEN' && open && !open.tempNumber && offline) open = { ...open, tempNumber: await this.d.assignTempNumber() };
    // Aktarılmış kayıtta adisyon kimliği imzanın parçasıdır: değişmez. Kalem
    // kimliği değişirse imza eşlemesi (`origin.lines`) de birlikte yazılır.
    return { ...this.relinked(entry), ticketId: entry.relayed ? entry.ticketId : this.ticketAlias(entry.ticketId), offline, open };
  }

  private addChain: Promise<unknown> = Promise.resolve();

  /**
   * Kayıtlar istendikleri sırayla yazılır. Açılış geçici numara beklerken art arda
   * dokunulan ürün onun önüne geçerse sunucu adisyonu bulamaz, arkasındaki ödeme de takılır.
   */
  private add(entry: NewOutboxEntry, also?: NewOutboxEntry): Promise<OutboxEntry> {
    const run = this.addChain.then(async () => also
      ? (await this.d.outbox.addTogether([await this.prepare(entry), await this.prepare(also)]))[0]
      : this.d.outbox.add(await this.prepare(entry)));
    this.addChain = run.catch(() => undefined);
    return run;
  }

  /** Kuyruğa yazar ve (bağlantı varsa) gönderir; sonuç: sunucunun adisyonu ya da "kuyrukta". */
  async submit(entry: NewOutboxEntry, also?: NewOutboxEntry): Promise<{ stored: OutboxEntry; outcome: Promise<SendOutcome> }> {
    let stored = await this.add(entry, also);
    // Yazılırken bağlantı koptuysa çevrimdışı işaretlenir.
    if (this.d.isOffline() && !stored.offline) {
      await this.markOffline();
      stored = this.d.outbox.find(stored.seq) ?? stored;
    }
    const outcome = new Promise<SendOutcome>((resolve, reject) => this.waiters.set(stored.opId, { resolve, reject }));
    this.d.outbox.touch();
    if (this.d.isOffline()) this.settle(stored.opId, { status: 'queued', entry: stored });
    else this.kick();
    return { stored, outcome };
  }

  /** Beklemeden kuyruğa yazar. */
  async enqueue(entry: NewOutboxEntry): Promise<OutboxEntry> {
    let stored = await this.add(entry);
    if (this.d.isOffline() && !stored.offline) {
      await this.markOffline();
      stored = this.d.outbox.find(stored.seq) ?? stored;
    }
    if (!this.d.isOffline()) this.kick();
    return stored;
  }

  private settle(opId: string, outcome: SendOutcome | { error: unknown }) {
    const w = this.waiters.get(opId);
    if (!w) return;
    this.waiters.delete(opId);
    if ('error' in outcome) w.reject(outcome.error);
    else w.resolve(outcome);
    this.d.outbox.touch();
  }

  kick() {
    if (this.stopped) return;
    void Promise.resolve().then(() => this.drain());
  }

  /** Bağlantı koptu: gönderilemeyen kayıtlar çevrimdışı işaretlenir (açılışlar geçici numara alır). */
  markOffline(): Promise<void> {
    // Tek sıra: aynı açılış iki kez numara almasın.
    const run = this.markChain.then(async () => {
      await this.d.outbox.flush();
      for (const e of this.d.outbox.entries()) {
        if (e.offline || e.state === 'sending') continue;
        const open = e.kind === 'OPEN' && e.open && !e.open.tempNumber ? { ...e.open, tempNumber: await this.d.assignTempNumber() } : e.open;
        await this.d.outbox.update(e.seq, { offline: true, open });
      }
    });
    this.markChain = run.catch(() => undefined);
    return run;
  }

  /** Bağlantı geldi: beklemeler sıfırlanır, hemen gönderilir. */
  async wake() {
    const waiting = this.d.outbox.entries().filter((e) => e.state === 'queued' && e.nextAt);
    if (waiting.length) await this.d.outbox.updateMany(waiting.map((e) => e.seq), () => ({ nextAt: undefined }));
    this.kick();
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  start() {
    this.stopped = false;
  }

  /** Kuyruğu gönderir (tek uçuş: çalışıyorsa bitince bir tur daha). */
  drain(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    let reachedLimit = false;
    const work = async () => {
      // Başka sekme göndermiş/silmiş olabilir: kilit altında depodaki hal esastır.
      if (this.d.exclusive) await this.d.outbox.reload();
      do {
        this.again = false;
        let rounds = 0;
        while (rounds < 200 && !this.stopped && !this.d.isOffline()) {
          if (!(await this.round())) break;
          rounds++;
        }
        // Uzun kuyrukta kilidi bırak, kalanları yeni satış beklemeden sürdür.
        reachedLimit = rounds === 200 && this.d.outbox.size > 0;
      } while (this.again && !this.stopped && !this.d.isOffline());
      return true;
    };
    this.running = (async () => {
      let busyElsewhere = false;
      try {
        await this.d.outbox.ready;
        busyElsewhere = (this.d.exclusive ? await this.d.exclusive(work) : await work()) === null;
      } finally {
        this.running = null;
        // Gönderilemeyen etkileşimli işlemler: kuyrukta.
        for (const opId of [...this.waiters.keys()]) {
          const e = this.d.outbox.byOp(opId);
          this.settle(opId, { status: 'queued', entry: e });
        }
        if (!busyElsewhere) this.d.onEvent({ type: 'drained', remaining: this.d.outbox.size });
        this.schedule(busyElsewhere || reachedLimit);
      }
    })();
    return this.running;
  }

  private schedule(retrySoon = false) {
    if (this.stopped || this.d.isOffline()) return;
    if (retrySoon) {
      // Kilit başka sekmede veya tur sınırına ulaşıldı.
      this.timer = setTimeout(() => {
        this.timer = null;
        void this.drain();
      }, 2000);
      return;
    }
    // Bir adisyonun sonraki kaydı, ilk kayıt ilerlemeden gönderilemez.
    const seen = new Set<string>();
    let next = Infinity;
    for (const e of this.d.outbox.entries()) {
      if (seen.has(e.ticketId)) continue;
      seen.add(e.ticketId);
      if (e.state === 'queued' && e.nextAt) next = Math.min(next, e.nextAt);
    }
    if (next === Infinity) return;
    const delay = Math.max(0, next - this.now());
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.drain();
    }, delay);
  }

  /** Bir gönderim turu; ilerleme olduysa true. */
  private async round(): Promise<boolean> {
    const now = this.now();
    const blocked = new Set<string>();
    const batch: OutboxEntry[] = [];
    const versioned = new Set<string>();
    const needFetch = new Map<string, { token: string; entry: OutboxEntry }>();
    const needHeads = new Map<string, OutboxEntry>();
    const probes: { entry: OutboxEntry; token: string }[] = [];
    let token: string | null = null;
    let progressed = false;
    await this.aliasesReady;

    // Açılışı eşitlenmiş adisyona sonradan yazılan kayıtlar sunucu kimliğine (aktarılmış kayıt hariç: imza).
    for (const [from, to] of this.ticketAliases) {
      if (this.d.outbox.entries().some((e) => e.ticketId === from && !e.relayed)) await this.d.outbox.rewriteTicketId(from, to);
    }

    for (const e of this.d.outbox.entries()) {
      if (batch.length >= REPLAY_MAX) break;
      if (blocked.has(e.ticketId)) continue;
      if (e.state !== 'queued') {
        blocked.add(e.ticketId);
        continue;
      }
      if (e.nextAt && e.nextAt > now) {
        blocked.add(e.ticketId);
        continue;
      }
      // İkinci kasa: ana kasa yolundaki / ana kasanın kabul ettiği kayıt şimdilik buradan gönderilmez.
      if (this.d.holdEntry?.(e)) {
        blocked.add(e.ticketId);
        continue;
      }
      if (e.relayed && !e.origin?.sig) {
        await this.toConflict(e, relayedError({ status: 400, code: 'HUB_ORIGIN_REQUIRED', message: '' }, e), { kind: 'rejected', options: ['discard'] });
        progressed = true;
        blocked.add(e.ticketId);
        continue;
      }
      const tok = e.relayed ? HUB_RELAY_TOKEN : this.d.tokenFor(e.membershipId);
      if (!tok) {
        await this.markAuth(e.membershipId, e.staffName);
        blocked.add(e.ticketId);
        continue;
      }
      if (token && tok !== token) {
        blocked.add(e.ticketId);
        continue;
      }
      const lid = cmdLineId(e.cmd);
      const tmpRefs = e.kind === 'COMMAND' ? cmdLineRefs(e.cmd).filter(isTmpLine) : [];
      if (tmpRefs.some((id) => this.aliases.has(id))) {
        // Ekleme bu kayıt yazılırken eşitlenmiş: geçici kimlik sunucununkine yazılır (aktarılmışsa
        // imza eşlemesiyle birlikte), sonraki turda gider.
        const patch = relinkPatch(e, (id) => this.aliases.get(id));
        if (patch) await this.d.outbox.update(e.seq, patch);
        progressed = true;
        blocked.add(e.ticketId);
        continue;
      }
      if (tmpRefs.length) {
        // Geçici kalem: onu üreten ekleme gönderilip eşlenene kadar bekler.
        if (tmpRefs.some((id) => { const owner = tmpOwner(id); return !owner || !this.d.outbox.byOp(owner); })) {
          await this.toConflict(e, { status: 400, message: 'Bu işlemin kalemi artık kuyrukta değil (ekleme vazgeçildi).' }, { kind: 'rejected', options: ['discard'] });
          progressed = true;
        }
        blocked.add(e.ticketId);
        continue;
      }
      const known = this.known.get(e.ticketId);
      // Önceki komut da notu değiştirmiş olabilir. Sonucunu görmeden yeni notu aynı pakete alma.
      const verifyNote = e.base?.note !== undefined &&
        (e.cmd?.type === 'SET_TICKET_NOTE' || (writesLineNote(e.cmd) && !e.base.fromTmp));
      if (verifyNote && versioned.has(e.ticketId)) {
        blocked.add(e.ticketId);
        continue;
      }
      const changedTarget = known && (ticketNoteChanged(e, known) || (e.cmd && LINE_COMMANDS.has(e.cmd.type) && e.base && !e.base.fromTmp
        && !lineUnchanged(e.base, known.lines.find((l) => l.id === lid))));
      // Kalemdeki fark, yanıtı kaybolan kendi komutumuzdan kaynaklanmış olabilir.
      const needsProbe = !e.relayed && (e.cmd?.type === 'PAY' || changedTarget) && e.maybeSent && !this.probed.has(e.opId) && this.d.transport.opStatus;
      if ((needsProbe || changedTarget) && versioned.has(e.ticketId)) {
        blocked.add(e.ticketId);
        continue;
      }
      if (needsProbe) {
        probes.push({ entry: e, token: tok });
        blocked.add(e.ticketId);
        continue;
      }
      if (changedTarget) {
        await this.applyError(e, { status: 409, code: 'TICKET_VERSION', message: e.cmd?.type === 'SET_TICKET_NOTE' ? 'Adisyon notu başka kasada değişti.' : 'Kalem başka cihazda değişti.', details: { ticket: known } });
        progressed = true;
        blocked.add(e.ticketId);
        continue;
      }
      if (e.kind === 'COMMAND' && !versioned.has(e.ticketId)) {
        // Kilit ekranında alınan sürüm özeti adisyon veya kalem notunu içermez.
        if (!known && (verifyNote || !this.heads.has(e.ticketId))) {
          // Aktarılmış kayıt: adisyon girişli personelin jetonuyla okunur. Kimse girişli
          // değilse (kilit ekranı) ana kasa terminal kimliğiyle yalnız sürüm ve durumu
          // sorar (`POST /pos/hub/tickets`); o uç yoksa kayıt görünür biçimde bekler.
          const readTok = tok === HUB_RELAY_TOKEN ? this.d.tokenFor(e.membershipId) ?? this.d.anyToken?.() ?? null : tok;
          if (readTok) needFetch.set(e.ticketId, { token: readTok, entry: e });
          else if (!verifyNote && tok === HUB_RELAY_TOKEN && this.d.transport.hubTickets && isUuid(e.ticketId)) needHeads.set(e.ticketId, e);
          else {
            // (Bu noktada `nextAt` geçmiştir: yeni bekleme yazılır, yoksa zamanlayıcı boşa döner.)
            await this.d.outbox.update(e.seq, {
              nextAt: now + HUB_READ_RETRY_MS,
              lastError: { status: 0, code: HUB_READ_NEEDS_STAFF, message: `Başka kasadan gelen işlem (${e.staffName}) bekliyor: adisyonun güncel hali okunamadı. Ana kasada bir personel giriş yapınca aktarılır.` },
            });
          }
          blocked.add(e.ticketId);
          continue;
        }
      }
      versioned.add(e.ticketId);
      batch.push(e);
      token = tok;
    }

    // Kilit ekranındaki ana kasa: aktarılacak adisyonların yalnız sürümü (personelsiz).
    if (needHeads.size && this.d.transport.hubTickets) {
      const ids = [...needHeads.keys()].slice(0, HUB_TICKETS_MAX);
      try {
        const { tickets } = await this.d.transport.hubTickets(ids);
        const found = new Map(tickets.map((t) => [t.id, t]));
        for (const id of ids) {
          const entry = needHeads.get(id)!;
          const cur = this.d.outbox.find(entry.seq);
          const head = found.get(id);
          if (head) this.heads.set(id, { version: head.version, status: head.status });
          else if (cur) await this.applyError(cur, { status: 404, code: 'POS_TICKET_NOT_FOUND', message: 'Adisyon sunucuda bulunamadı.' });
        }
        progressed = true;
      } catch (err) {
        const oe = toOpError(err);
        for (const id of ids) {
          const cur = this.d.outbox.find(needHeads.get(id)!.seq);
          if (!cur) continue;
          if (oe.code && HUB_HANDOVER_CODES.has(oe.code)) await this.hubRefused(cur, oe);
          else if (oe.status <= 0 || oe.status >= 500) await this.retryLater(cur, oe);
          else await this.applyError(cur, oe, err);
        }
        progressed = true;
      }
    }

    // Sürümü bilinmeyen adisyonlar (ör. sayfa yenilendi): güncel hal okunur.
    for (const [id, { token: tok, entry }] of needFetch) {
      try {
        const t = await this.d.transport.getTicket(id, tok);
        this.noteTicket(t);
        this.d.onTicket(t);
        progressed = true;
      } catch (err) {
        const oe = toOpError(err);
        const cur = this.d.outbox.find(entry.seq);
        if (!cur) continue;
        // Ağ / sunucu hatası: o kayıt beklemeyle sonra (kuyruk durmaz); diğerleri sürer.
        if (oe.status <= 0 || oe.status >= 500) await this.retryLater(cur, oe);
        else await this.applyError(cur, oe, err);
        progressed = true;
      }
    }

    for (const { entry, token: tok } of probes) {
      const cur = this.d.outbox.find(entry.seq);
      if (!cur || cur.state !== 'queued') continue;
      try {
        const st = await this.d.transport.opStatus!(cur.opId, tok);
        if (this.d.outbox.find(cur.seq) !== cur) continue;
        if (await this.finishKnownResult(cur, st)) {
          progressed = true;
          continue;
        }
        // Yalnız aynı kimliğe ait açık bir "işlenmedi" yanıtı yeniden gönderime izin verir.
        if (cur.cmd?.type === 'PAY' && !this.confirmedPayment(cur, st) &&
            (st.clientOpId !== cur.opId || st.applied !== false || st.payment || st.cashDiff || st.cashDiffRest || st.abandoned ||
             (st.ticketId && st.ticketId !== cur.ticketId) || (st.ticket && st.ticket.id !== cur.ticketId) ||
             (st.type && st.type !== 'PAY'))) {
          const code = 'POS_PAYMENT_UNVERIFIED';
          await this.toConflict(cur, { code, status: 409, message: paymentReview(code)! }, { kind: 'payment', options: ['verify_payment'] });
        } else if (st.applied && st.ticket) {
          this.d.onEvent({ type: 'probed', entry: cur, applied: true });
          await this.applyOk(cur, st.ticket, true);
        } else {
          this.probed.add(cur.opId);
          this.d.onEvent({ type: 'probed', entry: cur, applied: false });
        }
        progressed = true;
      } catch (err) {
        if (this.d.outbox.find(cur.seq) !== cur) continue;
        const oe = toOpError(err);
        if (cur.cmd?.type === 'PAY' && [400, 403, 404].includes(oe.status)) {
          const code = 'POS_PAYMENT_UNVERIFIED';
          await this.toConflict(cur, { status: oe.status, code, message: paymentReview(code)! }, { kind: 'payment', options: ['verify_payment'] });
          progressed = true;
          continue;
        }
        // Eski sunucuda kalem çakışması denetimine ve aynı anahtarla gönderime dön.
        if (cur.cmd?.type !== 'PAY' && (isApiNotFoundRoute(err) || (oe.status >= 400 && oe.status < 500 && oe.status !== 401 && oe.status !== 408 && oe.status !== 429))) {
          this.probed.add(cur.opId);
          progressed = true;
        } else if (oe.status === 401) await this.markAuth(cur.membershipId, cur.staffName, err);
        else await this.retryLater(cur, oe);
      }
    }

    // Seçimden bu yana (await'ler sırasında) ekran kayıt silmiş / değiştirmiş olabilir: güncel hal.
    const fresh: OutboxEntry[] = [];
    for (const b of batch) {
      const cur = this.d.outbox.find(b.seq);
      if (cur && cur.state === 'queued' && cur.ticketId === b.ticketId) fresh.push(cur);
    }
    if (!fresh.length) return progressed;
    const seqs = fresh.map((e) => e.seq);
    // Hemen (aynı adımda) "gönderiliyor": ekran artık bunları silemez.
    this.d.outbox.markSending(seqs, true);
    batch.splice(0, batch.length, ...fresh);
    try {
      // Gönderimden ÖNCE kalıcı işaret: yanıt kaybolsa / sayfa kapansa da "gönderilmiş olabilir" bilinir.
      const unmarked = fresh.filter((e) => !e.maybeSent).map((e) => e.seq);
      if (unmarked.length) {
        const marked = await this.d.outbox.updateMany(unmarked, e => {
          const patch = { ...resolvePaymentPrint(e), maybeSent: true };
          if (e.cmd?.type !== 'ADD_ITEM' || e.relay || e.relayed) return patch;
          const version = this.known.get(e.ticketId)?.version ?? this.heads.get(e.ticketId)?.version;
          return { ...patch, sentFrom: version == null ? undefined : { ticketId: e.ticketId, version } };
        });
        // Başka sekme ürünü sildiyse eski paketi gönderme. Kalan komutların
        // sürüm sırasını ve geçici kalem bağımlılıklarını yeniden hesapla.
        if (marked.length !== unmarked.length) return true;
        if (fresh.some(e => e.pendingPaymentPrint)) {
          const latest = new Map(marked.map(e => [e.seq, e]));
          for (const [i, entry] of batch.entries()) batch[i] = latest.get(entry.seq) ?? entry;
        }
      }
      for (const e of fresh) this.probed.delete(e.opId);
      if (token === HUB_RELAY_TOKEN) return await this.sendRelayed(batch);
      // Kesintide taşımanın ve garson değişikliğinin kalıcı reddi yalnız toplu uçta ayrı sonuçtur.
      const hasMove = batch.some(droppable);
      if (hasMove || (batch.length > 1 && this.replaySupported)) {
        let results: ReplayResult[] | null = null;
        try {
          results = (await this.d.transport.replay(this.replayOps(batch), token!)).results;
          if (!completeReplay(batch, results)) throw new ApiError(502, 'Sunucu eksik eşitleme yanıtı döndürdü.');
        } catch (err) {
          const oe = toOpError(err);
          if (oe.status <= 0 || oe.status >= 500 || oe.status === 401 || oe.status === 408 || oe.status === 429) throw err;
          if (hasMove && [400, 403, 422].includes(oe.status)) {
            // Gövde tümden reddedildi. Bağımsız adisyonların ilk kayıtlarını ayır.
            // Devamını kimlik, sürüm ve çakışmalar yeniden hesaplandıktan sonra gönder.
            if (batch.length === 1) {
              await this.applyError(batch[0], oe, err);
              return true;
            }
            return await this.replayHeads(batch, token!, unmarked);
          }
          if (hasMove) throw err;
          // Uç yok (eski sunucu) ya da toplu gövde reddedildi: tek tek.
          if (isApiNotFoundRoute(err)) this.replaySupported = false;
        }
        if (results) {
          let changed = false;
          for (const e of batch) {
            const r = results.find((x) => x.opId === e.opId);
            const cur = this.d.outbox.find(e.seq);
            if (!r || !cur) continue;
            if ((r.status === 'ok' || r.status === 'duplicate') && r.ticket) {
              await this.applyReplayOk(cur, r, r.ticket);
            } else if (r.status === 'error' && r.error) {
              const skipped = batch.filter(next => next.ticketId === cur.ticketId && unmarked.includes(next.seq)
                && results.some(result => result.opId === next.opId && result.status === 'skipped'));
              await this.applyError(cur, r.error, undefined, skipped);
            }
            else continue;
            changed = true;
          }
          return changed;
        }
      }
      await this.sequential(batch, token!, unmarked);
      return true;
    } catch (err) {
      // Bütün çağrı başarısız (ağ, 5xx, oturum).
      const oe = toOpError(err);
      const left = seqs.map((s) => this.d.outbox.find(s)).filter((e): e is OutboxEntry => e?.state === 'sending');
      if (token === HUB_RELAY_TOKEN) {
        // Ana kasa değişti / dönem yenilendi: kayıtlar silinmez, çakışmaya düşmez; bekler.
        if (oe.code && HUB_HANDOVER_CODES.has(oe.code)) {
          for (const e of left) await this.hubRefused(e, oe);
          return false;
        }
        // Terminal anahtarıyla gider: 401 personel PIN'i istemez. Kesin ret (gövde
        // reddedildi) her kayıtta görünür çakışma olur; sonsuz yeniden denenmez.
        const final = oe.status >= 400 && oe.status < 500 && oe.status !== 401 && oe.status !== 408 && oe.status !== 429;
        for (const e of left) await (final ? this.applyError(e, relayedError(oe, e)) : this.retryLater(e, oe));
        return final;
      }
      if (oe.status === 401 && left[0]) {
        await this.markAuth(left[0].membershipId, left[0].staffName, err);
        // Diğer personelin bağımsız adisyonları bu PIN'i beklemez.
        return true;
      }
      for (const e of left) await this.retryLater(e, oe);
      return false;
    } finally {
      this.d.outbox.markSending(seqs, false);
    }
  }

  private openBody(e: OutboxEntry): OpenBody {
    const o = e.open!;
    return {
      clientOpId: e.opId,
      id: o.id,
      ...(o.tableId ? { tableId: o.tableId } : {}),
      ...(o.guests ? { guests: o.guests } : {}),
      ...(o.guestCount ? { guestCount: o.guestCount } : {}),
      ...(o.customerName ? { customerName: o.customerName } : {}),
      ...(e.offline ? { offline: true as const, clientAt: e.createdAt, ...(o.tempNumber ? { tempNumber: o.tempNumber } : {}) } : {}),
    };
  }

  private commandBody(e: OutboxEntry, version: number): ReplayCommandBody {
    return { ...(e.cmd as TicketCommand), clientOpId: e.opId, version, ...(e.offline ? { offline: true as const, clientAt: e.createdAt, ...(e.pricedAt ? { pricedAt: e.pricedAt } : {}) } : {}) } as ReplayCommandBody;
  }

  private replayOps(batch: OutboxEntry[]): ReplayOp[] {
    const version = new Map<string, number>();
    return batch.map((e) => {
      if (e.kind === 'OPEN') {
        version.set(e.ticketId, 1);
        return { kind: 'OPEN', body: this.openBody(e) };
      }
      // Sürüm: bilinen adisyondan; yoksa ana kasanın personelsiz sorduğu baştan (tek kullanımlık).
      const v = version.get(e.ticketId) ?? this.known.get(e.ticketId)?.version ?? this.heads.get(e.ticketId)!.version;
      this.heads.delete(e.ticketId);
      version.set(e.ticketId, v + 1);
      return { kind: 'COMMAND', ticketId: e.ticketId, body: this.commandBody(e, v) };
    });
  }

  /**
   * Ana kasa: başka cihazlardan gelen kayıtlar tek uçla (`POST /pos/hub/replay`).
   * Tek tek eski uçlara düşülmez (köken ve imza yalnız bu uçta doğrulanır).
   */
  private async sendRelayed(batch: OutboxEntry[]): Promise<boolean> {
    if (!this.d.transport.hubReplay) throw new ApiError(0, 'Ana kasa aktarımı bu ekranda yok.');
    const ops = this.replayOps(batch).map((op, i) => {
      const e = batch[i];
      const o = e.origin!;
      const origin: ReplayOrigin = {
        terminalId: o.terminalId,
        membershipId: e.membershipId,
        ...(e.staffName ? { staffName: e.staffName } : {}),
        deviceTime: o.deviceTime,
        sig: o.sig!,
        ...(typeof o.epoch === 'number' ? { epoch: o.epoch } : {}),
        ...(o.lines?.length ? { lines: o.lines } : {}),
        ...(typeof o.hubAt === 'number' ? { hubAt: o.hubAt } : {}),
        ...(typeof o.hubEpoch === 'number' ? { hubEpoch: o.hubEpoch } : {}),
      };
      return { ...op, origin };
    });
    // Gönderim anındaki saat: bulut `hubAt`'ı kendi saatine bununla çevirir.
    const results = (await this.d.transport.hubReplay(ops, this.now())).results;
    if (!completeReplay(batch, results)) throw new ApiError(502, 'Sunucu eksik eşitleme yanıtı döndürdü.');
    let changed = false;
    for (const e of batch) {
      const r = results.find((x) => x.opId === e.opId);
      const cur = this.d.outbox.find(e.seq);
      if (!r || !cur) continue;
      if ((r.status === 'ok' || r.status === 'duplicate') && r.ticket) {
        if (r.held || r.rebased) this.d.onEvent({ type: 'hubpay', entry: cur, ...(r.held ? { held: r.held } : {}), ...(r.rebased ? { rebased: r.rebased } : {}) });
        await this.applyOk(cur, r.ticket, r.status === 'duplicate', r.addedLineIds, undefined, r.dropped);
      }
      else if (r.status === 'error' && r.error?.code && HUB_HANDOVER_CODES.has(r.error.code)) await this.hubRefused(cur, r.error);
      else if (r.status === 'error' && r.error?.code === 'HUB_STAFF_NOT_ALLOWED') {
        // Kalıcı ret değil: personel o cihazda internet varken giriş yapınca ya da kayıt asıl
        // cihazın kendi kuyruğundan gidince çözülür. Görünür kayıt, yeniden denenebilir.
        await this.toConflict(cur, relayedError(r.error, cur), { kind: 'rejected', options: ['retry', 'discard'] });
        await this.markAtOrigin(cur.seq);
      }
      else if (r.status === 'error' && r.error) await this.applyError(cur, r.error.code?.startsWith('HUB_') ? relayedError(r.error, cur) : r.error);
      else continue;
      changed = true;
    }
    return changed;
  }

  private async applyReplayOk(entry: OutboxEntry, r: ReplayResult, ticket: Ticket) {
    if (r.held || r.rebased) this.d.onEvent({ type: 'hubpay', entry, held: r.held, rebased: r.rebased });
    await this.applyOk(entry, ticket, r.status === 'duplicate', r.addedLineIds, { ticket, duplicate: r.status === 'duplicate', ...(r.addedLineIds ? { addedLineIds: r.addedLineIds } : {}), ...(r.droppedNotes?.length ? { droppedNotes: r.droppedNotes } : {}) }, r.dropped);
  }

  private async replayHeads(batch: OutboxEntry[], token: string, unmarked: number[]) {
    const seen = new Set<string>();
    for (const b of batch) {
      // İkinci komut yeni sürümü bekler. Sonraki masa açılışı ödemeyi geçmesin.
      if (seen.has(b.ticketId)) break;
      seen.add(b.ticketId);
      const e = this.d.outbox.find(b.seq);
      if (!e || e.state !== 'sending') continue;
      const skipped = batch.filter(next => next.ticketId === b.ticketId && next.seq !== b.seq && unmarked.includes(next.seq));
      let r: ReplayResult;
      try {
        const { results } = await this.d.transport.replay(this.replayOps([e]), token);
        if (!completeReplay([e], results)) throw new ApiError(502, 'Sunucu eksik eşitleme yanıtı döndürdü.');
        r = results.find(x => x.opId === e.opId)!;
      } catch (err) {
        const oe = toOpError(err);
        if (![400, 403, 422].includes(oe.status)) throw err;
        await this.applyError(e, oe, err, skipped);
        // Sonraki bağlantı koparsa bu kesin reddi bekleyenlere geri yazma.
        this.d.outbox.markSending([e.seq], false);
        continue;
      }
      if (r.status === 'error' && r.error) {
        await this.applyError(e, r.error, undefined, skipped);
        this.d.outbox.markSending([e.seq], false);
        if (r.error.status === 401) return true;
      } else if (r.ticket) await this.applyReplayOk(e, r, r.ticket);
    }
    return true;
  }

  private async sequential(batch: OutboxEntry[], token: string, unmarked: number[]) {
    const failed = new Set<string>();
    for (const b of batch) {
      const e = this.d.outbox.find(b.seq);
      if (!e || failed.has(e.ticketId)) continue;
      try {
        let res: TicketResult & { addedLineIds?: string[] };
        if (e.kind === 'OPEN') res = await this.d.transport.open(this.openBody(e), token);
        else {
          const k = this.known.get(e.ticketId);
          if (!k) {
            failed.add(e.ticketId);
            continue;
          }
          res = await this.d.transport.command(e.ticketId, this.commandBody(e, k.version), token);
        }
        await this.applyOk(e, res.ticket, !!res.duplicate, res.addedLineIds, res);
      } catch (err) {
        const oe = toOpError(err);
        if (oe.status <= 0 || oe.status === 401) throw err;
        failed.add(e.ticketId);
        const skipped = batch.slice(batch.indexOf(b) + 1).filter(next => next.ticketId === e.ticketId && unmarked.includes(next.seq));
        await this.applyError(e, oe, err, skipped);
      }
    }
  }

  private async applyOk(e: OutboxEntry, t: Ticket, duplicate: boolean, addedLineIds?: string[], result?: TicketResult, dropped?: MoveDrop) {
    const prev = this.known.get(e.ticketId);
    if (e.kind === 'OPEN') {
      if (t.id !== e.ticketId) {
        this.ticketAliases.set(e.ticketId, t.id);
        await this.d.outbox.rewriteTicketId(e.ticketId, t.id);
        remapPrinted(e.ticketId, t.id);
        this.d.onEvent({ type: 'remap', from: e.ticketId, to: t.id });
      }
      if (e.offline) this.d.onEvent({ type: 'opened', from: e.ticketId, ticketId: t.id, tempNumber: e.open?.tempNumber, number: t.number });
    }
    if (e.cmd?.type === 'ADD_ITEM') {
      const map = lineMapFor(prev, t, e.cmd, e.opId, addedLineIds, duplicate);
      if (Object.keys(map).length) {
        this.rememberAliases(map);
        await this.d.outbox.rewriteLineIds(t.id, map);
        remapPrinted(t.id, t.id, map);
        this.d.onEvent({ type: 'lines', ticketId: t.id, map });
      }
    }
    this.noteTicket(t);
    this.d.onTicket(t);
    // Kasa kapanırsa son ekleme ya kuyrukta ya da mutfak listesinde kalmalı.
    if (dropped && droppable(e)) {
      // A→B düşerse yalnız henüz gönderilmemiş B→C kaydını A→C yap.
      // Başka kasanın taşıdığı D'yi veya imzalanmış bir komutu değiştirme.
      if (e.cmd?.type === 'MOVE_TABLE' && t.status === 'OPEN' && t.id === e.ticketId && t.tableId === e.cmd.fromTableId && e.cmd.fromTableId !== undefined) {
        const next = this.d.outbox.forTicket(t.id).find(x => x.seq > e.seq && x.cmd?.type === 'MOVE_TABLE');
        if (next?.cmd?.type === 'MOVE_TABLE' && next.offline && next.cmd.fromTableId === e.cmd.tableId &&
            !next.attempts && !next.maybeSent && !next.relay && !next.origin && !next.relayed &&
            (next.state === 'queued' || next.state === 'auth')) {
          await this.d.outbox.update(next.seq, { cmd: { ...next.cmd, fromTableId: t.tableId } });
        }
      }
      // Çakışma bildirimi taşıma uyarısını kapatsa da ödeme farkı anlaşılır kalsın.
      const payments: number[] = [];
      for (const later of this.d.outbox.forTicket(e.ticketId)) {
        if (later.seq <= e.seq) continue;
        if (later.cmd?.type === 'MOVE_TABLE') break;
        if (later.cmd?.type === 'PAY') payments.push(later.seq);
      }
      if (payments.length && e.cmd?.type === 'MOVE_TABLE') {
        const moveNotice = moveDropText(t, dropped.message);
        await this.d.outbox.updateMany(payments, row => row.ticketId === e.ticketId ? { moveNotice } : null);
      }
      await this.d.beforeRemove?.(e, t, dropped);
      await this.d.outbox.remove(e.seq);
      this.d.onEvent({ type: 'moveDropped', entry: e, ticket: t, reason: dropped });
      this.settle(e.opId, { error: new ApiError(409, dropped.message, dropped.code, { ticket: t }) });
      return;
    }
    await this.d.beforeRemove?.(e, t);
    await this.d.outbox.remove(e.seq);
    this.reportSent(e, t, duplicate, result);
  }

  private reportSent(e: OutboxEntry, t: Ticket, duplicate: boolean, result?: TicketResult) {
    // k5-kapanis (9): sonucu bekleyen ekran varsa bilgiyi o gösterir; yoksa (kuyruktan eşitlenen) olayla duyurulur.
    const unclaimed = !this.waiters.has(e.opId) && result?.droppedNotes?.length ? { droppedNotes: result.droppedNotes } : {};
    this.d.onEvent({ type: 'sent', entry: e, ticket: t, duplicate, ...unclaimed });
    this.settle(e.opId, { status: 'ok', ticket: t, result });
  }

  /**
   * Bulut bu cihazın aktarımını kabul etmedi (ana kasa değişti / dönem yenilendi).
   * Bu cihaz hâlâ ana kasa sanıyorsa ya da eski ana kasanın izin süresi sürüyorsa
   * bekler; artık ana kasa değilken `HUB_NOT_HUB` geldiyse (izin süresi doldu)
   * kayıt silinmez, "asıl cihazda çözülecek" kaydı olur.
   */
  private async hubRefused(e: OutboxEntry, error: OpError) {
    if (error.code === 'HUB_NOT_HUB' && this.d.isHub && !this.d.isHub()) {
      await this.toConflict(e, relayedError(error, e), { kind: 'rejected', options: ['discard'] });
      await this.markAtOrigin(e.seq);
      return;
    }
    await this.handoverWait(e, error);
  }

  /** Çakışma kaydına "asıl cihazda çözülecek" işareti ve metni. */
  private async markAtOrigin(seq: number) {
    const cur = this.d.outbox.find(seq);
    if (!cur?.conflict || cur.conflict.atOrigin) return;
    const message = `${cur.conflict.message} ${AT_ORIGIN_TEXT}`;
    await this.d.outbox.update(seq, { conflict: { ...cur.conflict, message, atOrigin: true }, ...(cur.lastError ? { lastError: { ...cur.lastError, message } } : {}) });
  }

  /** Ana kasa değişti: "aktarım bekliyor" (görünür), aralıklı yeniden denenir. */
  private async handoverWait(e: OutboxEntry, error: OpError) {
    const text = error.code === 'HUB_EPOCH'
      ? `Başka kasadan gelen işlem (${e.staffName}) bekliyor: ana kasa anahtarı yenilendi, aktarım yeniden denenecek.`
      : `Başka kasadan gelen işlem (${e.staffName}) bekliyor: ana kasa değişti, aktarım bekliyor.`;
    const next = await this.d.outbox.update(e.seq, {
      attempts: e.attempts + 1,
      nextAt: this.now() + HUB_HANDOVER_RETRY_MS,
      lastError: { status: error.status, code: error.code, message: text },
    });
    this.d.onEvent({ type: 'retry', entry: next ?? e, error: { ...error, message: text } });
  }

  private async retryLater(e: OutboxEntry, error: OpError) {
    const attempts = e.attempts + 1;
    let open = e.open;
    if (e.kind === 'OPEN' && open && !open.tempNumber) open = { ...open, tempNumber: await this.d.assignTempNumber() };
    const next = await this.d.outbox.update(e.seq, {
      attempts,
      nextAt: this.now() + backoffMs(attempts, this.d.backoffBaseMs, this.d.backoffMaxMs),
      offline: true,
      open,
      lastError: { status: error.status, code: error.code, message: error.message },
    });
    this.d.onEvent({ type: 'retry', entry: next ?? e, error });
    this.settle(e.opId, { status: 'queued', entry: next ?? e });
  }

  private async markAuth(membershipId: string, staffName: string, err?: unknown) {
    const targets = this.d.outbox.entries().filter((x) => x.membershipId === membershipId && (x.state === 'queued' || x.state === 'sending'));
    if (!targets.length) return;
    await this.d.outbox.updateMany(targets.map((x) => x.seq), () => ({ state: 'auth' }));
    this.d.onEvent({ type: 'auth', membershipId, staffName, count: targets.length });
    const error = err ?? new ApiError(401, 'Oturum düştü. PIN ile yeniden giriş yapın.', 'POS_SESSION_REQUIRED');
    for (const x of targets) this.settle(x.opId, { error });
  }

  /** Personel yeniden PIN girdi: `auth` kayıtları kuyruğa döner. */
  async reauth(membershipId: string) {
    const targets = this.d.outbox.entries().filter((x) => x.membershipId === membershipId && x.state === 'auth');
    if (!targets.length) return;
    await this.d.outbox.updateMany(targets.map((x) => x.seq), () => ({ state: 'queued', attempts: 0, nextAt: undefined }));
    this.kick();
  }

  private async toConflict(e: OutboxEntry, err: OpError, c: Pick<ConflictInfo, 'kind' | 'options'> & Partial<ConflictInfo>) {
    this.probed.delete(e.opId);
    let conflict: ConflictInfo = { status: err.status, code: err.code, message: err.message, at: new Date(this.now()).toISOString(), ...c };
    if (err.status === 409 && err.code === 'POS_OFFLINE_AMOUNT_CHANGED' && conflict.kind === 'rejected') {
      const quote = operationQuote(e, err.details);
      if (quote) conflict = { ...conflict, quote, options: ['apply_amount', 'discard'] };
    }
    // Aktarılmış kayıt başka adisyona taşınamaz (imza adisyonu kapsar): asıl cihazın kopyasıyla çözülür.
    if (e.relayed) conflict = relayedConflict(conflict);
    // §24: ana kasaya gelmiş nakit ödeme hiçbir hatada atılamaz/silinemez (para alınmıştır):
    // yalnız yeniden deneme; çözüm asıl cihazda ya da yöneticide.
    if (e.relayed && e.cmd?.type === 'PAY') {
      // Kalıcı ret: bulut tutarı (imza geçerliyse) kasa farkına yazmıştır ya da ret denetim kaydındadır.
      // Kayıt ana kasada sonsuza dek takılmaz: kuyruktan "yöneticide" olarak düşer, sonuç günlüğünde kalır;
      // adisyonun sonraki işlemleri beklemez. Deneme sınırı aşan yarış görünür çakışma olarak kalır.
      if (err.code !== 'POS_HUB_PAY_RACE') {
        await this.d.outbox.remove(e.seq);
        this.d.onEvent({ type: 'hubpay', entry: e, manager: err });
        return;
      }
      conflict = relayedPayConflict(conflict);
    }
    const next = await this.d.outbox.update(e.seq, { state: 'conflict', conflict, lastError: { status: err.status, code: err.code, message: err.message } });
    if (e.offline && e.cmd?.type === 'PAY') {
      // Cihazdan alınmış para, bağlantı dönmüş olsa da kasiyer inceleyene kadar kalır.
      this.settle(e.opId, { error: new ApiError(409,
        e.cmd.matchLater ? 'Kartı yeniden çekmeyin. Cihaz kaydını ve eşitleme çakışmasını kontrol edin.'
          : 'Yeniden tahsil etmeyin. Eşitleme çakışmasını kontrol edin.', 'POS_PAY_REVIEW') });
    }
    this.d.onEvent({ type: 'conflict', entry: next ?? e, conflict });
  }

  private async applyError(e: OutboxEntry, err: OpError, raw?: unknown, skipped: OutboxEntry[] = []) {
    const d = rebase(e, err, { canTakeover: this.d.canTakeover(), now: () => new Date(this.now()) });
    const asError = () => (raw instanceof ApiError ? raw : new ApiError(err.status, err.message, err.code, err.details));
    switch (d.action) {
      case 'retry':
        // §24: aynı ödemenin iki yoldan yarışı sınırlı denenir; aşılırsa görünür hata (sonsuz döngü yok).
        if (err.code === 'POS_HUB_PAY_RACE' && e.attempts + 1 >= PAY_RACE_MAX_ATTEMPTS) {
          return this.toConflict(e, { ...err, message: `${err.message} Deneme sınırı aşıldı.` }, { kind: 'rejected', options: ['retry'] });
        }
        return this.retryLater(e, err);
      case 'auth':
        return this.markAuth(e.membershipId, e.staffName, asError());
      case 'resend': {
        if (d.ticket) {
          // Sürüm reddi kesin: sunucu işlem kimliğini sürümden önce arar.
          // Bu pakette ilk kez denenip atlananlar da uygulanmadı. Önceki
          // denemesinde yanıtı kaybolmuş bir takipçinin işaretine dokunma.
          if (err.code === 'TICKET_VERSION' && d.ticket.id === e.ticketId) {
            const sentFrom = { ticketId: d.ticket.id, version: d.ticket.version };
            const seqs = [e, ...skipped].filter(item => item.cmd?.type === 'ADD_ITEM' && !item.relay && !item.relayed).map(item => item.seq);
            if (seqs.length) await this.d.outbox.updateMany(seqs, item =>
              item.ticketId === sentFrom.ticketId && item.cmd?.type === 'ADD_ITEM' ? { sentFrom } : null);
          }
          this.noteTicket(d.ticket);
          this.d.onTicket(d.ticket);
        } else this.known.delete(e.ticketId);
        const rebases = (e.rebases ?? 0) + 1;
        if (rebases > MAX_REBASES) {
          if (e.cmd?.type === 'PAY') {
            return this.toConflict(e, { ...err, message: 'Adisyon başka cihazlarda art arda değişti. Alınan ödemeyi yeniden tahsil etmeyin.' }, {
              kind: 'payment', options: ['retry', 'pay_diff_refunded', 'pay_diff_kept'],
              pay: { amount: e.cmd.amount ?? 0, remaining: d.ticket?.remaining ?? null, expectedRemaining: e.cmd.expectedRemaining ?? null, closed: false },
            });
          }
          if (this.waiters.has(e.opId)) return this.dropInteractive(e, asError());
          return this.toConflict(e, { ...err, message: 'Adisyon başka cihazlarda art arda değişiyor; işlem uygulanamadı.' }, { kind: 'rejected', options: ['discard'] });
        }
        await this.d.outbox.update(e.seq, { rebases });
        return;
      }
      case 'conflict':
        if (d.ticket) {
          this.noteTicket(d.ticket);
          this.d.onTicket(d.ticket);
        }
        if (e.offline && e.cmd?.type === 'PAY') return this.toConflict(e, err, d.conflict);
        // Ekran bekliyorsa (çevrimiçi, ilk gönderim) hata eskisi gibi hemen gösterilir; kuyruğa çakışma yazılmaz.
        if (this.waiters.has(e.opId)) return this.dropInteractive(e, asError());
        return this.toConflict(e, err, d.conflict);
    }
  }

  private async dropInteractive(e: OutboxEntry, error: unknown) {
    // Açılış reddedildiyse o adisyonun bütün işlemleri düşer (gönderilemezler).
    // POS-10b: bekleyen (ekranın beklemediği) ödeme kaydı düşürülmez; kendi çakışmasıyla sorulur.
    const victims = e.kind === 'OPEN' ? this.d.outbox.entries().filter((x) => x.ticketId === e.ticketId && (x.cmd?.type !== 'PAY' || x.opId === e.opId || (!x.offline && this.waiters.has(x.opId)))) : [e];
    await this.d.outbox.remove(victims.map((x) => x.seq));
    for (const v of victims) this.settle(v.opId, { error });
  }

  /**
   * Henüz HİÇ gönderilmemiş eklemenin geçici kalemi silinirse ekleme (ve o kaleme
   * bağlı komutlar) kuyruktan çıkar: sunucuya hiç gitmez. Gönderilmiş olabilirse
   * (`maybeSent`: yanıt kaybolmuş ya da sayfa gönderirken kapanmış) ya da şu an
   * gidiyorsa false: çağıran REMOVE_LINE'ı eklemenin arkasına kuyruğa yazar.
   */
  async cancelQueuedAdd(lineId: string): Promise<boolean> {
    const owner = tmpOwner(lineId);
    const add = owner ? this.d.outbox.byOp(owner) : undefined;
    if (!add || add.cmd?.type !== 'ADD_ITEM') return false;
    const single = !add.cmd.units?.length || mergeUnits(add.cmd.units).length === 1;
    if (!single || add.maybeSent || add.relay?.maybeRelayed || add.state === 'sending' || this.waiters.has(add.opId)) return false;
    const entries = this.d.outbox.forTicket(add.ticketId);
    if (printedAtTill(add.ticketId, lineId) || entries.some(e => e.seq > add.seq && kitchenSend(e.cmd)
      && (e.cmd?.type !== 'SEND' || !e.cmd.lineIds?.length || e.cmd.lineIds.includes(lineId)))) return false;
    const deps = entries.filter(x => cmdLineId(x.cmd) === lineId);
    await this.d.outbox.remove([add.seq, ...deps.map((x) => x.seq)]);
    return true;
  }

  /** Gönderim yanıtı kayıpsa kesin iptali veya tutarı tam karşılayan kasa farkını kapat.
   * Yönetici tarafından başlatılmış ayrı fark yazımında kendi kararını doğrulama kuralı sürer. */
  private async finishKnownResult(e: OutboxEntry, st: OpStatus): Promise<boolean> {
    if (e.cmd?.type !== 'PAY' || e.cashDiffRequest || st.clientOpId !== e.opId || st.abandoned || st.cashDiffRest ||
        (st.type && st.type !== 'PAY') || (st.ticketId && st.ticketId !== e.ticketId) ||
        (st.ticket && st.ticket.id !== e.ticketId)) return false;
    const amount = e.cmd.amount;
    if (!Number.isSafeInteger(amount) || !amount || amount <= 0) return false;
    const { payment, cashDiff, ticket } = st;
    if (st.hidden) {
      // Adisyonu tekrar açmadan yalnız bu cihazın tek, kesinleşmiş ödemesini doğrula.
      // Ana kasaya aktarılanlar, pay farkı ve bekleyen başka işler kendi akışında kalsın.
      if (!e.maybeSent || e.relayed || !this.d.finishTransfer || !e.opId || !e.ticketId ||
          payment?.status !== 'SUCCESS' || !payment.id?.trim() ||
          !transferredPaymentProof(st, e.ticketId, e.cmd.paymentMethodId, amount, e.cmd.tip)) return false;
      if (this.d.outbox.find(e.seq) !== e || this.d.outbox.forTicket(e.ticketId).length !== 1) return false;
      if (!await this.d.finishTransfer(e)) return true;
      this.probed.delete(e.opId);
      this.forgetTransferredTicket(e.ticketId);
      this.d.onEvent({ type: 'paymentVerified', entry: e, outcome: 'paid', transferred: true });
      return true;
    }
    const validDiff = !!cashDiff && !!cashDiff.id?.trim() && Number.isSafeInteger(cashDiff.amount) && cashDiff.amount > 0;
    let outcome: 'voided' | 'kept' | 'partialKept' | 'partialRefund';
    if (st.applied === false && !payment && validDiff && cashDiff.amount === amount && cashDiff.resolution === 'KEPT') {
      outcome = 'kept';
    } else {
      if (st.applied !== true || !ticket || !payment?.id?.trim()) return false;
      if (payment.status === 'VOIDED' && payment.amount === amount && !cashDiff) outcome = 'voided';
      else if (payment.status === 'SUCCESS' && Number.isSafeInteger(payment.amount) && payment.amount > 0 &&
          validDiff && cashDiff.amount === amount - payment.amount &&
          (cashDiff.resolution === 'REFUNDED' || cashDiff.resolution === 'KEPT')) {
        outcome = cashDiff.resolution === 'KEPT' ? 'partialKept' : 'partialRefund';
      } else return false;
    }
    if (!await this.d.outbox.finishVerifiedPayment(e)) return true;
    this.probed.delete(e.opId);
    if (ticket) {
      this.noteTicket(ticket);
      this.d.onTicket(ticket);
    }
    this.d.onEvent({ type: 'paymentVerified', entry: e, outcome });
    return true;
  }

  private confirmedPayment(e: OutboxEntry, st: OpStatus): boolean {
    const amount = e.cmd?.type === 'PAY' ? e.cmd.amount : undefined;
    const ticket = st.ticket;
    return !st.hidden && st.clientOpId === e.opId && Number.isSafeInteger(amount) && (amount ?? 0) > 0 && st.applied === true && ticket?.id === e.ticketId &&
      (!st.ticketId || st.ticketId === e.ticketId) && (!st.type || st.type === 'PAY') &&
      !st.cashDiff && !st.cashDiffRest && !st.abandoned && !!st.payment?.id?.trim() && st.payment.status === 'SUCCESS' && st.payment.amount === amount;
  }

  /** Sadece mevcut işlemi sorgula. Eksik veya başka bir işleme ait sonuçla kuyruğu boşaltma. */
  private async verifyPayment(e: OutboxEntry): Promise<void> {
    const tok = this.d.tokenFor(e.membershipId);
    if (!tok) throw new ApiError(401, `${e.staffName} için PIN gerekli.`, 'POS_SESSION_REQUIRED');
    if (this.d.isOffline() || !this.d.transport.opStatus) throw new ApiError(0, 'Kontrol için sunucu bağlantısı gerekiyor. Ödeme bekliyor.', 'OFFLINE');
    const st = await this.d.transport.opStatus(e.opId, tok);
    const amount = e.cmd?.type === 'PAY' ? e.cmd.amount : undefined;
    const code = e.conflict?.code;
    if (code === 'POS_PAYMENT_UNVERIFIED' && await this.finishKnownResult(e, st)) return;
    // Başarısız durum sorgusu, ödemenin reddi değildir. Ancak aynı anahtara
    // açıkça işlenmedi denirse özgün komutu ve kuyruk sırasını koru.
    if (code === 'POS_PAYMENT_UNVERIFIED' && [400, 403, 404].includes(e.conflict!.status) &&
        !e.cashDiffRequest && e.maybeSent && st.clientOpId === e.opId && st.applied === false &&
        !st.payment && !st.ticket && !st.cashDiff && !st.cashDiffRest && !st.abandoned && !st.print &&
        (!st.ticketId || st.ticketId === e.ticketId) && (!st.type || st.type === 'PAY')) {
      if (await this.d.outbox.transitionPayment(e, { state: 'queued', conflict: undefined,
          lastError: undefined, attempts: 0, nextAt: undefined })) {
        this.probed.add(e.opId);
        this.d.onEvent({ type: 'probed', entry: e, applied: false });
      }
      return;
    }
    const ticket = st.ticket;
    const paid = (code === 'POS_OP_APPLIED' || code === 'POS_PAYMENT_UNVERIFIED') && this.confirmedPayment(e, st);
    const same = st.clientOpId === e.opId && st.applied === false && !st.payment && !st.cashDiffRest &&
      (!st.type || st.type === 'PAY') && (!st.ticketId || st.ticketId === e.ticketId) && (!ticket || ticket.id === e.ticketId) &&
      Number.isSafeInteger(amount) && (amount ?? 0) > 0;
    // Kapatma nakdin akıbetini söylemez. Sorgu para hareketi yapmaz.
    if (same && st.abandoned?.at && st.ticketId === e.ticketId && !st.cashDiff && !e.cashDiffRequest &&
        (code === 'POS_PAYMENT_ABANDONED' || code === 'POS_PAYMENT_UNVERIFIED') && e.cmd?.type === 'PAY' &&
        !e.cmd.externalCardConfirmed && !e.cmd.matchLater && !e.relayed && (!e.conflict?.pay || e.conflict.pay.amount === amount)) {
      await this.d.outbox.transitionPayment(e, { ...e, conflict: { ...e.conflict!, code: 'POS_CASH_DECISION_REQUIRED',
        message: CASH_DECISION_NOTICE.tr,
        options: ['pay_diff_refunded', 'pay_diff_kept'] } });
      return;
    }
    const exactDiff = same && typeof st.cashDiff?.id === 'string' && !!st.cashDiff.id.trim() && st.cashDiff.amount === amount;
    const refunded = exactDiff && st.cashDiff?.resolution === 'REFUNDED' &&
      (code === 'POS_PAYMENT_HELD_RESOLVED' || code === 'POS_PAYMENT_UNVERIFIED' || code === 'POS_PAYMENT_ABANDONED' || code === 'POS_OP_APPLIED');
    // Yanıtı kayıp nakit, 409 alınmadan da ana kasa tarafından farka yazılabilir.
    const verifiedHold = code === 'POS_PAYMENT_UNVERIFIED' && !!st.abandoned?.at && st.ticketId === e.ticketId &&
      !e.cashDiffRequest && !e.relayed && e.cmd?.type === 'PAY' && !e.cmd.matchLater && !e.cmd.externalCardConfirmed;
    const kept = exactDiff && st.cashDiff?.resolution === 'KEPT' &&
      (code === 'POS_OP_APPLIED' || code === 'POS_PAYMENT_ABANDONED' || verifiedHold);
    if (st.clientOpId !== e.opId || !Number.isSafeInteger(amount) || (amount ?? 0) <= 0 || (!paid && !refunded && !kept)) {
      throw new ApiError(409, 'Sonuç doğrulanamadı. Para almayın veya iade yapmayın. Yöneticiyle kasa hareketlerini kontrol edin.', 'POS_PAYMENT_UNVERIFIED');
    }
    if (!await this.d.outbox.finishVerifiedPayment(e)) return;
    this.probed.delete(e.opId);
    if (paid && ticket) {
      this.noteTicket(ticket);
      this.d.onTicket(ticket);
      this.reportSent(e, ticket, true);
    }
    this.d.onEvent({ type: 'paymentVerified', entry: e, outcome: paid ? 'paid' : kept ? 'kept' : 'refunded' });
  }

  /** Fark yazılamadıysa doğrulama kararını ağ isteğinden önce kalıcılaştır. */
  private async writeCashDiff(e: OutboxEntry, option: ConflictOption, d: { amount: number; resolution: 'REFUNDED' | 'KEPT'; reason: CashDiffBody['reason'] }): Promise<OutboxEntry | null> {
    const tok = this.d.tokenFor(e.membershipId);
    if (!tok) throw new ApiError(401, `${e.staffName} için PIN gerekli.`, 'POS_SESSION_REQUIRED');
    if (!this.d.transport.cashDiff) throw new ApiError(400, 'Sunucu kasa farkı kaydını desteklemiyor; sunucu güncellenince yeniden deneyin.', 'POS_CASH_DIFF_UNSUPPORTED');
    if (this.d.isOffline()) throw new ApiError(0, 'İnternet gerekli: kasa farkı bağlantı gelince kaydedilir.', 'OFFLINE');
    const pay = e.cmd as Extract<TicketCommand, { type: 'PAY' }>;
    // İstekten önce kaydet. Yeniden açıldığında bilinen adisyonlar boş
    // olabilir, ama aynı işlem kimliğiyle giden gövde değişmemeli.
    let pending = e;
    if (!e.cashDiffRequest) {
      const body: CashDiffBody = { clientOpId: e.opId, ...(isUuid(e.ticketId) && this.known.has(e.ticketId) ? { ticketId: e.ticketId } : {}), paymentMethodId: pay.paymentMethodId, ...d, clientAt: e.createdAt };
      pending = { ...e, cashDiffRequest: body, conflict: { ...e.conflict!, options: [option], message: 'Kasa farkı onaylandı. Kaydı tekrar gönderirken müşteriye ikinci kez para vermeyin.' } };
      if (!await this.d.outbox.transitionPayment(e, pending)) throw new ApiError(409, 'Ödeme başka bir ekranda değişti. Güncel kaydı kontrol edin.', 'POS_PAYMENT_CHANGED');
    }
    try {
      await this.d.transport.cashDiff(pending.cashDiffRequest!, tok);
      return pending;
    } catch (err) {
      const message = err instanceof ApiError ? paymentReview(err.code, err.message) : undefined;
      if (err instanceof ApiError && message) {
        const conflict: ConflictInfo = { ...pending.conflict!, code: err.code, status: err.status, options: ['verify_payment'], message };
        const next = { ...pending, conflict, lastError: { code: err.code, status: err.status, message } };
        if (await this.d.outbox.transitionPayment(pending, next)) await this.verifyPayment(next);
        return null;
      }
      throw err;
    }
  }

  // ---- Çakışma çözümü ----

  /** Çakışmayı kişinin seçtiği yolla çözer. */
  async resolve(seq: number, option: ConflictOption, shown = this.d.outbox.find(seq), shownDiscard?: string): Promise<void> {
    if (shown?.cmd?.type === 'PAY') await this.d.outbox.reload();
    const e = this.d.outbox.find(seq);
    if (!e || e.state !== 'conflict' || !e.conflict) return;
    const c = e.conflict;
    // Eski sekme veya sürümden kalan iade, aktarım ve yeniden deneme seçimlerini de engelle.
    if (e.opId !== shown?.opId || c.at !== shown.conflict?.at || paymentDecisionKey(e) !== paymentDecisionKey(shown)) throw new ApiError(409, 'Ödeme değişti. Güncel kaydı kontrol edin.', 'POS_PAYMENT_CHANGED');
    const review = e.cmd?.type === 'PAY' && !e.relayed && paymentReview(c.code);
    if (review) {
      if (option !== 'verify_payment') throw new ApiError(409, review, 'POS_PAYMENT_CHANGED');
      await this.verifyPayment(e);
      this.kick();
      return;
    }
    if (c.code === 'POS_CASH_DECISION_REQUIRED' && (!c.options.includes(option) || !['pay_diff_refunded', 'pay_diff_kept'].includes(option))) {
      throw new ApiError(409, 'Yalnızca alınmış nakdin durumunu bildirin.', 'POS_PAYMENT_CHANGED');
    }
    if (option === 'verify_payment') throw new ApiError(409, 'Ödeme değişti. Güncel kaydı kontrol edin.', 'POS_PAYMENT_CHANGED');
    if (e.cashDiffRequest && !c.options.includes(option)) throw new ApiError(409, 'Önce onaylanan kasa farkı kaydını tamamlayın.', 'POS_CASH_DIFF_PENDING');
    if (e.relayed && ORIGIN_ONLY_OPTIONS.has(option)) {
      throw new ApiError(400, `Bu işlem başka kasadan geldi; başka adisyona burada taşınamaz. ${AT_ORIGIN_TEXT}`, 'POS_RELAYED_AT_ORIGIN');
    }
    const checkPrinting = () => {
      if (this.d.outbox.forTicket(e.ticketId).some(x => !x.relayed && x.relay?.printPending !== undefined)) {
        throw new ApiError(409, 'Ana kasadan fiş sonucu bekleniyor. Çift baskıyı önlemek için sonuç geldikten sonra taşıyın.', 'POS_PRINT_PENDING');
      }
    };
    if (option === 'to_new_ticket' || option === 'add_to_table_ticket') checkPrinting();
    switch (option) {
      case 'keep_server':
      case 'discard': {
        // POS-10b: kuyruktaki ödeme "Vazgeç" ile atılmaz (para kasada): adisyona işlenir ya da kasa farkı olur.
        if (e.cmd?.type === 'PAY') throw new ApiError(400, 'Ödeme kaydı vazgeçilerek silinemez: adisyona işleyin ya da kasa farkı olarak kaydedin.', 'POS_PAYMENT_NOT_DISCARDABLE');
        if (!c.options.includes(option)) throw new ApiError(409, 'Bekleyen işlemler değişti. Listeyi yeniden kontrol edin.', 'POS_QUEUE_CHANGED');
        const expected = shownDiscard ?? JSON.stringify(discardRows(shown, this.d.outbox.entries(), option));
        const victims = await this.d.outbox.discardConfirmed(shown, option, expected);
        this.d.onEvent({ type: 'discarded', entries: victims, reason: option });
        break;
      }
      case 'apply_amount':
      case 'retry': {
        // Geçici ret (hesap salt okunur, şube kapalı, terminal rolü): durum düzelince aynı işlem yeniden.
        if (shown.seq !== seq || !c.options.includes(option) || !(await this.d.outbox.retryConfirmed(shown, option))) {
          throw new ApiError(409, 'Bekleyen işlemler değişti. Listeyi yeniden kontrol edin.', 'POS_QUEUE_CHANGED');
        }
        this.d.onEvent({ type: 'resolved', entry: e, option });
        break;
      }
      case 'apply_mine': {
        const line = this.known.get(e.ticketId)?.lines.find((l) => l.id === cmdLineId(e.cmd));
        // Eski bir penceredeki seçim daha sonra eklenen mutfak notunu silemez.
        if (e.cmd?.type === 'SET_TICKET_NOTE' || (writesLineNote(e.cmd) &&
          (!c.options.includes(option) || !line || (e.base?.note ?? null) !== (line.note ?? null)))) {
          throw new ApiError(409, 'Not değişti. Güncel adisyonu kontrol edin.', 'POS_NOTE_CHANGED');
        }
        await this.d.outbox.update(seq, {
          state: 'queued',
          conflict: undefined,
          rebases: 0,
          attempts: 0,
          nextAt: undefined,
          base: line ? { ...e.base, lineId: line.id, quantity: line.quantity, note: line.note, sent: line.sent, fromTmp: false } : e.base,
        });
        this.d.onEvent({ type: 'resolved', entry: e, option });
        break;
      }
      case 'takeover': {
        const tok = this.d.tokenFor(e.membershipId);
        if (!tok) throw new ApiError(401, `${e.staffName} için PIN gerekli.`, 'POS_SESSION_REQUIRED');
        const res = await this.d.transport.takeover(e.ticketId, tok);
        this.noteTicket(res.ticket);
        this.d.onTicket(res.ticket);
        await this.d.outbox.update(seq, { state: 'queued', conflict: undefined, rebases: 0, attempts: 0, nextAt: undefined });
        this.d.onEvent({ type: 'resolved', entry: e, option });
        break;
      }
      case 'to_new_ticket': {
        // Aktarılmış (başka cihazın) kayıtları taşınmaz: imzaları eski adisyonu kapsar; yerinde kalır.
        const all = this.d.outbox.entries().filter((x) => x.ticketId === e.ticketId && !x.relayed);
        // POS-10b: ödemeler de yeni adisyona taşınır (tutarı tutmazsa orada ödeme çakışması olarak sorulur; asla düşmez).
        const movedLines: Record<string, string> = {};
        const keep: OutboxEntry[] = [];
        const drop: OutboxEntry[] = [];
        for (const x of all) {
          const cmd = x.cmd;
          if (cmd?.type === 'ADD_ITEM') {
            for (const line of tmpIdsOf(cmd, x.opId)) movedLines[line] = line;
            keep.push(x);
          } else if (cmd?.type === 'SEND') {
            // Basılan eklemelerin arkasındaki gönderimi sırasıyla ve ilk işlem numarasıyla koru.
            // Eski adisyona ait kalemleri taşıma. Boş seçim, tüm adisyon anlamına gelir.
            const selected = cmd.lineIds?.length ? cmd.lineIds.filter(id => Object.hasOwn(movedLines, id)) : null;
            if (selected ? selected.length : Object.keys(movedLines).length) {
              const carried = new Set(selected ?? Object.keys(movedLines));
              const localPrinted = cmd.localPrinted && movedKitchenMarks(cmd.localPrinted, x.hubPrint, carried);
              keep.push({ ...x, cmd: { ...cmd, ...(selected ? { lineIds: selected } : {}), ...(localPrinted ? { localPrinted } : {}) } });
            } else drop.push(x);
          } else if (cmd?.type === 'PAY' && cmd.localPrinted?.length) {
            const carried = new Set(Object.keys(movedLines));
            const localPrinted = movedKitchenMarks(cmd.localPrinted, x.hubPrint, carried);
            // Yazıcının kesin ret yanıtı geç gelebilir. İşaretin yeni adetle eşleşmesi gerekir.
            const pendingPaymentPrint = x.maybeSent || x.relay?.maybeRelayed ? undefined
              : x.pendingPaymentPrint?.map(job => ({
                ...job, marks: movedKitchenMarks(job.marks, x.hubPrint, carried),
              })).filter(job => job.marks.length);
            keep.push({ ...x, cmd: { ...cmd, localPrinted }, pendingPaymentPrint });
          } else if (cmd?.type === 'PAY' || isTmpLine(cmdLineId(cmd))) keep.push(x);
          else drop.push(x);
        }
        const id = this.d.newId();
        const tempNumber = await this.d.assignTempNumber();
        checkPrinting();
        // Yeni açılış ve taşınan kayıtlar eskilerin silinmesiyle TEK işlemde yazılır: arada çökse de ürün kaybolmaz.
        await this.d.outbox.replace(
          all.map((x) => x.seq),
          [
            {
              opId: this.d.newId(),
              terminalId: e.terminalId,
              ticketId: id,
              kind: 'OPEN',
              open: { id, tempNumber },
              membershipId: e.membershipId,
              staffName: e.staffName,
              createdAt: new Date(this.now()).toISOString(),
              offline: true,
            },
            ...keep.map((k) => ({
              opId: k.opId,
              terminalId: k.terminalId,
              ticketId: id,
              kind: 'COMMAND' as const,
              cmd: k.cmd,
              ...(k.pendingPaymentPrint?.length ? { pendingPaymentPrint: k.pendingPaymentPrint } : {}),
              base: k.base,
              membershipId: k.membershipId,
              staffName: k.staffName,
              createdAt: k.createdAt,
              ...(k.pricedAt ? { pricedAt: k.pricedAt } : {}),
              offline: true,
              ...(k.closes ? { closes: true } : {}),
              // Ana kasaya gitmiş olabilir (aynı opId, eski adisyon): yeniden iletilmez, kendi kuyruğundan gider.
              ...(movedFromHub(k).noRelay ? { noRelay: true as const } : {}),
            })),
          ],
        );
        remapPrinted(e.ticketId, id, movedLines);
        if (drop.filter((x) => x.kind === 'COMMAND').length) this.d.onEvent({ type: 'discarded', entries: drop.filter((x) => x.kind === 'COMMAND'), reason: 'to_new_ticket' });
        this.d.onEvent({ type: 'moved', from: e.ticketId, to: id, tempNumber, count: keep.length });
        break;
      }
      case 'pay_apply': {
        // Tutar aynı (alınan nakit); yalnız sunucunun güncel kalanı onaylanır.
        const p = c.pay;
        if (!p || p.remaining === null || p.amount > p.remaining) throw new ApiError(400, 'Bu ödeme güncel kalana işlenemez; kasa farkı seçin.', 'POS_PAY_APPLY_INVALID');
        if (!await this.d.outbox.transitionPayment(e, {
          state: 'queued', conflict: undefined, rebases: 0, attempts: 0, nextAt: undefined,
          cmd: { ...(e.cmd as Extract<TicketCommand, { type: 'PAY' }>), expectedRemaining: p.remaining }, closes: p.amount === p.remaining,
        })) throw new ApiError(409, 'Ödeme değişti. Güncel kaydı kontrol edin.', 'POS_PAYMENT_CHANGED');
        this.d.onEvent({ type: 'resolved', entry: e, option });
        break;
      }
      case 'pay_part_refunded': {
        const p = c.pay;
        if (!p || p.remaining === null || p.remaining <= 0 || p.amount <= p.remaining) throw new ApiError(400, 'Bu ödemede iade edilecek fazla yok.', 'POS_PAY_APPLY_INVALID');
        const pay = e.cmd as Extract<TicketCommand, { type: 'PAY' }>;
        const opId = remainingPaymentId(e.opId);
        const pending = await this.writeCashDiff(e, option, { amount: p.amount - p.remaining, resolution: 'REFUNDED', reason: 'OVERPAID' });
        if (!pending) break;
        // Kalan kadarı işlenir; fazlası iade edildiğinden para üstü yazılmaz (alınan = işlenen).
        if (!await this.d.outbox.transitionPayment(pending, {
          opId, state: 'queued', conflict: undefined, cashDiffRequest: undefined, lastError: undefined,
          rebases: 0, attempts: 0, nextAt: undefined, maybeSent: false,
          cmd: { ...pay, amount: p.remaining, tendered: p.remaining, expectedRemaining: p.remaining }, closes: true,
        })) break;
        this.probed.delete(e.opId);
        this.d.onEvent({ type: 'cashdiff', entry: e, amount: p.amount - p.remaining, resolution: 'REFUNDED' });
        this.d.onEvent({ type: 'resolved', entry: e, option });
        break;
      }
      case 'pay_diff_refunded':
      case 'pay_diff_kept': {
        const p = c.pay;
        const amount = p?.amount ?? (e.cmd as Extract<TicketCommand, { type: 'PAY' }>).amount ?? 0;
        const resolution = option === 'pay_diff_refunded' ? 'REFUNDED' : 'KEPT';
        const pending = await this.writeCashDiff(e, option, { amount, resolution, reason: p?.closed ? 'TICKET_CLOSED' : 'AMOUNT_CHANGED' });
        if (!pending || !await this.d.outbox.finishVerifiedPayment(pending)) break;
        this.d.onEvent({ type: 'cashdiff', entry: e, amount, resolution });
        break;
      }
      case 'add_to_table_ticket': {
        const tok = this.d.tokenFor(e.membershipId);
        if (!tok) throw new ApiError(401, `${e.staffName} için PIN gerekli.`, 'POS_SESSION_REQUIRED');
        let target: Ticket | null = null;
        if (c.tableTicketId) target = await this.d.transport.getTicket(c.tableTicketId, tok);
        else if (e.open?.tableId) target = await this.d.transport.tableTicket(e.open.tableId, tok);
        if (!target) throw new ApiError(404, 'Masadaki adisyon bulunamadı; masa planını yenileyip yeniden deneyin.');
        checkPrinting();
        this.noteTicket(target);
        this.d.onTicket(target);
        await this.d.outbox.remove(seq);
        // Kendi adisyonunun garsonu ve masası için yapılmıştı; masadaki adisyonun garsonunu ya da masasını değiştirmesin.
        for (const x of this.d.outbox.forTicket(e.ticketId)) if (!x.relayed && droppable(x)) await this.d.outbox.remove(x.seq);
        this.ticketAliases.set(e.ticketId, target.id);
        await this.d.outbox.rewriteTicketId(e.ticketId, target.id);
        remapPrinted(e.ticketId, target.id);
        this.d.onEvent({ type: 'remap', from: e.ticketId, to: target.id });
        this.d.onEvent({ type: 'resolved', entry: e, option });
        break;
      }
    }
    this.kick();
  }
}
