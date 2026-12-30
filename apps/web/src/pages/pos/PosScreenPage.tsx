import { samePerson, sameSession } from '../../lib/sessionClock';
import { Alert, Box, Button, Paper, Snackbar, Stack, Typography } from '@mui/material';
import { ApiError } from '../../api/client';
import { TerminalRollout } from './TerminalRollout';
import { RegisterWorkspace } from './RegisterWorkspace';
/**
 * /satis: tam ekran satış terminali (POS-1). Panel kabuğunun dışında çalışır;
 * kişi oturumu yoktur. Akış: eşleme (cihaz anahtarı) → PIN (personel oturumu)
 * → hızlı satış. Genel hatalar burada ele alınır:
 * - 401 POS_TERMINAL_NOT_PAIRED: anahtar silinir, eşleme ekranına dönülür.
 * - 401 POS_SESSION_REQUIRED: ekran kilitlenir (PIN).
 * - 403 MODULE_DISABLED: tam ekran açıklama.
 *
 * POS-10a: çevrimdışı çalışma (docs/pos-cevrimdisi.md). Bağlantı izleyicisi,
 * kalıcı kuyruk ve eşitleyici burada kurulur; açılışta sunucuya ulaşılamazsa
 * ekran son bilinen hallerle (IndexedDB) çevrimdışı kipte açılır; PIN girişi
 * cihazdaki kayıtla yapılabilir; kesikken eşleme kaldırılamaz.
 */
import { type ReactNode, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { API_BASE } from '../../config';
import type { StaffSession, TerminalHome } from '../../lib/pos';
import { readStaffSession, readTerminalToken, writeStaffSession, writeTerminalToken } from '../../lib/posTerminal';
import { useAccess, useSession } from '../../lib/session';
import { PanelMember } from './assistantAccess';
import { usePosLive } from './floorHooks';
import type { ConnectivityOptions } from './offline/connectivity';
import { OfflineProvider } from './offline/OfflineContext';
import { type OfflineAvailability, offlineAvailability, offlineLogin, rememberPin, revokePin, syncQrOnly } from './offline/offlinePin';
import { OfflineRuntime } from './offline/runtime';
import { OfflineLayer } from './OfflineLayer';
import { PairScreen } from './PairScreen';
import { LanguageScope, openLanguages, terminalLanguage, useLanguage } from './terminalLanguage';
import { TerminalDirection } from './TerminalDirection';
import { DemoLabel } from '../../components/DemoNotice';
import type { Destination } from './TerminalTools';
import { shellNav } from './PosShell';
import { PinScreen } from './PinScreen';
import { isRetryable, canReadSnapshot, classifyPosError, createPosApi } from './posApi';
import { clearSessionEnds, endSession, flushSessionEnds } from '../../lib/posD1a';
import { SalesKiosk } from './delivery/SalesKiosk';
import { ClosingResult, UnknownClosing } from './drawer/Drawer';
import type { Count } from './drawer/types';
import { TerminalApp } from './TerminalApp';
import { useSalesManifest } from './Handheld';
import { ErrorScreen, LoadingScreen, ModuleDisabledScreen } from './StatusScreens';

function TerminalDemoLabel() {
  const setLabel = useContext(DemoLabel);
  const { t } = useLanguage();
  useLayoutEffect(() => {
    setLabel?.(t('Deneme ortamı · Yalnızca örnek veri kullanın', 'Demo · Use sample data only'));
    return () => setLabel?.();
  }, [setLabel, t]);
  return null;
}
/** Rota bileşeni (/satis). */
export function PosScreenPage() {
  useSalesManifest();
  const { fetchImpl, token, accountId, accounts, loading } = useSession();
  // Panelin süresi dolduğunda açık adisyonu yeniden kurma. Kayıt yalnız
  // cihazın hesabını sınırlar; personel yetkisini yine terminal doğrular.
  const boundAccount = useRef(token ? accountId : null);
  useEffect(() => {
    if (token) boundAccount.current = accountId;
  }, [token, accountId]);
  const expected = token ? accountId : boundAccount.current;
  const [changed, setChanged] = useState(false);
  useEffect(() => {
    const guard = (event: StorageEvent) => {
      if (event.key === 'ik.token' && sameSession(event.oldValue, event.newValue)) return;
      if (event.key === 'ik.token' && event.oldValue && event.newValue && samePerson(event.oldValue, event.newValue)
        && boundAccount.current && readTerminalToken()) {
        try {
          if (localStorage.getItem('ik.account') === boundAccount.current) return;
        } catch { /* Hesap doğrulanamıyorsa cihazı yeniden kontrol et. */ }
      }
      if (event.key === null || ['ik.account','ik.token','ik.pos.terminal'].includes(event.key)) setChanged(true);
    };
    window.addEventListener('storage', guard);
    return () => window.removeEventListener('storage', guard);
  }, []);
  const { data: access } = useAccess();
  return <PanelMember.Provider value={token ? access?.membershipId : expected ? undefined : null}>
    <RegisterWorkspace>
      {changed ? <AccountNotice changed /> : token && !expected
        ? loading ? <LoadingScreen /> : <AccountNotice select />
        : <PosScreen key={expected ?? 'standalone'} panelAccountId={expected ?? undefined}
            panelName={accounts.find(a => a.id === expected)?.name} fetchImpl={fetchImpl} />}
    </RegisterWorkspace>
  </PanelMember.Provider>;
}

function AccountNotice({name,changed,select,unknown}: {name?:string;changed?:boolean;select?:boolean;unknown?:boolean}) {
  return <Box component="main" sx={{minHeight:'100dvh', display:'grid', placeItems:'center', p:2}}>
    <Paper role="alert" variant="outlined" sx={{maxWidth:460, p:3, borderRadius:3}}>
      <Stack spacing={2}>
        <Typography variant="h5" component="h1">{changed ? 'Cihaz oturumu değişti' : select ? 'Önce hesap seçin' :
          unknown ? 'Kasa hesabı doğrulanamadı' : 'Bu kasa başka bir hesaba bağlı'}</Typography>
        {name && <Typography sx={{overflowWrap:'anywhere'}}>Seçili hesap · {name}</Typography>}
        <Typography>{changed ? 'Başka bir sekmede hesap veya kasa bağlantısı değişti. Devam etmek için yeniden kontrol edin.' :
          select ? 'Kasayı açmak için panelde kullanacağınız hesabı seçin.' :
          unknown ? 'İnternet bağlantısını kontrol edip yeniden deneyin.' :
          'Bu hesaba ait kasayı farklı bir tarayıcıda veya ayrı bir tarayıcı profilinde eşleyin. Mevcut eşleştirme ve bekleyen işlemler korunuyor.'}</Typography>
        {select ? <Button variant="contained" href="/hesaplar">Hesap seç</Button> :
          changed || unknown ? <Button variant="contained" onClick={()=>window.location.reload()}>Yeniden kontrol et</Button> :
          <Button variant="contained" href="/panel/satis-ekrani/terminaller">Seçili hesabın terminalleri</Button>}
        <Button href="/panel">Panele dön</Button>
      </Stack>
    </Paper>
  </Box>;
}

export interface PosScreenProps {
  panelAccountId?: string;
  panelName?: string;
  fetchImpl?: typeof fetch;
  /** Hareketsizlikte kilit süresi (ms); verilmezse terminal ayarı (POS-3, varsayılan 5 dk). */
  idleMs?: number;
  /** Komut yeniden deneme bekleme süreleri (testlerde kısaltılır); kuyrukta ilk değer bekleme tabanıdır. */
  retryDelays?: number[];
  // ---- POS-10a (testler) ----
  /** undefined: tarayıcının IndexedDB'si; null: bellek. */
  idbFactory?: IDBFactory | null;
  /** Çevrimdışı PIN türetme turu (testlerde düşük). */
  pinIterations?: number;
  /** Bağlantı izleyicisi süreleri (testlerde kısaltılır). */
  connectivity?: Partial<Omit<ConnectivityOptions, 'probe'>>;
}

export function PosScreen({ panelAccountId, panelName, fetchImpl, idleMs, retryDelays, liveBackoffMs, idbFactory, pinIterations, connectivity }: PosScreenProps & { liveBackoffMs?: number[] }) {
  const [deviceToken, setDeviceToken] = useState<string | null>(() => readTerminalToken());
  const [closing, setClosing] = useState<Count | 'pending' | 'unknown'>();
  const dayEndRequest = useRef<Promise<Count> | null>(null);
  const dismissClosing = useCallback(() => {
    dayEndRequest.current = null;
    setClosing(undefined);
  }, []);
  const [destination, setDestination] = useState<Destination>();
  const [session, setSession] = useState<StaffSession | null>(() => (readTerminalToken() ? readStaffSession() : null));
  const [home, setHome] = useState<TerminalHome | null>(null);
  const [blocked, setBlocked] = useState<'unknown'|'mismatch'>();
  const verified = !panelAccountId || (!!home && !blocked && home.terminal.accountId === panelAccountId);
  const [homeError, setHomeError] = useState<unknown>(null);
  /** Açılış son bilinen halle yapıldı (sunucuya ulaşılamadı). */
  const [homeOffline, setHomeOffline] = useState(false);
  const [moduleError, setModuleError] = useState<unknown>(null);
  const [reload, setReload] = useState(0);
  // Arka plandaki yenileme PIN ekranının anahtarını değiştirmemeli.
  const [homeAttempt, setHomeAttempt] = useState(0);
  const [pinAttempt, setPinAttempt] = useState(0);
  const [pinStatus, setPinStatus] = useState<{ terminalId: string; reload: number; offline: boolean; available: Record<string, OfflineAvailability> | null }>();

  const homeRef = useRef(home);
  homeRef.current = home;
  const tokenRef = useRef(deviceToken);
  tokenRef.current = deviceToken;
  const sessionRef = useRef(session?.sessionToken ?? null);
  sessionRef.current = session?.sessionToken ?? null;

  const rt = useMemo(
    () =>
      new OfflineRuntime({
        fetchImpl: (input, init) => {
          const send = fetchImpl ?? fetch;
          const current = homeRef.current;
          // İlk tanıma öncesinde başka bir terminalin tercihini kullanma.
          if (!current || typeof input !== 'string' || !input.startsWith(API_BASE + '/pos/')) return send(input, init);
          const language = terminalLanguage(current.terminal.id, openLanguages(current.settings));
          const existing = init?.headers;
          const headers = existing instanceof Headers || Array.isArray(existing)
            ? Object.fromEntries(new Headers(existing).entries()) : { ...existing };
          for (const key of Object.keys(headers)) if (key.toLowerCase() === 'accept-language') delete headers[key];
          headers['Accept-Language'] = language;
          return send(input, { ...init, headers });
        },
        apiBase: API_BASE,
        idbFactory,
        backoffBaseMs: retryDelays?.[0],
        connectivity,
        getDeviceToken: () => tokenRef.current,
        getSessionToken: () => sessionRef.current,
      }),
    // Çalışma ortamı ekranla bir kez kurulur.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  useEffect(() => {
    if (!verified) return;
    rt.start();
    return () => rt.stop();
  }, [rt, verified]);
  const conn = useSyncExternalStore(
    useCallback((fn: () => void) => rt.conn.subscribe(fn), [rt]),
    () => rt.conn.snapshot(),
  );
  const offline = conn.state === 'offline';

  const api = useMemo(() => createPosApi({ fetchImpl: rt.fetch, getDeviceToken: () => tokenRef.current, getSessionToken: () => sessionRef.current }), [rt]);

  // Sekmede açık oturum (sayfa yenilendi): kuyruğun jetonu ve personeli.
  useEffect(() => {
    if (verified && session) rt.registerSession(session);
    // Yalnız açılışta ve hesap doğrulandığında.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [verified]);

  const [pinRestoreNotice, setPinRestoreNotice] = useState('');
  const lock = useCallback((userInitiated = false) => {
    // D1-13: oturum sunucuda da biter. POS-10a: kişinin kuyrukta gönderilmemiş işi varsa iptal ertelenir
    // (kuyruk o jetonla gönderilince / bağlantı gelince yapılır); kuyruk ve jeton kaydı kalır.
    const token = sessionRef.current;
    const member = rt.staff?.membershipId;
    if (token && member && rt.hasQueuedFor(member)) rt.revokeOnLock(member, token);
    else if (!userInitiated && token) void api.logout().catch(() => undefined);
    writeStaffSession(null);
    sessionRef.current = null;
    rt.onLock(); // kuyrukta işi olmayan personelin jetonu da silinir
    setSession(null);
    setReload((n) => n + 1); // personel listesi (kilitli PIN'ler) tazelensin
  }, [rt, api]);

  // D1-13: "Kilitle" ve hareketsizlik kilidi oturumu sunucuda da bitirir;
  // ağ yoksa ekran yine kilitlenir, bitirme isteği ilk bağlantıda gönderilir.
  const isNetwork = useCallback((err: unknown) => classifyPosError(err) === 'network', []);
  const userLock = useCallback(() => {
    dismissClosing();
    const token = sessionRef.current;
    const member = rt.staff?.membershipId;
    // POS-10a: kuyrukta işi varsa iptali çalışma ortamı erteler (lock içinde); yoksa D1-13 yolu.
    const deferred = !!(token && member && rt.hasQueuedFor(member));
    lock(true);
    if (token && !deferred) void endSession(token, api.endSession, isNetwork, !rt.offline);
  }, [lock, api, isNetwork, rt, dismissClosing]);
  const onDayEnd = useCallback(async (request: Promise<Count>, staffEnded = false, recheck?: () => Promise<unknown>) => {
    // Sunucunun oturumu iptal etmesiyle kapanış yanıtı yarışabilir.
    // 401 kilidi hemen uygular, yalnız bu istek sonuç ekranını tamamlayabilir.
    dayEndRequest.current = request;
    setClosing('pending');
    try {
      const data = await request;
      if (dayEndRequest.current !== request) return;
      dayEndRequest.current = null;
      const token = sessionRef.current;
      if (token) {
        lock(true);
        // Z zaten tüm eski oturumları iptal etti. Ağ hatasında geçersiz
        // jetonu çevrimdışı kilit kuyruğuna yeniden yazma.
        if (!staffEnded) void api.endSession(token).catch(() => undefined);
      }
      rt.onDayEnd();
      setClosing(data);
    } catch (err) {
      if (dayEndRequest.current !== request) return;
      if (isRetryable(err) || (err instanceof ApiError && err.status === 408)) {
        // Yanıt kaybolmuşsa kapanışı tekrarlama. Geçerli oturumla yalnızca durumu oku.
        // Başka bir kasanın kapanmış olması bu sayımın kaydedildiğini kanıtlamaz.
        const refreshed = sessionRef.current && recheck && await recheck().then(() => true, () => false);
        if (dayEndRequest.current !== request) return;
        if (refreshed && sessionRef.current) return dismissClosing();
        dayEndRequest.current = null;
        if (sessionRef.current) lock();
        setClosing('unknown');
        return;
      }
      dismissClosing();
      throw err;
    }
  }, [api, lock, rt, dismissClosing]);
  const flushing = useRef<Promise<unknown> | null>(null);
  useEffect(() => {
    if (!deviceToken || !verified) return;
    // Tek uçuş: tarayıcının "online" olayı ve bağlantı izleyicisi aynı anda tetikleyebilir.
    const flush = () => {
      if (flushing.current) return;
      flushing.current = flushSessionEnds(api.endSession, isNetwork).finally(() => {
        flushing.current = null;
      });
    };
    flush();
    window.addEventListener('online', flush);
    // POS-10a: "Wi-Fi var internet yok" sonrası dönüş de (tarayıcının online olayı gelmez).
    let was = rt.conn.state;
    const off = rt.conn.subscribe((s) => {
      if (was === 'offline' && s.state !== 'offline') flush();
      was = s.state;
    });
    return () => {
      window.removeEventListener('online', flush);
      off();
    };
  }, [api, deviceToken, isNetwork, rt, verified]);

  const unpair = useCallback(() => {
    dismissClosing();
    clearSessionEnds();
    writeTerminalToken(null);
    writeStaffSession(null);
    tokenRef.current = null;
    sessionRef.current = null;
    void rt.forgetDevice();
    setDeviceToken(null);
    setSession(null);
    setHome(null);
    setHomeError(null);
  }, [rt, dismissClosing]);

  const onFatal = useCallback(
    (err: unknown): boolean => {
      switch (classifyPosError(err)) {
        case 'unpaired':
          unpair();
          return true;
        case 'session':
          if (sessionRef.current) lock();
          return true;
        case 'module':
          dismissClosing();
          setModuleError(err);
          return true;
        default:
          return false;
      }
    },
    [unpair, lock, dismissClosing],
  );
  // Eski kasanın gecikmiş 401 yanıtı, PIN ile başlayan yeni oturumu kilitlemesin.
  const onStaffFatal = useCallback((err: unknown) => {
    if (classifyPosError(err) === 'session' && sessionRef.current !== session?.sessionToken) return true;
    return onFatal(err);
  }, [session, onFatal]);

  useEffect(() => {
    if (!deviceToken) return;
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    setHomeError(null);
    const accepts = (data: TerminalHome) => {
      if (!panelAccountId || data.terminal.accountId === panelAccountId) return true;
      setHome(null);
      setBlocked(data.terminal.accountId ? 'mismatch' : 'unknown');
      return false;
    };
    api.home(panelAccountId).then(
      async (h) => {
        if (stopped || !accepts(h)) return;
        // Bellek engeli eşzamanlı kurulur. Yerel diskin yanıtı giriş ekranını bekletmez.
        void syncQrOnly(rt.db, h.terminal.id, h.staff, { complete: true }).catch(() => undefined);
        setBlocked(undefined);
        setHome(h);
        setHomeOffline(false);
        setModuleError(null);
        rt.setTerminal(h.terminal.id, h.terminal);
        void rt.snapshots.save('home', h);
      },
      async (err) => {
        if (stopped) return;
        if (err instanceof ApiError && err.code === 'POS_ACCOUNT_MISMATCH') {
          setHome(null);
          setBlocked('mismatch');
          return;
        }
        if (onFatal(err)) return;
        if (canReadSnapshot(err)) {
          // POS-10a: son bilinen halle çevrimdışı açılış.
          const [snap, settings] = await Promise.all([rt.snapshots.load('home'), rt.snapshots.load('settings')]);
          if (stopped) return;
          if (snap) {
            if (!accepts(snap)) return;
            rt.setTerminal(snap.terminal.id, snap.terminal);
            setHome((cur) => cur ?? (settings ? { ...snap, settings } : snap));
            setHomeOffline(true);
            // Tek bir başarısız istek bağlantıyı çevrimdışı durumuna geçirmeyebilir.
            // Her deneme ancak önceki sonuçlanınca planlanır.
            if (!rt.conn.offline) {
              retry = setTimeout(() => {
                if (!stopped && !rt.conn.offline) setHomeAttempt(n => n + 1);
              }, 3000);
            }
            return;
          }
        }
        setHomeError(err);
      },
    );
    return () => {
      stopped = true;
      clearTimeout(retry);
    };
  }, [api, deviceToken, reload, homeAttempt, onFatal, rt, panelAccountId]);

  useEffect(() => {
    if (home?.settings?.role === 'KIOSK' && sessionRef.current) userLock();
  }, [home, userLock]);

  // Çevrimdışı açıldıysa bağlantı gelince terminal bilgisi tazelenir.
  const prevState = useRef(conn.state);
  useEffect(() => {
    const was = prevState.current;
    prevState.current = conn.state;
    if (homeOffline && was === 'offline' && conn.state !== 'offline') setHomeAttempt((n) => n + 1);
  }, [homeOffline, conn.state]);

  // QR zorunluluğu kaldırıldığında kilitli ekrandaki personel listesini de tazele.
  useEffect(() => {
    if (!home || session || offline || !deviceToken || home.settings?.role === 'KIOSK') return;
    let stopped = false;
    let pending = false;
    const refresh = async () => {
      if (pending || document.hidden || sessionRef.current) return;
      pending = true;
      try {
        const next = await api.home(panelAccountId);
        if (stopped || sessionRef.current || next.terminal.id !== home.terminal.id ||
            next.terminal.accountId !== home.terminal.accountId || next.terminal.businessId !== home.terminal.businessId) return;
        void syncQrOnly(rt.db, next.terminal.id, next.staff, { complete: true }).catch(() => undefined);
        if (JSON.stringify(next.staff) === JSON.stringify(home.staff)) return;
        const updated = { ...home, staff: next.staff };
        setHome(cur => cur === home ? updated : cur);
        void rt.snapshots.save('home', updated);
      } catch (err) { if (!stopped && !sessionRef.current) onFatal(err); }
      finally { pending = false; }
    };
    window.addEventListener('focus', refresh);
    const timer = setInterval(refresh, 60_000);
    return () => { stopped = true; clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, [api, home, session, offline, deviceToken, panelAccountId, rt, onFatal]);

  // Kayıtlar okunana kadar eksik yanıtı erişim reddi gibi gösterme.
  const terminalId = home?.terminal.id;
  const available = pinStatus && pinStatus.terminalId === terminalId && pinStatus.reload === reload && pinStatus.offline === offline
    ? pinStatus.available : undefined;
  useEffect(() => {
    if (session || !terminalId) {
      setPinStatus(undefined);
      return;
    }
    let stopped = false;
    void offlineAvailability(rt.db, terminalId).catch(() => null).then(available => {
      if (!stopped) setPinStatus({ terminalId, reload, offline, available });
    });
    return () => {
      stopped = true;
    };
  }, [session, terminalId, rt, reload, offline, pinAttempt]);

  // POS-3: canlı akış (personel girişliyken).
  const live = usePosLive(api, !!session && !!home, (err) => void onFatal(err), { fetchImpl: rt.fetch, backoffMs: liveBackoffMs });
  useEffect(() => {
    rt.conn.setLive(session && home ? live.status : null);
  }, [rt, live.status, session, home]);

  const onSession = useCallback(
    (s: StaffSession, target?: Destination) => {
      if (sessionRef.current) return;
      if (home) {
        const key = 'ik.pos.recent.' + home.terminal.id;
        try {
          const old: string[] = JSON.parse(localStorage.getItem(key) ?? '[]');
          localStorage.setItem(key, JSON.stringify([s.staff.membershipId, ...old.filter((id) => id !== s.staff.membershipId)].slice(0, 3)));
        } catch {
          /* Tarayıcı saklamaya izin vermedi. */
        }
      }
      dismissClosing();
      writeStaffSession(s);
      sessionRef.current = s.sessionToken;
      rt.registerSession(s);
      setDestination(target);
      setPinRestoreNotice('');
      setSession(s);
      if (target === 'kitchen') shellNav.go('/mutfak');
      else if (target === 'delivery' && !rt.offline) shellNav.go('/satis/paket');
      else if (target && window.location.pathname === '/satis/paket') window.history.replaceState(window.history.state, '', '/satis');
    },
    [rt, home, dismissClosing],
  );

  /** Çevrimiçi PIN girişi; başarılıysa cihazda çevrimdışı giriş kaydı yenilenir (düz PIN/jeton saklanmaz). */
  const loginOnline = useCallback(
    async (membershipId: string, pin: string): Promise<StaffSession> => {
      const tid = rt.terminalId;
      const s = await api.login(membershipId, pin).catch(async err => {
        if (tid && err instanceof ApiError && err.code === 'POS_QR_ONLY') {
          await revokePin(rt.db, tid, membershipId);
          if (rt.terminalId === tid && home?.terminal.id === tid) {
            const updated = { ...home, staff: home.staff.map(person =>
              person.membershipId === membershipId ? { ...person, qrOnly: true } : person) };
            setHome(current => current === home ? updated : current);
            await rt.snapshots.save('home', updated);
          }
        }
        throw err;
      });
      if (tid) void rememberPin(rt.db, { terminalId: tid, staff: { membershipId, name: s.staff.name, initials: s.staff.initials }, pin, session: s }, { iterations: pinIterations, previousVersion: home?.staff.find(p => p.membershipId === membershipId)?.pinVersion }).catch(() => undefined);
      return s;
    },
    [api, rt, pinIterations, home],
  );

  /** PIN ekranının girişi: sunucuya ulaşılamıyorsa cihazdaki kayıtla. */
  const login = useCallback(
    async (membershipId: string, pin: string): Promise<StaffSession> => {
      const staff = home?.staff.find((x) => x.membershipId === membershipId) ?? { membershipId, name: '', initials: '', qrOnly: false };
      const local = () => offlineLogin(rt.db, rt.terminalId, staff, pin);
      if (rt.offline || staff.qrOnly) return local();
      try {
        return await loginOnline(membershipId, pin);
      } catch (err) {
        if (classifyPosError(err) === 'network') return local();
        throw err;
      }
    },
    [home, rt, loginOnline],
  );

  let screen: ReactNode;
  if (blocked) return <AccountNotice name={panelName} unknown={blocked === 'unknown'} />;
  if (moduleError) {
    screen = (
      <ModuleDisabledScreen
        error={moduleError}
        onRetry={() => {
          setModuleError(null);
          setReload((n) => n + 1);
        }}
      />
    );
  } else if (!deviceToken) {
    screen = (
      <PairScreen api={api}
        onPaired={(token) => {
          writeTerminalToken(token);
          tokenRef.current = token;
          setHome(null);
          setDeviceToken(token);
        }}
      />
    );
  } else if (!home) {
    if (homeError) {
      const network = canReadSnapshot(homeError) || offline;
      const queued = rt.outbox.size;
      const note = network
        ? 'Bu cihazda çevrimdışı açılış için kayıtlı veri yok: internet varken satış ekranı bir kez açılmalı. İnternet yokken eşleme kaldırılamaz.'
        : queued
          ? `Kuyrukta gönderilmemiş ${queued} işlem var; gönderilene kadar eşleme kaldırılamaz.`
          : null;
      screen = <ErrorScreen error={homeError} onRetry={() => setReload((n) => n + 1)} onUnpair={!verified || network || queued ? undefined : unpair} note={note} />;
    } else screen = <LoadingScreen />;
  } else if (home.settings?.role === 'KIOSK') {
    screen = <SalesKiosk api={api.kiosk} />;
  } else if (closing && closing !== 'unknown' && !session) {
    screen = <ClosingResult data={closing} dismiss={dismissClosing} />;
  } else if (!session) {
    screen = <>{closing === 'unknown' && <UnknownClosing dismiss={dismissClosing} />}
      <PinScreen api={api} key={reload} home={home} login={login} directLogin={api.directLogin} onSession={onSession} onFatal={onFatal} offline={{ active: offline || homeOffline, pending: available === undefined,
        available: available ?? {},
        retryRead: available === null ? () => { setPinStatus(undefined); setPinAttempt(n => n + 1); } : undefined,
      }} /></>;
  } else {
    const start = destination ?? (new URLSearchParams(window.location.search).get('ekran') === 'masalar' ? 'floor' : undefined);
    screen = <TerminalApp destination={start} key={session.sessionToken} api={api} home={home} session={session} live={live} onFatal={onStaffFatal} onLock={userLock} onPinRestoreNotice={setPinRestoreNotice} onDayEnd={onDayEnd} idleMs={idleMs} retryDelays={retryDelays} />;
  }

  return (
    <OfflineProvider rt={rt} staff={home?.staff}>
      <LanguageScope.Provider value={{ id: terminalId ?? '', languages: openLanguages(home?.settings) }}>
        <TerminalDirection off={home?.settings?.role === 'KIOSK'}>
        <TerminalDemoLabel />
        <TerminalRollout terminalId={moduleError ? undefined : terminalId} token={deviceToken} fetchImpl={fetchImpl}>
          {screen}
          {!session && deviceToken && home && pinRestoreNotice && (
            <Snackbar open autoHideDuration={5000} onClose={(_, reason) => reason !== 'clickaway' && setPinRestoreNotice('')}>
              <Alert severity="success" variant="filled" onClose={() => setPinRestoreNotice('')}>{pinRestoreNotice}</Alert>
            </Snackbar>
          )}
          {deviceToken && home && home.settings?.role !== 'KIOSK' && (!closing || session) && <OfflineLayer locked={!session} login={loginOnline} staff={home.staff} />}
        </TerminalRollout>
        </TerminalDirection>
      </LanguageScope.Provider>
    </OfflineProvider>
  );
}
