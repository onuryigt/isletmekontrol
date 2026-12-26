/**
 * POS-3: şube başına canlı olay yayını (SSE kaynağı).
 *
 * Olaylar işlem (transaction) tamamlandıktan sonra yayınlanır; terminal
 * olayı alınca ilgili özeti (masa planı, adisyon, ayar, paket) yeniden
 * okur. Olay yalnız "neyin değiştiğini" söyler, veriyi taşımaz: bağlantı
 * kopup yeniden kurulduğunda kaçırılan olay olmaz, terminal tam özeti tazeler.
 *
 * Çok süreç (D3-11): her süreç kendi dinleyicilerine hemen dağıtır, ayrıca
 * PostgreSQL `NOTIFY pos_events` ile öbür süreçlere iletir; her süreç ayrı
 * bir bağlantıyla `LISTEN` eder.
 *  - Kendi yayını iki kez teslim edilmez: iletide süreç kimliği (`o`) var,
 *    kendinden gelen ileti atlanır.
 *  - NOTIFY yükü 8000 baytla sınırlı: olay zaten yalnız kimlik/sürüm taşır;
 *    çok şubeli (işletme düzeyi) olay şube listesi parçalanarak birden çok
 *    iletiyle gider, tek şubede bile sığmazsa metin alanları düşer.
 *  - Bağlantı koparsa artan beklemeyle yeniden bağlanır; yeniden bağlanınca
 *    kopukluk süresinde kaçmış olabilecek olaylar için yerel dinleyicilere
 *    "her şeyi tazele" olayları (`floor`, `menu`, `settings`) verilir ve öbür
 *    süreçlere `resync` iletisi gönderilir.
 *  - `POS_EVENTS_BRIDGE=off` ya da veritabanı adresi yoksa yalnız süreç içi.
 */
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

export type PosEventType =
  /** Talep veya karar değişti. */
  | 'approval'
  /** Adisyon değişti (komut, açılış, kilit). */
  | 'ticket'
  /** Masa planı değişti (yerleşim, masa temizlendi). */
  | 'floor'
  /** Satış paketi değişti (tükendi). */
  | 'menu'
  /** Terminal ayarları değişti (işletme/profil/terminal). */
  | 'settings'
  /** Kilit devralındı: eski sahibin terminaline. */
  | 'takeover'
  /** Kişiyi ilgilendiren bir şey değişti (anahtar şube değil, `personKey`). */
  | 'person'
  /** Kişinin bu hesaptaki oturumu kapatıldı (`personKey`): o oturumun canlı bağlantıları kapanır. */
  | 'session';

export interface PosEvent {
  type: PosEventType;
  /** Olayın sırası (süreç içinde artan). */
  seq: number;
  at: string;
  requestId?: string;
  state?: string;
  ticketId?: string;
  tableId?: string | null;
  version?: number;
  /** takeover: kilidi kaybeden terminal ve devralan. */
  terminalId?: string;
  byName?: string;
  byTerminalName?: string;
  /** takeover: kira aynı kişinin başka terminaline geçti. */
  sameStaff?: boolean;
  /** person: değişen konu (bildirim kategorisi). */
  topic?: string;
  /** person: kişinin zilinde yeni bildirim var. */
  inbox?: boolean;
  /** session: kapatılan oturumlar; yoksa hepsi. */
  sessions?: string[];
}

/** Kişiye özel olayların dinleme anahtarı; şube kimlikleriyle karışmaz. */
export const personKey = (membershipId: string) => `person:${membershipId}`;

type Listener = (e: PosEvent) => void;

/** NOTIFY kanalı ve yük sınırı (PostgreSQL 8000 bayt; pay bırakılır). */
export const POS_EVENTS_CHANNEL = 'pos_events';
export const NOTIFY_MAX_BYTES = 7900;
const RECONNECT_MS = [500, 1000, 2000, 5000, 10_000, 30_000];

type Body = Omit<PosEvent, 'seq' | 'at'>;
/** Süreçler arası ileti: kaynak süreç, şubeler, olay; ya da yeniden eşitleme. */
interface Wire {
  o: string;
  b?: string[];
  e?: Body;
  resync?: true;
}

/**
 * Olayı NOTIFY yüklerine böler: her yük `max` baytı aşmaz. Şube listesi
 * parçalanır; tek şubelik yük bile sığmazsa isteğe bağlı metinler düşer.
 */
export function encodeForNotify(origin: string, branchIds: string[], e: Body, max = NOTIFY_MAX_BYTES): string[] {
  const size = (w: Wire) => Buffer.byteLength(JSON.stringify(w), 'utf8');
  let body: Body = e;
  if (size({ o: origin, b: branchIds.slice(0, 1), e: body }) > max) {
    const { byName: _a, byTerminalName: _b, ...rest } = body;
    body = rest;
    if (size({ o: origin, b: branchIds.slice(0, 1), e: body }) > max) body = { type: e.type };
  }
  const out: string[] = [];
  let chunk: string[] = [];
  for (const id of branchIds) {
    if (chunk.length && size({ o: origin, b: [...chunk, id], e: body }) > max) {
      out.push(JSON.stringify({ o: origin, b: chunk, e: body } satisfies Wire));
      chunk = [];
    }
    chunk.push(id);
  }
  if (chunk.length) out.push(JSON.stringify({ o: origin, b: chunk, e: body } satisfies Wire));
  return out;
}

export type BridgeState = 'off' | 'connecting' | 'live';

@Injectable()
export class PosEventsService implements OnModuleInit, OnModuleDestroy {
  private seq = 0;
  /** Şube → dinleyiciler. İşletme düzeyi olaylar (ayar, paket) şubelere dağıtılır. */
  private readonly branches = new Map<string, Set<Listener>>();
  private readonly log = new Logger('PosEvents');
  /** Bu sürecin kimliği: kendi NOTIFY'ını ayırmak için. */
  readonly instanceId = randomUUID();
  private client: Client | null = null;
  private pid: number | null = null;
  private stopped = false;
  private attempt = 0;
  private dropped = false;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private readyWaiters: (() => void)[] = [];
  private bridgeUrl: string | null = null;

  /**
   * @param url Köprü bağlantısı; verilmezse ortamdan (`POS_EVENTS_DATABASE_URL`,
   *   `APP_DATABASE_URL`, `DATABASE_URL`). Testte iki örnek ayrı bağlantıyla kurulur.
   */
  configureBridge(url: string | null) {
    this.bridgeUrl = url;
  }

  onModuleInit() {
    if (process.env.POS_EVENTS_BRIDGE === 'off') return;
    const url = this.bridgeUrl ?? process.env.POS_EVENTS_DATABASE_URL ?? process.env.APP_DATABASE_URL ?? process.env.DATABASE_URL ?? null;
    if (!url) return;
    this.bridgeUrl = url;
    void this.connect();
  }

  async onModuleDestroy() {
    this.stopped = true;
    if (this.retry) clearTimeout(this.retry);
    const c = this.client;
    this.client = null;
    if (c) await c.end().catch(() => undefined);
  }

  /** Köprünün durumu (sağlık ve test için). */
  get bridge(): BridgeState {
    if (!this.bridgeUrl || this.stopped) return 'off';
    return this.client ? 'live' : 'connecting';
  }

  /** Köprü bağlantısının sunucu süreci (test: bağlantıyı koparmak için). */
  get bridgePid(): number | null {
    return this.client ? this.pid : null;
  }

  /** Köprü dinlemeye başlayınca çözülür (test için). */
  whenLive(): Promise<void> {
    if (this.bridge === 'live') return Promise.resolve();
    return new Promise((res) => this.readyWaiters.push(res));
  }

  private async connect() {
    if (this.stopped || !this.bridgeUrl) return;
    const c = new Client({ connectionString: this.bridgeUrl, application_name: 'pos-events' });
    let gone = false;
    const lost = (err?: unknown) => {
      if (gone) return;
      gone = true;
      if (this.client === c) this.client = null;
      c.end().catch(() => undefined);
      if (this.stopped) return;
      this.dropped = true;
      const wait = RECONNECT_MS[Math.min(this.attempt++, RECONNECT_MS.length - 1)];
      this.log.warn(`Canlı olay köprüsü koptu; ${wait} ms sonra yeniden bağlanılacak.${err instanceof Error ? ` (${err.message})` : ''}`);
      this.retry = setTimeout(() => void this.connect(), wait);
    };
    c.on('error', lost);
    c.on('end', () => lost());
    c.on('notification', (m) => {
      if (m.channel === POS_EVENTS_CHANNEL && m.payload) this.receive(m.payload);
    });
    try {
      await c.connect();
      await c.query(`LISTEN ${POS_EVENTS_CHANNEL}`);
      this.pid = (await c.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0].pid;
      if (gone || this.stopped) {
        await c.end().catch(() => undefined);
        return;
      }
      this.client = c;
      this.attempt = 0;
      if (this.dropped) {
        // Kopukken kaçan olaylar: yerelde tazele, öbür süreçlere de söyle.
        this.dropped = false;
        this.resyncLocal();
        void this.send([JSON.stringify({ o: this.instanceId, resync: true } satisfies Wire)]);
      }
      for (const fn of this.readyWaiters.splice(0)) fn();
    } catch (err) {
      lost(err);
    }
  }

  /** Öbür süreçten gelen ileti. */
  private receive(payload: string) {
    let w: Wire;
    try {
      w = JSON.parse(payload) as Wire;
    } catch {
      return;
    }
    if (!w || w.o === this.instanceId) return; // kendi yayınımız: zaten yerelde teslim edildi
    if (w.resync) return this.resyncLocal();
    if (w.e && Array.isArray(w.b)) this.deliver(w.b, w.e);
  }

  /** Bütün yerel şubelere "tazele" olayları. */
  private resyncLocal() {
    const ids = [...this.branches.keys()];
    if (!ids.length) return;
    for (const type of ['floor', 'menu', 'settings'] as const) this.deliver(ids, { type });
  }

  // One LISTEN connection per process. Queue whole batches, keeping the
  // synchronous local delivery path independent of the PostgreSQL round trip.
  private notifications: Promise<void> = Promise.resolve();

  private send(payloads: string[]) {
    const c = this.client;
    if (!c) {
      this.dropped = true;
      return;
    }
    this.notifications = this.notifications.then(() => this.flush(c, payloads));
  }

  private async flush(c: Client, payloads: string[]) {
    for (const p of payloads) {
      // Reconnect already requests a full refresh. Don't replay stale events.
      if (this.stopped || c !== this.client) return;
      try {
        await c.query('SELECT pg_notify($1, $2)', [POS_EVENTS_CHANNEL, p]);
      } catch (err) {
        this.dropped = true;
        this.log.warn(`Canlı olay iletilemedi: ${err instanceof Error ? err.message : String(err)}`);
        return;
      }
    }
  }

  subscribe(branchId: string, fn: Listener): () => void {
    let set = this.branches.get(branchId);
    if (!set) this.branches.set(branchId, (set = new Set()));
    set.add(fn);
    return () => {
      set!.delete(fn);
      if (!set!.size) this.branches.delete(branchId);
    };
  }

  /** Açık bağlantı sayısı (sağlık ve test için). */
  listeners(branchId?: string): number {
    if (branchId) return this.branches.get(branchId)?.size ?? 0;
    let n = 0;
    for (const s of this.branches.values()) n += s.size;
    return n;
  }

  /** Yerel dinleyicilere dağıtır (süreç içi sıra numarasıyla). */
  private deliver(ids: string[], e: Body) {
    const event: PosEvent = { ...e, seq: ++this.seq, at: new Date().toISOString() };
    for (const id of ids) {
      for (const fn of this.branches.get(id) ?? []) {
        try {
          fn(event);
        } catch {
          /* kopmuş bağlantı: kendi kapanışında temizlenir */
        }
      }
    }
    return event;
  }

  publish(branchIds: string | string[], e: Body) {
    const ids = Array.isArray(branchIds) ? branchIds : [branchIds];
    const event = this.deliver(ids, e);
    if (this.bridgeUrl && !this.stopped && ids.length) void this.send(encodeForNotify(this.instanceId, ids, e));
    return event;
  }
}
