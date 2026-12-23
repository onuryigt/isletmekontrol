/**
 * POS-3 satış ekranı kancaları: canlı akış (abonelikli), masa planı özeti
 * (olayla ve bağlantı yokken 5 sn yoklamayla tazelenir), terminal ayarı.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { DEFAULT_SETTINGS, type FloorView, serverClock, type TerminalSettings } from '../../lib/posFloor';
import { connectLive, type LiveEvent, type LiveStatus } from './liveStream';
import { useOfflineOptional } from './offline/OfflineContext';
import { classifyPosError, type PosApi } from './posApi';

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
  const refresh = useCallback(async () => {
    try {
      const next = await api.settings();
      if (next && typeof next === 'object' && next.settings) {
        setCfg(next);
        void rt?.snapshots.save('settings', next); // POS-10a: çevrimdışı açılış için
      }
    } catch (err) {
      fatalRef.current(err);
    }
  }, [api, rt]);
  useEffect(() => {
    if (!enabled) return;
    void refresh();
    return live.subscribe((e) => {
      if (e.type === 'settings' || e.type === 'reconnected') void refresh();
    });
  }, [enabled, refresh, live]);
  return cfg;
}

export interface FloorState {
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
export function useFloor(api: PosApi, live: LiveHub, onFatal: (err: unknown) => void, enabled = true): FloorState {
  const [floor, setFloor] = useState<FloorView | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [dayStatusStale, setDayStatusStale] = useState(false);
  const clockRef = useRef<(local?: number) => number>(() => Date.now());
  const fatalRef = useRef(onFatal);
  fatalRef.current = onFatal;
  const inflight = useRef<Promise<void> | null>(null);
  const again = useRef(false);
  const rt = useOfflineOptional()?.rt;

  const refresh = useCallback(async () => {
    if (inflight.current) {
      again.current = true;
      return inflight.current;
    }
    const run = (async () => {
      try {
        // POS-10a: kesikken sunucu yoklanmaz; son bilinen masa planı.
        if (rt?.offline && import.meta.env.VITE_IN_MEMORY_FLOOR !== '1') throw new TypeError('Çevrimdışı');
        const f = await api.floor();
        clockRef.current = serverClock(f.serverNow, Date.now());
        setFloor(f);
        setDayStatusStale(false);
        setError(null);
        void rt?.snapshots.save('floor', f);
      } catch (err) {
        setDayStatusStale(true);
        fatalRef.current(err);
        const snap = rt && classifyPosError(err) === 'network' ? await rt.snapshots.load('floor') : null;
        if (snap) {
          // Önceki iş gününün kapanışını çevrimdışı kopyadan bugüne taşımayalım.
          setFloor((cur) => cur ?? { ...snap, dayClosed: undefined });
          setError(null);
        } else setError(err);
      } finally {
        setLoading(false);
      }
    })();
    inflight.current = run;
    await run;
    inflight.current = null;
    if (again.current) {
      again.current = false;
      await refresh();
    }
  }, [api]);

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

  // İş günü değişimi canlı akışta olay üretmeyebilir. Yalnız kapalıyken ayrıca doğrula.
  useEffect(() => {
    if (!enabled || (live.status === 'live' && !floor?.dayClosed)) return;
    const t = setInterval(() => void refresh(), live.status === 'live' ? 45_000 : POLL_MS);
    return () => clearInterval(t);
  }, [enabled, live.status, refresh, floor?.dayClosed]);

  const now = useCallback(() => clockRef.current(), []);
  return { floor, dayStatusStale, error, loading: loading && !floor, now, refresh };
}
