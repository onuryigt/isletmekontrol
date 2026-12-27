/**
 * POS-3: satış ekranının canlı akışı (çerçeveden bağımsız, test edilebilir).
 *
 * `GET /pos/stream` Server-Sent Events akışıdır; cihaz anahtarı ve personel
 * oturumu başlıkla gittiği için EventSource yerine fetch akışı okunur.
 *
 * - Bağlantı düşerse artan beklemeyle (1, 2, 4 … en çok 15 sn) yeniden bağlanır.
 * - Bağlı değilken durum `polling` olur: ekran 5 sn'de bir özet yoklar, olay
 *   kaçmaz. Yeniden bağlanınca `reconnected` gelir: ekran tam özeti tazeler.
 * - 45 sn hiç veri (ping dahil) gelmezse bağlantı ölü sayılıp yenilenir.
 * - 401/403 kalıcı hata: `onFatal` (oturum düştü, modül kapandı) çağrılır,
 *   yeniden denenmez.
 */
import { ApiError, toApiError } from '../../api/client';
import { APP_HEADERS, API_BASE } from '../../config';

export type LiveStatus = 'connecting' | 'live' | 'polling';

export interface LiveEvent {
  requestId?: string;
  state?: string;
  type: string;
  seq?: number;
  ticketId?: string;
  tableId?: string | null;
  version?: number;
  terminalId?: string;
  byName?: string;
  byTerminalName?: string;
  sameStaff?: boolean;
  serverNow?: string;
}

/** SSE metnini olaylara ayırır; yarım kalan son parça geri döner. */
export function parseSse(buffer: string): { events: { event: string; data: string }[]; rest: string } {
  const events: { event: string; data: string }[] = [];
  const blocks = buffer.replace(/\r\n/g, '\n').split('\n\n');
  const rest = blocks.pop() ?? '';
  for (const block of blocks) {
    let event = 'message';
    const data: string[] = [];
    for (const line of block.split('\n')) {
      if (!line || line.startsWith(':')) continue;
      const i = line.indexOf(':');
      const field = i < 0 ? line : line.slice(0, i);
      const value = i < 0 ? '' : line.slice(i + 1).replace(/^ /, '');
      if (field === 'event') event = value;
      else if (field === 'data') data.push(value);
    }
    if (data.length) events.push({ event, data: data.join('\n') });
  }
  return { events, rest };
}

export interface LiveOptions {
  path?: string;
  fetchImpl?: typeof fetch;
  headers(): Record<string, string>;
  onEvent(e: LiveEvent): void;
  onStatus(s: LiveStatus): void;
  /** Bağlantı koptuktan sonra yeniden kuruldu: tam özet tazelenmeli. */
  onReconnected?(): void;
  /** Kalıcı hata (401/403): yeniden denenmez. */
  onFatal?(err: unknown): void;
  /** Testlerde kısaltılır. */
  backoffMs?: number[];
  idleMs?: number;
}

const DEFAULT_BACKOFF = [1000, 2000, 4000, 8000, 15_000];
const DEFAULT_IDLE = 45_000;

/** Akışı başlatır; dönen fonksiyon kapatır. */
export function connectLive(opts: LiveOptions): () => void {
  const backoff = opts.backoffMs ?? DEFAULT_BACKOFF;
  const idleMs = opts.idleMs ?? DEFAULT_IDLE;
  let stopped = false;
  let attempt = 0;
  let everConnected = false;
  let controller: AbortController | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;

  const armIdle = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => controller?.abort(), idleMs);
  };

  const scheduleRetry = () => {
    if (idleTimer) clearTimeout(idleTimer);
    if (stopped) return;
    opts.onStatus('polling');
    const wait = backoff[Math.min(attempt, backoff.length - 1)];
    attempt++;
    retryTimer = setTimeout(() => void run(), wait);
  };

  async function run() {
    if (stopped) return;
    controller = new AbortController();
    armIdle();
    let res: Response;
    try {
      res = await (opts.fetchImpl ?? fetch)(`${API_BASE}${opts.path ?? '/pos/stream'}`, { headers: { ...APP_HEADERS, Accept: 'text/event-stream', ...opts.headers() }, signal: controller.signal });
    } catch {
      return scheduleRetry();
    }
    if (stopped) return;
    if (!res.ok) {
      const err = await toApiError(res);
      if (res.status === 401 || res.status === 403 || (res.status === 404 && opts.path?.startsWith('/pos/board/'))) {
        stopped = true;
        opts.onFatal?.(err);
        return;
      }
      return scheduleRetry();
    }
    const reader = res.body?.getReader();
    if (!reader) return scheduleRetry();
    const decoder = new TextDecoder();
    let buffer = '';
    armIdle();
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done || stopped) break;
        armIdle();
        buffer += decoder.decode(value, { stream: true });
        const parsed = parseSse(buffer);
        buffer = parsed.rest;
        for (const { event, data } of parsed.events) {
          let body: Record<string, unknown> = {};
          try {
            body = JSON.parse(data);
          } catch {
            /* bozuk veri: atla */
          }
          if (event === 'hello') {
            attempt = 0;
            opts.onStatus('live');
            if (everConnected) opts.onReconnected?.();
            everConnected = true;
          } else if (event === 'session') {
            stopped = true;
            opts.onFatal?.(new ApiError(401, String(body.message ?? 'Oturum düştü. PIN ile yeniden giriş yapın.'), String(body.code ?? 'POS_SESSION_REQUIRED'), body));
            return;
          }
          opts.onEvent({ ...(body as unknown as LiveEvent), type: event });
        }
      }
    } catch {
      /* bağlantı koptu ya da kapatıldı */
    } finally {
      if (idleTimer) clearTimeout(idleTimer);
    }
    scheduleRetry();
  }

  opts.onStatus('connecting');
  void run();
  return () => {
    stopped = true;
    if (retryTimer) clearTimeout(retryTimer);
    if (idleTimer) clearTimeout(idleTimer);
    controller?.abort();
  };
}
