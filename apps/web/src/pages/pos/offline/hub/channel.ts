/**
 * Kasa uygulamasıyla (C#) yerel merkez kanalı (docs/pos-cevrimdisi.md §23.4,
 * §23.11). `tillPrint.ts` kalıbı: sayfa ve kabuk yalnız `localStorage`
 * üzerinden konuşur; kabuk betiği sayfanın JS iş parçacığında çalıştığından
 * oku-yaz adımları birbirine karışmaz.
 *
 * Ana kasa:  C# → `ik.pos.hub.in` (istek listesi) → sayfa karar verir →
 *            `ik.pos.hub.out[requestId]` → C# yanıtlar. Yayın `ik.pos.hub.state`.
 * İstemci:   sayfa → `ik.pos.relay.q` → C# imzalar, gönderir →
 *            `ik.pos.relay.r[opId]`; C# yayını `ik.pos.relay.state`'e,
 *            bağlantı bilgisini `ik.pos.relay.link`'e yazar.
 *
 * İmza ve anahtar C# tarafındadır; bu dosya sır okumaz ve yazmaz. Bozuk JSON
 * boş sayılır; depo dolarsa eski yanıtlar atılıp bir kez daha denenir, olmazsa
 * yazma başarısız döner (istemci aynı `opId` ile yeniden dener).
 */
import type { CommandRequest, StateBroadcast } from './protocol';
import type { HubStateRecord } from './server';
import type { RelayTransport, TransportResult } from './client';

export const HUB_KEYS = {
  /** Ana kasa / istemci ayarı (adres, rol; `snapshots` dilimi yazar). */
  config: 'ik.pos.hub',
  inbox: 'ik.pos.hub.in',
  outbox: 'ik.pos.hub.out',
  state: 'ik.pos.hub.state',
  relayQueue: 'ik.pos.relay.q',
  relayResults: 'ik.pos.relay.r',
  relayState: 'ik.pos.relay.state',
  relayLink: 'ik.pos.relay.link',
  /** Kasanın kendi durumu (rol, kapı, hata kodu). */
  shell: 'ik.pos.hub.shell',
} as const;

/** Kasa gelen isteği `ik.pos.hub.in`'e yazınca pencerede tetiklenen olay. */
export const HUB_EVENT = 'ik-hub';

/** Kabuğun yanıtı en çok bu kadar bekleyip `503 HUB_NOT_READY` döndüğü için daha eski yanıt tutulmaz. */
export const HUB_OUT_TTL_MS = 30_000;
/** Okunmamış istek kaydı en çok bu kadar tutulur. */
export const HUB_INBOX_LIMIT = 64;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function read<T>(store: Store, key: string, fallback: T, valid: (v: unknown) => boolean): T {
  try {
    const raw = store.getItem(key);
    if (!raw) return fallback;
    const v = JSON.parse(raw) as unknown;
    return valid(v) ? (v as T) : fallback;
  } catch {
    return fallback;
  }
}
const isArr = (v: unknown) => Array.isArray(v);
const isMap = (v: unknown) => !!v && typeof v === 'object' && !Array.isArray(v);

function write(store: Store, key: string, value: unknown): boolean {
  try {
    store.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

// ------------------------------------------------------------ ana kasa

export interface HubInboxItem {
  requestId: string;
  /** Kasanın doğruladığı gönderen cihaz (terminal kimliği). */
  device?: string | null;
  /** `/v1/komut`, `/v1/kilit`, `/v1/merhaba`. */
  path: string;
  /** Ham gövde (C# imzayı doğrulamıştır; içerik burada ayrıca doğrulanır). */
  body: unknown;
  /** ms */
  at: number;
}

const isInboxItem = (v: unknown): v is HubInboxItem => {
  const o = v as HubInboxItem;
  return !!o && typeof o === 'object' && typeof o.requestId === 'string' && typeof o.path === 'string' && typeof o.at === 'number';
};

/** Sayfa açılışında: içindekiler yanıtlanmamıştır, istemci yeniden gönderir (§23.4). */
export function clearHubInbox(store: Store = localStorage) {
  try {
    store.removeItem(HUB_KEYS.inbox);
  } catch {
    /* yok say */
  }
}

/** Bekleyen istekleri alır ve listeden çıkarır. Bozuk kayıtlar atılır; fazlası en eskiden kırpılır. */
export function drainHubInbox(store: Store = localStorage): HubInboxItem[] {
  const raw = read<unknown[]>(store, HUB_KEYS.inbox, [], isArr);
  clearHubInbox(store);
  return raw.filter(isInboxItem).slice(-HUB_INBOX_LIMIT);
}

/** Yanıtı yazar. Eski yanıtlar atılır; depo doluysa yalnız bu yanıtla yeniden denenir. */
export function writeHubReply(requestId: string, reply: { status: number; body: unknown }, now: number, store: Store = localStorage): boolean {
  const map = read<Record<string, { status: number; body: unknown; at: number }>>(store, HUB_KEYS.outbox, {}, isMap);
  for (const [id, r] of Object.entries(map)) if (!r || typeof r.at !== 'number' || now - r.at > HUB_OUT_TTL_MS) delete map[id];
  map[requestId] = { ...reply, at: now };
  if (write(store, HUB_KEYS.outbox, map)) return true;
  return write(store, HUB_KEYS.outbox, { [requestId]: map[requestId] });
}

/** Yayın kaydını yazar (C# uzun yoklamayı buradan besler). */
export function writeHubState(rec: HubStateRecord, store: Store = localStorage): boolean {
  return write(store, HUB_KEYS.state, rec);
}

// ------------------------------------------------------------ ayar (sayfa → kabuk)

/**
 * `ik.pos.hub`: `GET /pos/hub` yanıtının kabuğa iletimi. Kabuk okuyunca SİLER;
 * sayfa anahtarı (`secret` / `deviceKey`) başka yerde tutmaz. Biçim:
 * `{ v: 1, terminalId: <bu terminal>, branchId?: <şube>, hub: <yanıtın hub alanı> | null, at: ms }`
 * (kasa: `HubShell.cs` HubSettings.Parse; `at` yalnız sayfanın bayat kayıt temizliği içindir).
 */
export interface HubConfigRecord {
  v: 1;
  terminalId: string;
  branchId?: string;
  hub: unknown;
  at: number;
}

export function writeHubConfig(terminalId: string, hub: unknown, now: number, store: Store = localStorage, branchId?: string): boolean {
  const rec: HubConfigRecord = { v: 1, terminalId, ...(branchId ? { branchId } : {}), hub, at: now };
  return write(store, HUB_KEYS.config, rec);
}

/** Kabuk bir süredir almadıysa (eski kabuk ya da kapandı) anahtar ortada kalmasın. */
export function clearStaleHubConfig(now: number, maxAgeMs: number, store: Store = localStorage) {
  const rec = read<HubConfigRecord | null>(store, HUB_KEYS.config, null, isMap);
  if (!rec) return;
  if (typeof rec.at !== 'number' || now - rec.at > maxAgeMs) {
    try {
      store.removeItem(HUB_KEYS.config);
    } catch {
      /* yok say */
    }
  }
}

/** Kasanın kendi durumu (`ik.pos.hub.shell`; kasa değişince yazar, `at` sayfa saati). */
export interface ShellStatus {
  v: 1;
  role: 'none' | 'hub' | 'client';
  listening: boolean;
  port: number | null;
  linked: boolean;
  /** Ör. `HUB_PORT_BUSY`; sorun yoksa null. */
  code: string | null;
  message: string | null;
  at?: number;
}

export function readShellStatus(store: Store = localStorage): ShellStatus | null {
  const s = read<ShellStatus | null>(store, HUB_KEYS.shell, null, isMap);
  return s && s.v === 1 ? s : null;
}

/**
 * Kasa uygulaması yerel merkezi destekliyor mu: kalp atışı (`ik.pos.till`)
 * taze ve kasa kendi durum kaydını (`ik.pos.hub.shell`) yazmış. Tarayıcıda,
 * telefonda ve eski kasada false.
 */
export function shellSupportsHub(now: number, store: Store = localStorage, maxAgeMs = 8000): boolean {
  const t = read<{ at?: unknown } | null>(store, 'ik.pos.till', null, isMap);
  return !!t && typeof t.at === 'number' && now - t.at <= maxAgeMs && !!readShellStatus(store);
}

// ------------------------------------------------------------ istemci

export interface RelayQueueItem {
  /** Kabuk isteği bu kimlikle gönderir; sonucu `ik.pos.relay.r[opId]`'ye yazar. */
  opId: string;
  request: CommandRequest;
  timeoutMs: number;
  at: number;
}

export interface RelayResultRecord {
  /** `response`: ana kasa yanıtı (imzası C#'ta doğrulandı); `error`: HTTP hatası; `timeout`: yanıt yok. */
  kind: 'response' | 'error' | 'timeout';
  status?: number;
  code?: string;
  body?: unknown;
  latencyMs?: number;
  at: number;
}

export interface RelayLink {
  at: number;
  ok: boolean;
  latencyMs?: number;
  hubTerminalId?: string;
}

const isResult = (v: unknown): v is RelayResultRecord => {
  const o = v as RelayResultRecord;
  return !!o && typeof o === 'object' && ['response', 'error', 'timeout'].includes(o.kind) && typeof o.at === 'number';
};

export function readRelayLink(store: Store = localStorage): RelayLink | null {
  const l = read<RelayLink | null>(store, HUB_KEYS.relayLink, null, isMap);
  return l && typeof l.at === 'number' && typeof l.ok === 'boolean' ? l : null;
}

/** Kabuğun son aldığı yayın (ham; `HubMirror.apply` doğrular). */
export function readRelayState(store: Store = localStorage): StateBroadcast | null {
  return read<StateBroadcast | null>(store, HUB_KEYS.relayState, null, isMap);
}

export interface RelayChannelOptions {
  store?: Store;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  pollMs?: number;
  /** Kabuk kaydı bu sürede almazsa geri çekilir (gönderilmedi). */
  pickMs?: number;
}

/**
 * `localStorage` üzerinden `RelayTransport`. Kabuk kaydı `pickMs` içinde
 * almazsa kayıt geri çekilir ve `not_picked` döner; aldıysa sonucu
 * `timeoutMs + pickMs` kadar bekler, gelmezse `timeout`.
 */
export function localStorageRelay(o: RelayChannelOptions = {}): RelayTransport {
  const store = o.store ?? localStorage;
  const now = o.now ?? Date.now;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const pickMs = o.pickMs ?? 8000;
  return {
    async send(req, timeoutMs, signal): Promise<TransportResult> {
      if (signal?.aborted) return { kind: 'not_picked' };
      const opId = req.entry.opId;
      const start = now();
      const queue = read<RelayQueueItem[]>(store, HUB_KEYS.relayQueue, [], isArr).filter((q) => q && q.opId !== opId);
      // Eski sonuç (önceki denemeden) yeni denemeyle karışmasın.
      const results = read<Record<string, unknown>>(store, HUB_KEYS.relayResults, {}, isMap);
      if (opId in results) {
        delete results[opId];
        write(store, HUB_KEYS.relayResults, results);
      }
      if (!write(store, HUB_KEYS.relayQueue, [...queue, { opId, request: req, timeoutMs, at: start }])) {
        // Kanal dolu: kayıt kabuğa hiç ulaşmadı.
        return { kind: 'not_picked' };
      }
      const pickBy = start + pickMs;
      const hardBy = start + pickMs + timeoutMs;
      for (;;) {
        // Aynı işlem yeni ekranda bekliyor olabilir. Eski okuyucu yanıtı
        // tüketmez ve kabuk kuyruğundan yeni isteği geri çekmez.
        if (signal?.aborted) return { kind: 'timeout' };
        const r = read<Record<string, unknown>>(store, HUB_KEYS.relayResults, {}, isMap)[opId];
        if (isResult(r) && r.at >= start) {
          const rest = read<Record<string, unknown>>(store, HUB_KEYS.relayResults, {}, isMap);
          delete rest[opId];
          write(store, HUB_KEYS.relayResults, rest);
          if (r.kind === 'response') return { kind: 'response', body: r.body, latencyMs: r.latencyMs };
          if (r.kind === 'error') return { kind: 'error', status: r.status ?? 0, code: r.code };
          return { kind: 'timeout' };
        }
        const t = now();
        const waiting = read<RelayQueueItem[]>(store, HUB_KEYS.relayQueue, [], isArr);
        const untouched = waiting.some((q) => q && q.opId === opId);
        if (untouched && t >= pickBy) {
          write(store, HUB_KEYS.relayQueue, waiting.filter((q) => q && q.opId !== opId));
          return { kind: 'not_picked' };
        }
        if (t >= hardBy) return { kind: 'timeout' };
        await sleep(o.pollMs ?? 100);
      }
    },
  };
}
