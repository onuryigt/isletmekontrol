import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { AttendanceMe, Leave, NotificationList, NotificationPreferences, Shift, Task } from '../api/types';
import { useSession } from './session';

function useAccountQuery<T>(name: string, path: string, enabled = true, extraKey: unknown[] = []) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: [name, accountId, ...extraKey],
    queryFn: () => api.get<T>(path),
    enabled: !!accountId && enabled,
  });
}

function qs(params: Record<string, string | undefined>) {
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
