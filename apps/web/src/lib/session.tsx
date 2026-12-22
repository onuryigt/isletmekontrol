/**
 * Oturum: jeton, kişi, üye olunan hesaplar ve seçili hesap.
 *
 * Jeton ve seçili hesap localStorage'da tutulur ki sayfa yenilenince ve
 * ana ekrana eklenmiş uygulama açılınca oturum sürsün. Jeton süresi
 * dolduğunda (401) oturum kapanır ve giriş ekranı açılır.
 */
import { API_BASE } from '../config';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, ReactNode, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { adminPath } from './staffSite';

import { Api, createApi } from '../api/client';
import type { AccountSummary, LoginChallenge, LoginResponse, MyAccess, SignupResponse, User } from '../api/types';
import { t } from '../i18n';

const TOKEN_KEY = 'ik.token';
/** u-merkez G10: "bu cihazı hatırla" jetonu (girişte ikinci adımı atlatır). */
const DEVICE_KEY = 'ik.device';
const ACCOUNT_KEY = 'ik.account';
/** Destek ekibinin salt okunur görüntüleme oturumu: yalnızca o sekmede (sessionStorage). */
export const VIEW_KEY = 'ik.view';

export interface PlatformViewState {
  token: string;
  accountId: string;
  accountName: string;
  expiresAt: string;
  sessionId: string;
}

/** Bu sekmede açık, süresi dolmamış görüntüleme. */
export function readView(now = Date.now()): PlatformViewState | null {
  try {
    const raw = sessionStorage.getItem(VIEW_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as PlatformViewState;
    if (!v?.token || !v.accountId || new Date(v.expiresAt).getTime() <= now) {
      sessionStorage.removeItem(VIEW_KEY);
      return null;
    }
    return v;
  } catch {
    return null;
  }
}

export function clearView() {
  try {
    sessionStorage.removeItem(VIEW_KEY);
  } catch {
    // yok say
  }
}

interface SessionValue {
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
  const [view] = useState<PlatformViewState | null>(() => readView());
  const [token, setToken] = useState<string | null>(() => (view ? view.token : read(TOKEN_KEY)));
  const [accountId, setAccountId] = useState<string | null>(() => (view ? view.accountId : read(ACCOUNT_KEY)));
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
    window.location.assign(adminPath());
  }, [qc]);

  /** Yalnız bu cihazdaki oturumu siler (sunucu 401 dediğinde de kullanılır). */
  const clearLocal = useCallback(() => {
    if (view) return leaveView();
    write(TOKEN_KEY, null);
    write(ACCOUNT_KEY, null);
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
        void (fetchImpl ?? fetch)(`${API_BASE}/auth/logout`, { method: 'POST', headers: { Authorization: `Bearer ${current}` } }).catch(() => undefined);
      } catch {
        // Ağ hatası çıkışı engellemez.
      }
    }
    clearLocal();
  }, [clearLocal, view, fetchImpl]);

  const api = useMemo(
    () =>
      createApi({
        getToken: () => tokenRef.current,
        getAccountId: () => accountRef.current,
        onUnauthorized: clearLocal,
        fetchImpl,
      }),
    [clearLocal, fetchImpl],
  );

  const me = useQuery({
    queryKey: ['me', token],
    // Salt okunur destek oturumu müşteri tarafından geri çekildiğinde paneli kapat.
    refetchInterval: view ? 15_000 : false,
    refetchOnWindowFocus: view ? 'always' : false,
    queryFn: () => api.get<{ user: User; accounts: AccountSummary[] }>('/me', { account: !!view }),
    enabled: !!token,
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
    (newToken: string) => {
      const prev = tokenRef.current;
      if (prev && prev !== newToken) {
        for (const [key, data] of qc.getQueriesData({})) {
          if (data !== undefined && key.includes(prev)) qc.setQueryData(key.map((k) => (k === prev ? newToken : k)), data);
        }
      }
      write(TOKEN_KEY, newToken);
      tokenRef.current = newToken;
      setToken(newToken);
    },
    [qc],
  );

  const refreshMe = useCallback(async () => {
    await qc.invalidateQueries({ queryKey: ['me'] });
  }, [qc]);

  const endView = useCallback(async () => {
    try {
      await api.post('/platform-view/end', {});
    } catch {
      // Süresi zaten dolmuş olabilir.
    }
    leaveView();
  }, [api, leaveView]);

  const version = sessionVersion.current;
  const owner = me.data?.user?.id;
  const value: SessionValue = {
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
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error(t('useSession, SessionProvider içinde kullanılmalı.'));
  return ctx;
}

/** Seçili hesaptaki rol ve izinler. */
export function useAccess() {
  const { api, accountId, token } = useSession();
  return useQuery({
    queryKey: ['access', accountId],
    queryFn: () => api.get<MyAccess>('/me/access'),
    enabled: !!token && !!accountId,
    staleTime: 60_000,
  });
}
