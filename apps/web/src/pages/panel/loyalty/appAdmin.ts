/** Müşteri uygulaması yönetiminin ortak tipleri (docs/sozlesme/uygulama-icerigi.md). `features` yoksa sunucu eskidir. */
import { useQuery } from '@tanstack/react-query';

import { useSession } from '../../../lib/session';

export type ContentKind = 'STORY' | 'SLIDER' | 'POPUP' | 'INTRO' | 'ARTICLE' | 'GUIDE';
export interface Content {
  id: string;
  kind: ContentKind;
  title: string;
  body: string | null;
  summary?: string | null;
  imageUrl: string | null;
  coverUrl?: string | null;
  videoUrl?: string | null;
  frames: { imageUrl: string; caption: string | null }[] | null;
  linkUrl: string | null;
  startsAt: string | null;
  endsAt: string | null;
  sortOrder: number;
  active: boolean;
  viewCount: number;
  updatedByName: string | null;
  createdAt?: string;
}
export type Audience = 'ALL' | 'MIN_BALANCE' | 'INACTIVE' | 'MEMBERS';
export type CampaignState = 'DRAFT' | 'SCHEDULED' | 'QUEUED' | 'SENDING' | 'SENT';
export interface Campaign {
  id: string;
  title: string;
  body: string;
  url: string | null;
  imageUrl?: string | null;
  /** Eski ekran için; yeni ekran `audienceType` ve `state` alanına bakar. */
  audience: Exclude<Audience, 'MEMBERS'>;
  audienceType?: Audience;
  audienceValue: number | null;
  selectedCount?: number;
  status: Exclude<CampaignState, 'SCHEDULED'>;
  state?: CampaignState;
  scheduledAt?: string | null;
  noDevice?: number;
  targeted: number;
  delivered: number;
  failed: number;
  unknown?: number;
  opened: number;
  sentAt: string | null;
  sentByName: string | null;
  createdByName: string;
  createdAt: string;
}
export interface Features { files?: boolean; video?: boolean; storyCover?: boolean; intro?: boolean; articles?: boolean; guides?: boolean; schedule?: boolean; selectedMembers?: boolean; branchInfo?: boolean; welcome?: boolean; campaignResult?: boolean }
export interface Overview {
  business: string;
  program: { active: boolean; name: string; type: string } | null;
  appToken: string;
  stats: { members: number; appUsers: number; withDevice: number };
  contents: Content[];
  intro?: Content[];
  articles?: Content[];
  /** "Nasıl kullanılır" rehberleri, uygulamadaki sırasıyla. */
  guides?: Content[];
  campaigns: Campaign[];
  permissions?: { content: boolean; notify: boolean; payment: boolean; loyalty: boolean };
  features?: Features;
  pushDriver: string;
  payDriver: string;
}
export const stateOf = (c: Campaign): CampaignState => c.state ?? c.status;

export const KEYS = ['mobile-admin', 'mobile-deliveries', 'mobile-gifts', 'mobile-payments'];

export function useAdmin<T>(key: string, path: string, businessId: string | undefined, extra: Record<string, string> = {}, refetchInterval?: (data: T | undefined) => number | false) {
  const { api, accountId } = useSession();
  const qs = new URLSearchParams({ businessId: businessId ?? '', ...extra }).toString();
  return useQuery({ queryKey: [key, accountId, path, qs], queryFn: () => api.get<T>(`${path}?${qs}`), enabled: !!businessId, refetchInterval: refetchInterval ? (q) => refetchInterval(q.state.data as T | undefined) : undefined });
}

/** `datetime-local` alanı ile ISO arası. Değişmeyen zaman saniyesiyle birlikte olduğu gibi kalır. */
export const localTime = (v: string | null | undefined) => (v ? new Date(new Date(v).getTime() - new Date(v).getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : '');
export const isoTime = (v: string, initial?: string | null) => (!v ? null : initial && localTime(initial) === v ? initial : new Date(v).toISOString());
