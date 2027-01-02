import { useEffect, useMemo, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type {
  MemberProfile,
  MembersOverview,
  AccountModule,
  OnboardingState,
  AttendanceMe,
  AttendanceRecord,
  MissedShift,
  BreakList,
  BreakType,
  Branch,
  BranchAvailability,
  Business,
  Invitation,
  KioskDevice,
  Leave,
  Member,
  MyAvailability,
  OpenShift,
  PermissionDef,
  Role,
  Shift,
  ShiftCheck,
  ShiftRequest,
  ShiftRequestOptions,
  ShiftTemplate,
  ShiftWeekSummary,
  StaffOpenShift,
  StaffPerson,
  Task,
  TaskDay,
  TaskGeneralReport,
  TaskOverdue,
  TaskPoolItem,
  TaskRecurrence,
  TaskReviewQueue,
  TaskRoleOption,
  TaskSingleReport,
  TaskTemplate,
  CountReport,
  CountTemplate,
  MyCounts,
  BonusAdjustment,
  BonusPlan,
  BonusResults,
  MyBonus,
  DiscountReport,
  SaleAlertList,
  SaleAlertSettings,
  SaleAlertSummary,
  SaleDetail,
  SalesList,
  AckDocumentDetail,
  AckDocumentList,
  AckOptions,
  AckPersonRecord,
  AckRecords,
  MyAckDocumentDetail,
  MyAckDocuments,
} from '../api/types';
import { assertOnline, mayHaveSaved, neverSent } from './safePost';
import { withWriteTimeout } from './writeTimeout';
import { ApiError } from '../api/client';
import { useSession } from './session';
import { currentLanguage, t } from '../i18n';

/** Hesaba bağlı sorgular: anahtarda hesap kimliği var, hesap değişince yeniden yüklenir. */
export function useAccountQuery<T>(name: string, path: string, enabled = true, extraKey: unknown[] = []) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: [name, accountId, ...extraKey],
    queryFn: () => api.get<T>(path),
    enabled: !!accountId && enabled,
  });
}

/**
 * Süzgeçli ve sayfalı listeler için: sayfa ya da süzgeç değişirken eski
 * satırlar yerinde kalır (liste boşalıp dolmaz). Hesap değişmişse önceki
 * hesabın verisi gösterilmez.
 */
export function useAccountListQuery<T>(name: string, path: string, enabled = true) {
  const { api, accountId } = useSession();
  return useQuery<T>({
    queryKey: [name, accountId, path],
    queryFn: () => api.get<T>(path),
    enabled: !!accountId && enabled,
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] === accountId ? prev : undefined),
  });
}

export const useBusinesses = (enabled = true) => useAccountQuery<Business[]>('businesses', '/businesses', enabled);
export const useBranches = (enabled = true) => useAccountQuery<Branch[]>('branches', '/branches', enabled);
export const useMembers = (enabled = true) => useAccountQuery<Member[]>('members', '/members', enabled);
/** Kişi listesi için şu anki durum ve ayın saatleri. Mesai kayıtları değişince de yenilenir. */
export const useMembersOverview = (month: string | undefined, enabled = true) =>
  useAccountQuery<MembersOverview>('members', `/members/overview${qs({ month })}`, enabled, ['overview', month]);
/** Personel kartı. */
export const useMemberProfile = (id: string | undefined, month: string | undefined, enabled = true) =>
  useAccountQuery<MemberProfile>('members', `/members/${id}/profile${qs({ month })}`, !!id && enabled, ['profile', id, month]);
export const useInvitations = (enabled = true) => useAccountQuery<Invitation[]>('invitations', '/invitations', enabled);
// Adlar ve açıklamalar istek dilindedir: dil gelmeden istenen yanıt, dil değişince kullanılmaz.
export const useRoles = (enabled = true) => useAccountQuery<Role[]>('roles', '/roles', enabled, [currentLanguage()]);
export const useOnboarding = (enabled = true) => useAccountQuery<OnboardingState>('onboarding', '/onboarding', enabled);
export const useModules = (enabled = true) => useAccountQuery<AccountModule[]>('modules', '/modules', enabled);
export const usePermissionCatalog = (enabled = true) => useAccountQuery<PermissionDef[]>('permissions', '/permissions', enabled, [currentLanguage()]);

function qs(params: Record<string, string | undefined>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
}

export type RangeParams = { from?: string; to?: string; branchId?: string; membershipId?: string };

export const useAttendanceMe = (enabled = true) => useAccountQuery<AttendanceMe>('attendance-me', '/attendance/me', enabled);
export const useShifts = (params: RangeParams, enabled = true) =>
  useAccountQuery<Shift[]>('shifts', `/shifts${qs(params)}`, enabled, [params]);
export const useAttendance = (params: RangeParams, enabled = true) =>
  useAccountQuery<AttendanceRecord[]>('attendance', `/attendance${qs(params)}`, enabled, [params]);
/** Başlamış ama girişi yapılmamış vardiyalar (gelmedi / henüz gelmedi). */
export const useMissedShifts = (params: RangeParams, enabled = true) =>
  useAccountQuery<MissedShift[]>('attendance', `/attendance/missed${qs(params)}`, enabled, ['missed', params]);
/** Şubelerin kiosk cihazları (dönen QR ekranı). Şube verilmezse yetkili olunan tüm şubeler. */
export const useKiosks = (branchId?: string, enabled = true) =>
  useAccountQuery<KioskDevice[]>('kiosks', branchId ? `/kiosks?branchId=${encodeURIComponent(branchId)}` : '/kiosks', enabled, [branchId ?? '']);
export const useBreaks = (params: RangeParams, enabled = true) =>
  useAccountQuery<BreakList>('breaks', `/attendance/breaks${qs(params)}`, enabled, [params]);
export const useBreakTypes = (businessId?: string, enabled = true) =>
  useAccountQuery<BreakType[]>('break-types', `/break-types${qs({ businessId })}`, enabled, [businessId]);
export const useTasks = (params: { status?: 'OPEN' | 'DONE'; branchId?: string } = {}, enabled = true) =>
  useAccountQuery<Task[]>('tasks', `/tasks${qs(params)}`, enabled, [params]);
/** Tekrarlı görev kuralları (yalnızca görev yöneticileri). */
export const useTaskRecurrences = (params: { branchId?: string } = {}, enabled = true) =>
  useAccountQuery<TaskRecurrence[]>('task-recurrences', `/task-recurrences${qs(params)}`, enabled, [params]);
// ---- Görev derinliği (43. aşama). Anahtarların ilki 'tasks': görev değişince hepsi tazelenir. ----
export const useTaskRecurrenceArchive = (params: { branchId?: string } = {}, enabled = true) =>
  useAccountQuery<TaskRecurrence[]>('task-recurrences', `/task-recurrences${qs({ ...params, archived: 'true' })}`, enabled, ['archived', params]);
export const useTaskDay = (params: { day?: string; branchId?: string; targetKind?: string; roleId?: string } = {}, enabled = true) =>
  useAccountListQuery<TaskDay>('tasks', `/tasks/day${qs(params)}`, enabled);
export const useTaskReviewQueue = (params: { branchId?: string } = {}, enabled = true) =>
  useAccountQuery<TaskReviewQueue>('tasks', `/tasks/review-queue${qs(params)}`, enabled, ['review-queue', params]);
export const useTaskOverdue = (params: { branchId?: string } = {}, enabled = true) =>
  useAccountQuery<TaskOverdue>('tasks', `/tasks/overdue${qs(params)}`, enabled, ['overdue', params]);
export const useTaskRoles = (enabled = true) => useAccountQuery<TaskRoleOption[]>('task-roles', '/tasks/roles', enabled);
export const useTaskTemplates = (archived = false, enabled = true) =>
  useAccountQuery<TaskTemplate[]>('task-templates', `/task-templates${archived ? '?archived=true' : ''}`, enabled, [archived]);
export const useTaskPoolItems = (archived = false, enabled = true) =>
  useAccountQuery<TaskPoolItem[]>('task-pool-items', `/task-pool-items${archived ? '?archived=true' : ''}`, enabled, [archived]);
export const useTaskGeneralReport = (params: { from?: string; to?: string; branchId?: string }, enabled = true) =>
  useAccountListQuery<TaskGeneralReport>('tasks', `/task-reports/general${qs(params)}`, enabled);
export const useTaskSingleReport = (params: { key: string; from?: string; to?: string }, enabled = true) =>
  useAccountListQuery<TaskSingleReport>('tasks', `/task-reports/single${qs(params)}`, enabled && !!params.key);
export const useMyLeaves = (enabled = true) => useAccountQuery<Leave[]>('leaves-mine', '/leaves/mine', enabled);
export const useLeaves = (status?: string, enabled = true) =>
  useAccountQuery<Leave[]>('leaves', `/leaves${qs({ status })}`, enabled, [status]);
export const useBranchStaff = (branchId: string | undefined, enabled = true) =>
  useAccountQuery<StaffPerson[]>('branch-staff', `/branches/${branchId}/staff`, !!branchId && enabled, [branchId]);

// ---- Vardiya talepleri (22. aşama API'si; web'de 23. aşama) ----
export const useMyShiftRequests = (enabled = true) => useAccountQuery<ShiftRequest[]>('shift-requests-mine', '/shift-requests/mine', enabled);
export const useShiftRequestOptions = (shiftId: string | undefined) =>
  useAccountQuery<ShiftRequestOptions>('shift-request-options', `/shift-requests/options${qs({ shiftId })}`, !!shiftId, [shiftId]);
export const useShiftRequestsToDecide = (state: 'OPEN' | 'DONE', enabled = true, branchId?: string) =>
  useAccountQuery<ShiftRequest[]>('shift-requests', `/shift-requests${qs({ state, branchId })}`, enabled, [state, branchId]);

/** Vardiya talebi kararı/yanıtı sonrası yenilenecek listeler. */
export const SHIFT_REQUEST_INVALIDATE = ['shift-requests-mine', 'shift-requests', 'shifts', 'attendance-me', 'notifications', 'notifications-count'];

// ---- Müsaitlik ve açık vardiyalar (25. aşama) ----
export const useMyAvailability = (enabled = true) => useAccountQuery<MyAvailability>('availability-mine', '/availability/mine', enabled);
/** Yönetici: şubedeki kişilerin günlük müsaitliği (`from`/`to` "YYYY-AA-GG", en fazla 31 gün). */
export const useBranchAvailability = (branchId: string | undefined, from: string, to: string, enabled = true) =>
  useAccountQuery<BranchAvailability>('availability', `/availability${qs({ branchId, from, to })}`, !!branchId && enabled, [branchId, from, to]);
export const useOpenShifts = (state: 'OPEN' | 'DONE', enabled = true, branchId?: string) =>
  useAccountQuery<OpenShift[]>('open-shifts', `/open-shifts${qs({ state, branchId })}`, enabled, [state, branchId]);
export const useAvailableOpenShifts = (enabled = true) => useAccountQuery<StaffOpenShift[]>('open-shifts-available', '/open-shifts/available', enabled);

/** Vardiya planının haftalık özeti; anahtar "shifts" ile başlar, vardiya değişince yenilenir. */
export const useShiftWeekSummary = (branchId: string | undefined, weekStart: string, enabled = true) =>
  useAccountQuery<ShiftWeekSummary>('shifts', `/shifts/week-summary${qs({ branchId, weekStart })}`, !!branchId && enabled, ['week-summary', branchId, weekStart]);

// ---- Vardiya şablonları (32. aşama) ----
export const useShiftTemplates = (branchId: string | undefined, enabled = true) =>
  useAccountQuery<ShiftTemplate[]>('shift-templates', `/shift-templates${qs({ branchId })}`, !!branchId && enabled, [branchId]);
/** Şablon uygulandıktan sonra yenilenecek listeler. */
export const SHIFT_TEMPLATE_INVALIDATE = ['shift-templates', 'shifts', 'open-shifts', 'attendance-me', 'notifications', 'notifications-count'];

// Gün sonu kör sayım (33. aşama).
export const useMyCounts = (enabled = true) => useAccountQuery<MyCounts>('counts-mine', '/counts/my', enabled);
export const useCountTemplates = (enabled = true) => useAccountQuery<CountTemplate[]>('count-templates', '/counts/templates', enabled);
export const useCountReport = (params: { from?: string; to?: string; branchId?: string; flagged?: string; includeVoided?: string }, enabled = true) =>
  useAccountQuery<CountReport>('counts', `/counts${qs(params)}`, enabled, [params]);

export const useBonusPlans = (enabled = true) => useAccountQuery<BonusPlan[]>('bonus-plans', '/bonus/plans', enabled);
/** Planlar duruma göre: active (yürüyen), past (aralığı bitmiş), deleted (kaldırılmış). 38. aşama. */
export const useBonusPlanList = (state: 'active' | 'past' | 'deleted', enabled = true) => useAccountQuery<BonusPlan[]>('bonus-plans', `/bonus/plans?state=${state}`, enabled, [state]);
export const useBonusResults = (planId: string, day: string | undefined, enabled = true) =>
  useAccountQuery<BonusResults>('bonus-results', `/bonus/plans/${planId}/results${qs({ day })}`, enabled && !!planId, [planId, day ?? '']);
export const useBonusAdjustments = (planId: string, day: string | undefined, enabled = true) =>
  useAccountQuery<BonusAdjustment[]>('bonus-adjustments', `/bonus/plans/${planId}/points${qs({ day })}`, enabled && !!planId, [planId, day ?? '']);
export const useMyBonus = (enabled = true) => useAccountQuery<MyBonus>('bonus-mine', '/bonus/my', enabled);

// ---- Fişler, şüpheli işlemler, indirim raporu (37. aşama). Yollar `lib/receipts.ts` içinde kurulur. ----
export const useSalesList = (path: string, enabled = true) => useAccountListQuery<SalesList>('sales-list', path, enabled);
export const useSaleDetail = (saleId: string, enabled = true) => useAccountQuery<SaleDetail>('sale-detail', `/sales/${saleId}`, enabled && !!saleId, [saleId]);
export const useSaleAlerts = (path: string, enabled = true) => useAccountListQuery<SaleAlertList>('sale-alerts', path, enabled);
export const useSaleAlertSummary = (path: string, enabled = true) => useAccountListQuery<SaleAlertSummary>('sale-alert-summary', path, enabled);
export const useDiscountReport = (path: string, enabled = true) => useAccountListQuery<DiscountReport>('sale-discounts', path, enabled);
export const useSaleAlertSettings = (enabled = true) => useAccountQuery<SaleAlertSettings>('sale-alert-settings', '/sales-alerts/settings', enabled);
/** İnceleme kaydedilince ya da geri alınınca yenilenecek listeler. */
export const SALE_REVIEW_INVALIDATE = ['sales-list', 'sale-detail', 'sale-alerts', 'sale-alert-summary', 'sale-oddities'];
/** Şube kuralı değişince hangi fişin şüpheli sayıldığı da değişir. */
export const SALE_RULES_INVALIDATE = [...SALE_REVIEW_INVALIDATE, 'sale-alert-settings', 'sale-alert-recipients', 'sale-discounts'];
// Belge ve sözleşme onayı (45. aşama).
export const ACK_INVALIDATE = ['ack-documents', 'ack-document', 'ack-records', 'ack-options'];
export const MY_ACK_INVALIDATE = ['ack-mine', 'ack-mine-detail', 'notifications', 'notifications-count'];
export const useAckDocuments = (params: { status?: string; type?: string; q?: string } = {}, enabled = true) =>
  useAccountQuery<AckDocumentList>('ack-documents', `/ack-documents${qs(params)}`, enabled, [params]);
export const useAckDocument = (id: string | undefined, enabled = true) =>
  useAccountQuery<AckDocumentDetail>('ack-document', `/ack-documents/${id}`, enabled && !!id, [id ?? '']);
export const useAckOptions = (enabled = true) => useAccountQuery<AckOptions>('ack-options', '/ack-documents/options', enabled);
export const useAckRecords = (id: string | undefined, params: { businessId?: string; branchId?: string; roleId?: string; status?: string; q?: string }, enabled = true) =>
  useAccountQuery<AckRecords>('ack-records', `/ack-documents/${id}/records${qs(params)}`, enabled && !!id, [id ?? '', params]);
export const useAckPersonRecord = (id: string | undefined, membershipId: string | undefined) =>
  useAccountQuery<AckPersonRecord>('ack-person-record', `/ack-documents/${id}/records/${membershipId}`, !!id && !!membershipId, [id ?? '', membershipId ?? '']);
export const useMyAckDocuments = (enabled = true) => useAccountQuery<MyAckDocuments>('ack-mine', '/ack-documents/my', enabled);
export const useMyAckDocument = (id: string | undefined) =>
  useAccountQuery<MyAckDocumentDetail>('ack-mine-detail', `/ack-documents/my/${id}`, !!id, [id ?? '']);

/** Açık vardiya başvurusu/seçimi sonrası yenilenecek listeler. */
export const OPEN_SHIFT_INVALIDATE = ['open-shifts', 'open-shifts-available', 'shifts', 'attendance-me', 'notifications', 'notifications-count'];

export interface ShiftCheckInput {
  branchId: string;
  membershipId: string;
  startsAt: string;
  endsAt: string;
  exceptShiftId?: string;
  /** Seçilirse istasyon dışı uyarısı da önceden görünür. */
  stationId?: string;
}

/**
 * Vardiya yazılmadan önce çakışma ve uyarı önizlemesi (36. aşama). Bir şey
 * kaydetmez. Yanıt gelmezse (eski sunucu, bağlantı) form eskisi gibi çalışır:
 * sunucu kaydederken yine denetler.
 */
export function useShiftCheck(input: ShiftCheckInput | null) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: ['shift-check', accountId, input],
    queryFn: () => api.post<ShiftCheck>('/shifts/check', input),
    enabled: !!accountId && !!input,
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
}

/** Değişiklik yapan istek; başarılı olunca verilen listeler yenilenir. */
/** Kayıttan sonra liste bu kadar beklenir: düğme eski satırla açılmasın, yavaş ya da kopan bağlantı da pencereyi kilitlemesin. */
const REFRESH_WAIT_MS = 1_000;

/** Formu içinde tutan pencere, form kaydederken kapanmasın diye haber alır. */
export function useReportBusy(busy: boolean, report: (busy: boolean) => void) {
  const send = useRef(report);
  send.current = report;
  useEffect(() => {
    send.current(busy);
    return () => send.current(false);
  }, [busy]);
}

export function useAccountMutation<TVars, TRes = unknown>(fn: (api: ReturnType<typeof useSession>['api'], vars: TVars) => Promise<TRes>, invalidate: string[]) {
  const session = useSession().api;
  const api = useMemo(() => withWriteTimeout(session), [session]);
  const qc = useQueryClient();
  return useMutation({
    // Bağlantı yokken bekletilen kayıt, bağlantı dönünce kişiden habersiz yazılmasın: hemen hata görünür.
    networkMode: 'always',
    mutationFn: (vars: TVars) => {
      assertOnline();
      return fn(api, vars);
    },
    onSuccess: () => {
      const refreshed = Promise.all(invalidate.map((k) => qc.invalidateQueries({ queryKey: [k] })));
      return Promise.race([refreshed, new Promise((done) => setTimeout(done, REFRESH_WAIT_MS))]);
    },
    onError: (err) => {
      // Kayıt yazılmış olabilir: kişi "listeyi kontrol edin" uyarısından sonra eski listeye bakmasın.
      const written = (mayHaveSaved(err) && !neverSent(err)) || (err instanceof ApiError && err.code === 'REQUEST_ID_REUSED');
      if (written) for (const k of invalidate) void qc.invalidateQueries({ queryKey: [k] });
    },
  });
}

/**
 * Çift dokunuşta tek istek: `isPending` düğmeyi ancak ekran yenilenince kapatır, ikinci dokunuş
 * o arada ikinci kaydı açabilir. Dönen işlev istek bitene kadar yeni istek göndermez.
 */
export function useOnce<TVars, TRes>(mutation: { mutateAsync(vars: TVars): Promise<TRes> }) {
  const busy = useRef(false);
  return (vars: TVars, onSuccess?: (result: TRes) => void) => {
    if (busy.current) return;
    busy.current = true;
    // Hata mutasyonun `error` alanında görünür.
    mutation.mutateAsync(vars).then(onSuccess, () => undefined).finally(() => { busy.current = false; });
  };
}

/** Kimlik → ad sözlükleri: üye ve davet listelerinde birimleri adla göstermek için. */
/** Kişinin sorumlusu olduğu bölgeler, şubelerinin yanında: "Ege bölgesi". */
export const regionLabels = (regions: string[] | undefined) => (regions ?? []).map((ad) => (/bölge|region/i.test(ad) ? ad : t('{ad} bölgesi', { ad })));

export function unitLabel(unit: { businessId?: string | null; branchId?: string | null }, businesses: Business[] = [], branches: Branch[] = []) {
  if (unit.branchId) {
    const br = branches.find((b) => b.id === unit.branchId);
    if (!br) return t('Şube');
    const biz = businesses.find((b) => b.id === br.businessId);
    return biz ? `${biz.name} › ${br.name}` : br.name;
  }
  if (unit.businessId) {
    const biz = businesses.find((b) => b.id === unit.businessId);
    return biz ? t('{name} (bütün şubeler)', { name: biz.name }) : t('İşletme');
  }
  return '';
}
