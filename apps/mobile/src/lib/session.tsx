/**
 * Oturum: jeton, kişi, üye olunan hesaplar ve seçili hesap. Web'deki oturumla
 * aynı mantık; fark, bilgilerin telefonun güvenli deposunda tutulması ve
 * açılışta oradan okunması (okunana kadar `ready` false).
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

import { Api, createApi } from '../api/client';
import type { AccountSummary, LoginResponse, MyAccess, User } from '../api/types';
import { clearLockSettings } from './lock';
import { KEYS, readKey, writeKey } from './storage';
import { unregisterAllPush } from './push';

interface SessionValue {
  api: Api;
  /** Depodan okuma bitti mi. */
  ready: boolean;
  token: string | null;
  user: User | null;
  accounts: AccountSummary[];
  accountId: string | null;
  /** /me yükleniyor mu. */
  loading: boolean;
  login(email: string, password: string): Promise<LoginResponse>;
  logout(): Promise<void>;
  selectAccount(id: string | null): void;
  /** Kişi bilgisi değişince (ör. telefon) oturumdaki kopyayı günceller. */
  setUser(user: User): void;
}

const SessionContext = createContext<SessionValue | null>(null);

export function SessionProvider({ children, fetchImpl }: { children: ReactNode; fetchImpl?: typeof fetch }) {
  const qc = useQueryClient();
  const [ready, setReady] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [accountId, setAccountId] = useState<string | null>(null);
  const tokenRef = useRef(token);
  const accountRef = useRef(accountId);
  tokenRef.current = token;
  accountRef.current = accountId;

  useEffect(() => {
    let alive = true;
    void (async () => {
      const [t, a] = await Promise.all([readKey(KEYS.token), readKey(KEYS.account)]);
      if (!alive) return;
      tokenRef.current = t;
      accountRef.current = a;
      setToken(t);
      setAccountId(a);
      setReady(true);
    })();
    return () => {
      alive = false;
    };
  }, []);

  const clear = useCallback(async () => {
    tokenRef.current = null;
    accountRef.current = null;
    setToken(null);
    setAccountId(null);
    qc.clear();
    // Uygulama kilidi ayarları oturuma aittir; telefonu sonra kullanan için silinir.
    await Promise.all([writeKey(KEYS.token, null), writeKey(KEYS.account, null), clearLockSettings()]);
  }, [qc]);

  const api = useMemo(
    () =>
      createApi({
        getToken: () => tokenRef.current,
        getAccountId: () => accountRef.current,
        onUnauthorized: () => void clear(),
        fetchImpl,
      }),
    [clear, fetchImpl],
  );

  const logout = useCallback(async () => {
    // Bu telefona artık bildirim gitmesin (en iyi çaba; ağ yoksa da çıkış yapılır).
    await unregisterAllPush(api);
    await clear();
  }, [api, clear]);

  const me = useQuery({
    queryKey: ['me', token],
    queryFn: () => api.get<{ user: User; accounts: AccountSummary[] }>('/me', { account: false }),
    enabled: !!token,
    staleTime: 60_000,
  });

  const accounts = me.data?.accounts ?? [];
  const validAccountId = accountId && (!me.data || accounts.some((a) => a.id === accountId)) ? accountId : null;

  const selectAccount = useCallback(
    (id: string | null) => {
      accountRef.current = id;
      setAccountId(id);
      void writeKey(KEYS.account, id);
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' });
    },
    [qc],
  );

  const login = useCallback(
    async (email: string, password: string) => {
      const res = await api.post<LoginResponse>('/auth/login', { email, password }, { account: false });
      const only = res.accounts.length === 1 ? res.accounts[0].id : null;
      const previous = await readKey(KEYS.account);
      const keep = previous && res.accounts.some((a) => a.id === previous) ? previous : only;
      qc.clear();
      qc.setQueryData(['me', res.accessToken], { user: res.user, accounts: res.accounts });
      tokenRef.current = res.accessToken;
      accountRef.current = keep;
      setToken(res.accessToken);
      setAccountId(keep);
      await Promise.all([writeKey(KEYS.token, res.accessToken), writeKey(KEYS.account, keep)]);
      return res;
    },
    [api, qc],
  );

  const setUser = useCallback(
    (next: User) => {
      qc.setQueryData<{ user: User; accounts: AccountSummary[] }>(['me', tokenRef.current], (old) => (old ? { ...old, user: next } : old));
    },
    [qc],
  );

  const value: SessionValue = {
    api,
    ready,
    token,
    user: me.data?.user ?? null,
    accounts,
    accountId: validAccountId,
    loading: !!token && me.isPending,
    login,
    logout,
    selectAccount,
    setUser,
  };
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession, SessionProvider içinde kullanılmalı.');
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
