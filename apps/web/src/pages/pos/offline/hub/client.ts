/**
 * Yerel merkez: istemci (ikinci kasa) tarafı çekirdeği (docs/pos-cevrimdisi.md
 * §23.5, §23.8). Saf mantık; taşıma, saat, bekleme ve kayıt işaretleri
 * dışarıdan verilir.
 *
 * - `HubLiveness`: ana kasa göstergesi (yeşil / sarı / kırmızı).
 * - `chooseRoute`: ana kasa / bulut / yalnız kendi kuyruğu.
 * - `RelaySender`: tek kaydı gönderip yanıt bekleme durum makinesi
 *   (zaman aşımı, yeniden deneme, `maybeRelayed`).
 * - `HubMirror`: durum yayınını uygular; sıra boşluğunda tam görüntü ister.
 */
import type { OutboxEntry } from '../outbox';
import type { OpError } from '../rebase';
import {
  APPROVAL_ONLINE_MESSAGE,
  type CommandRequest,
  type CommandResponse,
  type HubEntry,
  type HubRejectCode,
  type HubStatus,
  type HubTicket,
  type StateBroadcast,
  type StateQuery,
  HUB_LIMITS,
  HUB_PROTOCOL_V,
  parseBroadcast,
  parseCommandResponse,
} from './protocol';

// ------------------------------------------------------------ canlılık

export type HubLight = 'green' | 'yellow' | 'red';

/** Son denemelere göre ana kasa göstergesi (§23.5 eşikleri). */
export class HubLiveness {
  private lastOkAt: number | null = null;
  private recent: boolean[] = [];
  private consecutiveFails = 0;
  latencyMs: number | null = null;
  /** Ana kasa sürüm uyumsuz dedi: internet gelene kadar kullanılmaz. */
  incompatible = false;

  ok(at: number, latencyMs?: number) {
    this.lastOkAt = at;
    this.consecutiveFails = 0;
    this.push(true);
    if (latencyMs !== undefined) this.latencyMs = latencyMs;
  }

  fail() {
    this.consecutiveFails++;
    this.push(false);
  }

  private push(v: boolean) {
    this.recent = [...this.recent, v].slice(-3);
  }

  light(now: number): HubLight {
    if (this.incompatible || this.lastOkAt === null) return 'red';
    const age = now - this.lastOkAt;
    if (age > HUB_LIMITS.redMs || this.consecutiveFails >= 3) return 'red';
    if (age > HUB_LIMITS.greenMs || this.recent.includes(false)) return 'yellow';
    return 'green';
  }

  /** Yol seçiminde "ulaşılabilir": kırmızı değil. */
  reachable(now: number): boolean {
    return this.light(now) !== 'red';
  }
}

// ------------------------------------------------------------ yol seçimi

export type HubRoute = 'hub' | 'cloud' | 'local';

export interface RouteInput {
  hubReachable: boolean;
  /** Ana kasanın son yayınındaki durum (bilinmiyorsa null). */
  hub: Pick<HubStatus, 'cloud' | 'pending'> | null;
  /** İstemcinin kendi bulut bağlantısı (`Connectivity` online/weak). */
  cloudReachable: boolean;
}

/**
 * §23.8: ana kasa ulaşılabilir ve (bulutu yok ya da bekleyen işi var ya da
 * istemcinin kendi buluta erişimi yok) → ana kasa; değilse bulut; o da yoksa
 * yalnız kendi kuyruğu. Üçüncü koşul tablodaki "kısmi internet: ana kasada
 * var, istemcide yok" satırıdır (ana kasa vekil gibi çalışır).
 */
export function chooseRoute(i: RouteInput): HubRoute {
  if (i.hubReachable && i.hub && (i.hub.cloud === 'offline' || i.hub.pending > 0 || !i.cloudReachable)) return 'hub';
  if (i.cloudReachable) return 'cloud';
  return 'local';
}

// ------------------------------------------------------------ gönderim

/** İstemci kaydına yazılan aktarım işareti (outbox'taki karşılığı bağlama diliminde). */
export interface RelayMark {
  requestId: string;
  relayState: 'sending' | 'relayed';
  /** En az bir kez ana kasaya gönderilmeye başlandı: ana kasada kayıtlı olabilir. */
  maybeRelayed: boolean;
  /** `relayed` olduğunda: bu işlemi içeren yayın. */
  ack?: { boot: string; stateVersion: number; at: number };
}

export type TransportResult =
  | { kind: 'response'; body: unknown; latencyMs?: number }
  /** Kasa uygulaması isteği hiç almadı (gönderilmedi). */
  | { kind: 'not_picked' }
  /** Gönderildi ama yanıt gelmedi. */
  | { kind: 'timeout' }
  /** Ana kasa ya da kabuk hata döndü (HTTP durumu ve kod). */
  | { kind: 'error'; status: number; code?: string; message?: string };

export interface RelayTransport {
  send(req: CommandRequest, timeoutMs: number, signal?: AbortSignal): Promise<TransportResult>;
}

export type RelayOutcome =
  | { kind: 'blocked'; error: OpError; mark: RelayMark }
  /** `accepted` ya da `duplicate`: kayıt istemcinin eşitleyicisinden gönderilmez. */
  | { kind: 'relayed'; response: CommandResponse; mark: RelayMark }
  /** Kesin ret: `rebase.ts`'e `hubRejectionToOpError` ile verilir. */
  | { kind: 'rejected'; code: HubRejectCode; response: CommandResponse; mark: RelayMark }
  /** Ana kasa kayda bakmadı (kuyruk dolu): kayıt istemcinin kendi kuyruğunda kalır. */
  | { kind: 'fallback'; code: 'QUEUE_FULL'; mark: RelayMark }
  /** Sürüm uyumsuz: internet gelene kadar ana kasa kullanılmaz. */
  | { kind: 'incompatible'; mark: RelayMark }
  /** Yol artık ana kasa değil ya da durduruldu; `maybeRelayed` kayıtta. */
  | { kind: 'paused'; mark: RelayMark };

export interface RelaySenderOptions {
  transport: RelayTransport;
  signal?: AbortSignal;
  liveness: HubLiveness;
  app: string;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  newRequestId: () => string;
  /** İşareti kalıcı yaz (gönderimden ÖNCE çağrılır, `maybeSent` kalıbı). */
  persist: (opId: string, mark: RelayMark) => Promise<void>;
  /** Her denemeden önce: hâlâ ana kasa yolunda mıyız. */
  keepGoing: () => boolean;
  timeoutMs?: number;
  retryMs?: readonly number[];
}

/** Kuyruk kaydından ana kasaya gidecek kayıt. İmza (`origin.sig`) kabukta eklenir. */
export function toHubEntry(e: Pick<OutboxEntry, 'opId' | 'ticketId' | 'kind' | 'open' | 'cmd' | 'base' | 'discountRule' | 'waiterName' | 'membershipId' | 'staffName' | 'createdAt' | 'terminalId'>): HubEntry {
  return {
    opId: e.opId,
    ticketId: e.ticketId,
    kind: e.kind,
    ...(e.open ? { open: e.open } : {}),
    ...(e.cmd ? { cmd: e.cmd } : {}),
    ...(e.base ? { base: e.base } : {}),
    ...(e.discountRule ? { discountRule: e.discountRule } : {}),
    ...(e.waiterName ? { waiterName: e.waiterName } : {}),
    membershipId: e.membershipId,
    staffName: e.staffName,
    createdAt: e.createdAt,
    origin: { terminalId: e.terminalId, deviceTime: e.createdAt },
  };
}

export function blockedApproval(entry: Pick<OutboxEntry, 'cmd'>): { kind: 'blocked'; error: OpError } | undefined {
  // Onay yalnız çevrimiçi istekle gider. Eski kaydı işaretlemeden ve
  // aktarımı başlatmadan önce hem zarfı hem komutu kontrol et.
  if (('approval' in entry && entry.approval != null) ||
      (entry.cmd && 'approval' in entry.cmd && entry.cmd.approval != null)) {
    return { kind: 'blocked', error: { status: 422, code: 'APPROVAL_ONLINE', message: APPROVAL_ONLINE_MESSAGE } };
  }
}

/**
 * Tek kaydı ana kasaya iletir. Aynı `requestId` ve `opId` ile 5 sn zaman aşımı,
 * sonra 1, 2, 4, 8, 15 … sn arayla yeniden dener; `keepGoing` false olunca
 * durur. Gönderimden önce `maybeRelayed` kalıcı yazılır: yanıt kaybolsa da kayıt
 * ana kasada olabilir; ana kasa hiç dönmezse istemci kaydı internet gelince
 * kendisi gönderir ve sunucu `clientOpId` ile ikincisini tek sayar.
 */
export async function relayEntry(entry: HubEntry, previous: RelayMark | undefined, o: RelaySenderOptions): Promise<RelayOutcome> {
  let mark: RelayMark = previous?.relayState === 'relayed'
    ? previous
    : { requestId: previous?.requestId ?? o.newRequestId(), relayState: 'sending', maybeRelayed: previous?.maybeRelayed ?? false };
  if (mark.relayState === 'relayed') return { kind: 'paused', mark };
  const blocked = blockedApproval(entry);
  if (blocked) return { ...blocked, mark };
  const retry = o.retryMs ?? HUB_LIMITS.retryMs;
  const req: CommandRequest = { v: HUB_PROTOCOL_V, app: o.app, requestId: mark.requestId, entry };
  for (let attempt = 0; ; attempt++) {
    if (o.signal?.aborted || !o.keepGoing()) return { kind: 'paused', mark };
    if (!mark.maybeRelayed) {
      mark = { ...mark, maybeRelayed: true };
      await o.persist(entry.opId, mark);
    }
    if (o.signal?.aborted) return { kind: 'paused', mark };
    const lateApproval = blockedApproval(entry);
    if (lateApproval) return { ...lateApproval, mark };
    const started = o.now();
    let r: TransportResult;
    try {
      r = await o.transport.send(req, o.timeoutMs ?? HUB_LIMITS.commandTimeoutMs, o.signal);
    } catch {
      r = { kind: 'timeout' };
    }
    if (o.signal?.aborted) return { kind: 'paused', mark };
    if (r.kind === 'response') {
      const p = parseCommandResponse(r.body);
      if (p.ok && p.value.opId === entry.opId) {
        o.liveness.ok(o.now(), r.latencyMs ?? o.now() - started);
        const res = p.value;
        if (res.result === 'accepted' || res.result === 'duplicate') {
          mark = { ...mark, relayState: 'relayed', ack: { boot: res.boot, stateVersion: res.stateVersion, at: o.now() } };
          await o.persist(entry.opId, mark);
          return { kind: 'relayed', response: res, mark };
        }
        if (res.code === 'QUEUE_FULL') return { kind: 'fallback', code: 'QUEUE_FULL', mark };
        return { kind: 'rejected', code: res.code ?? 'ONLINE_ONLY', response: res, mark };
      }
      // Tanınmayan ya da başka işleme ait yanıt: yok sayılır, yeniden denenir.
      o.liveness.fail();
    } else if (r.kind === 'error' && (r.status === 426 || r.code === 'HUB_VERSION')) {
      o.liveness.incompatible = true;
      return { kind: 'incompatible', mark };
    } else if (r.kind === 'not_picked') {
      // Kasa uygulaması almadı: ana kasa canlılığı hakkında bilgi yok.
    } else {
      o.liveness.fail();
    }
    await o.sleep(retry[Math.min(attempt, retry.length - 1)]);
  }
}

/** Ana kasa reddini `rebase.ts`'in anladığı hataya çevirir (çakışma ekranı aynı kalır). */
export function hubRejectionToOpError(res: CommandResponse): OpError {
  const message = res.message ?? 'Ana kasa işlemi kabul etmedi.';
  switch (res.code) {
    case 'APPROVAL_ONLINE':
      return { status: 422, code: res.code, message: APPROVAL_ONLINE_MESSAGE };
    case 'TABLE_BUSY':
      return { status: 409, code: 'TABLE_OCCUPIED', message, details: { ticketId: res.tableTicketId } };
    case 'TICKET_CLOSED':
      return { status: 409, code: 'TICKET_CLOSED', message, details: res.ticket ? { ticket: res.ticket } : undefined };
    case 'LINE_CHANGED':
      return { status: 409, code: 'TICKET_VERSION', message, details: res.ticket ? { ticket: res.ticket } : undefined };
    default:
      return { status: 422, code: res.code, message };
  }
}

/**
 * İstemcinin kendi eşitleyicisi bu kaydı buluta gönderebilir mi: ana kasa
 * kabul ettiyse (`relayed`) hayır; yalnız `maybeRelayed` ise evet (sunucu
 * `clientOpId` ile ikinci gelişi tek sayar).
 */
export const ownSyncMaySend = (mark: RelayMark | undefined) => mark?.relayState !== 'relayed';

// ------------------------------------------------------------ yayın aynası

export interface MirrorResult {
  applied: boolean;
  /** Sıra boşluğu ya da yeniden başlama: bir sonraki sorgu tam görüntü ister. */
  needFull: boolean;
}

/** İstemcinin ana kasa yayınından tuttuğu görüntü. */
export class HubMirror {
  boot: string | null = null;
  version = 0;
  hub: HubStatus | null = null;
  /** Son tam görüntünün alındığı an (ms). */
  fullAt: number | null = null;
  private tickets = new Map<string, HubTicket>();
  private wantFull = true;

  list(): HubTicket[] {
    return [...this.tickets.values()];
  }

  get(id: string): HubTicket | undefined {
    return this.tickets.get(id);
  }

  /** Bir sonraki `GET /v1/durum` sorgusu. */
  query(): StateQuery {
    return this.wantFull || this.boot === null ? {} : { since: this.version, boot: this.boot };
  }

  /** Ana kasa değişti ya da bağlantı yeniden kuruldu. */
  reset() {
    this.wantFull = true;
  }

  apply(raw: unknown, now: number): MirrorResult {
    const p = parseBroadcast(raw);
    if (!p.ok) return { applied: false, needFull: this.wantFull };
    const b: StateBroadcast = p.value;
    // Gecikmiş tam yayın, aynı açılıştaki daha yeni bekleyen işlemleri silemez.
    if (b.boot === this.boot && b.version < this.version) return { applied: false, needFull: this.wantFull };
    if (b.full) {
      this.tickets = new Map(b.tickets.map((t) => [t.id, t]));
      this.boot = b.boot;
      this.version = b.version;
      this.hub = b.hub;
      this.fullAt = now;
      this.wantFull = false;
      return { applied: true, needFull: false };
    }
    if (b.boot !== this.boot || b.from !== this.version) {
      // Yeniden başlama ya da kaçırılmış değişiklik: artımlı yanıt uygulanmaz.
      if (b.boot === this.boot && b.version <= this.version) return { applied: false, needFull: this.wantFull };
      this.wantFull = true;
      return { applied: false, needFull: true };
    }
    for (const t of b.tickets) this.tickets.set(t.id, t);
    for (const id of b.removed) this.tickets.delete(id);
    this.version = b.version;
    this.hub = b.hub;
    return { applied: true, needFull: false };
  }

  /**
   * `relayed` kayıt yayına yansıdı mı ("Ana kasada" rozeti kalkar, kayıt silinir).
   * Aynı açılışta `version >= stateVersion`; ana kasa yeniden başladıysa onaydan
   * sonra alınmış bir tam görüntü yeterlidir (kuyruk IndexedDB'de kalır).
   */
  settled(mark: RelayMark | undefined): boolean {
    if (mark?.relayState !== 'relayed' || !mark.ack || this.boot === null) return false;
    if (mark.ack.boot === this.boot) return this.version >= mark.ack.stateVersion;
    return this.fullAt !== null && this.fullAt >= mark.ack.at;
  }
}
