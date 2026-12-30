/**
 * Platform yöneticisi (süper yönetici) paneli: API erişimi ve yönetici oturumu.
 *
 * Yönetici, normal girişinin üstüne doğrulayıcı uygulamadaki kodla kısa
 * süreli bir yönetici oturumu açar. Bu oturum yalnızca o sekmede
 * (sessionStorage) tutulur ve her platform isteğinde `X-Platform-Session`
 * başlığıyla gider.
 */
import { useQuery } from '@tanstack/react-query';
import { createContext, ReactNode, useCallback, useContext, useMemo, useState } from 'react';

import { ApiError } from '../../api/client';
import type { BusinessModel } from '../../api/types';
import { PLATFORM_SESSION_KEY, useSession } from '../../lib/session';

export { PLATFORM_SESSION_KEY };
/** Görüntüleme sekmesine jetonu adres çubuğuna koymadan aktarmak için tek kullanımlık anahtar öneki. */
export const VIEW_HANDOFF_PREFIX = 'ik.view.handoff.';

export type PlatformRole = 'ADMIN' | 'OPERATIONS' | 'SUPPORT';

export type PlatformMe =
  | { isPlatformAdmin: false }
  | { isPlatformAdmin: true; role: PlatformRole; twoFactorEnabled: boolean; sessionMinutes: number };

interface StoredSession {
  token: string;
  expiresAt: string;
}

function readSession(now = Date.now()): StoredSession | null {
  try {
    const raw = sessionStorage.getItem(PLATFORM_SESSION_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as StoredSession;
    if (!s?.token || new Date(s.expiresAt).getTime() <= now) {
      sessionStorage.removeItem(PLATFORM_SESSION_KEY);
      return null;
    }
    return s;
  } catch {
    return null;
  }
}

function writeSession(s: StoredSession | null) {
  try {
    if (s) sessionStorage.setItem(PLATFORM_SESSION_KEY, JSON.stringify(s));
    else sessionStorage.removeItem(PLATFORM_SESSION_KEY);
  } catch {
    // Gizli sekme: yalnızca bellekte.
  }
}

interface PlatformCtx {
  session: StoredSession | null;
  setSession(s: StoredSession | null): void;
  get<T>(path: string): Promise<T>;
  patch<T>(path: string, body: unknown): Promise<T>;
  delete<T>(path: string, body?: unknown): Promise<T>;
  put<T>(path: string, body: unknown): Promise<T>;
  post<T>(path: string, body?: unknown): Promise<T>;
}

const Ctx = createContext<PlatformCtx | null>(null);

export function PlatformProvider({ children }: { children: ReactNode }) {
  const { api } = useSession();
  const [session, setSessionState] = useState<StoredSession | null>(() => readSession());

  const setSession = useCallback((s: StoredSession | null) => {
    writeSession(s);
    setSessionState(s);
  }, []);

  const value = useMemo<PlatformCtx>(() => {
    const headers = (): Record<string, string> => (session ? { 'X-Platform-Session': session.token } : {});
    const guard = async <T,>(p: Promise<T>): Promise<T> => {
      try {
        return await p;
      } catch (e) {
        // Yönetici oturumu düştü: kod ekranına dön.
        if (e instanceof ApiError && e.code === 'PLATFORM_SESSION_REQUIRED') setSession(null);
        throw e;
      }
    };
    return {
      session,
      setSession,
      get: <T,>(path: string) => guard(api.get<T>(path, { account: false, headers: headers() })),
      patch: <T,>(path: string, body: unknown) => guard(api.patch<T>(path, body, { account: false, headers: headers() })),
      delete: <T,>(path: string, body?: unknown) => guard(api.delete<T>(path, body, { account: false, headers: headers() })),
      put: <T,>(path: string, body: unknown) => guard(api.put<T>(path, body, { account: false, headers: headers() })),
      post: <T,>(path: string, body?: unknown) => guard(api.post<T>(path, body ?? {}, { account: false, headers: headers() })),
    };
  }, [api, session, setSession]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function usePlatform(): PlatformCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('usePlatform, PlatformProvider içinde kullanılmalı.');
  return c;
}

/** Kişi platform yöneticisi mi, 2FA kurulu mu. */
export function usePlatformMe() {
  const { api, token } = useSession();
  return useQuery({
    queryKey: ['platform', 'me', token],
    queryFn: () => api.get<PlatformMe>('/platform/me', { account: false }),
    enabled: !!token,
    staleTime: 60_000,
  });
}

/** Yönetici oturumuyla okunan platform verisi. */
export function usePlatformQuery<T>(key: unknown[], path: string, enabled = true) {
  const p = usePlatform();
  return useQuery({
    queryKey: ['platform', ...key],
    queryFn: () => p.get<T>(path),
    enabled: enabled && !!p.session,
  });
}

// ---- Türler (API yanıtları) ----

export interface Paged<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

export interface Overview {
  accounts: number;
  trials: number;
  trials_ending_3d: number;
  trials_ended: number;
  active: number;
  past_due: number;
  read_only: number;
  suspended: number;
  closing: number;
  new_7d: number;
  branches: number;
  failed_payments_7d?: number;
  invoices_attention?: number;
  notices_failed?: number;
  active_views?: number;
}

export interface EffectiveState {
  status: 'TRIAL' | 'ACTIVE' | 'READ_ONLY' | 'SUSPENDED';
  reason?: string;
}

export interface AccountRow {
  id: string;
  name: string;
  status: string;
  trial_ends_at: string | null;
  access_ends_at: string | null;
  trial_denied_reason: string | null;
  deletion_scheduled_for: string | null;
  suspended_at: string | null;
  created_at: string;
  subscription_status: string | null;
  subscription_period: string | null;
  branch_limit: number | null;
  current_period_end: string | null;
  business_count: number;
  branch_count: number;
  member_count: number;
  owner_name: string | null;
  owner_email: string | null;
  /** İşletme türü (SINGLE, MULTI_BRANCH, FRANCHISE). */
  business_model?: BusinessModel;
  effective: EffectiveState;
}

export interface PaymentRow {
  id: string;
  account_id: string;
  account_name: string;
  kind: string;
  status: string;
  provider: string;
  total_kurus: number;
  currency: string;
  branch_count: number;
  failure_reason: string | null;
  created_at: string;
  subscription_status: string | null;
}

export interface InvoiceRow {
  id: string;
  account_id: string;
  account_name: string;
  payment_id: string;
  status: string;
  provider: string;
  number: string | null;
  document_type: string | null;
  description: string;
  total_kurus: number;
  attempts: number;
  next_attempt_at: string | null;
  last_error: string | null;
  created_at: string;
}

export interface NoticeRow {
  id: string;
  account_id: string;
  account_name: string;
  kind: string;
  attempts: number;
  last_error: string | null;
  sent_at: string | null;
  recipient_count: number | null;
  release_at: string;
  created_at: string;
  gave_up: boolean;
}

export interface PlatformAuditResponse {
  actions?: Record<string, string>;
  /** Hesaba süzüldüyse seçili müşteri (ad, hesap silindiyse boş). */
  account?: { id: string; name: string | null } | null;
  nextBeforeId: string | null;
  items: PlatformAuditItem[];
  nextBefore: string | null;
}

export interface PlatformAuditItem {
  id: string;
  action: string;
  label: string;
  accountId: string | null;
  accountName?: string | null;
  targetType: string | null;
  targetId: string | null;
  reason: string | null;
  meta: Record<string, unknown>;
  ip: string | null;
  actor: { id: string | null; fullName: string; email: string | null };
  createdAt: string;
}

export interface AccountDetail {
  account: {
    id: string;
    name: string;
    status: string;
    trialEndsAt: string | null;
    accessEndsAt: string | null;
    trialDeniedReason: string | null;
    deletionScheduledFor: string | null;
    suspendedAt: string | null;
    suspendedReason: string | null;
    createdAt: string;
    businessModel?: BusinessModel;
    /** Kaydın geldiği kampanya. */
    signupSource?: { source?: string; medium?: string; campaign?: string } | null;
    effective: EffectiveState;
  };
  businesses: { id: string; name: string; archivedAt: string | null; createdAt: string }[];
  branches: { id: string; name: string; businessId: string; archivedAt: string | null; createdAt: string }[];
  members: { id: string; userId: string; fullName: string; email: string; phone: string | null; emailVerified: boolean; marketingEmails?: boolean; role: string; isOwner: boolean; createdAt: string }[];
  subscription: {
    status: string;
    period: string;
    branchLimit: number;
    currentPeriodEnd: string;
    cancelAtPeriodEnd: boolean;
    paymentMethodLabel: string | null;
    provider: string;
  } | null;
  billingProfile: { name: string; taxId: string; email: string | null; city: string | null } | null;
  payments: { id: string; kind: string; status: string; totalKurus: number; currency: string; failureReason: string | null; createdAt: string }[];
  invoices: { id: string; status: string; number: string | null; documentType: string | null; totalKurus: number; attempts: number; nextAttemptAt: string | null; lastError: string | null; createdAt: string }[];
  notices: { id: string; kind: string; sentAt: string | null; recipientCount: number | null; attempts: number; lastError: string | null; createdAt: string }[];
  audits: { id: string; action: string; label: string; reason: string | null; createdAt: string }[];
  views: { id: string; adminUserId: string; reason: string; startedAt: string; expiresAt: string; endedAt: string | null }[];
  providerEnabled: boolean;
}

export interface StartedView {
  viewToken: string;
  viewSessionId: string;
  accountId: string;
  accountName: string;
  businessName?: string;
  expiresAt: string;
}

/**
 * Görüntülemeyi yeni sekmede açar. Jeton adres çubuğuna yazılmaz: tek
 * kullanımlık bir anahtarla aktarılır, yeni sekme okuyup hemen siler.
 */
export function openViewTab(v: StartedView, open: (url: string) => void = (url) => window.open(url, '_blank', 'noopener')) {
  const key = Math.random().toString(36).slice(2) + Date.now().toString(36);
  localStorage.setItem(
    VIEW_HANDOFF_PREFIX + key,
    JSON.stringify({ token: v.viewToken, accountId: v.accountId, accountName: v.accountName, businessName: v.businessName, expiresAt: v.expiresAt, sessionId: v.viewSessionId }),
  );
  open(`/goruntule?k=${encodeURIComponent(key)}`);
}
