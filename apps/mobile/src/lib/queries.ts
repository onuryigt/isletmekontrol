import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type {
  MyBonus,
  AttendanceMe,
  AvailableOpenShift,
  DailyOverview,
  Leave,
  LeaveStatus,
  ManagedBranch,
  ManagedOpenShift,
  MyAckDocumentDetail,
  MyAckDocuments,
  MyAnnouncement,
  MyAnnouncements,
  MyCounts,
  MyAvailability,
  NotificationList,
  NotificationPreferences,
  Shift,
  ShiftRequest,
  ShiftRequestOptions,
  StaffPerson,
  Task,
  ApprovalItem,
  ApprovalSummary,
  ApprovalTab,
  AttendanceRecordRow,
  LiveStatus,
  MobileHome,
  PeopleList,
  PersonCard,
  PersonOverview,
  ReviewQueue,
  TaskRole,
  WeeklySummary,
} from '../api/types';
import { addDays, dayKey } from './format';
import type { PermissionKey } from './permissions';
import { useSession } from './session';
import type { PurchaseOrder, StockCountDetail, StockCountRow, StockTransferDetail, StockTransferRow } from './stock';

function useAccountQuery<T>(name: string, path: string, enabled = true, extraKey: unknown[] = []) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: [name, accountId, ...extraKey],
    queryFn: () => api.get<T>(path),
    enabled: !!accountId && enabled,
  });
}

export function qs(params: Record<string, string | undefined>) {
  const parts = Object.entries(params)
    .filter(([, v]) => !!v)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v!)}`);
  return parts.length ? `?${parts.join('&')}` : '';
}

export const useMyBonus = () => useAccountQuery<MyBonus>('bonus-mine', '/bonus/my');
/** Kişiye sunulan belgeler (belge ve sözleşme onayı). */
export const useMyAckDocuments = () => useAccountQuery<MyAckDocuments>('ack-mine', '/ack-documents/my');
export const useMyAckDocument = (id: string | undefined) =>
  useAccountQuery<MyAckDocumentDetail>('ack-mine-detail', `/ack-documents/my/${id}`, !!id, [id]);
/** Duyurular (42. aşama): kişiye gönderilenler; açılan duyuru okundu sayılır. */
export const useMyAnnouncements = () => useAccountQuery<MyAnnouncements>('my-announcements', '/announcements/my');
export const useMyAnnouncement = (id: string | undefined) => useAccountQuery<MyAnnouncement>('my-announcements', `/announcements/my/${id}`, !!id, [id]);
export const useMyCounts = () => useAccountQuery<MyCounts>('counts-mine', '/counts/my');
export const useAttendanceMe = () => useAccountQuery<AttendanceMe>('attendance-me', '/attendance/me');
export const useShifts = (params: { from: string; to: string; branchId?: string }, enabled = true) =>
  useAccountQuery<Shift[]>('shifts', `/shifts${qs(params)}`, enabled, [params]);
/** Kişinin açtığı ve kendisine gelen vardiya talepleri. */
export const useMyShiftRequests = () => useAccountQuery<ShiftRequest[]>('shift-requests-mine', '/shift-requests/mine');
/** Takas/devir için iş arkadaşları ve onların vardiyaları. */
export const useShiftRequestOptions = (shiftId: string | undefined) =>
  useAccountQuery<ShiftRequestOptions>('shift-request-options', `/shift-requests/options${qs({ shiftId })}`, !!shiftId, [shiftId]);
/** Kişinin haftalık ve tek seferlik müsaitliği. */
export const useMyAvailability = () => useAccountQuery<MyAvailability>('availability-mine', '/availability/mine');
/** Kişinin başvurabileceği açık vardiyalar ve başvurularının sonucu. */
export const useAvailableOpenShifts = (enabled = true) =>
  useAccountQuery<AvailableOpenShift[]>('open-shifts-available', '/open-shifts/available', enabled);
export const useTasks = () => useAccountQuery<Task[]>('tasks', '/tasks');
export const useMyLeaves = () => useAccountQuery<Leave[]>('leaves-mine', '/leaves/mine');
export const useNotifications = () => useAccountQuery<NotificationList>('notifications', '/notifications?limit=50');
export const useNotificationPrefs = () => useAccountQuery<NotificationPreferences>('notification-prefs', '/notifications/preferences');
export const useUnreadCount = () => useAccountQuery<{ unread: number }>('notifications-unread', '/notifications/unread-count');

// ---- Yönetici ekranları ----

/** Onaylanacak izinler (kişinin onaylayabildiği personelin talepleri). */
export const useLeavesToDecide = (status: LeaveStatus | undefined, enabled = true) =>
  useAccountQuery<Leave[]>('leaves', `/leaves${qs({ status })}`, enabled, [status ?? 'all']);
/** Kişinin bu izinle iş yapabildiği şubeler. */
export const useMyBranches = (permission: PermissionKey, enabled = true) =>
  useAccountQuery<ManagedBranch[]>('my-branches', `/me/branches?permission=${permission}`, enabled, [permission]);
export const useTeamTasks = (params: { status: 'OPEN' | 'DONE'; branchId?: string }, enabled = true) =>
  useAccountQuery<Task[]>('tasks', `/tasks${qs(params)}`, enabled, ['team', params]);
export const useBranchStaff = (branchId: string | undefined) =>
  useAccountQuery<StaffPerson[]>('branch-staff', `/branches/${branchId}/staff`, !!branchId, [branchId]);
export const useDailyOverview = (params: { day?: string; branchId?: string }) =>
  useAccountQuery<DailyOverview>('overview-daily', `/overview/daily${qs(params)}`, true, [params]);

/** Yönetici: kapsadığı şubelerin vardiya talepleri. */
export const useShiftRequestsToDecide = (state: 'OPEN' | 'DONE', enabled = true) =>
  useAccountQuery<ShiftRequest[]>('shift-requests', `/shift-requests${qs({ state })}`, enabled, [state]);

/** Yönetici: kapsadığı şubelerin açık vardiyaları ve başvuranlar. */
export const useOpenShiftsToManage = (state: 'OPEN' | 'DONE', enabled = true) =>
  useAccountQuery<ManagedOpenShift[]>('open-shifts', `/open-shifts${qs({ state })}`, enabled, [state]);

// ---- Telefonda yönetici ekranları (53. aşama) ----

/** Yöneticinin "Durum" özeti: ciro, içeride/geç kalan, dikkat isteyenler, beni bekleyenler. */
export const useMobileHome = (branchId: string | undefined, enabled = true) =>
  useAccountQuery<MobileHome>('mobile-home', `/overview/mobile/home${qs({ branchId })}`, enabled, [branchId ?? 'all']);
/** Canlı personel durumu. */
export const useLiveStatus = (branchId: string | undefined) =>
  useAccountQuery<LiveStatus>('mobile-status', `/overview/mobile/status${qs({ branchId })}`, true, [branchId ?? 'all']);
/** Birleşik onay kutusu: sekme sayaçları ve bir sekmenin kayıtları. */
export const useApprovalSummary = (enabled = true) => useAccountQuery<ApprovalSummary>('approvals-summary', '/approvals/summary', enabled);
export const useApprovals = (tab: ApprovalTab | undefined) =>
  useAccountQuery<{ items: ApprovalItem[]; count: number }>('approvals', `/approvals${qs({ tab })}`, !!tab, [tab]);
/** Personel listesi ve kişi kartı (yalnız görüntüleme). */
export const usePeople = (q: string, enabled = true) =>
  useAccountQuery<PeopleList>('people', `/personnel/people${qs({ q: q.trim() || undefined, state: 'ACTIVE' })}`, enabled, [q.trim()]);
export const usePersonCard = (id: string | undefined) => useAccountQuery<PersonCard>('person', `/personnel/people/${id}`, !!id, [id]);
export const usePersonOverview = (id: string | undefined) =>
  useAccountQuery<PersonOverview>('person-overview', `/personnel/people/${id}/overview`, !!id, [id]);
/** Giriş-çıkış kayıtları (düzeltme ekranı). */
export const useAttendanceRecords = (params: { from: string; to: string; membershipId?: string; branchId?: string }, enabled = true) =>
  useAccountQuery<AttendanceRecordRow[]>('attendance-records', `/attendance${qs(params)}`, enabled, [params]);
/** Kişinin haftalık özeti. */
export const useWeeklySummary = (week: string | undefined) =>
  useAccountQuery<WeeklySummary>('weekly-summary', `/me/weekly-summary${qs({ week })}`, true, [week ?? 'last']);
/** Rol tabanlı görev için roller. */
export const useTaskRoles = (enabled = true) => useAccountQuery<TaskRole[]>('task-roles', '/tasks/roles', enabled);
/** Değerlendirme bekleyen tamamlanmış görevler. */
export const useReviewQueue = (branchId: string | undefined, enabled = true) =>
  useAccountQuery<ReviewQueue>('task-review-queue', `/tasks/review-queue${qs({ branchId })}`, enabled, [branchId ?? 'all']);

/** Değişiklik yapan istek; başarılı olunca verilen listeler yenilenir. */
export function useAccountMutation<TVars, TRes = unknown>(fn: (api: ReturnType<typeof useSession>['api'], vars: TVars) => Promise<TRes>, invalidate: string[]) {
  const { api } = useSession();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: TVars) => fn(api, vars),
    onSuccess: async () => {
      await Promise.all(invalidate.map((k) => qc.invalidateQueries({ queryKey: [k] })));
    },
  });
}

export const useDrawerSummary = (branchId: string | undefined, enabled: boolean) =>
  useAccountQuery<import('../screens/manager/DrawerSummary').DrawerDay[]>('pos-drawers', '/pos-admin/drawers' + qs({ branchId }), enabled, [branchId ?? 'all']);

// ---- Depo sayımı ve gelen transferler ----

/** Sunucunun varsayılanı 30 gündür; bitmemiş iş eskidi diye listeden düşmesin. */
const openSince = () => dayKey(addDays(new Date(), -180));
export const useStockCounts = () =>
  useAccountQuery<{ items: StockCountRow[]; canCreate: boolean }>('stock-counts', `/stock/counts${qs({ status: 'OPEN', from: openSince() })}`);
export const useStockCount = (id: string | undefined) => useAccountQuery<StockCountDetail>('stock-counts', `/stock/counts/${id}`, !!id, [id]);
export const useStockWarehouses = () => useAccountQuery<{ items: { id: string; name: string; branchName: string }[] }>('stock-warehouses', '/stock/warehouses');
export const useIncomingTransfers = () =>
  useAccountQuery<{ items: StockTransferRow[] }>('stock-transfers', `/stock/transfers${qs({ direction: 'IN', status: 'IN_TRANSIT', from: openSince() })}`);
export const useStockTransfer = (id: string | undefined) => useAccountQuery<StockTransferDetail>('stock-transfers', `/stock/transfers/${id}`, !!id, [id]);

// ---- Satın alma teslimi ----

export const useOrdersToReceive = () => useAccountQuery<{ items: PurchaseOrder[] }>('purchase-orders', `/purchasing/orders${qs({ status: 'TO_RECEIVE' })}`);
export const usePurchaseOrder = (id: string | undefined) => useAccountQuery<PurchaseOrder>('purchase-orders', `/purchasing/orders/${id}`, !!id, [id]);
