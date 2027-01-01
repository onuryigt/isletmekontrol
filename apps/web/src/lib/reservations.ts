/** Rezervasyon, bekleme listesi ve misafir kartı (docs/sozlesme/rezervasyon.md). Panel uçları; oturtma yalnız kasadadır. */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { tx } from '../i18n';
import { fmtNumber } from './format';
import type { PosUnitBranch } from './posPanel';
import { useAccountQuery } from './queries';
import { useSafePost } from './safePost';
import { useSession } from './session';

export type ReservationStatus = 'PENDING' | 'WAITING' | 'CONFIRMED' | 'SEATED' | 'COMPLETED' | 'TICKET_CANCELLED' | 'CANCELLED' | 'REJECTED' | 'NO_SHOW' | 'CLOSED';

export const RESERVATION_STATUS_LABEL: Record<ReservationStatus, string> = {
  PENDING: tx('Onay bekliyor'),
  WAITING: tx('Sırada'),
  CONFIRMED: tx('Onaylı'),
  SEATED: tx('Oturdu'),
  COMPLETED: tx('Tamamlandı'),
  TICKET_CANCELLED: tx('Adisyonu iptal edildi'),
  CANCELLED: tx('İptal edildi'),
  REJECTED: tx('Reddedildi'),
  NO_SHOW: tx('Gelmedi'),
  CLOSED: tx('Kapandı'),
};

export interface Guest {
  id: string;
  name: string;
  phone: string;
  note: string | null;
  visits: number;
  lastVisitAt: string | null;
  member: { id: string; name: string; code: string } | null;
  /** Aşağıdakiler gelmeme geçmişi izni olmayana hiç gelmez; ekran da yokluğundan söz etmez. */
  noShows?: number;
  cancelled?: number;
  lastNoShowAt?: string | null;
  blocked?: boolean;
  block?: { note: string; at: string; byName: string | null } | null;
}

export interface Reservation {
  id: string;
  version: number;
  status: ReservationStatus;
  name: string;
  partySize: number;
  note: string | null;
  /** Şubenin takvim günü ve saati. */
  day: string;
  time: string;
  startsAt: string;
  endsAt: string;
  durationMinutes: number;
  tables: { id: string; name: string }[];
  tableRemoved: boolean;
  seatsShort: boolean;
  late: boolean;
  tableBusy: boolean;
  /** Misafir internet sayfasından kendisi istedi; eski sunucuda yoktur. */
  online?: boolean;
  /** Misafirin ziyaret sonrası puanı (1-5) ve yorumu; eski sunucuda yoktur. */
  review?: { stars: number; comment: string | null; at: string } | null;
  /** Misafirin önceden seçtikleri; oturunca eklenemeyenler `missing`. Eski sunucuda yoktur. */
  preorder?: Preorder | null;
  /** Misafire verilecek yorum bağlantısı; ziyaret yoksa, yorum yazıldıysa ya da süresi geçtiyse boştur. */
  reviewUrl?: string | null;
  /** İnternetten isteyen misafirin durumunu görüp iptal edebildiği kendi sayfası; bekleme listesindekinin sıra sayfasıdır; telefonla alınan kayıtta boş, eski sunucuda yoktur. */
  guestUrl?: string | null;
  /** Bekleme listesinden geldi; eski sunucuda yoktur. */
  queued?: boolean;
  ticket: { id: string; number: number; status: string } | null;
  guest: Guest | null;
  seatedAt: string | null;
  createdAt: string;
  createdByName: string | null;
  updatedByName: string | null;
  closedAt: string | null;
  closedByName: string | null;
  closeReason: string | null;
}

export interface PreorderItem { name: string; quantity: number; /** Tartılan ürün. */ kg?: boolean; detail?: string; note?: string }
export interface Preorder { items: PreorderItem[]; missing?: string[] }
export const preorderCount = (x: Pick<PreorderItem, 'name' | 'quantity' | 'kg'>) => (x.kg ? `${fmtNumber(x.quantity, 3)} kg ${x.name}` : `${fmtNumber(x.quantity, 3)} × ${x.name}`);
export const preorderLine = (x: PreorderItem) => [preorderCount(x), x.detail, x.note].filter(Boolean).join(' · ');

export interface ReservationDay {
  /** İş günü; gece yarısından sonraki kayıt bir önceki iş gününde görünebilir. */
  day: string;
  today: string;
  timezone: string;
  serverNow: string;
  items: Reservation[];
  requests: Reservation[];
  /** Bugünün bekleme planı; başka günde ve masasız şubede null, eski sunucuda yoktur. Masa ayırmaz. */
  waiting?: WaitingPlan | null;
  /** Son 90 günün sonucu okunabilir (gelmeme geçmişi izni); eski sunucuda yoktur. */
  results?: true;
}

export interface WaitingPlan {
  /** Masaların olağan oturma süresi; geçmiş azsa null. */
  usualMinutes: number | null;
  /** Kapıya şimdi gelen gruplar; 0 hemen, null kestirilemiyor. */
  walkIns: { partySize: number; minutes: number | null }[];
  parties: { id: string; minutes: number | null; tables: { id: string; name: string }[] }[];
}

export interface ReservationResults {
  days: number;
  from: string;
  to: string;
  came: number;
  guests: number;
  noShow: number;
  lostGuests: number;
  cancelled: number;
  /** Saati geçmiş, geldi mi gelmedi mi işaretlenmemiş. */
  unmarked: number;
  /** false: işaretsiz çok, gelmeme oranı yanıltır; `worst` boştur. */
  measured: boolean;
  /** Genel orandan belirgin çok gelinmeyen gruplar. */
  worst: { kind: 'LEAD' | 'SOURCE' | 'PARTY' | 'DAY' | 'HOUR'; key: string; total: number; noShow: number }[];
  queue: { seated: number; left: number; unmarked: number; minutes: number | null } | null;
  /** Satış izni yoksa null. Yalnız kişi sayısı yazılmış adisyonlar. */
  spend: { amount: number; guests: number; otherAmount: number; otherGuests: number } | null;
  calls: { id: string; name: string; partySize: number; startsAt: string; guestId: string; phone: string | null; noShows: number; visits: number }[];
  callCount: number;
}

export interface SuggestedTable {
  id: string;
  name: string;
  seats: number;
  areaId: string;
  areaName: string;
  free: boolean;
  occupied: boolean;
  /** Ödenmiş, temizlenmeyi bekliyor; eski sunucuda yoktur. */
  dirty?: boolean;
}

export interface Suggestion {
  tables: SuggestedTable[];
  /** Masa kimlikleri; ilk masada adisyon açılır. */
  suggested: string[];
}

const base = (branchId: string) => `/pos/reservations/${branchId}`;

export const useReservationBranches = () => useAccountQuery<PosUnitBranch[]>('reservation-branches', '/me/branches?permission=POS_RESERVATION');

export function useReservationDay(branchId: string, day: string) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: ['reservations', accountId, branchId, day],
    queryFn: () => api.get<ReservationDay>(base(branchId) + (day ? `?day=${day}` : '')),
    enabled: !!accountId && !!branchId,
    placeholderData: keepPreviousData,
    // Kasada açılan kayıt panele de düşsün.
    refetchInterval: 30_000,
  });
}

export const useReservationResults = (branchId: string) => useAccountQuery<ReservationResults>('reservation-results', `${base(branchId)}/results`, true, [branchId]);

/** Yazma uçları yalnız okuyan sorulardır (öneri, telefonla arama); gövde yoksa sorulmaz. */
function useAsk<T>(name: string, path: string, body: object | null) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: [name, accountId, path, body && JSON.stringify(body)],
    queryFn: () => api.post<T>(path, body!),
    enabled: !!accountId && !!body,
    placeholderData: keepPreviousData,
    retry: false,
    gcTime: 0,
  });
}
export const useTableSuggestion = (branchId: string, body: object | null) => useAsk<Suggestion>('reservation-suggest', `${base(branchId)}/suggest`, body);
export const useGuestLookup = (branchId: string, phone: string | null) => useAsk<{ guest: Guest | null }>('reservation-guest-lookup', `${base(branchId)}/guests/lookup`, phone ? { phone } : null);

export const useGuest = (branchId: string, id: string) => useAccountQuery<{ guest: Guest; reservations?: Reservation[] }>('reservation-guest', `${base(branchId)}/guests/${id}`, true, [branchId, id]);

const REFRESH = ['reservations', 'reservation-results', 'reservation-guest', 'reservation-suggest', 'reservation-guest-lookup'];

/** Hata da olsa liste yenilenir: başkası değiştirmiş ya da yanıtı kaybolan istek yazılmış olabilir. */
function useWrite<V, T>(run: (vars: V, api: ReturnType<typeof useSession>['api']) => Promise<T>) {
  const { api } = useSession();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: (vars: V) => run(vars, api),
    onSettled: () => Promise.all(REFRESH.map((k) => cache.invalidateQueries({ queryKey: [k] }))),
  });
}

/**
 * Rezervasyonu açan ya da değiştiren istek. Yanıt kaybolursa `uncertain` olur:
 * form kilitlenir ve aynı kimlikle yinelenir, ikinci kayıt açılmaz.
 */
export function useReservationWrite(branchId: string) {
  const safe = useSafePost();
  const write = useWrite<{ path?: string; body: object }, Reservation>(({ path = '', body }, api) => {
    // Güvenli gönderim yalnız `post` bilir; düzeltme aynı kuralla PUT gider.
    const via = /^\/[^/]+$/.test(path) ? { post: <T,>(p: string, b?: unknown) => api.put<T>(p, b) } : api;
    return safe.post<Reservation>(via as Pick<typeof api, 'post'>, base(branchId) + path, body);
  });
  return { ...write, uncertain: write.isError && safe.uncertain() };
}

export const useGuestSave = (branchId: string, id: string) => useWrite<{ note?: string | null; block?: string | null }, { guest: Guest }>((body, api) => api.put(`${base(branchId)}/guests/${id}`, body));
export const useGuestErase = (branchId: string, id: string) => useWrite<void, unknown>((_, api) => api.delete(`${base(branchId)}/guests/${id}`));

/** Misafirin internetten rezervasyon istediği sayfanın ayarı. */
export interface ReservationPageSettings {
  enabled: boolean;
  stepMinutes: number;
  noticeMinutes: number;
  daysAhead: number;
  maxParty: number;
  durationMinutes: number;
  lastMinutes: number;
  phone: string | null;
  note: string | null;
  /** Kapıdaki misafir sıraya karekodla girer. Eski sunucuda bu üçü yoktur, ayar gösterilmez. */
  queue?: boolean;
  queueUrl?: string;
  queueQr?: string;
  /** Misafir yemeğini önceden seçer; menü yayında değilse `preorderReady` false. Eski sunucuda ikisi de yoktur. */
  preorder?: boolean;
  preorderReady?: boolean;
  /** Hiç kaydedilmemişse 0. */
  version: number;
  url: string;
  tables: number;
  canEdit: boolean;
  updatedAt: string | null;
  updatedByName: string | null;
}
export const useReservationPage = (branchId: string) => useAccountQuery<ReservationPageSettings>('reservation-page', `${base(branchId)}/page`, true, [branchId]);
export function useReservationPageSave(branchId: string) {
  const { api, accountId } = useSession();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: (body: Partial<ReservationPageSettings>) => api.put<ReservationPageSettings>(`${base(branchId)}/page`, body),
    onSettled: () => cache.invalidateQueries({ queryKey: ['reservation-page', accountId] }),
  });
}

/** Şubenin saatinde gün ve saat. */
export function clockIn(at: string | number, timeZone: string): { day: string; time: string } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(at)).map((p) => [p.type, p.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

export function shiftDay(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** 905321112233 → 0532 111 22 33; yurt dışı numara + ile. */
export const phoneText = (phone: string) => (/^90\d{10}$/.test(phone) ? phone.replace(/^90(\d{3})(\d{3})(\d{2})(\d{2})$/, '0$1 $2 $3 $4') : `+${phone.replace(/^\+/, '')}`);
