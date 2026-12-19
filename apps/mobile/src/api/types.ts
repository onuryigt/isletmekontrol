// apps/web/src/api/types.ts dosyasından alındı; API değişince ikisi birlikte güncellenmeli.
export type Scope = 'ACCOUNT' | 'BUSINESS' | 'BRANCH' | 'OWN';
export type AccountStatus = 'TRIAL' | 'ACTIVE' | 'READ_ONLY' | 'SUSPENDED';
export type MembershipStatus = 'ACTIVE' | 'DISABLED';

export interface User {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  /** Telefon SMS koduyla doğrulandı mı (19. aşama; eski sunucuda gelmez). */
  phoneVerified?: boolean;
  emailVerified?: boolean;
  /** Profil fotoğrafının yüklenme zamanı (53. aşama); yoksa null, eski sunucuda gelmez. */
  avatarUpdatedAt?: string | null;
}

/** `GET /auth/phone/config`: SMS ile telefon doğrulaması açık mı. */
export interface PhoneConfig {
  /** Açıksa telefon değişikliği (ve web'de kayıt, yeni hesap) SMS kodu ister. */
  required: boolean;
  codeLength: number;
  ttlMinutes: number;
  resendSeconds: number;
  /** Gerçek SMS mi gidiyor (değilse kod sunucu günlüğüne yazılıyor: test kurulumu). */
  smsDelivered?: boolean;
}

/** `POST /me/phone/code` yanıtı. */
export interface PhoneCodeSent {
  sent: boolean;
  expiresAt: string;
  retryAfterSec: number;
  smsDelivered?: boolean;
}

/** Hesap neden salt okunur ya da askıda. */
export type StatusReason = 'TRIAL_ENDED' | 'TRIAL_NOT_AVAILABLE' | 'SUBSCRIPTION_ENDED' | 'MANUAL' | 'CLOSING';

export interface AccountSummary {
  id: string;
  name: string;
  status: AccountStatus;
  statusReason?: StatusReason | null;
  trialEndsAt: string | null;
  role: { id: string; name: string; isOwner: boolean };
}

export interface LoginResponse {
  accessToken: string;
  user: User;
  accounts: AccountSummary[];
}

export interface SignupResponse {
  accessToken: string;
  user: User;
  account: CreatedAccount;
  business: { id: string; name: string };
  branch: { id: string; name: string };
}

/** Yeni açılan hesap. Telefon/vergi numarası daha önce deneme kullandıysa deneme verilmez. */
export interface CreatedAccount {
  id: string;
  name: string;
  status: AccountStatus;
  statusReason?: StatusReason | null;
  trialEndsAt: string | null;
  trialAvailable?: boolean;
}

export interface MyAccess {
  account: {
    id: string;
    name: string;
    status: AccountStatus;
    statusReason?: StatusReason | null;
    trialEndsAt: string | null;
    accessEndsAt?: string | null;
  };
  role: { id: string; name: string; isOwner: boolean };
  membershipId: string;
  permissions: Partial<Record<string, Scope>>;
  /** Hesapta açık/kapalı modüller (ör. SALES). Kapalı modülün izinleri `permissions` içinde gelmez. */
  modules?: Partial<Record<string, boolean>>;
  units: { businessIds: string[]; branchIds: string[] };
}

export interface Business {
  id: string;
  name: string;
  legalName: string | null;
  taxNumber: string | null;
  taxOffice: string | null;
  sector: string | null;
  timezone: string;
  currency: string;
  createdAt: string;
}

export interface Branch {
  id: string;
  businessId: string;
  name: string;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  geofenceRadiusM: number | null;
  timezone: string | null;
  archivedAt?: string | null;
  createdAt: string;
}

export interface Unit {
  businessId?: string | null;
  branchId?: string | null;
}

export interface Member {
  id: string;
  status: MembershipStatus;
  user: User;
  role: { id: string; name: string; isOwner: boolean };
  units: Unit[];
}

export interface Invitation {
  id: string;
  email: string;
  roleId: string;
  units: Unit[];
  expiresAt: string;
  createdAt: string;
}

export interface CreatedInvitation {
  id: string;
  email: string;
  expiresAt: string;
  token: string;
}

export interface InvitationPreview {
  accountName: string;
  email: string;
  roleName: string;
  expiresAt: string;
  hasUser: boolean;
}

export interface PermissionDef {
  key: string;
  label: string;
  group: string;
  scopes: Scope[];
}

export interface Role {
  id: string;
  name: string;
  description: string | null;
  isOwner: boolean;
  templateKey: string | null;
  permissions: { permission: string; scope: Scope }[];
  _count?: { memberships: number };
}

// ---- Personel işlevleri ----

export interface Shift {
  id: string;
  branchId: string;
  branchName: string;
  membershipId: string;
  personName: string;
  startsAt: string;
  endsAt: string;
  note: string | null;
  /** Yalnız vardiya planlayan yöneticiye: kişinin bildirdiği müsaitliğe uyuyor mu (25. aşama). */
  availability?: AvailabilityCheck;
  /** 42. aşama: kişinin vardiyayı gördüğünü onayladığı an (saat değişince sıfırlanır). */
  confirmedAt?: string | null;
}

// ---- Müsaitlik ve açık vardiyalar (25. aşama) ----

export type AvailabilityKind = 'AVAILABLE' | 'UNAVAILABLE';
export type AvailabilityStatus = 'NONE' | 'OK' | 'OUTSIDE' | 'UNAVAILABLE';

export interface AvailabilityCheck {
  status: AvailabilityStatus;
  message: string | null;
}

/** Haftalık (weekday dolu) ya da tek seferlik (date dolu) müsaitlik kaydı. */
export interface AvailabilitySlot {
  id: string;
  /** 1 = Pazartesi … 7 = Pazar */
  weekday: number | null;
  /** "YYYY-MM-DD" */
  date: string | null;
  /** "09:00" */
  start: string;
  /** "17:00"; günün sonu "24:00" */
  end: string;
  kind: AvailabilityKind;
  note: string | null;
}

export interface MyAvailability {
  weekly: AvailabilitySlot[];
  dates: AvailabilitySlot[];
}

export type OpenShiftStatus = 'OPEN' | 'FILLED' | 'CANCELLED';
export type OpenShiftState = OpenShiftStatus | 'PAST';
export type OpenShiftApplicationStatus = 'APPLIED' | 'SELECTED' | 'NOT_SELECTED' | 'WITHDRAWN';

/** Personelin gördüğü açık vardiya. */
export interface AvailableOpenShift {
  id: string;
  branchId: string;
  branchName: string;
  businessName: string;
  startsAt: string;
  endsAt: string;
  note: string | null;
  status: OpenShiftStatus;
  state: OpenShiftState;
  filledByMe: boolean;
  myApplication: { id: string; status: OpenShiftApplicationStatus; note: string | null; createdAt: string; decidedAt: string | null } | null;
  canApply: boolean;
  /** Varsa başvurulamaz (aynı saatte vardiya, onaylı izin). */
  conflict: string | null;
  availability: AvailabilityCheck;
}

export interface OpenShiftApplication {
  id: string;
  membershipId: string;
  fullName: string;
  status: OpenShiftApplicationStatus;
  note: string | null;
  createdAt: string;
  decidedAt?: string | null;
  /** Varsa bu kişi seçilemez. */
  conflict: string | null;
  availability: AvailabilityCheck | null;
}

/** Yöneticinin gördüğü açık vardiya. */
export interface ManagedOpenShift {
  id: string;
  branchId: string;
  branchName: string;
  businessName?: string;
  startsAt: string;
  endsAt: string;
  note: string | null;
  status: OpenShiftStatus;
  state: OpenShiftState;
  filledName: string | null;
  applicantCount: number;
  applications: OpenShiftApplication[];
}

export type ShiftRequestType = 'CHANGE' | 'SWAP' | 'HANDOVER';
export type ShiftRequestStatus = 'PENDING_PEER' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'DECLINED' | 'CANCELLED' | 'EXPIRED';

export interface ShiftRef {
  id: string;
  branchId?: string;
  startsAt: string;
  endsAt: string;
}

/** Vardiya değişikliği / takas / devir talebi (22. aşama). */
export interface ShiftRequest {
  id: string;
  type: ShiftRequestType;
  status: ShiftRequestStatus;
  branchId: string;
  branchName: string;
  requesterId: string;
  requesterName: string;
  targetMembershipId: string | null;
  targetName: string | null;
  shift: ShiftRef;
  targetShift: ShiftRef | null;
  requestedStartsAt: string | null;
  requestedEndsAt: string | null;
  note: string | null;
  peerRespondedAt: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  createdAt: string;
  /** Şubeler arası takas/devir (24. aşama): iş arkadaşının şubesi; iki şube ayrı onaylar. */
  crossBranch?: boolean;
  targetBranchId?: string | null;
  targetBranchName?: string | null;
  sourceApprovedAt?: string | null;
  targetApprovedAt?: string | null;
  /** Onayı beklenen şubeler (yalnız yönetici onayı aşamasında). */
  awaitingBranches?: { id: string; name: string }[];
  /** Açık talep bu anda kendiliğinden kapanır (24. aşama). */
  expiresAt?: string | null;
  expiresReason?: 'SHIFT_STARTED' | 'PEER_TIMEOUT' | 'MANAGER_TIMEOUT' | null;
  /** Kapanmış talep: nedeni. */
  expiredReason?: string | null;
  expiredReasonText?: string | null;
  /** /shift-requests/mine: kişinin açtığı (OUT) ya da ona gelen (IN). */
  direction?: 'OUT' | 'IN';
  canCancel?: boolean;
  canRespond?: boolean;
  /** Yönetici listesi: karar verebilir mi, onaylansa uygulanamayacaksa neden. */
  canDecide?: boolean;
  problem?: string | null;
}

export interface ShiftRequestOptions {
  /** Talep açılan vardiyanın şubesi. */
  branchId?: string;
  branchName?: string;
  /** `otherBranch`: aynı işletmenin başka şubesinde çalışıyor; takas/devir iki şubenin onayını ister. */
  colleagues: { membershipId: string; fullName: string; branchId?: string; branchName?: string; otherBranch?: boolean }[];
  shifts: { id: string; membershipId: string; personName: string; startsAt: string; endsAt: string; branchId?: string; branchName?: string; otherBranch?: boolean }[];
}

export interface AttendanceRecord {
  id: string;
  branchId: string;
  branchName: string;
  membershipId: string;
  personName: string;
  clockInAt: string;
  clockOutAt: string | null;
  clockInDistanceM: number | null;
  clockOutDistanceM: number | null;
  source: 'SELF' | 'MANAGER';
  /** Uygulamadan mı, kiosk QR'ından mı yapıldı. */
  clockInMethod?: 'APP' | 'QR';
  clockOutMethod?: 'APP' | 'QR' | null;
  note: string | null;
  edited: boolean;
  /** 29. aşama: mola ve net süre. Eski sunucu göndermezse yoktur. */
  grossMinutes?: number;
  breakMinutes?: number;
  unpaidBreakMinutes?: number;
  netMinutes?: number;
  breaks?: AttendanceBreak[];
  openBreak?: AttendanceBreak | null;
  longBreaks?: number;
}

/** Mola (29. aşama). */
export interface AttendanceBreak {
  id: string;
  breakTypeId: string | null;
  typeName: string | null;
  paid: boolean;
  startedAt: string;
  endedAt: string | null;
  minutes: number;
  limitMinutes: number;
  long: boolean;
}

/** İşletmenin mola türü. */
export interface BreakType {
  id: string;
  businessId: string;
  name: string;
  paid: boolean;
  limitMinutes: number;
}

export interface QrScanResult {
  action: 'in' | 'out';
  record: AttendanceRecord;
}

export interface WorkBranch {
  timezone?: string;
  id: string;
  businessId?: string;
  name: string;
  businessName: string;
  requiresLocation: boolean;
  radiusM: number | null;
}

export interface AttendanceMe {
  suggestedBranchId?: string | null;
  open: AttendanceRecord | null;
  branches: WorkBranch[];
  recent: AttendanceRecord[];
  upcomingShifts: Shift[];
  breakTypes?: BreakType[];
}

export interface ChecklistItem {
  text: string;
  done: boolean;
  // ---- 43. aşama (eski sunucu yanıtlarında bulunmayabilir) ----
  /** Maddenin kalıcı kimliği; maddeye fotoğraf bununla bağlanır. */
  id?: string;
  /** İşaretlemek için maddeye fotoğraf eklenmiş olmalı. */
  photoRequired?: boolean;
  note?: string | null;
}

/** Yöneticinin tamamlanan göreve verdiği puan ve yorum (43. aşama). */
export interface TaskReview {
  rating: number;
  comment: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
}

export interface Task {
  id: string;
  branchId: string;
  branchName: string;
  assigneeId: string | null;
  assigneeName: string | null;
  title: string;
  description: string | null;
  checklist: ChecklistItem[];
  dueAt: string | null;
  status: 'OPEN' | 'DONE';
  completedAt: string | null;
  completedByName: string | null;
  createdAt: string;
  canManage: boolean;
  canComplete: boolean;
  /** Tamamlamak için en az bir fotoğraf gerekir. */
  photoRequired: boolean;
  photos: TaskPhoto[];
  /** Tekrarlı bir kuraldan açıldıysa kuralın kimliği, günü ve okunur hâli. */
  recurrenceId: string | null;
  occurrenceDate: string | null;
  recurrenceLabel: string | null;
  // ---- 43. aşama (eski sunucu yanıtlarında bulunmayabilir) ----
  targetKind?: 'TEAM' | 'PERSON' | 'ROLE';
  roleNames?: string[];
  /** Tamamlarken açıklama yazmak zorunlu. */
  noteRequired?: boolean;
  urgent?: boolean;
  completionNote?: string | null;
  completedByMe?: boolean;
  review?: TaskReview | null;
  reviewPending?: boolean;
}

export interface TaskPhoto {
  id: string;
  createdAt: string;
  uploadedByName: string | null;
  /** Fotoğrafı bu kişi yükledi (açık görevde kaldırabilir). */
  mine: boolean;
  /** Bir kontrol listesi maddesine bağlıysa maddenin kimliği (43. aşama). */
  itemId?: string | null;
}

export type LeaveType = 'ANNUAL' | 'SICK' | 'EXCUSE' | 'UNPAID' | 'OTHER';
export type LeaveStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export interface Leave {
  id: string;
  membershipId: string;
  personName: string;
  type: LeaveType;
  startDate: string;
  endDate: string;
  days: number;
  note: string | null;
  status: LeaveStatus;
  decidedAt: string | null;
  decisionNote: string | null;
  createdAt: string;
  /** Yalnızca onaylayan listesinde. */
  shiftConflicts?: number;
  canDecide?: boolean;
}

export interface StaffPerson {
  membershipId: string;
  fullName: string;
  roleName: string;
}

// ---- Abonelik ----

export type BillingPeriod = 'MONTHLY' | 'YEARLY';

export interface Quote {
  branches: number;
  period: BillingPeriod;
  perBranchMonthlyKurus: number;
  monthlyNetKurus: number;
  netKurus: number;
  taxKurus: number;
  totalKurus: number;
  savingKurus: number;
  vatPercent: number;
  currency: 'TRY';
}

export interface Plans {
  currency: 'TRY';
  vatPercent: number;
  trialDays: number;
  trialBranchLimit: number;
  graceDays: number;
  yearlyFreeMonths: number;
  maxBranches: number;
  tiers: { fromBranch: number; toBranch: number | null; monthlyPerBranchKurus: number }[];
}

export interface BillingProfile {
  partyType: 'INDIVIDUAL' | 'CORPORATE';
  name: string;
  taxId: string;
  taxOffice: string | null;
  address: string;
  district: string | null;
  city: string;
  postalCode: string | null;
  email: string;
  phone: string | null;
}

export interface Payment {
  id: string;
  kind: 'NEW' | 'RENEWAL' | 'UPGRADE';
  status: 'PENDING' | 'SUCCEEDED' | 'FAILED';
  period: BillingPeriod;
  branchCount: number;
  netKurus: number;
  taxKurus: number;
  totalKurus: number;
  currency: string;
  periodStart: string;
  periodEnd: string;
  failureReason: string | null;
  createdAt: string;
}

export interface BillingOverview {
  account: {
    id: string;
    name: string;
    status: AccountStatus;
    reason: StatusReason | null;
    storedStatus: AccountStatus;
    trialEndsAt: string | null;
    accessEndsAt: string | null;
  };
  trialDaysLeft: number | null;
  subscription: null | {
    status: 'ACTIVE' | 'PAST_DUE' | 'CANCELED';
    period: BillingPeriod;
    branchLimit: number;
    nextBranchLimit: number | null;
    nextPeriod: BillingPeriod | null;
    currentPeriodStart: string;
    currentPeriodEnd: string;
    cancelAtPeriodEnd: boolean;
    paymentMethodLabel: string | null;
  };
  renewal: Quote | null;
  branches: { active: number; limit: number | null };
  profile: BillingProfile | null;
  payments: Payment[];
  provider: { key: string; enabled: boolean; testMode: boolean };
}

// ---- Bildirimler ----

export type NotificationEntity = 'LEAVE' | 'TASK' | 'SHIFT' | 'MEMBER' | 'ACCOUNT' | 'BRANCH';

export interface NotificationItem {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  link: string | null;
  entityType: NotificationEntity | string | null;
  entityId: string | null;
  read: boolean;
  createdAt: string;
}

export interface NotificationList {
  unread: number;
  items: NotificationItem[];
}

// ---- Raporlar ----

export interface ReportMeta {
  from: string;
  to: string;
  timeZone: string;
  branches: { id: string; name: string; businessName: string }[];
}

export interface AttendanceReport extends ReportMeta {
  rows: {
    membershipId: string;
    personName: string;
    daysWorked: number;
    records: number;
    workedMinutes: number;
    plannedMinutes: number;
    differenceMinutes: number;
    openRecords: number;
    editedRecords: number;
  }[];
  totals: { workedMinutes: number; plannedMinutes: number; records: number };
}

export interface PunctualityReport extends ReportMeta {
  graceMinutes: number;
  rows: {
    membershipId: string;
    personName: string;
    shifts: number;
    onTime: number;
    late: number;
    lateMinutes: number;
    absent: number;
    onLeave: number;
    earlyLeave: number;
    earlyLeaveMinutes: number;
    pending: number;
  }[];
  incidentsTotal: number;
}

export interface LeaveReport extends ReportMeta {
  types: string[];
  rows: {
    membershipId: string;
    personName: string;
    approvedDays: Record<string, number>;
    approvedTotal: number;
    pending: number;
    rejected: number;
  }[];
}

export interface TaskReportRow {
  key: string | null;
  name: string;
  created: number;
  done: number;
  doneOnTime: number;
  doneLate: number;
  open: number;
  overdue: number;
  completionRate: number;
}

export interface TaskReport extends ReportMeta {
  byAssignee: TaskReportRow[];
  byBranch: TaskReportRow[];
}

// ---- Gizlilik ve hesap kapatma ----

export interface ClosureStatus {
  requested: boolean;
  requestedAt: string | null;
  requestedBy: string | null;
  deletionScheduledFor: string | null;
  graceDays: number;
}

export interface AuditItem {
  id: string;
  action: string;
  label: string;
  entityType: string | null;
  entityId: string | null;
  meta: unknown;
  actor: { id: string; fullName: string; email: string | null } | null;
  ip: string | null;
  createdAt: string;
}

export interface AuditPage {
  items: AuditItem[];
  nextBefore: string | null;
}

export type NotificationCategoryCode = 'SALES' | 'SHIFTS' | 'TASKS' | 'LEAVES' | 'COUNTS' | 'PERSONNEL' | 'DOC_ACKS' | 'WEEKLY_SUMMARY' | 'ACCOUNT';

export interface NotificationCategoryPref {
  code: NotificationCategoryCode;
  label: string;
  description: string;
  locked: boolean;
  inApp: boolean;
  push: boolean;
  email: boolean;
}

export type QuietMode = 'DIGEST' | 'SKIP';

/** Kişinin sessiz saatleri; başlangıç bitişten büyükse aralık gece yarısını geçer. */
export interface QuietHours {
  enabled: boolean;
  start: string;
  end: string;
  timeZone: string;
  mode: QuietMode;
}

export interface NotificationPreferences {
  categories: NotificationCategoryPref[];
  devices: number;
  pushEnabled: boolean;
  emailEnabled: boolean;
  quietHours: QuietHours;
}

// ---- Yönetici ekranları (21. aşama) ----

/** `GET /me/branches?permission=…`: kişinin o izinle iş yapabildiği şubeler. */
export interface ManagedBranch {
  id: string;
  name: string;
  businessId: string;
  businessName: string;
}

/** Bir günün satış rakamları. Tutarlar kuruş. */
export interface DayFigures {
  net: number;
  gross: number;
  returns: number;
  receipts: number;
  avgBasket: number;
  cancelledCount: number;
}

export interface DaySales {
  day: DayFigures;
  previousDay: DayFigures;
  lastWeek: DayFigures;
  /** Bugün seçiliyse: önceki günlerin şu anki saate kadarki kısmı. */
  previousDaySameTime: DayFigures | null;
  lastWeekSameTime: DayFigures | null;
}

/** Bir günün personel maliyeti; ratio maliyetin net ciroya oranı (%). */
export interface DayLabor {
  cost: number;
  minutes: number;
  plannedCost: number;
  plannedMinutes: number;
  openRecords: number;
  ratio: number | null;
}

export interface UnitRef {
  id: string;
  name: string;
  businessId: string;
  businessName: string;
}

/** `GET /overview/daily` (web'deki genel bakış kartlarıyla aynı uç). */
export interface DailyOverview {
  day: string;
  previousDay: string;
  lastWeekDay: string;
  timeZone: string;
  isToday: boolean;
  asOf: string;
  sales: { lastSaleAt: string | null; total: DaySales; branches: (UnitRef & DaySales)[] } | null;
  labor: {
    total: { day: DayLabor; previousDay: DayLabor; lastWeek: DayLabor };
    branches: (UnitRef & { day: DayLabor; previousDay: DayLabor; lastWeek: DayLabor })[];
    missingRates: { membershipId: string; personName: string }[];
  } | null;
  target?: {
    target: number;
    net: number;
    achievement: number;
    branches: { branchId: string; target: number; net: number; achievement: number }[];
  } | null;
}

// Gün sonu kör sayım (33. aşama): personel beklenen değeri ve farkı hiç almaz.
export type CountItemKind = 'CASH' | 'ITEM';

export interface StaffCountItem {
  id: string;
  kind: CountItemKind;
  name: string;
  unit: string | null;
}

export interface MyCountBranch {
  id: string;
  name: string;
  businessId: string;
  businessName: string;
  today: string;
  dates: string[];
  templates: {
    id: string;
    name: string;
    items: StaffCountItem[];
    counts: { id: string; businessDate: string; submittedAt: string; countedByName: string; mine: boolean }[];
  }[];
}

export interface MyCounts {
  branches: MyCountBranch[];
}

// ---- Prim ve hedef (35. aşama) ----

export type BonusMetric = 'REVENUE' | 'QUANTITY' | 'RECEIPTS';

export interface BonusTier {
  min: number;
  max: number | null;
  /** Ciroda yüzde, adet ve fişte birim başına TL. */
  rate: number;
  fixed: number;
}

export interface BonusReward {
  points: number;
  label: string;
}

export interface MyBonusPeriod {
  periodStart: string;
  periodEnd: string;
  label: string;
  ended: boolean;
  salesUnavailable: 'SALES_MODULE_OFF' | null;
  value: number | null;
  tierIndex?: number;
  amount?: number;
  next?: { index: number; min: number; remaining: number } | null;
  status?: 'PAID' | 'UNPAID' | 'NONE';
  paidAmount?: number | null;
  paidAt?: string | null;
  salesPoints?: number | null;
  taskPoints?: number;
  manualPoints?: number;
  rewardsEarned?: (BonusReward & { given: boolean })[];
  nextReward?: (BonusReward & { remaining: number }) | null;
}

export interface MyBonusPlan {
  id: string;
  name: string;
  kind: 'TARGET' | 'POINTS';
  kindLabel: string;
  period: 'WEEKLY' | 'MONTHLY';
  periodLabel: string;
  metric: BonusMetric | null;
  metricLabel: string | null;
  attribution: 'SHIFT' | 'BRANCH';
  attributionLabel: string;
  businessName: string;
  branchName: string | null;
  productMatch: string[];
  tiers: BonusTier[];
  pointsPerTask: number;
  productPoints: { match: string[]; points: number }[];
  rewards: BonusReward[];
  current: MyBonusPeriod;
  history: MyBonusPeriod[];
}

export interface MyBonus {
  plans: MyBonusPlan[];
}

// ---- Belge ve sözleşme onayı (45. aşama) ----

export type AckPersonState = 'INFO' | 'CONFIRMED' | 'REJECTED' | 'OVERDUE' | 'PENDING';
export type AckResponseKind = 'QUESTION' | 'REJECTION';

export interface AckConfirmationRef {
  recordNo: string;
  versionNumber: number;
  confirmedAt: string;
  contentHash: string;
}

/** Kişiye sunulan belge (liste satırı). */
export interface MyAckDocument {
  id: string;
  title: string;
  type: { id: string; name: string } | null;
  archived: boolean;
  inAudience: boolean;
  requiresConfirmation: boolean;
  state: AckPersonState;
  stateLabel: string;
  dueDate: string | null;
  versionId: string;
  versionNumber: number;
  publishedAt: string;
  hasFile: boolean;
  updatedSinceConfirm: boolean;
  confirmation: AckConfirmationRef | null;
  canConfirm: boolean;
}

export interface MyAckDocuments {
  documents: MyAckDocument[];
  pendingCount: number;
  overdueCount: number;
}

export interface MyAckResponse {
  id: string;
  kind: AckResponseKind;
  note: string;
  versionNumber: number;
  createdAt: string;
  answer: string | null;
  answeredAt: string | null;
  answeredByName: string | null;
}

export interface MyAckDocumentDetail extends MyAckDocument {
  version: {
    id: string;
    number: number;
    title: string;
    body: string;
    changeNote: string | null;
    publishedAt: string;
    file: { name: string; mime: string; size: number } | null;
  };
  openedAt: string | null;
  history: AckConfirmationRef[];
  responses: MyAckResponse[];
  canRespond: boolean;
  canReject: boolean;
  statement: string;
  legalNote: string;
}

// ---- Duyurular (42. aşama) ----

/** Kişiye gönderilmiş bir duyuru. */
export interface MyAnnouncement {
  id: string;
  title: string;
  body: string;
  hasImage: boolean;
  sentAt: string | null;
  createdByName: string;
  read: boolean;
  readAt: string | null;
}

export interface MyAnnouncements {
  unread: number;
  items: MyAnnouncement[];
}

// ---- Telefonda yönetici ekranları (53. aşama) ----

export interface PickerBranch {
  id: string;
  name: string;
  businessId: string;
  businessName: string;
}

export type AttentionSeverity = 'critical' | 'warning' | 'info';

/** "Dikkat isteyenler" satırı: sunucu veriyi verir, cümleyi uygulama kurar. */
export interface AttentionItem {
  id: string;
  kind: string;
  severity: AttentionSeverity;
  branchId: string | null;
  branchName: string | null;
  at: string;
  link: string;
  data: Record<string, string | number | null>;
}

export interface ApprovalTabSummary {
  key: ApprovalTab;
  label: string;
  available: boolean;
  count: number;
  bulkable: boolean;
}

/** `GET /overview/mobile/home`: yöneticinin "Durum" özeti. Her bölüm kendi izniyle; izin yoksa null. */
export interface MobileHome {
  asOf: string;
  day: string;
  timeZone: string;
  branchId: string | null;
  branches: PickerBranch[];
  sales: null | {
    net: number;
    receipts: number;
    avgBasket: number;
    previousDaySameTime: number | null;
    lastWeekSameTime: number | null;
    lastSaleAt: string | null;
    target: { target: number; achievement: number; expectedNow: number | null } | null;
  };
  presence: null | {
    inside: number;
    onBreak: number;
    late: number | null;
    notArrived: number | null;
    absent: number | null;
    planned: number | null;
  };
  attention: { items: AttentionItem[]; total: number };
  approvals: { total: number; tabs: ApprovalTabSummary[] };
  tasks: { total: number; done: number; open: number; overdue: number } | null;
}

export type LiveState = 'PLANNED' | 'UPCOMING' | 'NOT_ARRIVED' | 'WORKING' | 'ON_BREAK' | 'DONE' | 'ABSENT' | 'ON_LEAVE';

export interface LiveStatusRow {
  key: string;
  membershipId: string;
  personName: string;
  roleName: string;
  branchId: string;
  branchName: string;
  state: LiveState;
  shiftId: string | null;
  startsAt: string | null;
  endsAt: string | null;
  firstClockIn: string | null;
  lastClockOut: string | null;
  lateMinutes: number;
  unplanned: boolean;
  /** Yalnızca kişiyi personel listesinde görebilen yöneticiye. */
  phone: string | null;
  avatarUpdatedAt: string | null;
}

/** `GET /overview/mobile/status`: canlı personel durumu. */
export interface LiveStatus {
  asOf: string;
  day: string;
  timeZone: string;
  branchId: string | null;
  branches: PickerBranch[];
  statusKnown: boolean;
  visible: boolean;
  rows: LiveStatusRow[];
}

export type ApprovalTab = 'leaves' | 'shift-requests' | 'open-shifts' | 'overtime' | 'corrections' | 'operational';

export interface ApprovalItem {
  id: string;
  tab: ApprovalTab;
  kind: string;
  kindLabel: string;
  membershipId: string | null;
  personName: string;
  branchName: string;
  detail: string;
  startsAt: string | null;
  endsAt: string | null;
  date: string | null;
  endDate: string | null;
  minutes: number | null;
  note: string | null;
  warning: string | null;
  createdAt: string;
  expiresAt: string | null;
  canDecide: boolean;
  bulkable: boolean;
  link: string;
  openShiftId: string | null;
}

export interface ApprovalSummary {
  total: number;
  tabs: ApprovalTabSummary[];
}

export interface BulkApprovalResult {
  tab: ApprovalTab;
  decision: 'APPROVED' | 'REJECTED';
  done: number;
  failed: number;
  results: { id: string; ok: boolean; message: string | null }[];
}

export interface PersonSummary {
  id: string;
  status: 'ACTIVE' | 'DISABLED';
  state: string;
  self: boolean;
  user: { id: string; fullName: string; email: string; phone: string | null; avatarUpdatedAt?: string | null };
  role: { id: string; name: string; isOwner: boolean };
  allBranches: boolean;
  branches: { id: string; name: string; businessName: string }[];
  hiredOn: string | null;
}

export interface PeopleList {
  counts: Record<string, number>;
  people: PersonSummary[];
}

export interface PersonCard {
  person: PersonSummary & { leftOn: string | null };
}

export interface PersonOverview {
  timeZone: string;
  today: string;
  week: {
    from: string;
    to: string;
    days: { date: string; shifts: { id: string; startsAt: string; endsAt: string; branchName: string }[]; plannedMinutes: number | null; workedMinutes: number | null; breakMinutes: number | null; open: boolean }[];
    plannedMinutes: number | null;
    workedMinutes: number | null;
    breakMinutes: number | null;
  };
  tasks: { open: number; overdue: number } | null;
  leaves: { pending: number; upcoming: { id: string; type: LeaveType; startDate: string; endDate: string }[] } | null;
}

export interface AttendanceRecordRow {
  id: string;
  branchId: string;
  branchName: string;
  membershipId: string;
  personName: string;
  clockInAt: string;
  clockOutAt: string | null;
  note: string | null;
  edited: boolean;
  netMinutes?: number;
}

export interface ShiftIssue {
  kind: string;
  severity: 'BLOCK' | 'WARN' | string;
  message: string;
}

export interface ShiftCheckResult {
  ok: boolean;
  blocked: boolean;
  needsConfirmation: boolean;
  issues: ShiftIssue[];
  weekMinutes?: number;
}

export interface TaskRole {
  id: string;
  name: string;
}

export interface ReviewQueue {
  summary: { pending: number; late: number; reviewed7: number; averageRating30: number | null; lateAfterHours: number };
  tasks: (Task & { waitingHours?: number | null })[];
}

/** `GET /me/weekly-summary`: kişinin haftalık özeti. İzni olmayan bölüm null. */
export interface WeeklySummary {
  weekStart: string;
  weekEnd: string;
  timeZone: string;
  complete: boolean;
  currentWeek: string;
  weeks: string[];
  shifts: { count: number; plannedMinutes: number } | null;
  attendance: null | {
    workedMinutes: number;
    daysWorked: number;
    records: number;
    missingClockOut: number;
    lateCount: number;
    lateMinutes: number;
    earlyLeaveCount: number;
    absentCount: number;
    onLeaveCount: number;
    onTimeCount: number;
    breakMinutes: number;
    breakCount: number;
    longBreaks: number;
  };
  previous: { workedMinutes: number; lateCount: number } | null;
  tasks: null | { assigned: number; completed: number; onTime: number; overdueOpen: number; completionRate: number | null; completedByMe: number; averageRating: number | null; ratedCount: number };
  days: { date: string; plannedMinutes: number | null; workedMinutes: number | null; late: boolean; absent: boolean; onLeave: boolean }[];
  bonus: { plans: { id: string; name: string; kindLabel: string; periodLabel: string; label: string; amount: number | null; points: number | null }[] } | null;
  hasActivity: boolean;
}
