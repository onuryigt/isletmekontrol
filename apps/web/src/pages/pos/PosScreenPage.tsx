/**
 * /satis: tam ekran satış terminali (POS-1). Panel kabuğunun dışında çalışır;
 * kişi oturumu yoktur. Akış: eşleme (cihaz anahtarı) → PIN (personel oturumu)
 * → hızlı satış. Genel hatalar burada ele alınır:
 * - 401 POS_TERMINAL_NOT_PAIRED: anahtar silinir, eşleme ekranına dönülür.
 * - 401 POS_SESSION_REQUIRED: ekran kilitlenir (PIN).
 * - 403 MODULE_DISABLED: tam ekran açıklama.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { StaffSession, TerminalHome } from '../../lib/pos';
import { readStaffSession, readTerminalToken, writeStaffSession, writeTerminalToken } from '../../lib/posTerminal';
import { useSession } from '../../lib/session';
import { usePosLive } from './floorHooks';
import { PairScreen } from './PairScreen';
import { LanguageScope } from './terminalLanguage';
import type { Destination } from './TerminalTools';
import { shellNav } from './PosShell';
import { PinScreen } from './PinScreen';
import { classifyPosError, createPosApi } from './posApi';
import { clearSessionEnds, endSession, flushSessionEnds } from '../../lib/posD1a';
import { TerminalApp } from './TerminalApp';
import { ErrorScreen, LoadingScreen, ModuleDisabledScreen } from './StatusScreens';

/** Rota bileşeni (/satis). */
export function PosScreenPage() {
  const { fetchImpl } = useSession();
  return <PosScreen fetchImpl={fetchImpl} />;
}

export interface PosScreenProps {
  fetchImpl?: typeof fetch;
  /** Hareketsizlikte kilit süresi (ms); verilmezse terminal ayarı (POS-3, varsayılan 5 dk). */
  idleMs?: number;
  /** Komut yeniden deneme bekleme süreleri (testlerde kısaltılır). */
  retryDelays?: number[];
}

export function PosScreen({ fetchImpl, idleMs, retryDelays, liveBackoffMs }: PosScreenProps & { liveBackoffMs?: number[] }) {
  const [deviceToken, setDeviceToken] = useState<string | null>(() => readTerminalToken());
  const [destination, setDestination] = useState<Destination>();
  const [session, setSession] = useState<StaffSession | null>(() => (readTerminalToken() ? readStaffSession() : null));
  const [home, setHome] = useState<TerminalHome | null>(null);
  const [homeError, setHomeError] = useState<unknown>(null);
  const [moduleError, setModuleError] = useState<unknown>(null);
  const [reload, setReload] = useState(0);

  const tokenRef = useRef(deviceToken);
  tokenRef.current = deviceToken;
  const sessionRef = useRef(session?.sessionToken ?? null);
  sessionRef.current = session?.sessionToken ?? null;

  const api = useMemo(
    () => createPosApi({ fetchImpl, getDeviceToken: () => tokenRef.current, getSessionToken: () => sessionRef.current }),
    [fetchImpl],
  );

  const lock = useCallback((userInitiated = false) => {
    if (!userInitiated && sessionRef.current) void api.logout().catch(() => undefined);
    writeStaffSession(null);
    sessionRef.current = null;
    setSession(null);
    setReload((n) => n + 1); // personel listesi (kilitli PIN'ler) tazelensin
  }, [api]);

  // D1-13: "Kilitle" ve hareketsizlik kilidi oturumu sunucuda da bitirir;
  // ağ yoksa ekran yine kilitlenir, bitirme isteği ilk bağlantıda gönderilir.
  const isNetwork = useCallback((err: unknown) => classifyPosError(err) === 'network', []);
  const userLock = useCallback(() => {
    const token = sessionRef.current;
    lock(true);
    if (token) void endSession(token, api.endSession, isNetwork);
  }, [lock, api, isNetwork]);
  useEffect(() => {
    if (!deviceToken) return;
    const flush = () => void flushSessionEnds(api.endSession, isNetwork);
    flush();
    window.addEventListener('online', flush);
    return () => window.removeEventListener('online', flush);
  }, [api, deviceToken, isNetwork]);

  const unpair = useCallback(() => {
    clearSessionEnds();
    writeTerminalToken(null);
    writeStaffSession(null);
    tokenRef.current = null;
    sessionRef.current = null;
    setDeviceToken(null);
    setSession(null);
    setHome(null);
    setHomeError(null);
  }, []);

  const onFatal = useCallback(
    (err: unknown): boolean => {
      switch (classifyPosError(err)) {
        case 'unpaired':
          unpair();
          return true;
        case 'session':
          lock();
          return true;
        case 'module':
          setModuleError(err);
          return true;
        default:
          return false;
      }
    },
    [unpair, lock],
  );

  useEffect(() => {
    if (!deviceToken) return;
    let stopped = false;
    setHomeError(null);
    api.home().then(
      (h) => {
        if (stopped) return;
        setHome(h);
        setModuleError(null);
      },
      (err) => {
        if (stopped) return;
        if (!onFatal(err)) setHomeError(err);
      },
    );
    return () => {
      stopped = true;
    };
  }, [api, deviceToken, reload, onFatal]);

  // POS-3: canlı akış (personel girişliyken).
  const live = usePosLive(api, !!session && !!home, (err) => void onFatal(err), { fetchImpl, backoffMs: liveBackoffMs });

  const onSession = useCallback((s: StaffSession, target?: Destination) => {
    if (sessionRef.current) return;
    if (home) {
      const key = 'ik.pos.recent.' + home.terminal.id;
      try {
        const old: string[] = JSON.parse(localStorage.getItem(key) ?? '[]');
        localStorage.setItem(key, JSON.stringify([s.staff.membershipId, ...old.filter(id => id !== s.staff.membershipId)].slice(0, 3)));
      } catch { /* Tarayıcı saklamaya izin vermedi. */ }
    }
    writeStaffSession(s);
    sessionRef.current = s.sessionToken;
    setDestination(target);
    setSession(s);
    if (target === 'kitchen') shellNav.go('/mutfak');
    else if (target === 'delivery') shellNav.go('/satis/paket');
    else if (target && window.location.pathname === '/satis/paket') window.history.replaceState(window.history.state, '', '/satis');
  }, [home]);

  if (moduleError) {
    return (
      <ModuleDisabledScreen
        error={moduleError}
        onRetry={() => {
          setModuleError(null);
          setReload((n) => n + 1);
        }}
      />
    );
  }

  if (!deviceToken) {
    return (
      <PairScreen
        onPair={async (code) => {
          const res = await api.pair(code);
          writeTerminalToken(res.deviceToken);
          tokenRef.current = res.deviceToken;
          setHome(null);
          setDeviceToken(res.deviceToken);
        }}
      />
    );
  }

  if (!home) {
    if (homeError) return <ErrorScreen error={homeError} onRetry={() => setReload((n) => n + 1)} onUnpair={unpair} />;
    return <LoadingScreen />;
  }

  return <LanguageScope.Provider value={{ id: home.terminal.id, languages: home.settings?.settings.languages }}>
    {!session ? <PinScreen api={api} key={reload} home={home} login={api.login} directLogin={api.directLogin} onSession={onSession} onFatal={onFatal} /> :
      <TerminalApp destination={destination ?? (new URLSearchParams(window.location.search).get('ekran') === 'masalar' ? 'floor' : undefined)} key={session.sessionToken} api={api} home={home} session={session} live={live} onFatal={onFatal} onLock={userLock} idleMs={idleMs} retryDelays={retryDelays} />}
  </LanguageScope.Provider>;
}
