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
import { IDLE_LOCK_MS, useIdleLock } from './hooks';
import { PairScreen } from './PairScreen';
import { PinScreen } from './PinScreen';
import { classifyPosError, createPosApi } from './posApi';
import { SaleScreen } from './SaleScreen';
import { ErrorScreen, LoadingScreen, ModuleDisabledScreen } from './StatusScreens';

/** Rota bileşeni (/satis). */
export function PosScreenPage() {
  const { fetchImpl } = useSession();
  return <PosScreen fetchImpl={fetchImpl} />;
}

export interface PosScreenProps {
  fetchImpl?: typeof fetch;
  /** Hareketsizlikte kilit süresi (ms). */
  idleMs?: number;
  /** Komut yeniden deneme bekleme süreleri (testlerde kısaltılır). */
  retryDelays?: number[];
}

export function PosScreen({ fetchImpl, idleMs = IDLE_LOCK_MS, retryDelays }: PosScreenProps) {
  const [deviceToken, setDeviceToken] = useState<string | null>(() => readTerminalToken());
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

  const lock = useCallback(() => {
    writeStaffSession(null);
    sessionRef.current = null;
    setSession(null);
    setReload((n) => n + 1); // personel listesi (kilitli PIN'ler) tazelensin
  }, []);

  const unpair = useCallback(() => {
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

  useIdleLock(lock, idleMs, !!session);

  const onSession = useCallback((s: StaffSession) => {
    writeStaffSession(s);
    sessionRef.current = s.sessionToken;
    setSession(s);
  }, []);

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

  if (!session) {
    return <PinScreen key={reload} home={home} login={api.login} onSession={onSession} onFatal={onFatal} />;
  }

  return (
    <SaleScreen
      key={session.sessionToken}
      api={api}
      session={session}
      terminal={{ id: home.terminal.id, name: home.terminal.name, branchName: home.terminal.branchName }}
      onFatal={onFatal}
      onLock={lock}
      retryDelays={retryDelays}
    />
  );
}
