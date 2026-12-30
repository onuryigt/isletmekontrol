/**
 * Yöneticinin kişi üzerindeki giriş işlemleri: açık oturumlar, telefona
 * bağlama, toplu rol ve durum. docs/sozlesme/yonetici-oturum-yonetimi.md
 */
import { useQuery } from '@tanstack/react-query';

import type { DeviceInfo } from '../api/phase54';
import { ApiError } from '../api/client';
import { useSession } from './session';

export interface MemberSession {
  id: string;
  device: DeviceInfo;
  app: boolean;
  appVersion: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
}

/** Yalnız telefon uygulamasından giriş; tarayıcı ve kasa bunun dışındadır. */
export interface AppAccess {
  allowed: boolean;
  stoppedAt: string | null;
  stoppedByName: string | null;
}

export type PhoneLinkMode = 'SETUP' | 'LOGIN';
export interface PhoneLink {
  status: 'WAITING' | 'USED' | 'CANCELLED' | 'EXPIRED';
  createdAt: string;
  createdByName: string;
  expiresAt: string;
  usedAt: string | null;
}
export interface PhoneLinkStatus {
  mode: PhoneLinkMode;
  link: PhoneLink | null;
}
/** `POST` yanıtı düz gelir; bağlantının kendisi yalnız burada vardır. */
export interface PhoneLinkCreated extends PhoneLink {
  mode: PhoneLinkMode;
  token: string;
  url: string;
  qrSvg: string;
}

export interface BulkResult {
  done: number;
  unchanged: number;
  skipped: number;
  items: { id: string; result: 'DONE' | 'UNCHANGED' | 'SKIPPED'; version?: string; pinRemoved?: boolean; code?: string; message?: string }[];
}
export const BULK_MAX = 100;

/** Kişi yönetilemiyorsa ya da sunucu eskiyse bölüm hiç çizilmez. */
export const notManageable = (e: unknown) => e instanceof ApiError && (e.status === 403 || e.status === 404);

function useMemberQuery<T>(name: string, id: string, path: string, enabled: boolean, refetchInterval?: number) {
  const { api, accountId } = useSession();
  return useQuery({ queryKey: [name, accountId, id], queryFn: () => api.get<T>(`/members/${id}/${path}`), enabled: enabled && !!accountId, retry: false, refetchInterval });
}
export const useMemberSessions = (id: string, enabled: boolean) => useMemberQuery<{ items: MemberSession[]; /** Eski sunucuda yok. */ appAccess?: AppAccess }>('member-sessions', id, 'sessions', enabled);
/** QR ekranda açıkken durum birkaç saniyede bir sorulur. */
export const useMemberPhoneLink = (id: string, enabled: boolean, watching: boolean) => useMemberQuery<PhoneLinkStatus>('member-phone-link', id, 'phone-link', enabled, watching ? 4000 : undefined);

export interface MemberView {
  viewToken: string;
  viewSessionId: string;
  accountId: string;
  membershipId: string;
  fullName: string;
  expiresAt: string;
}
