import { ApiError } from '../../api/client';
import { cachedFloor, type CachedAccess } from './offline/cachedAccess';
/**
 * POS-3 satış ekranı kancaları: canlı akış (abonelikli), masa planı özeti
 * (olayla ve bağlantı yokken 5 sn yoklamayla tazelenir), terminal ayarı.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { DEFAULT_SETTINGS, type FloorView, serverClock, type TerminalSettings } from '../../lib/posFloor';
import { connectLive, type LiveEvent, type LiveStatus } from './liveStream';
import { useOfflineOptional } from './offline/OfflineContext';
import { canReadSnapshot, type PosApi } from './posApi';

export interface LiveHub {
  status: LiveStatus;
  subscribe(fn: (e: LiveEvent) => void): () => void;
}

/** Bağlantı yokken yoklama aralığı (plan: 5 sn). */
export const POLL_MS = 5_000;

export function usePosLive(api: PosApi, enabled: boolean, onFatal: (err: unknown) => void, opts?: { fetchImpl?: typeof fetch; backoffMs?: number[] }): LiveHub {
  const [status, setStatus] = useState<LiveStatus>('connecting');
  const listeners = useRef(new Set<(e: LiveEvent) => void>());
  const fatalRef = useRef(onFatal);
  fatalRef.current = onFatal;
  const apiRef = useRef(api);
  apiRef.current = api;
  const fetchImpl = opts?.fetchImpl;
  const backoff = opts?.backoffMs;

  useEffect(() => {
    if (!enabled) return;
    const emit = (e: LiveEvent) => {
      for (const fn of [...listeners.current]) fn(e);
    };
    return connectLive({
      fetchImpl,
      backoffMs: backoff,
      headers: () => apiRef.current.streamHeaders(),
      onEvent: emit,
      onStatus: setStatus,
      onReconnected: () => emit({ type: 'reconnected' }),
      onFatal: (err) => fatalRef.current(err),
    });
  }, [enabled, fetchImpl, backoff]);

  const subscribe = useCallback((fn: (e: LiveEvent) => void) => {
    listeners.current.add(fn);
    return () => {
      listeners.current.delete(fn);
    };
  }, []);
  return useMemo(() => ({ status, subscribe }), [status, subscribe]);
}

/** Terminalin geçerli ayarı: başlangıçta `/pos/terminal` yanıtındaki, `settings` olayında yeniden okunur. */
export function useTerminalSettings(api: PosApi, initial: TerminalSettings | undefined, live: LiveHub, onFatal: (err: unknown) => void, enabled: boolean): TerminalSettings {
  const fallback = useMemo<TerminalSettings>(
    // Ayar gelmeyen (POS-3 öncesi) sunucuda POS-1 davranışı: masasız hızlı satış.
    () => initial ?? { role: 'CASHIER', roleLabel: 'Kasa', profile: null, bridge: null, settings: { ...DEFAULT_SETTINGS, tableSales: false, startPage: 'QUICK' }, source: {} as TerminalSettings['source'], version: 'yerel' },
    [initial],
  );
  const [cfg, setCfg] = useState<TerminalSettings>(fallback);
  useEffect(() => setCfg(fallback), [fallback]);
  const fatalRef = useRef(onFatal);
  fatalRef.current = onFatal;
  const rt = useOfflineOptional()?.rt;
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let generation = 0;
    const refresh = async () => {
      // Yeniden bağlantı veya ayar olayı, önceki okumayı geçersiz kılar.
      const request = ++generation;
      try {
        const next = await api.settings();
        if (active && request === generation && next && typeof next === 'object' && next.settings) {
          setCfg(next);
          void rt?.snapshots.save('settings', next); // POS-10a: çevrimdışı açılış için
        }
      } catch (err) {
        if (active) fatalRef.current(err);
      }
    };
    void refresh();
    const unsubscribe = live.subscribe((e) => {
      if (e.type === 'settings' || e.type === 'reconnected') void refresh();
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [enabled, api, rt, live]);
  return cfg;
}

export interface FloorState {
  cached?: boolean;
  floor: FloorView | null;
  dayStatusStale: boolean;
  error: unknown;
  loading: boolean;
  /** Sunucu saatine göre şimdi (ms). */
  now(): number;
  refresh(): Promise<void>;
}

/**
 * Masa planı özeti. Olay gelince (adisyon, masa, ayar) kısa bir gecikmeyle
 * yeniden okunur; akış yokken 5 sn'de bir yoklanır.
 */
export function useFloor(api: PosApi, live: LiveHub, onFatal: (err: unknown) => void, enabled = true, membershipId?: string,
  scope?: { areaIds: readonly string[]; startAreaId: string; version?: string }): FloorState {
  const rt = useOfflineOptional()?.rt;
  const viewer = JSON.stringify([rt?.terminalId, membershipId]);
  const [saved, setSaved] = useState<{ viewer: string; value: FloorView; access?: CachedAccess; fromDisk?: boolean; interrupted?: boolean } | null>(null);
  const offline = !!rt?.offline;
  const interruptions = useRef(0);
  useEffect(() => {
    if (offline) interruptions.current++;
  }, [offline]);
  // Kısa kesintide yoklama yapılmadan bağlantı dönebilir. Yeni plan
  // doğrulanıncaya kadar bellekteki plan da kayıtlı yetkiyle gösterilir.
  const checkMemory = saved?.viewer === viewer && (!saved.access || saved.interrupted === true);
  useEffect(() => {
    if (!offline || !rt || !checkMemory) return;
    const interruption = interruptions.current;
    setSaved(cur => cur?.viewer === viewer ? { ...cur, access: 'denied', interrupted: true } : cur);
    void rt.snapshots.cachedAccess(rt.terminalId, membershipId ?? '').then(access => {
      if (interruption !== interruptions.current) return;
      setSaved(cur => cur?.viewer === viewer && cur.interrupted ? { ...cur, access } : cur);
    }, () => { /* Okunamayan yetki kapalı kalır. */ });
  }, [offline, rt, viewer, membershipId, checkMemory]);
  const cachedPlan = offline || !!saved?.access;
  const { areaIds, startAreaId, version } = scope ?? {};
  const floor = useMemo(() => {
    if (saved?.viewer !== viewer) return null;
    const plan = cachedPlan ? cachedFloor(saved.value, membershipId ?? '', saved.access ?? 'denied', true) : saved.value;
    // Ayar ve plan ayrı çağrılardan gelir. Kesintide eski planı yeni seçimle
    // kesiştir. Aynı sürümde arşivlenen bölümlerin yerini sunucu belirler.
    if (!cachedPlan || !areaIds?.length || (version && version === plan.settingsVersion)) return plan;
    const areas = plan.areas.filter(area => areaIds.includes(area.id));
    return { ...plan, areas, startAreaId: areas.find(area => area.id === startAreaId)?.id ?? null };
  }, [saved, viewer, membershipId, cachedPlan, areaIds, startAreaId, version]);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [dayStatusStale, setDayStatusStale] = useState(false);
  const clockRef = useRef<(local?: number) => number>(() => Date.now());
  const fatalRef = useRef(onFatal);
  fatalRef.current = onFatal;
  const refused = useRef(new Set<string>());
  const inflight = useRef<Promise<void> | null>(null);
  const again = useRef<(() => Promise<void>) | null>(null);

  const refresh = useCallback(async () => {
    if (inflight.current) {
      again.current = refresh;
      return inflight.current;
    }
    const run = (async () => {
      try {
        // POS-10a: kesikken sunucu yoklanmaz; son bilinen masa planı.
        const inMemory = import.meta.env.VITE_IN_MEMORY_FLOOR === '1';
        if (rt?.offline && !inMemory) throw new TypeError('Çevrimdışı');
        const started = interruptions.current;
        const f = await api.floor();
        // Kesinti öncesinde yola çıkan plan yeni bir bağlantı doğrulaması değildir.
        if (!inMemory && (started !== interruptions.current || rt?.offline)) {
          throw new TypeError('Plan alınırken bağlantı kesildi');
        }
        refused.current.delete(viewer);
        clockRef.current = serverClock(f.serverNow, Date.now());
        setSaved({ viewer, value: f });
        setDayStatusStale(false);
        setError(null);
        void rt?.snapshots.save('floor', { ...f, cachedFor: viewer });
      } catch (err) {
        setDayStatusStale(true);
        fatalRef.current(err);
        // Aynı oturumda açık erişim reddini bir ağ hatası geri alamaz.
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          refused.current.add(viewer);
          setSaved(cur => cur?.viewer === viewer ? null : cur);
          setError(err);
        } else if (rt && !refused.current.has(viewer) && canReadSnapshot(err)) {
          // Bellekteki son canlı plan da kesintide aynı yetki süzgecinden geçer.
          const access = await rt.snapshots.cachedAccess(rt.terminalId, membershipId ?? '');
          const snap = await rt.snapshots.load('floor');
          setSaved(cur => {
            if (cur?.viewer === viewer && (!cur.fromDisk || !snap)) return { ...cur, access, interrupted: false };
            // Eski günün kapanışını diskten taşıma.
            return snap ? { viewer, access, fromDisk: true, value: { ...snap, dayClosed: undefined } } : null;
          });
          setError(snap ? null : err);
        } else setError(err);
      } finally {
        setLoading(false);
      }
    })();
    inflight.current = run;
    await run;
    inflight.current = null;
    if (again.current) {
      const next = again.current;
      again.current = null;
      await next();
    }
  }, [api, rt, viewer]);

  useEffect(() => {
    if (!enabled) return;
    void refresh();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const soon = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        void refresh();
      }, 120);
    };
    const off = live.subscribe((e) => {
      if (e.type === 'ticket' || e.type === 'floor' || e.type === 'settings' || e.type === 'reconnected') soon();
    });
    return () => {
      off();
      if (timer) clearTimeout(timer);
    };
  }, [enabled, refresh, live]);

  // Kısa kesintide canlı akış yeniden kurulmayabilir. Tarayıcı geri
  // geldiğinde ilk planı olay beklemeden doğrula.
  const wasOffline = useRef(offline);
  useEffect(() => {
    const restored = wasOffline.current && !offline;
    wasOffline.current = offline;
    if (!enabled || !restored) return;
    const timer = setTimeout(() => void refresh(), 120);
    return () => clearTimeout(timer);
  }, [enabled, offline, refresh]);

  // İş günü değişimi canlı akışta olay üretmeyebilir. Yalnız kapalıyken ayrıca doğrula.
  useEffect(() => {
    if (!enabled || (live.status === 'live' && !floor?.dayClosed)) return;
    const t = setInterval(() => void refresh(), live.status === 'live' ? 45_000 : POLL_MS);
    return () => clearInterval(t);
  }, [enabled, live.status, refresh, floor?.dayClosed]);

  const now = useCallback(() => clockRef.current(), []);
  return { floor, cached: saved?.viewer === viewer && cachedPlan, dayStatusStale, error, loading: loading && !floor, now, refresh };
}
