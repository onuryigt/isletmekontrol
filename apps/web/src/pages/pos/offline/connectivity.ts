/**
 * POS-10a: gerçek bağlantı durumu (docs/pos-cevrimdisi.md §4). Çerçeveden
 * bağımsız; React kancası `OfflineContext`'te.
 *
 * Girdiler: `navigator.onLine`, `GET /api/health` yoklaması, canlı akış
 * durumu ve gerçek API isteklerinin sonucu (`wrapFetch`).
 *
 * - Çevrimdışı: tarayıcı çevrimdışı, ya da yoklama art arda 2 kez başarısız
 *   (1,5 sn arayla; bir API isteği ağ hatası alınca hemen yoklanır) → "Wi-Fi
 *   var internet yok" ≤ 5 sn'de yakalanır. Deneme kipinde de çevrimdışı.
 * - Bağlantı zayıf: yoklama yavaş (> 2 sn), son 30 sn'de ağ hatası ile başarı
 *   karışık, canlı akış kopuk ama yoklama başarılı, ya da ilk hata
 *   doğrulanmayı bekliyor.
 * - Çevrimiçi: yoklama hızlı ve canlı akış bağlı.
 *
 * Sunucudan gelen her HTTP yanıtı (404, 500 dahil) "ulaşılabilir" sayılır;
 * yalnız ağ hatası (TypeError) ve zaman aşımı başarısızlıktır.
 */
export type ConnState = 'online' | 'weak' | 'offline';
export type LiveState = 'connecting' | 'live' | 'polling';

export interface ConnSnapshot {
  state: ConnState;
  /** Bu duruma geçiş zamanı (ms). */
  since: number;
  /** Son başarılı sunucu yanıtı (ms). */
  lastOnlineAt: number | null;
  testMode: boolean;
  browserOnline: boolean;
  internet?: boolean | null;
  cloud?: boolean | null;
  live: LiveState | null;
  /** Durumun kısa nedeni (panelde). */
  reason: string;
}

export interface ConnectivityOptions {
  /** Sağlık yoklaması: ağ hatasında reddeder. */
  probe(): Promise<unknown>;
  internetProbe?(): Promise<boolean>;
  now?(): number;
  browserOnline?: boolean;
  /** İlk hatadan sonra doğrulama yoklaması (ms). */
  failRetryMs?: number;
  /** Çevrimdışıyken yoklama aralığı (ms). */
  offlineProbeMs?: number;
  /** Çevrimiçiyken yoklama aralığı (ms). */
  onlineProbeMs?: number;
  slowMs?: number;
  mixedWindowMs?: number;
  /** API istek zaman aşımı (ms; akış hariç). */
  requestTimeoutMs?: number;
}

// Çevrimiçiyken 3 sn'de bir yoklanır: boşta duran terminalde de "Wi-Fi var internet yok" ≤ 5 sn'de yakalanır (3 + 1,5 sn).
const DEFAULTS = { failRetryMs: 1500, offlineProbeMs: 3000, onlineProbeMs: 3000, slowMs: 2000, mixedWindowMs: 30_000, requestTimeoutMs: 10_000 };

export class Connectivity {
  private o: Required<Omit<ConnectivityOptions, 'probe' | 'now' | 'internetProbe' | 'browserOnline'>> & Pick<ConnectivityOptions, 'probe' | 'now' | 'internetProbe'>;
  private fails = 0;
  private lastFailureAt: number | null = null;
  private lastSuccessAt: number | null = null;
  private slow = false;
  private probing: Promise<void> | null = null;
  private probeEpoch = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private recomputeTimer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<(s: ConnSnapshot) => void>();
  private started = false;
  private snap: ConnSnapshot;
  /** Bir sonraki hesaplamada uygulanacak girdiler. */
  private pending: Partial<Pick<ConnSnapshot, 'browserOnline' | 'live' | 'testMode' | 'internet' | 'cloud'>> = {};

  constructor(opts: ConnectivityOptions) {
    this.o = { ...DEFAULTS, ...opts } as typeof this.o;
    const t = this.now();
    this.snap = { state: 'online', since: t, lastOnlineAt: null, testMode: false, browserOnline: opts.browserOnline ?? true, live: null, reason: '' };
    this.recompute();
  }

  private now() {
    return this.o.now?.() ?? Date.now();
  }

  snapshot(): ConnSnapshot {
    return this.snap;
  }

  get state(): ConnState {
    return this.snap.state;
  }

  get offline(): boolean {
    return this.snap.state === 'offline';
  }

  get testMode(): boolean {
    return this.snap.testMode;
  }

  subscribe(fn: (s: ConnSnapshot) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  start() {
    if (this.started) return;
    this.started = true;
    this.schedule(this.snap.state === 'offline' ? this.o.offlineProbeMs : this.o.onlineProbeMs);
  }

  stop() {
    this.started = false;
    if (this.timer) clearTimeout(this.timer);
    if (this.recomputeTimer) clearTimeout(this.recomputeTimer);
    this.timer = null;
    this.recomputeTimer = null;
  }

  private schedule(ms: number) {
    if (!this.started) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.probeNow();
    }, ms);
  }

  /** Gerçek bir istek sunucudan yanıt aldı. */
  reportSuccess(ms = 0) {
    this.lastSuccessAt = this.now();
    if (this.fails) this.fails = 0;
    if (ms > this.o.slowMs) this.slow = true;
    this.recompute();
  }

  /** Gerçek bir istek ağ hatası aldı: hemen yoklanır. */
  reportFailure() {
    this.lastFailureAt = this.now();
    this.recompute();
    if (!this.probing) void this.probeNow();
  }

  setBrowserOnline(on: boolean) {
    if (this.snap.browserOnline === on) return;
    this.probeEpoch++;
    this.pending.browserOnline = on;
    this.pending.internet = on ? null : false;
    this.pending.cloud = on ? null : false;
    if (on) this.fails = 0;
    this.recompute();
    if (on) void this.probeNow();
  }

  setLive(live: LiveState | null) {
    if (this.snap.live === live) return;
    this.pending.live = live;
    this.recompute();
  }

  setTestMode(on: boolean) {
    if (this.snap.testMode === on) return;
    this.probeEpoch++;
    this.pending.testMode = on;
    if (!on) this.fails = 0;
    this.recompute();
    if (!on) void this.probeNow();
  }

  /** Sağlık yoklaması (aynı anda tek). */
  probeNow(): Promise<void> {
    if (this.snap.testMode || !this.snap.browserOnline) return Promise.resolve();
    if (this.probing) return this.probing;
    const epoch = this.probeEpoch;
    // Promise ataması, probe eşzamanlı hata verse de finally'den önce tamamlanır.
    const run = Promise.resolve().then(async () => {
      if (epoch !== this.probeEpoch) return;
      const t0 = this.now();
      // Statik siteyi API'den bağımsız dene. Sonucu satış kuyruğunu durdurmaz.
      if (this.o.internetProbe) {
        const probeInternet = this.o.internetProbe;
        void Promise.resolve().then(probeInternet).catch(() => false).then(ok => {
          if (epoch === this.probeEpoch) {
            this.pending.internet = ok;
            this.recompute();
          }
        });
      }
      try {
        // 5xx yalnız hizmet uyarısını etkiler. Sunucuya ulaşılmışsa eşitlemeyi kesme.
        const reachable = (await this.o.probe()) !== false;
        if (epoch !== this.probeEpoch) return;
        this.pending.cloud = reachable;
        this.fails = 0;
        this.lastSuccessAt = this.now();
        this.slow = this.now() - t0 > this.o.slowMs;
      } catch {
        if (epoch !== this.probeEpoch) return;
        this.pending.cloud = false;
        this.fails++;
        this.lastFailureAt = this.now();
      }
      this.recompute();
      if (this.fails === 1) this.schedule(this.o.failRetryMs);
      else this.schedule(this.snap.state === 'offline' ? this.o.offlineProbeMs : this.o.onlineProbeMs);
    }).finally(() => {
      this.probing = null;
      if (epoch !== this.probeEpoch) void this.probeNow();
    });
    this.probing = run;
    return run;
  }

  private recompute() {
    const now = this.now();
    const inputs = { ...this.snap, ...this.pending };
    this.pending = {};
    let state: ConnState = 'online';
    let reason = 'Sunucuya ulaşılıyor.';
    const mixed = this.lastFailureAt !== null && this.lastSuccessAt !== null && this.lastSuccessAt >= this.lastFailureAt && now - this.lastFailureAt < this.o.mixedWindowMs;
    if (inputs.testMode) [state, reason] = ['offline', 'Çevrimdışı deneme kipi: istekler yapay olarak kesiliyor.'];
    else if (!inputs.browserOnline) [state, reason] = ['offline', 'Cihazın ağ bağlantısı yok (Wi-Fi / kablo).'];
    else if (this.fails >= 2 && inputs.internet) [state, reason] = ['offline', 'İnternet var, bulut sunucusuna ulaşılamıyor.'];
    else if (this.fails >= 2) [state, reason] = ['offline', 'Ağ var ama sunucuya ulaşılamıyor (internet kesik olabilir).'];
    else if (this.fails === 1) [state, reason] = ['weak', 'Sunucuya ulaşılamadı; yeniden deneniyor.'];
    else if (this.slow) [state, reason] = ['weak', 'Sunucu yavaş yanıt veriyor.'];
    else if (mixed) [state, reason] = ['weak', 'Son 30 sn içinde bazı istekler başarısız oldu.'];
    else if (inputs.live === 'polling') [state, reason] = ['weak', 'Canlı bağlantı koptu; yeniden bağlanıyor, ekran yoklamayla güncelleniyor.'];
    if (mixed && !this.recomputeTimer && this.started) {
      this.recomputeTimer = setTimeout(() => {
        this.recomputeTimer = null;
        this.recompute();
      }, Math.max(0, this.o.mixedWindowMs - (now - this.lastFailureAt!)) + 10);
    }
    const prev = this.snap;
    const next: ConnSnapshot = { ...inputs, state, reason, since: prev.state === state ? prev.since : now, lastOnlineAt: this.lastSuccessAt ?? prev.lastOnlineAt };
    const changed = next.internet !== prev.internet || next.cloud !== prev.cloud || next.state !== prev.state || next.reason !== prev.reason || next.testMode !== prev.testMode || next.live !== prev.live || next.browserOnline !== prev.browserOnline;
    // Kimlik yalnız değişince yenilenir (React useSyncExternalStore).
    // İlk gerçek yanıt, açılışta bekleyen kuyruğu serbest bırakır.
    if (!changed && !(prev.lastOnlineAt === null && next.lastOnlineAt !== null)) return;
    this.snap = next;
    for (const fn of [...this.listeners]) fn(next);
  }

  /**
   * API isteklerini sarar: her yanıt/ağ hatası bildirilir; deneme kipinde
   * `/api` istekleri gerçek bir kesinti gibi `TypeError` ile düşer; akış
   * dışındaki istekler zaman aşımına uğrar (asılı kalmasın).
   */
  wrapFetch(f: typeof fetch, apiBase: string): typeof fetch {
    return (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const isApi = url.startsWith(apiBase) || /(^|\/\/[^/]+)\/api(\/|$)/.test(url);
      if (!isApi) return f(input, init);
      if (this.snap.testMode) throw new TypeError('Çevrimdışı deneme kipi: istek yapay olarak kesildi.');
      const stream = /\/pos\/stream(\?|$)/.test(url);
      let ctrl: AbortController | null = null;
      let timer: ReturnType<typeof setTimeout> | null = null;
      let timedOut = false;
      if (!stream && !init?.signal && typeof AbortController !== 'undefined') {
        ctrl = new AbortController();
        // Sunucunun 20 saniyelik kapanış işlemi tamamlanmadan bağlantıyı kesme.
        const closing = init?.method === 'POST' && /\/pos\/day-end(?:\/finish)?(?:\?|$)/.test(url);
        timer = setTimeout(() => {
          timedOut = true;
          ctrl!.abort();
        }, closing ? Math.max(this.o.requestTimeoutMs, 30_000) : this.o.requestTimeoutMs);
      }
      const t0 = this.now();
      try {
        const res = await f(input, ctrl ? { ...init, signal: ctrl.signal } : init);
        this.reportSuccess(this.now() - t0);
        return res;
      } catch (err) {
        if (init?.signal?.aborted) throw err; // çağıran kapattı (akış)
        this.reportFailure();
        if (timedOut) throw new TypeError('Sunucu zamanında yanıt vermedi.');
        throw err;
      } finally {
        if (timer) clearTimeout(timer);
      }
    }) as typeof fetch;
  }
}
