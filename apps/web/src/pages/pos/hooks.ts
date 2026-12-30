/** Satış ekranının küçük kancaları: saat, çevrimiçi durumu, hareketsizlik kilidi, satış paketi. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { ApiError } from '../../api/client';
import type { LiveHub } from './floorHooks';
import { classifyPosError, type PosApi } from './posApi';
import type { SalePackage } from '../../lib/pos';
import { normalizePackage } from '../../lib/posOptions';
import { readCachedPackage, writeCachedPackage, type SaleChannel } from '../../lib/posTerminal';

export function useClock(stepMs = 1000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), stepMs);
    return () => clearInterval(t);
  }, [stepMs]);
  return now;
}

export function useOnline() {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

/** Varsayılan hareketsizlik süresi: 5 dakika. */
export const IDLE_LOCK_MS = 5 * 60_000;

// ---- D1-14: açık işlemde hareketsizlik kilidi bekler ----
const idleHolds = new Set<symbol>();
const holdListeners = new Set<() => void>();
const notifyHolds = () => holdListeners.forEach((l) => l());

/** Etkin olduğu sürece hareketsizlik kilidi işlemez (ödeme penceresi açık, kuyrukta komut var). */
export function useIdleHold(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const id = Symbol('idle-hold');
    idleHolds.add(id);
    notifyHolds();
    return () => {
      idleHolds.delete(id);
      notifyHolds();
    };
  }, [active]);
}

/** Bekletme sayısı (test ve gösterge için). */
export const idleHeld = () => idleHolds.size > 0;

/**
 * `ms` boyunca dokunma/tuş/fare yoksa `onIdle` çağrılır. D1-14: açık işlem
 * (`useIdleHold`) varken sayaç durur; işlem bitince süre baştan başlar.
 */
export function useIdleLock(onIdle: () => void, ms = IDLE_LOCK_MS, enabled = true) {
  const cb = useRef(onIdle);
  cb.current = onIdle;
  useEffect(() => {
    if (!enabled || ms <= 0) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      clearTimeout(timer);
      timer = idleHolds.size ? undefined : setTimeout(() => (idleHolds.size ? arm() : cb.current()), ms);
    };
    arm();
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
    for (const e of events) window.addEventListener(e, arm, { passive: true, capture: true });
    holdListeners.add(arm);
    return () => {
      clearTimeout(timer);
      holdListeners.delete(arm);
      for (const e of events) window.removeEventListener(e, arm, { capture: true });
    };
  }, [ms, enabled]);
}

export const PACKAGE_REFRESH_MS = 60_000;

/**
 * Satış paketi: cihazdaki son paketle anında başlar, arka planda tazeler;
 * 60 sn'de bir ve pencere odağa gelince yeniden yükler.
 */
export function useSalePackage(load: () => Promise<SalePackage>, terminalId: string | undefined, onError: (err: unknown) => void, channel: SaleChannel = 'TAKEAWAY', enabled = true) {
  // Eşleme değiştiği ilk çizimde bile eski kasanın paketi görünmemeli.
  const initial = useMemo(() => {
    const cached = terminalId ? readCachedPackage(terminalId, channel) : null;
    return cached ? normalizePackage(cached) : null;
  }, [terminalId, channel]);
  const [stored, setStored] = useState({ channel, terminalId, pkg: initial, confirmed: false });
  const pkg = stored.channel === channel && stored.terminalId === terminalId ? stored.pkg : initial;
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const loadRef = useRef(load);
  loadRef.current = load;
  const errRef = useRef(onError);
  errRef.current = onError;
  const [invalidated, invalidate] = useState(false);
  const refreshRef = useRef<() => Promise<void>>(async () => undefined);

  useEffect(() => {
    let stopped = false;
    if (!enabled) {
      refreshRef.current = async () => undefined;
      return;
    }
    let latest = 0;
    // İlk sunucu yanıtı, sürüm etiketi aynı kalsa da cihazdaki fiyatların yerini alır.
    let version: SalePackage['version'] | null = null;
    let saved = false;
    setStored({ channel, terminalId, pkg: initial, confirmed: false });
    setError(null);
    setLoading(true);
    async function refresh() {
      const request = ++latest;
      try {
        const next = await loadRef.current();
        if (stopped || request !== latest || !next) return;
        if (!terminalId || next.terminal?.id !== terminalId) throw new Error('Ürün listesi bu kasaya ait değil.');
        invalidate(false);
        setError(null);
        if (next.version !== version) {
          setStored({ channel, terminalId, pkg: normalizePackage(next), confirmed: true });
          version = next.version;
          saved = false;
        }
        // Yer açıldığında aynı sürümü de kaydet. Ekrandaki ürünü yeniden seçtirme.
        if (!saved) saved = writeCachedPackage(next, channel) === true;
      } catch (err) {
        if (stopped) return;
        if (request !== latest) {
          // Eski bağlantı hatası güncel menüyü bozmasın. Yetki kaybı yine işlenir.
          const kind = classifyPosError(err);
          if (kind !== 'network' && kind !== 'other') errRef.current(err);
          return;
        }
        setError(err);
        errRef.current(err);
      } finally {
        if (!stopped && request === latest) setLoading(false);
      }
    }
    refreshRef.current = refresh;
    void refresh();
    const timer = setInterval(() => void refresh(), PACKAGE_REFRESH_MS);
    const onFocus = () => void refresh();
    window.addEventListener('focus', onFocus);
    return () => {
      stopped = true;
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [terminalId, channel, initial, enabled]);

  // POS-3: canlı `menu` olayında (tükendi) beklemeden yeniden okunur.
  const refresh = useCallback(() => refreshRef.current(), []);
  const confirmed = stored.channel === channel && stored.terminalId === terminalId && stored.confirmed;
  // Ürünler görünür kalır. Eski paketten kart alınıp alınamayacağına karar verilmez.
  const reload = useCallback(() => {
    invalidate(true);
    return refreshRef.current();
  }, []);
  return { pkg, confirmed, menuReady: confirmed && !invalidated && !error, error, loading: loading && !pkg, refresh, reload };
}

// Ekran değişse de her satış türünün istek sırası ve son geçerli fiyatları korunur.
export function useTerminalMenus(api: { menu: PosApi['menu']; delivery: Pick<PosApi['delivery'], 'menu'> }, id: string, live: LiveHub,
  enableTableMenu: boolean, online: boolean, onError: (err: unknown) => void) {
  const quick = useSalePackage(api.menu, id, onError);
  const table = useSalePackage(() => api.delivery.menu('DINE_IN'), id, onError, 'DINE_IN', enableTableMenu);
  const refresh = useCallback(() => {
    void quick.reload();
    if (enableTableMenu) void table.reload();
  }, [quick.reload, table.reload, enableTableMenu]);
  useEffect(() => live.subscribe(event => {
    if (event.type === 'menu' || event.type === 'reconnected') refresh();
  }), [live, refresh]);
  const previous = useRef(online);
  useEffect(() => {
    if (!previous.current && online) refresh();
    previous.current = online;
  }, [online, refresh]);
  return { quick, table };
}

export function canReviewPrices(error: unknown, offline: boolean) {
  const kind = classifyPosError(error);
  if (kind === 'network') return offline;
  return kind === 'other' && error instanceof ApiError && [502, 503, 504].includes(error.status);
}
