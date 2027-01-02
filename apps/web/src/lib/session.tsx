/**
 * Oturum: jeton, kişi, üye olunan hesaplar ve seçili hesap.
 *
 * Jeton ve seçili hesap localStorage'da tutulur ki sayfa yenilenince ve
 * ana ekrana eklenmiş uygulama açılınca oturum sürsün. Kişi çalışırken
 * süreyi sunucu uzatır. Süre dolması ile oturum iptali ayrı ele alınır.
 */
import { Alert, AlertTitle, Snackbar } from '@mui/material';
import { APP_HEADERS, API_BASE } from '../config';
import { hashKey, useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { adminPath, isStaffSite } from './staffSite';

import { listenForActivity, receivedAt, rememberReceipt, samePerson, sameSession, sessionClock } from './sessionClock';
import { withWriteTimeout } from './writeTimeout';
import { SessionLock, useLockHistory } from '../pages/auth/SessionLock';
import { ViewEndedPage } from '../pages/auth/ViewEndedPage';
import { Api, ApiError, createApi } from '../api/client';
import type { AccountSummary, LoginChallenge, LoginResponse, MyAccess, SignupResponse, User } from '../api/types';
import { t } from '../i18n';

const TOKEN_KEY = 'ik.token';
export const PLATFORM_SESSION_KEY = 'ik.platform';
function clearPlatformSession() {
  try { sessionStorage.removeItem(PLATFORM_SESSION_KEY); } catch { /* Gizli sekme. */ }
}
/** u-merkez G10: "bu cihazı hatırla" jetonu (girişte ikinci adımı atlatır). */
const DEVICE_KEY = 'ik.device';
const ACCOUNT_KEY = 'ik.account';
/** Destek ekibinin salt okunur görüntüleme oturumu: yalnızca o sekmede (sessionStorage). */
export const VIEW_KEY = 'ik.view';
/** Personelin gözünden bakış bitince açılan sayfa; yöneticinin kendi oturumuna dokunulmaz. */
export const VIEW_ENDED_PATH = '/goruntuleme-bitti';

export interface PlatformViewState {
  token: string;
  accountId: string;
  accountName: string;
  expiresAt: string;
  sessionId: string;
  /** Yönetici bir personelin gözünden bakıyorsa o kişinin adı; destek ekibinin görüntülemesinde yoktur. */
  memberName?: string;
  /** Destek görüntülemesi tek işletmeyle sınırlıysa o işletmenin adı. */
  businessName?: string;
}

type SavedView = { view: PlatformViewState | null; ended: { member: boolean } | null };

/**
 * Bu sekmenin görüntüleme kaydı. Süresi dolmuş ya da bozuk kayıt "bitti" sayılır:
 * sekme, kişinin kendi yazılabilir oturumuna sessizce geçmez.
 */
export function readView(now = Date.now()): SavedView {
  let raw: string | null = null;
  try {
    raw = sessionStorage.getItem(VIEW_KEY);
  } catch {
    // Gizli sekme: görüntüleme de açılamaz.
  }
  if (!raw) return { view: null, ended: null };
  let v: PlatformViewState | null = null;
  try {
    v = JSON.parse(raw) as PlatformViewState | null;
  } catch {
    // Bozuk kayıt: görüntüleme bitti.
  }
  // Tarih okunamazsa karşılaştırma yanlış çıkar, kayıt geçerli sayılmaz.
  if (v?.token && v.accountId && new Date(v.expiresAt).getTime() > now) return { view: v, ended: null };
  return { view: null, ended: { member: !v || !!v.memberName } };
}

export function clearView() {
  try {
    sessionStorage.removeItem(VIEW_KEY);
  } catch {
    // yok say
  }
}

interface SessionValue {
  locked: boolean;
  /** Yalnız kişi oturumu isteyen sayfalar süreyi uzatır. */
  setInteractive(value: boolean): void;
  api: Api;
  token: string | null;
  user: User | null;
  accounts: AccountSummary[];
  accountId: string | null;
  /** /me yükleniyor mu (sayfa yenilendikten sonra ilk açılış). */
  loading: boolean;
  /** u-merkez G10: iki adımlı doğrulama açıksa jeton yerine ikinci adım (`twoFactorRequired`) döner. */
  login(email: string, password: string): Promise<LoginResponse | LoginChallenge>;
  /** u-merkez G10: girişin ikinci adımı; "bu cihazı hatırla" jetonu bu tarayıcıda saklanır. */
  loginSecondStep(challenge: string, code: string, rememberDevice: boolean): Promise<LoginResponse>;
  signup(body: Record<string, unknown>): Promise<SignupResponse>;
  /** Davetle yeni kullanıcı olunca dönen jetonla oturum açar. */
  adoptToken(token: string, accountId?: string): Promise<void>;
  /**
   * Aynı kişinin yeni jetonu (parola değişikliği, 54. aşama): önbellek
   * silinmez, ekran yeniden yüklenmez; jetonla anahtarlanan sorgular taşınır.
   */
  swapToken(token: string): void;
  logout(): void;
  selectAccount(id: string | null): void;
  /** Ekran kapanmış olsa da ardışık istekten önce ilk oturumu doğrular. */
  isCurrentSession(): boolean;
  reportUnsentFile(): void;
  refreshMe(): Promise<void>;
  /** Destek ekibinin salt okunur görüntülemesi açıksa bilgisi. */
  view: PlatformViewState | null;
  /** Görüntülemeyi bitirir ve yönetici paneline döner. */
  endView(): Promise<void>;
  /** Oturumsuz uçlar (kiosk) kendi istemcilerini kurarken aynı fetch'i kullansın (testlerde sahte API). */
  fetchImpl?: typeof fetch;
}

const SessionContext = createContext<SessionValue | null>(null);

function read(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
/** Yalnız bellekte kalan veya başka sekmede değişen oturumla belge yenilenmez. */
export function savedSessionMatches(token: string | null, account: string | null) {
  return !!token && !!account && read(TOKEN_KEY) === token && read(ACCOUNT_KEY) === account;
}

function write(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Gizli sekme vb.: yalnızca bellekte kalır.
  }
}

export function SessionProvider({ children, fetchImpl }: { children: ReactNode; fetchImpl?: typeof fetch }) {
  const qc = useQueryClient();
  // Görüntüleme sekmesinde kişinin kendi oturumu yerine görüntüleme jetonu kullanılır
  // ve kişinin kayıtlı oturumuna (localStorage) hiç yazılmaz.
  const [{ view, ended }] = useState(() => readView());
  const [token, setToken] = useState<string | null>(() => (ended ? null : view ? view.token : read(TOKEN_KEY)));
  const [accountId, setAccountId] = useState<string | null>(() => (ended ? null : view ? view.accountId : read(ACCOUNT_KEY)));
  useEffect(() => {
    if (!ended) return;
    clearView();
    // Bu ekran yenilenince de aynı sayfa açılsın.
    window.history.replaceState(null, '', VIEW_ENDED_PATH);
  }, [ended]);
  const [screenVersion, resetScreen] = useState(0);
  const [interactive, setInteractive] = useState(false);
  const [locked, setLocked] = useState(false);
  useLockHistory(locked);
  const lockRef = useRef(false);
  const [received, setReceived] = useState(() => receivedAt(token));
  const previousLock = useRef(false);
  const interactiveRef = useRef(false);
  interactiveRef.current = interactive;
  const interval = useRef<number | undefined>(undefined);
  const tokenRef = useRef(token);
  const accountRef = useRef(accountId);
  // Aynı oturumun jetonu yenilenirken dosya yüklemesi sürebilir. Yeni
  // girişte, kullanıcı aynı olsa bile önceki formun işlemi devralınmaz.
  const sessionVersion = useRef(0);
  tokenRef.current = token;
  accountRef.current = accountId;

  const leaveView = useCallback(() => {
    clearView();
    qc.clear();
    window.location.assign(view?.memberName ? VIEW_ENDED_PATH : adminPath());
  }, [qc, view]);

  /** Yalnız bu cihazdaki oturumu siler (sunucu 401 dediğinde de kullanılır). */
  const clearLocal = useCallback((memoryOnly = false) => {
    if (view) return leaveView();
    clearPlatformSession();
    // Başka sekmede yeni bir oturum açıldıysa onun kaydını silme.
    if (!memoryOnly && read(TOKEN_KEY) === tokenRef.current) {
      rememberReceipt(null);
      write(TOKEN_KEY, null);
      write(ACCOUNT_KEY, null);
    }
    interval.current = undefined;
    lockRef.current = false;
    setLocked(false);
    tokenRef.current = null;
    accountRef.current = null;
    sessionVersion.current++;
    setToken(null);
    setAccountId(null);
    qc.clear();
  }, [qc, view, leaveView]);

  /**
   * Çıkış: sunucudaki oturum da kapatılır (54. aşama), böylece "Oturumlarım"
   * listesinde kalmaz. Yanıt beklenmez; ağ yoksa yerel çıkış yine yapılır.
   */
  const logout = useCallback(() => {
    const current = tokenRef.current;
    if (current && !view) {
      try {
        void (fetchImpl ?? fetch)(`${API_BASE}/auth/logout`, { method: 'POST', headers: { ...APP_HEADERS, Authorization: `Bearer ${current}` } }).catch(() => undefined);
      } catch {
        // Ağ hatası çıkışı engellemez.
      }
    }
    clearLocal();
  }, [clearLocal, view, fetchImpl]);

  const unauthorized = useCallback((err: ApiError, usedToken: string) => {
    // Yenilemeden önce başlayan isteğin gecikmiş 401 yanıtı yeni oturumu kapatamaz.
    if (tokenRef.current !== usedToken) return;
    if (err.code === 'SESSION_EXPIRED' && !view && interactiveRef.current && qc.getQueryData(['me', usedToken])) {
      lockRef.current = true;
      setLocked(true);
      void qc.cancelQueries();
      return;
    }
    // Kasadaki arka plan sorgusu panelin kilitli formunu düşürmemeli.
    // Süre aşımında bu sekmenin erişimi biter, paylaşılan kaydı panel yönetir.
    clearLocal(err.code === 'SESSION_EXPIRED');
  }, [qc, view, clearLocal]);

  const api = useMemo(
    () =>
      withWriteTimeout(createApi({
        getToken: () => {
          if (lockRef.current) throw new ApiError(401, t('Oturumunuz sona erdi. Lütfen yeniden giriş yapın.'), 'SESSION_EXPIRED');
          return tokenRef.current;
        },
        getAccountId: () => accountRef.current,
        onUnauthorized: unauthorized,
        fetchImpl,
      })),
    [unauthorized, fetchImpl],
  );

  const me = useQuery({
    queryKey: ['me', token],
    // Salt okunur destek oturumu müşteri tarafından geri çekildiğinde paneli kapat.
    refetchInterval: view ? 15_000 : false,
    refetchOnWindowFocus: view ? 'always' : false,
    queryFn: () => api.get<{ user: User; accounts: AccountSummary[] }>('/me', { account: !!view }),
    enabled: !!token && !locked,
    staleTime: 60_000,
  });

  const accounts = me.data?.accounts ?? [];
  // Seçili hesap artık üyesi olunan hesaplardan biri değilse bırakılır.
  const validAccountId = accountId && (!me.data || accounts.some((a) => a.id === accountId)) ? accountId : null;

  const selectAccount = useCallback(
    (id: string | null) => {
      if (view) return; // Görüntülemede yalnızca görüntülenen hesap vardır.
      write(ACCOUNT_KEY, id);
      accountRef.current = id;
      setAccountId(id);
      // Hesaba bağlı bütün veriler yeniden yüklensin.
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' });
    },
    [qc, view],
  );

  const setSession = useCallback(
    (newToken: string, newAccountId: string | null) => {
      interval.current = undefined;
      lockRef.current = false;
      setLocked(false);
      rememberReceipt(newToken);
      setReceived(Date.now());
      write(TOKEN_KEY, newToken);
      write(ACCOUNT_KEY, newAccountId);
      tokenRef.current = newToken;
      accountRef.current = newAccountId;
      sessionVersion.current++;
      qc.clear();
      setToken(newToken);
      setAccountId(newAccountId);
    },
    [qc],
  );

  const finishLogin = useCallback(
    (res: LoginResponse) => {
      const only = res.accounts.length === 1 ? res.accounts[0].id : null;
      const previous = read(ACCOUNT_KEY);
      const keep = previous && res.accounts.some((a) => a.id === previous) ? previous : only;
      qc.setQueryData(['me', res.accessToken], { user: res.user, accounts: res.accounts });
      setSession(res.accessToken, keep);
      return res;
    },
    [qc, setSession],
  );

  const login = useCallback(
    async (email: string, password: string) => {
      const deviceToken = read(DEVICE_KEY) ?? undefined;
      const res = await api.post<LoginResponse | LoginChallenge>('/auth/login', { email, password, deviceToken }, { account: false });
      return 'twoFactorRequired' in res ? res : finishLogin(res);
    },
    [api, finishLogin],
  );

  const loginSecondStep = useCallback(
    async (challenge: string, code: string, rememberDevice: boolean) => {
      const res = await api.post<LoginResponse>('/auth/login/2fa', { challenge, code: code.trim(), rememberDevice }, { account: false });
      if (res.deviceToken) write(DEVICE_KEY, res.deviceToken);
      return finishLogin(res);
    },
    [api, finishLogin],
  );

  const signup = useCallback(
    async (body: Record<string, unknown>) => {
      const res = await api.post<SignupResponse>('/auth/signup', body, { account: false });
      setSession(res.accessToken, res.account.id);
      return res;
    },
    [api, setSession],
  );

  const adoptToken = useCallback(
    async (newToken: string, newAccountId?: string) => {
      setSession(newToken, newAccountId ?? null);
    },
    [setSession],
  );

  const swapToken = useCallback(
    (newToken: string, persist = true) => {
      const prev = tokenRef.current;
      if (prev && prev !== newToken) {
        for (const [key, data] of qc.getQueriesData({})) {
          if (data !== undefined && key.includes(prev)) qc.setQueryData(key.map((k) => (k === prev ? newToken : k)), data);
        }
      }
      if (persist) {
        rememberReceipt(newToken);
        write(TOKEN_KEY, newToken);
      }
      setReceived(persist ? Date.now() : receivedAt(newToken));
      tokenRef.current = newToken;
      lockRef.current = false;
      setLocked(false);
      setToken(newToken);
    },
    [qc],
  );

  const user = me.data?.user;
  useEffect(() => {
    // Kilit sırasında yeniden bağlanma, odak veya zamanlayıcıyla başlayan
    // sorguları da iptal et. Kullanıcı döndüğünde yalnız okumalar yenilenir.
    if (locked) {
      previousLock.current = true;
      return qc.getQueryCache().subscribe(event => {
        if (event.type === 'updated' && event.action.type === 'fetch') {
          const q = event.query;
          queueMicrotask(() => {
            if (lockRef.current && q.state.fetchStatus !== 'idle') void q.cancel({ revert: true });
          });
        }
      });
    }
    if (previousLock.current && token && user) {
      void qc.refetchQueries({ type: 'active', predicate: q => !['me', 'access'].includes(String(q.queryKey[0])) });
    }
    previousLock.current = false;
  }, [locked, qc, token, user]);

  // Sekmeler arası yeni girişte depodan gelen kimlik tek başına yeterli
  // değildir. Kullanıcıyı, hesabı ve yetkileri sunucudan yeniden doğrula.
  useEffect(() => {
    if (!token || view) return;
    const sync = async (event: StorageEvent) => {
      if (event.key !== null && event.key !== TOKEN_KEY) return;
      const current = tokenRef.current;
      const latest = read(TOKEN_KEY);
      if (!current || latest === current) return;
      if (latest && !lockRef.current && sameSession(current, latest)) return swapToken(latest, false);
      // Terminal kendi cihaz ve personel oturumuyla çalışır. Yeni bir panel
      // oturumunu devralma ve panelin parola penceresini kasada gösterme.
      if (!interactiveRef.current || !latest || !samePerson(current, latest) || !user) return clearLocal(true);
      lockRef.current = true;
      setLocked(true);
      void qc.cancelQueries();
      const fresh = createApi({ getToken: () => latest, getAccountId: () => validAccountId, fetchImpl });
      const stale = () => tokenRef.current !== current || read(TOKEN_KEY) !== latest || !lockRef.current;
      try {
        const identity = await fresh.get<{ user: User; accounts: AccountSummary[] }>('/me', { account: false });
        if (stale()) return;
        if (identity.user.id !== user.id || (validAccountId && !identity.accounts.some(a => a.id === validAccountId))) return clearLocal(true);
        const platform = qc.getQueryData(['platform', 'me', current]);
        const manager = isStaffSite() || platform !== undefined;
        const key = ['access', validAccountId];
        const before = qc.getQueryData<MyAccess>(key);
        const [access, rights] = await Promise.all([
          validAccountId ? fresh.get<MyAccess>('/me/access') : undefined,
          manager ? fresh.get('/platform/me', { account: false }) : undefined,
        ]);
        if (stale()) return;
        if ((validAccountId && (!before || hashKey([before]) !== hashKey([access]))) ||
          (manager && (!platform || hashKey([platform]) !== hashKey([rights])))) {
          clearPlatformSession();
          resetScreen(version => version + 1);
          qc.clear();
        }
        interval.current = undefined;
        swapToken(latest, false);
        qc.setQueryData(['me', latest], identity);
        if (access) qc.setQueryData(key, access);
      } catch (err) {
        if (!stale() && err instanceof ApiError && [401, 403, 404].includes(err.status)) clearLocal(true);
      }
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [token, user, view, swapToken, clearLocal, qc, fetchImpl, validAccountId]);

  useEffect(() => {
    if (!interactive || !user || !token || view || locked) return;
    let live = true;
    const previous = read(TOKEN_KEY);
    const stale = () => !live || tokenRef.current !== token || lockRef.current || read(TOKEN_KEY) !== previous;
    const renew = async () => {
      if (stale()) return null;
      const next = await api.post<{ accessToken: string; renewAfterSeconds: number }>('/auth/session/renew', {}, { account: false });
      if (stale() || !next?.accessToken) return null;
      interval.current = next.renewAfterSeconds;
      swapToken(next.accessToken);
      return Math.max(1, next.renewAfterSeconds) * 1000;
    };
    const stop = listenForActivity(sessionClock(token, interval.current, received), async () => {
      try {
        // Birden çok sekme aynı anda kullanılıyorsa ilk yanıtı diğerleri devralır.
        return navigator.locks
          ? await navigator.locks.request('ik.session.renew', renew)
          : await renew();
      } catch (err) {
        if (err instanceof ApiError) {
          if ([401, 403, 404].includes(err.status)) return null;
          const retry = (err.details as { retryAfterSec?: number } | undefined)?.retryAfterSec;
          if (err.status === 429 && retry && retry > 0) return retry * 1000;
        }
        return 30_000;
      }
    }, () => {
      if (!stale()) unauthorized(new ApiError(401, '', 'SESSION_EXPIRED'), token);
    });
    return () => { live = false; stop(); };
  }, [interactive, user, token, view, locked, api, unauthorized, swapToken, received]);

  async function authenticate(input: { password: string } | { challenge: string; code: string }) {
    if (!user || !token || view || !lockRef.current) return null;
    const previous = read(TOKEN_KEY);
    // Kimlik doğrulama eski anahtarı taşımaz. Başarısız giriş formu silmez.
    const guest = createApi({ getToken: () => null, getAccountId: () => null, fetchImpl });
    const result = 'password' in input
      ? await guest.post<LoginResponse | LoginChallenge>('/auth/login', {
          email: user.email, password: input.password, deviceToken: read(DEVICE_KEY) ?? undefined,
        })
      : await guest.post<LoginResponse>('/auth/login/2fa', { ...input, rememberDevice: false });
    if ('twoFactorRequired' in result) return result;
    const fresh = createApi({ getToken: () => result.accessToken, getAccountId: () => validAccountId, fetchImpl });
    const stale = () => !lockRef.current || tokenRef.current !== token || read(TOKEN_KEY) !== previous;
    const discard = () => { void fresh.post('/auth/logout', {}, { account: false }).catch(() => undefined); };
    if (stale()) { discard(); return null; }
    if (result.user.id !== user.id || (validAccountId && !result.accounts.some(a => a.id === validAccountId))) {
      discard();
      clearLocal();
      return null;
    }
    // Şube ya da yönetim yetkisi değiştiyse eski formu yeni yetkilerle gösterme.
    const platformKey = ['platform', 'me', token];
    const platform = qc.getQueryData(platformKey);
    const accessKey = ['access', validAccountId];
    const before = qc.getQueryData<MyAccess>(accessKey);
    const manager = isStaffSite() || platform !== undefined;
    const [access, rights] = await Promise.all([
      validAccountId ? fresh.get<MyAccess>('/me/access') : undefined,
      manager ? fresh.get('/platform/me', { account: false }) : undefined,
    ]).catch(err => {
      discard();
      if (!stale() && err instanceof ApiError && [401, 403, 404].includes(err.status)) clearLocal();
      throw err;
    });
    if (stale()) { discard(); return null; }
    if ((validAccountId && (!before || hashKey([before]) !== hashKey([access]))) ||
        (manager && (!platform || hashKey([platform]) !== hashKey([rights])))) {
      // Sorguları silmek yerel form alanlarını sıfırlamaz. Yeni yetkiyle ekranı baştan kur.
      clearPlatformSession();
      resetScreen(version => version + 1);
      setSession(result.accessToken, validAccountId);
      return result;
    }
    if (access) qc.setQueryData(accessKey, access);
    interval.current = undefined;
    swapToken(result.accessToken);
    qc.setQueryData(['me', result.accessToken], { user: result.user, accounts: result.accounts });
    return result;
  }

  const refreshMe = useCallback(async () => {
    await qc.invalidateQueries({ queryKey: ['me'] });
  }, [qc]);

  const endView = useCallback(async () => {
    try {
      await api.post(view?.memberName ? '/member-view/end' : '/platform-view/end', {});
    } catch {
      // Süresi zaten dolmuş olabilir.
    }
    leaveView();
  }, [api, view, leaveView]);

  const version = sessionVersion.current;
  const owner = me.data?.user?.id;
  // Form, oturum değişince kaldırılmış olabilir. Dosya veya hesap bilgisi saklama.
  const [unsentFile, setUnsentFile] = useState(false);
  const value: SessionValue = {
    reportUnsentFile: () => setUnsentFile(true),
    locked,
    setInteractive,
    api,
    token,
    user: me.data?.user ?? null,
    accounts,
    accountId: validAccountId,
    loading: !!token && me.isPending,
    login,
    loginSecondStep,
    signup,
    adoptToken,
    swapToken,
    logout,
    selectAccount,
    isCurrentSession: () => {
      if (!owner || !validAccountId || !tokenRef.current || sessionVersion.current !== version || accountRef.current !== validAccountId) return false;
      const current = qc.getQueryData<{ user: User; accounts: AccountSummary[] }>(['me', tokenRef.current]);
      return current?.user?.id === owner && current.accounts.some(account => account.id === validAccountId);
    },
    refreshMe,
    view,
    endView,
    fetchImpl,
  };
  return (
    <SessionContext.Provider key={screenVersion} value={value}>
      {ended ? <ViewEndedPage href={ended.member ? undefined : adminPath()} /> : children}
      {unsentFile && <Snackbar open>
        <Alert severity="warning" onClose={() => setUnsentFile(false)}>
          <AlertTitle>{t('Dosya')} · {t('Gönderilmedi')}</AlertTitle>
          <span>{t('Oturum değişti. Dosyayı kaydın bulunduğu hesaptan ekleyin.')}</span>
        </Alert>
      </Snackbar>}
      {locked && <SessionLock email={user?.email ?? ''} authenticate={authenticate} logout={logout} />}
    </SessionContext.Provider>
  );
}

export function useSession(): SessionValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error(t('useSession, SessionProvider içinde kullanılmalı.'));
  return ctx;
}

/** Seçili hesaptaki rol ve izinler. */
export function useAccess() {
  const { api, accountId, token, locked } = useSession();
  return useQuery({
    queryKey: ['access', accountId],
    queryFn: () => api.get<MyAccess>('/me/access'),
    enabled: !!token && !!accountId && !locked,
    staleTime: 60_000,
  });
}
