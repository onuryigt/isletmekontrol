import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { AttendanceMe, DailyOverview, Leave, LeaveStatus, ManagedBranch, NotificationList, NotificationPreferences, Shift, StaffPerson, Task } from '../api/types';
import type { PermissionKey } from './permissions';
import { useSession } from './session';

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

export const useAttendanceMe = () => useAccountQuery<AttendanceMe>('attendance-me', '/attendance/me');
export const useShifts = (params: { from: string; to: string }) => useAccountQuery<Shift[]>('shifts', `/shifts${qs(params)}`, true, [params]);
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
export const useTeamTasks = (params: { status: 'OPEN' | 'DONE'; branchId?: string }) =>
  useAccountQuery<Task[]>('tasks', `/tasks${qs(params)}`, true, ['team', params]);
export const useBranchStaff = (branchId: string | undefined) =>
  useAccountQuery<StaffPerson[]>('branch-staff', `/branches/${branchId}/staff`, !!branchId, [branchId]);
export const useDailyOverview = (params: { day?: string; branchId?: string }) =>
  useAccountQuery<DailyOverview>('overview-daily', `/overview/daily${qs(params)}`, true, [params]);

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
