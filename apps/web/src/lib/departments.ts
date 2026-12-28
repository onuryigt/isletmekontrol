/** Çalışma bölümleri (mutfak, servis): çalışılan sürenin yazıldığı birim. docs/sozlesme/vardiya-kurallari-ve-bolum.md §5 */
import { useQuery } from '@tanstack/react-query';

import type { DepartmentHours, WorkingHoursRow } from '../api/phase41';
import { useSession } from './session';

export interface Department { id: string; businessId: string; name: string; sortOrder: number; archived: boolean }
export const DEPARTMENTS_INVALIDATE = ['departments', 'attendance-me'];
export const DEPARTMENT_NAME_MAX = 60;
/** Personel bölümünü girişten sonra bu kadar süre seçebilir; kararı sunucu verir. */
export const DEPARTMENT_CHOICE_MS = 10 * 60_000;

/** Eski sunucuda uç yoktur (404); çağıran ekran bölümü göstermez. */
export function useDepartments(businessId: string | undefined, archived = false) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: ['departments', accountId, businessId, archived],
    queryFn: () => api.get<Department[]>(`/departments?businessId=${businessId}${archived ? '&archived=true' : ''}`),
    enabled: !!accountId && !!businessId,
    retry: false,
  });
}

/** Görünen kişilerin bölüm toplamı; `order` raporun kendi sırasıdır, bölümsüz süre sondadır. */
export function sumDepartments(rows: Pick<WorkingHoursRow, 'departments'>[], order: DepartmentHours[]): (DepartmentHours & { people: number })[] {
  const sums = new Map<string | null, DepartmentHours & { people: number }>();
  for (const r of rows) {
    for (const d of r.departments ?? []) {
      const s = sums.get(d.departmentId);
      if (!s) sums.set(d.departmentId, { ...d, people: 1 });
      else {
        s.recordCount += d.recordCount;
        s.presenceMinutes += d.presenceMinutes;
        s.breakMinutes += d.breakMinutes;
        s.activeMinutes += d.activeMinutes;
        s.people += 1;
      }
    }
  }
  const at = (id: string | null) => order.findIndex((d) => d.departmentId === id);
  return [...sums.values()].sort((a, b) => at(a.departmentId) - at(b.departmentId));
}
