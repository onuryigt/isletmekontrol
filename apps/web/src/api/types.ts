export type Scope = 'ACCOUNT' | 'BUSINESS' | 'BRANCH' | 'OWN';
export type AccountStatus = 'TRIAL' | 'ACTIVE' | 'READ_ONLY' | 'SUSPENDED';
export type MembershipStatus = 'ACTIVE' | 'DISABLED';

export interface User {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  /** E-posta doğrulandı mı. Eski yanıtlarda olmayabilir: yoksa doğrulanmış sayılır. */
  emailVerified?: boolean;
  emailVerifiedAt?: string | null;
  /** Telefon SMS koduyla doğrulandı mı. Eski yanıtlarda yok. */
  phoneVerified?: boolean;
  /** Profil fotoğrafının yüklenme zamanı (53. aşama); yoksa null. Fotoğraf `GET /me/avatar`. */
  avatarUpdatedAt?: string | null;
}

/** SMS ile telefon doğrulaması ayarı (`GET /auth/phone/config`). */
export interface PhoneConfig {
  /** Doğrulama açık mı: açıksa kayıt, yeni hesap ve telefon değişikliği kod ister. */
  required: boolean;
  codeLength: number;
  ttlMinutes: number;
  resendSeconds: number;
  /** Gerçek SMS mi gidiyor (değilse kod sunucu günlüğüne yazılıyor: test sunucusu). */
  smsDelivered?: boolean;
}

export interface PhoneCodeSent {
  sent: boolean;
  expiresAt: string;
  retryAfterSec: number;
  smsDelivered?: boolean;
}

/** Kayıttaki e-posta doğrulamasının durumu. */
export interface EmailVerificationStatus {
  email: string;
  verified: boolean;
  verifiedAt: string | null;
  /** Geçerli bir kod varsa son geçerlilik zamanı ve kalan deneme hakkı. */
  pending: { expiresAt: string; attemptsLeft: number } | null;
  /** Yeni kod istemek için beklenecek saniye. */
  retryAfterSec?: number;
  /** E-posta gerçekten gönderiliyor mu (değilse sunucu günlüğüne yazılıyor). */
  emailed?: boolean;
}

export type OnboardingStepKey = 'EMAIL' | 'BUSINESS' | 'TEAM';
export type OnboardingSavedStep = Exclude<OnboardingStepKey, 'EMAIL'>;

/** İlk kurulum sihirbazının durumu ve adımlara önceden doldurulan bilgiler. */
export interface OnboardingState {
  steps: { key: OnboardingStepKey; title: string; status: 'DONE' | 'SKIPPED' | 'TODO' }[];
  nextStep: OnboardingSavedStep | null;
  doneCount: number;
  total: number;
  finished: boolean;
  complete: boolean;
  autoOpen: boolean;
  dismissed: boolean;
  email: string;
  emailVerified: boolean;
  business: { id: string; name: string; sector: string | null; legalName: string | null; taxNumber: string | null; taxOffice: string | null; timezone: string; currency: string; /** Eski sunucu göndermez. */ country?: string; companyType?: string | null; address?: string | null; city?: string | null; district?: string | null; phone?: string | null; contactEmail?: string | null } | null;
  /** İşletmenin ilk şubesi; davetler buna bağlanır. */
  branch: { id: string; name: string } | null;
  team: { invitations: number; members: number };
  /** İlk çıktı ve ilk satış, gerçek kayıttan (eski sunucu göndermez). */
  activation?: { printers: { total: number; untested: number }; /** Masalı satış açık mı, kaç masa var (eski sunucu göndermez). */ tables?: { needed: boolean; total: number }; firstSale: { at: string; isNew: boolean } | null };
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
  /** u-merkez G10: ikinci adım tamamlanınca "bu cihazı hatırla" jetonu. */
  deviceToken?: string | null;
  backupCodeUsed?: boolean;
}

/** u-merkez G10: iki adımlı doğrulama açıksa parola sonrası dönen ikinci adım. */
export interface LoginChallenge {
  twoFactorRequired: true;
  challenge: string;
  expiresInSeconds: number;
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

/** Hesabın işletme türü: tek işletme, çok şubeli ya da franchise. */
export type BusinessModel = 'SINGLE' | 'MULTI_BRANCH' | 'FRANCHISE';

export interface MyAccess {
  account: {
    id: string;
    name: string;
    status: AccountStatus;
    statusReason?: StatusReason | null;
    trialEndsAt: string | null;
    accessEndsAt?: string | null;
    /** Abonelik yenileme ödemesi alınamadı; `until` gününe kadar alınmazsa hesap salt okunur olur (yalnız hesap sahibine). */
    paymentDue?: { until: string | null } | null;
    /** Süren abonelikte fatura kesmek için eksik alanlar (yalnız hesap sahibine; eski sunucu göndermez). */
    billingMissing?: string[];
    /** İşletme türü; panel menüsü buna göre çizilir. Eski sunucu göndermezse her şey görünür. */
    businessModel?: BusinessModel;
    /** Panel dili: hesabın varsayılanı ve kişilerin seçebileceği diller (eski sunucu göndermez). */
    defaultLanguage?: string;
    languages?: string[];
  };
  role: { id: string; name: string; isOwner: boolean };
  membershipId: string;
  /** u-merkez G10: rol iki adımlı doğrulamayı zorunlu kılıyor mu, kişi açmış mı (eski sunucu göndermez). */
  twoFactor?: { required: boolean; enabled: boolean };
  /** Kişinin kendi seçtiği panel dili (boşsa hesabın varsayılanı) ve sonuç. */
  myLanguage?: string | null;
  language?: string;
  permissions: Partial<Record<string, Scope>>;
  /**
   * Hesabın modülleri (27. aşama): anahtar → açık mı. Kapalı modülün izinleri
   * `permissions` içinde zaten yoktur. Eski sunucu göndermezse hepsi açık sayılır.
   */
  modules?: Partial<Record<string, boolean>>;
  units: { businessIds: string[]; branchIds: string[] };
  /** Hesap sahibi kurulumu bitirmedi; yalnız çalışana döner (eski sunucu göndermez). */
  setupInProgress?: boolean;
  /** Hiçbir işletme masalı çalışmıyor ve masa yoksa yanlış; eski sunucu göndermezse masa rehberleri görünür. */
  tableSales?: boolean;
  /** 54. aşama: kişiye özel izin istisnaları (izin → kapsam ya da REVOKE). */
  overrides?: Partial<Record<string, 'GRANT' | 'REVOKE'>>;
}

/** Ayarlar > Modüller listesindeki bir modül. */
export interface AccountModule {
  /** Standart abonelikte gelir, ayrıca satılmaz. */
  standard?: boolean;
  open?: boolean;
  key: string;
  label: string;
  /** Ek paketler sayfasındaki kategori (57. aşama): sales, staff, finance, connections. */
  category?: string;
  categoryLabel?: string;
  description: string;
  /** Çalışıyor mu (açık ve hesabın hakkı var). */
  enabled: boolean;
  /** Hesap sahibi açmış mı (abonelikte yoksa saklı ama çalışmaz). */
  switchedOn?: boolean;
  /** Hesabın bu modüle hakkı var mı (satın alındı ya da denemede). */
  available?: boolean;
  /** Hakkın kaynağı: SUBSCRIPTION satın alındı, TRIAL deneme, ACCOUNT aboneliksiz hesap. */
  basis?: 'SUBSCRIPTION' | 'TRIAL' | 'ACCOUNT' | null;
  purchased?: boolean;
  requires?: string[];
  /** Şube başına aylık ücret (KDV hariç, kuruş). */
  monthlyPerBranchKurus?: number;
  defaultEnabled: boolean;
  updatedAt: string | null;
}

export interface Business {
  id: string;
  name: string;
  legalName: string | null;
  taxNumber: string | null;
  taxOffice: string | null;
  sector: string | null;
  /** Eski sunucu göndermez. */
  country?: string;
  timezone: string;
  currency: string;
  createdAt: string;
  /** 54. aşama: logo ve iletişim bilgileri (eski yanıtlarda yok). */
  logoMime?: string | null;
  logoUpdatedAt?: string | null;
  companyType?: string | null;
  address?: string | null;
  city?: string | null;
  district?: string | null;
  phone?: string | null;
  contactEmail?: string | null;
}

export interface Branch {
  id: string;
  businessId: string;
  name: string;
  address: string | null;
  /** Eski sunucuda yoktur. */
  city?: string | null;
  district?: string | null;
  /** Yalnız `summary=true` yanıtında ve satış görme yetkisinde; `null`: hiç satış yok. */
  lastSaleAt?: string | null;
  /** Yalnız `summary=true` yanıtında ve hesap sahibine; bütün şubelerde aynıdır. */
  nextPaymentAt?: string | null;
  latitude: number | null;
  longitude: number | null;
  geofenceRadiusM: number | null;
  timezone: string | null;
  archivedAt?: string | null;
  createdAt: string;
}

export interface Unit {
  locked?: boolean;
  archived?: boolean;
  businessId?: string | null;
  branchId?: string | null;
}

export interface Member {
  version?: string;
  loginType?: 'PANEL' | 'TILL';
  id: string;
  status: MembershipStatus;
  user: User;
  role: { id: string; name: string; isOwner: boolean };
  units: Unit[];
  /** Sorumlusu olduğu bölgeler; o bölgelerin şubelerini de görür. Eski sunucu göndermez. */
  regions?: string[];
  /** Kişinin bütün birimlerini yönetebilir mi? Eski sunucu göndermez. */
  manageable?: boolean;
  /** Personel kartı (39. aşama). Eski sunucu göndermez. */
  hiredOn?: string | null;
  shiftEnabled?: boolean;
  leftOn?: string | null;
  leaveReason?: DepartureReason | null;
}

// ---- Personel kartı ve özlük dosyası (39. aşama) ----

export type DepartureReason = 'RESIGNED' | 'DISMISSED' | 'CONTRACT_END' | 'MUTUAL' | 'RETIRED' | 'OTHER';
export type PersonState = 'ACTIVE' | 'PASSIVE' | 'DEPARTED';

export interface Seniority {
  years: number;
  months: number;
  days: number;
  totalDays: number;
  text: string;
}

export interface DocumentSummary {
  total: number;
  expired: number;
  expiring: number;
  missing: number;
}

export interface PersonView {
  version?: string;
  loginType?: Member['loginType'];
  id: string;
  status: MembershipStatus;
  state: PersonState;
  user: User;
  role: { id: string; name: string; isOwner: boolean };
  units: Unit[];
  /** Sorumlusu olduğu bölgeler. Eski sunucu göndermez. */
  regions?: string[];
  allBranches: boolean;
  branches: { id: string; name: string; businessName: string }[];
  joinedAt: string;
  hiredOn: string | null;
  seniority: Seniority | null;
  shiftEnabled: boolean;
  leftOn: string | null;
  leaveReason: DepartureReason | null;
  leaveNote: string | null;
}

export interface PersonListItem extends PersonView {
  self: boolean;
  hasPhoto: boolean;
  /** Yalnızca özlük dosyasını görebilen yetkiliye gelir. */
  documents: DocumentSummary | null;
  pendingChange: boolean;
}

export interface PeopleList {
  counts: { active: number; passive: number; departed: number; total: number };
  people: PersonListItem[];
}

export type PersonTabKey = 'overview' | 'shifts' | 'attendance' | 'leaves' | 'tasks' | 'bonus' | 'records' | 'documents' | 'profile' | 'account';

export interface PersonTabState {
  key: PersonTabKey | string;
  state: 'open' | 'locked';
  module?: string;
}

export interface PersonRights {
  manageAccount: boolean;
  /** Rolü, birimleri ve kişiye özel izinleri. Eski sunucu göndermez. */
  changeRole?: boolean;
  /** Rol ve birim değişikliği; eski sunucu göndermezse `manageAccount` geçerlidir. */
  editMember?: boolean;
  depart: boolean;
  fileView: boolean;
  fileManage: boolean;
  recordsView: boolean;
  sensitive: boolean;
  sensitiveManage: boolean;
  transferOwnership: boolean;
}

export interface PersonCard {
  person: PersonListItem & { departedAt: string | null; departedByName: string | null };
  can: PersonRights;
  tabs: PersonTabState[];
}

export interface PersonOverview {
  timeZone: string;
  today: string;
  week: {
    from: string;
    to: string;
    days: {
      date: string;
      shifts: { id: string; startsAt: string; endsAt: string; branchName: string }[];
      plannedMinutes: number | null;
      workedMinutes: number | null;
      breakMinutes: number | null;
      open: boolean;
    }[];
    plannedMinutes: number | null;
    workedMinutes: number | null;
    breakMinutes: number | null;
  };
  tasks: { open: number; overdue: number } | null;
  leaves: { pending: number; upcoming: { id: string; type: LeaveType; startDate: string; endDate: string }[] } | null;
}

export interface SensitiveValue {
  set: boolean;
  masked: string | null;
  /** Yalnızca açıkça istenince ve yetki varsa gelir. */
  value?: string | null;
}

export interface PersonnelProfile {
  birthDate: string | null;
  age: number | null;
  nationality: string | null;
  gender: string | null;
  maritalStatus: string | null;
  childCount: number | null;
  educationStatus: string | null;
  educationLevel: string | null;
  lastSchool: string | null;
  addressLine: string | null;
  country: string | null;
  city: string | null;
  district: string | null;
  postalCode: string | null;
  homePhone: string | null;
  /** Eski sunucuda gelmez. */
  mobilePhone?: string | null;
  salaryDay: number | null;
  bankName: string | null;
  bankAccountType: string | null;
  emergencyName: string | null;
  emergencyPhone: string | null;
  emergencyRelation: string | null;
  hasPhoto: boolean;
  sensitive: { nationalId: SensitiveValue; iban: SensitiveValue; accountNumber: SensitiveValue };
  updatedAt: string | null;
}

export type MemberRecordKind = 'NOTE' | 'WARNING' | 'REPRIMAND' | 'COMMENDATION';

export interface MemberRecord {
  id: string;
  membershipId: string;
  kind: MemberRecordKind;
  occurredOn: string;
  title: string;
  body: string | null;
  visibleToMember: boolean;
  seenAt: string | null;
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MemberRecordList {
  counts: Record<MemberRecordKind, number>;
  records: MemberRecord[];
}

export interface PersonnelDocumentType {
  id: string;
  name: string;
  hasExpiry: boolean;
  warnDays: number;
  required: boolean;
  archived: boolean;
  documentCount?: number;
}

export type DocumentStatus = 'VALID' | 'EXPIRING' | 'EXPIRED' | 'NO_EXPIRY';

export interface MemberDocument {
  id: string;
  membershipId: string;
  typeId: string;
  typeName: string;
  number: string | null;
  issuedOn: string | null;
  expiresOn: string | null;
  note: string | null;
  status: DocumentStatus;
  daysLeft: number | null;
  hasFile: boolean;
  fileName: string | null;
  fileMime: string | null;
  fileSize: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface MemberDocumentList {
  documents: MemberDocument[];
  missing: { typeId: string; typeName: string }[];
}

export interface DocumentTrackingRow {
  membershipId: string;
  personName: string;
  branches: string[];
  typeId: string;
  typeName: string;
  documentId: string | null;
  number: string | null;
  issuedOn: string | null;
  expiresOn: string | null;
  status: DocumentStatus | 'MISSING';
  daysLeft: number | null;
  hasFile: boolean;
  /** Önümüzdeki 30 günde bu belge geçerli olmadan çalışacağı ilk gün; eski sunucuda yok. */
  uncoveredShiftOn?: string | null;
}

/** Vardiya haftasında, çalışacağı gün zorunlu belgesi geçerli olmayan kişiler. */
export interface DocumentShiftGaps {
  branchId: string;
  weekStart: string;
  rows: { membershipId: string; personName: string; typeId: string; typeName: string; expiresOn: string | null; days: string[] }[];
}

export interface DocumentTracking {
  today: string;
  summary: { expired: number; expiring: number; missing: number; valid: number; people: number };
  rows: DocumentTrackingRow[];
}

export type ProfileChangeStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export interface ProfileChange {
  id: string;
  membershipId: string;
  source: 'INVITATION' | 'SELF';
  status: ProfileChangeStatus;
  note: string | null;
  fields: { field: string; label: string; sensitive: boolean }[];
  appliedFields: { field: string; label: string }[];
  items: { field: string; label: string; sensitive: boolean; from: string | number | null; to: string | number | null; clears?: boolean }[];
  createdAt: string;
  updatedAt: string;
  decidedAt: string | null;
  decidedByName: string | null;
  decisionNote: string | null;
}

export interface ProfileChangeRow extends ProfileChange {
  person: { id: string; fullName: string; roleName: string; state: PersonState };
  can: { decide: boolean; decideSensitive: boolean; reveal: boolean };
}

export interface MyPersonnelFile {
  person: PersonView;
  profile: PersonnelProfile;
  documents: MemberDocument[];
  missingDocuments: { typeId: string; typeName: string }[];
  records: (MemberRecord & { isNew: boolean })[];
  pendingChange: ProfileChange | null;
  lastDecision: ProfileChange | null;
}

export interface OwnershipOptions {
  candidates: { membershipId: string; fullName: string; email: string; roleName: string }[];
  roles: { id: string; name: string }[];
}

export interface Invitation {
  id: string;
  email: string;
  roleId: string;
  units: Unit[];
  expiresAt: string;
  createdAt: string;
  /** D1b: davette satış ekranı PIN'i belirlendi. */
  hasPosPin?: boolean;
  /** Kaç kez gönderildi (ilk gönderim dahil) ve son gönderim (eski sunucularda yok). */
  sendCount?: number;
  lastSentAt?: string;
  /** Süresi doldu mu (yeniden gönderilebilir). */
  expired?: boolean;
  /** u-personel: bağlantının ilk ve son açılışı, açılış sayısı ("görüldü"). */
  firstOpenedAt?: string | null;
  lastOpenedAt?: string | null;
  openCount?: number;
}

export interface ResentInvitation extends CreatedInvitation {
  sendCount: number;
  lastSentAt: string;
  wasExpired: boolean;
}

export interface CreatedInvitation {
  id: string;
  email: string;
  expiresAt: string;
  token: string;
  /** Davet e-postayla gönderildi mi (gerçek e-posta servisi bağlıysa). */
  emailed?: boolean;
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
  /** İstek dilinde; yalnız gösterilir. */
  group: string;
  /** Grubun dilden bağımsız adı. Eski sunucu göndermez. */
  groupKey?: string;
  scopes: Scope[];
}

export interface Role {
  id: string;
  name: string;
  description: string | null;
  isOwner: boolean;
  /** Kişi bu rolü değiştirebilir mi; kararı sunucu verir (eski sunucuda alan yok). */
  canEdit?: boolean;
  templateKey: string | null;
  permissions: { permission: string; scope: Scope }[];
  _count?: { memberships: number };
}

// ---- Personel işlevleri ----

export interface Shift {
  source?: 'MANUAL' | 'SUGGESTION' | 'TEMPLATE' | 'COPY' | 'OPEN_SHIFT' | 'FIXED' | null;
  proposedByName?: string | null;
  approvedByName?: string | null;
  id: string;
  branchId: string;
  branchName: string;
  membershipId: string;
  personName: string;
  startsAt: string;
  endsAt: string;
  note: string | null;
  /** 41. aşama: vardiyanın istasyonu. */
  stationId?: string | null;
  /** 42. aşama: kişinin vardiyayı gördüğünü onayladığı an (saat değişince sıfırlanır). */
  confirmedAt?: string | null;
  /** Yöneticiye: kişinin bildirdiği müsaitliğe göre bu vardiya (25. aşama). */
  availability?: AvailabilityCheck;
  /** Yalnız kaydetme yanıtında: onaylanarak yazılan uyarılar (36. aşama). */
  warnings?: ShiftIssue[];
}

// ---- Vardiya çakışma ve uyarıları (36. aşama) ----

export type ShiftIssueKind = 'OVERLAP' | 'LEAVE' | 'REST' | 'WEEKLY_HOURS' | 'AVAILABILITY' | 'CONSECUTIVE_DAYS' | 'STAFFING' | 'STATION';

/** Bir vardiya yazılırken çıkan engel (BLOCK) ya da onayla geçilen uyarı (WARN). */
export interface ShiftIssue {
  kind: ShiftIssueKind;
  severity: 'BLOCK' | 'WARN';
  message: string;
  /** OVERLAP ve REST: ilgili öteki vardiya. */
  shift?: { id: string; branchId: string; branchName: string; startsAt: string; endsAt: string };
  /** LEAVE: onaylı izin günleri. */
  leave?: { id: string; startDate: string; endDate: string };
  restMinutes?: number;
  requiredRestMinutes?: number;
  plannedMinutes?: number;
  limitMinutes?: number;
}

/** O saatte engeli olmayan, aynı şubede çalışan kişi. */
export interface ShiftAlternative {
  membershipId: string;
  personName: string;
  roleName: string;
  /** O haftaki planlı süresi (dakika). */
  weekMinutes: number;
  warnings: ShiftIssue[];
}

/** `POST /shifts/check`: vardiyayı yazmadan önce önizleme. */
export interface ShiftCheck {
  ok: boolean;
  blocked: boolean;
  needsConfirmation: boolean;
  issues: ShiftIssue[];
  /** Bu vardiya hariç, kişinin o haftaki planlı süresi (dakika). */
  weekMinutes: number;
  alternatives: ShiftAlternative[];
}

// ---- Müsaitlik ve açık vardiyalar (25. aşama) ----

export type AvailabilityKind = 'AVAILABLE' | 'UNAVAILABLE';
export type AvailabilityStatus = 'NONE' | 'OK' | 'OUTSIDE' | 'UNAVAILABLE';

/** Sunucunun bir kişi ve saat aralığı için müsaitlik denetimi. */
export interface AvailabilityCheck {
  status: AvailabilityStatus;
  /** Kısa açıklama (NONE ve OK için null). */
  message: string | null;
}

/** Haftalık (`weekday` 1=Pazartesi … 7=Pazar) ya da tek seferlik (`date`) müsaitlik kaydı. */
export interface AvailabilitySlot {
  id: string;
  weekday: number | null;
  date: string | null;
  /** "09:00" */
  start: string;
  /** "17:00"; günün sonu "24:00". */
  end: string;
  kind: AvailabilityKind;
  note: string | null;
}

export interface MyAvailability {
  weekly: AvailabilitySlot[];
  dates: AvailabilitySlot[];
}

export interface BranchAvailability {
  branchId: string;
  from: string;
  to: string;
  people: {
    membershipId: string;
    fullName: string;
    hasWeekly: boolean;
    /** `source`: o gün tek seferlik kayıt mı (DATE), haftalık mı (WEEKLY) geçerli; kayıt yoksa null. */
    days: { date: string; source: 'DATE' | 'WEEKLY' | null; slots: AvailabilitySlot[] }[];
  }[];
}

export type OpenShiftStatus = 'OPEN' | 'FILLED' | 'CANCELLED';
/** Arayüz durumu: başlangıcı geçmiş açık vardiya `PAST`. */
export type OpenShiftState = OpenShiftStatus | 'PAST';
export type OpenShiftApplicationStatus = 'APPLIED' | 'SELECTED' | 'NOT_SELECTED' | 'WITHDRAWN';

interface OpenShiftBase {
  id: string;
  branchId: string;
  branchName: string;
  businessName: string;
  startsAt: string;
  endsAt: string;
  note: string | null;
  status: OpenShiftStatus;
  state: OpenShiftState;
  filledShiftId: string | null;
  filledAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
}

export interface OpenShiftApplication {
  id: string;
  membershipId: string;
  fullName: string;
  status: OpenShiftApplicationStatus;
  note: string | null;
  createdAt: string;
  decidedAt: string | null;
  /** Seçilirse çıkacak çakışma (aynı saatte vardiya, onaylı izin); varsa seçilemez. */
  conflict: string | null;
  availability: AvailabilityCheck | null;
}

/** Yöneticinin gördüğü açık vardiya. */
export interface OpenShift extends OpenShiftBase {
  filledMembershipId: string | null;
  filledName: string | null;
  applicantCount: number;
  applications: OpenShiftApplication[];
}

/** Personelin gördüğü açık vardiya (başkasının adı yok). */
export interface StaffOpenShift extends OpenShiftBase {
  filledByMe: boolean;
  myApplication: { id: string; status: OpenShiftApplicationStatus; note: string | null; createdAt: string; decidedAt: string | null } | null;
  canApply: boolean;
  conflict: string | null;
  availability: AvailabilityCheck | null;
}

export type ShiftRequestType = 'CHANGE' | 'SWAP' | 'HANDOVER';
export type ShiftRequestStatus = 'PENDING_PEER' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'DECLINED' | 'CANCELLED' | 'EXPIRED';

export interface ShiftRef {
  id: string;
  branchId?: string;
  startsAt: string;
  endsAt: string;
}

/** Vardiya değişikliği / takas / devir talebi (22. aşama API'si). */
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
  /** Yönetici listesi: karar verebilir mi, onaylansa uygulanamayacaksa neden (sunucunun çakışma denetimi). */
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
  /** 41. aşama: role göre süzmek için. */
  roleId?: string;
  roleName?: string;
  clockInAt: string;
  clockOutAt: string | null;
  clockInDistanceM: number | null;
  clockOutDistanceM: number | null;
  source: 'SELF' | 'MANAGER';
  /** Personelin kendi kaydında nasıl giriş/çıkış yaptığı: uygulamadan ya da kiosk QR'ından. */
  clockInMethod?: 'APP' | 'QR';
  clockOutMethod?: 'APP' | 'QR' | null;
  note: string | null;
  edited: boolean;
  /** 29. aşama: giriş-çıkış süresi, molalar ve net süre (ücretsiz molalar düşülmüş). */
  grossMinutes: number;
  breakMinutes: number;
  unpaidBreakMinutes: number;
  netMinutes: number;
  /** Cila 4: çıkış yapılmamış (14 saati geçmiş açık ya da bu yüzden sistemce kapatılmış); süre sayılmaz. */
  missingClockOut?: boolean;
  breaks: AttendanceBreak[];
  openBreak: AttendanceBreak | null;
  longBreaks: number;
  /** Derinlik turu: kaydın planlanan vardiyası; vardiyasız kayıtta `null`. */
  plan?: AttendancePlan | null;
  /** Çalışma bölümü; eski sunucuda alan yoktur. */
  departmentId?: string | null;
  departmentName?: string | null;
}

/** Kaydın eşleştiği vardiya: geç giriş ilk, erken çıkış son kayda yazılır. */
export interface AttendancePlan {
  shiftId: string;
  startsAt: string;
  endsAt: string;
  lateMinutes: number;
  earlyLeaveMinutes: number;
}

/** Başlamış ama girişi yapılmamış vardiya. */
export interface MissedShift {
  shiftId: string;
  membershipId: string;
  personName: string;
  roleId?: string;
  branchId: string;
  branchName: string;
  startsAt: string;
  endsAt: string;
  /** ABSENT: vardiya bitti, gelmedi. NOT_ARRIVED: vardiya sürüyor, henüz giriş yok. */
  state: 'ABSENT' | 'NOT_ARRIVED';
  /** Yerine yazılan kişi; eski sunucu alanı göndermez. */
  cover?: ShiftCover | null;
}

/** Gelmeyenin yerine yazılan vardiya. */
export interface ShiftCover {
  personName: string;
  startsAt: string;
  endsAt: string;
}

/** Mola (29. aşama). */
export interface AttendanceBreak {
  id: string;
  attendanceRecordId: string;
  membershipId: string;
  breakTypeId: string | null;
  typeName: string | null;
  paid: boolean;
  startedAt: string;
  endedAt: string | null;
  open: boolean;
  minutes: number;
  limitMinutes: number;
  long: boolean;
  source: 'SELF' | 'MANAGER';
  edited: boolean;
}

export interface BreakListRow extends AttendanceBreak {
  personName: string;
  branchId: string;
  branchName: string;
}

export interface BreakList {
  rows: BreakListRow[];
  people: { membershipId: string; personName: string; count: number; minutes: number; unpaidMinutes: number; longCount: number; onBreak: boolean }[];
}

/** Mola türü (işletme bazında). */
export interface BreakType {
  id: string;
  businessId: string;
  name: string;
  paid: boolean;
  maxMinutes: number | null;
  /** Uzun mola sınırı: maxMinutes yoksa genel sınır (30 dk). */
  limitMinutes: number;
}

export type KioskStatus = 'NOT_PAIRED' | 'PAIRING' | 'PAIRED' | 'REVOKED';

/** Şubeye bağlı kiosk cihazı (girişte dönen QR'ı gösteren tablet/ekran). */
export interface KioskDevice {
  id: string;
  name: string;
  branchId: string;
  branchName: string;
  businessName: string;
  status: KioskStatus;
  tokenPrefix: string | null;
  pairingExpiresAt: string | null;
  pairedAt: string | null;
  lastSeenAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

/** Yeni kiosk veya yeni eşleştirme kodu: kod yalnızca bu yanıtta görünür. */
export interface KioskPairing {
  kiosk: KioskDevice;
  pairingCode: string;
  pairingExpiresAt: string;
}

/** Kiosk ekranının her yenilemede aldığı QR. */
export interface KioskQr {
  kiosk: { id: string; name: string; branchName: string; businessName: string; timezone: string };
  /** 41. aşama: kioskun modu ve (işletme açtıysa) dört haneli sayısal kod. */
  mode?: 'shift' | 'break';
  code?: string | null;
  token: string;
  url: string;
  svg: string;
  serverTime: string;
  refreshAt: string;
  expiresAt: string;
}

export interface QrScanResult {
  action: 'in' | 'out' | 'break-start' | 'break-end';
  /** Giriş-çıkış kodunda dolu; mola kodunda yoktur. */
  record?: AttendanceRecord;
  /** Mola kodunda dolu (41. aşama). */
  break?: AttendanceBreak;
  allowance?: import('./phase41').BreakAllowanceUsage | null;
  breakTypes?: BreakType[];
  overtime?: { id: string; declaredMinutes: number; status: string };
  /** Okutmadan önce çıkışı unutulmuş eski kayıt kapatıldı (cila 4). */
  closedMissingClockOut?: boolean;
}

export interface WorkBranch {
  timezone?: string;
  codeEntryEnabled?: boolean;
  id: string;
  businessId: string;
  name: string;
  businessName: string;
  requiresLocation: boolean;
  radiusM: number | null;
  /** Girişten sonra sorulacak bölümler; boşsa sorulmaz. */
  departments?: { id: string; name: string }[];
}

export interface AttendanceMe {
  suggestedBranchId?: string | null;
  open: AttendanceRecord | null;
  /** Çalıştığı işletmelerin mola türleri. */
  breakTypes: BreakType[];
  branches: WorkBranch[];
  recent: AttendanceRecord[];
  upcomingShifts: Shift[];
  /** Şu an saatlik izindeyse iznin bittiği an. */
  hourlyLeaveUntil?: string | null;
  /** Çıkışı unutulmuş açık kayıt; kişi "içeride" sayılmaz, yeni girişte kapatılır. */
  missingClockOut?: { clockInAt: string; branchName: string } | null;
  /** 41. aşama: günlük mola hakkı kullanımı ve işletmenin giriş-çıkış kuralları. */
  breakAllowance?: import('./phase41').BreakAllowanceUsage | null;
  policy?: { breaksEnabled?: boolean; breakBlockOnExhausted: boolean; secondConfirmEnabled: boolean; codeEntryEnabled: boolean } | null;
}

export interface ChecklistItem {
  /** Maddenin kalıcı kimliği (43. aşama): madde fotoğrafları buna bağlanır. */
  id?: string;
  text: string;
  done: boolean;
  /** İşaretlemek için maddeye fotoğraf eklenmeli. */
  photoRequired?: boolean;
  note?: string | null;
  doneAt?: string | null;
  doneByName?: string | null;
  photoCount?: number;
}

export type TaskTargetKind = 'TEAM' | 'PERSON' | 'ROLE';

/** Yönetici değerlendirmesi (43. aşama). */
export interface TaskReview {
  rating: number;
  comment: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
}

/** Göreve eklenen PDF ya da görsel; tür dosyanın içeriğinden bulunur. */
export interface TaskFile {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  uploadedByName: string | null;
  canRemove: boolean;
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
  /** Tamamlarken en az bir fotoğraf zorunlu (31. aşama). */
  photoRequired: boolean;
  photos: TaskPhoto[];
  /** Eski sunucu göndermez; o zaman dosya ekleme görünmez. */
  files?: TaskFile[];
  /** Tekrarlı görevden üretildiyse kural, gün ve kısa açıklama. */
  recurrenceId: string | null;
  occurrenceDate: string | null;
  recurrenceLabel: string | null;
  // ---- 43. aşama (eski sunucu yanıtlarında bulunmayabilir) ----
  targetKind?: TaskTargetKind;
  targetKindLabel?: string;
  /** "Şubedeki herkes", kişinin adı ya da rol adları. */
  targetLabel?: string;
  roleIds?: string[];
  roleNames?: string[];
  /** Tamamlarken açıklama yazmak zorunlu. */
  noteRequired?: boolean;
  urgent?: boolean;
  completionNote?: string | null;
  completedByMe?: boolean;
  /** Son zamanından önce mi tamamlandı (son zamanı yoksa true). Açık görevde null. */
  onTime?: boolean | null;
  groupId?: string | null;
  templateId?: string | null;
  /** Tek görev raporunun anahtarı. */
  reportKey?: string;
  review?: TaskReview | null;
  reviewPending?: boolean;
  canReview?: boolean;
  waitingHours?: number | null;
  overdueHours?: number | null;
  lastRemindedAt?: string | null;
  // ---- Başlama, süre ve merkez onayı (eski sunucuda yok) ----
  plannedStartAt?: string | null;
  startedAt?: string | null;
  startedByName?: string | null;
  plannedMinutes?: number | null;
  actualMinutes?: number | null;
  /** Gerçek eksi planlı; artı ise uzun sürdü. */
  durationDifferenceMinutes?: number | null;
  approvalRequired?: boolean;
  /** Şube bitirdi, merkezin onayı bekleniyor (`status` OPEN kalır). */
  awaitingApproval?: boolean;
  submittedAt?: string | null;
  submittedByName?: string | null;
  approvedAt?: string | null;
  approvedByName?: string | null;
  returned?: { reason: string | null; at: string; byName: string | null } | null;
  canApprove?: boolean;
  canWithdraw?: boolean;
  canSetApproval?: boolean;
}

export interface TaskPhoto {
  id: string;
  createdAt: string;
  uploadedByName: string | null;
  /** Bu kişinin yüklediği fotoğraf. */
  mine: boolean;
  /** Bir kontrol listesi maddesine bağlıysa maddenin kimliği. */
  itemId?: string | null;
}

export type RecurrenceFrequency = 'DAILY' | 'WEEKDAYS' | 'WEEKLY' | 'MONTHLY' | 'MULTI_DAILY';

export interface TaskItemDef {
  text: string;
  photoRequired: boolean;
}

/** Tekrarlı görev kuralı (31. aşama). */
export interface TaskRecurrence {
  id: string;
  branchId: string;
  branchName: string;
  assigneeId: string | null;
  assigneeName: string | null;
  title: string;
  description: string | null;
  checklist: string[];
  photoRequired: boolean;
  frequency: RecurrenceFrequency;
  /** 1 = Pazartesi … 7 = Pazar */
  weekdays: number[];
  dueTime: string | null;
  /** Seçilen günlerde güne özel saatler: { "1": "08:00" } (ISO gün → "SS:DD"). */
  dayTimes?: Record<string, string>;
  startsOn: string;
  endsOn: string | null;
  paused: boolean;
  label: string;
  today: string;
  nextOn: string | null;
  lastGeneratedOn: string | null;
  createdAt: string;
  canManage: boolean;
  // ---- 43. aşama ----
  targetKind?: TaskTargetKind;
  targetKindLabel?: string;
  targetLabel?: string;
  assignees?: { membershipId: string; fullName: string; notify: boolean }[];
  roles?: { roleId: string; name: string; notify: boolean }[];
  items?: TaskItemDef[];
  noteRequired?: boolean;
  urgent?: boolean;
  /** Ayın günleri (1 ile 31). */
  monthDays?: number[];
  /** Günlük çoklu görevin saatleri ("SS:DD"). */
  times?: string[];
  archived?: boolean;
  archivedAt?: string | null;
  perDay?: number;
  reportKey?: string;
  templateId?: string | null;
}

/** Kontrol listesi şablonu (43. aşama). */
export interface TaskTemplate {
  id: string;
  name: string;
  description: string | null;
  items: TaskItemDef[];
  itemCount: number;
  photoItemCount: number;
  photoRequired: boolean;
  noteRequired: boolean;
  archived: boolean;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  usedByTasks: number;
  usedByRecurrences: number;
}

/** Madde havuzundaki yeniden kullanılabilir madde (43. aşama). */
export interface TaskPoolItem {
  id: string;
  text: string;
  category: string | null;
  photoRequired: boolean;
  archived: boolean;
  archivedAt: string | null;
  createdAt: string;
}

export interface TaskRoleOption {
  id: string;
  name: string;
}

/** Günün görevleri (43. aşama). */
export interface TaskDay {
  day: string;
  today: string;
  isToday: boolean;
  previousDay: string;
  nextDay: string;
  roles: TaskRoleOption[];
  summary: {
    total: number;
    done: number;
    open: number;
    overdue: number;
    urgent: number;
    carried: number;
    reviewPending: number;
    completionRate: number;
    byKind: Record<TaskTargetKind, number>;
  };
  tasks: (Task & { carried: boolean })[];
  /** Sunucu merkez onayını destekliyor. */
  acceptsApproval?: boolean;
}

export interface TaskReviewQueue {
  summary: { pending: number; late: number; reviewed7: number; averageRating30: number | null; lateAfterHours: number };
  tasks: Task[];
}

export interface TaskOverdue {
  tasks: (Task & { canRemind: boolean })[];
  lateReviews: number;
  remindCooldownMinutes: number;
}

export interface TaskRates {
  total: number;
  done: number;
  open: number;
  overdue: number;
  onTime: number;
  late: number;
  completionRate: number;
  onTimeRate: number | null;
  reviewed: number;
  reviewPending: number;
  reviewRate: number | null;
  averageRating: number | null;
  photos: number;
}

/** Genel görev raporu (43. aşama). */
export interface TaskGeneralReport {
  from: string;
  to: string;
  days: number;
  branchId: string | null;
  timeZone: string;
  totals: TaskRates & { definitions: number };
  previous: { from: string; to: string; total: number; done: number; completionRate: number; onTimeRate: number | null; averageRating: number | null } | null;
  people: {
    membershipId: string;
    name: string;
    assigned: number;
    assignedDone: number;
    completed: number;
    successRate: number | null;
    onTime: number;
    late: number;
    onTimeRate: number | null;
    share: number;
    reviewed: number;
    averageRating: number | null;
    photos: number;
  }[];
  tasks: (TaskRates & {
    key: string;
    title: string;
    typeLabel: string;
    targetKind: TaskTargetKind;
    targetKindLabel: string;
    targetLabel: string;
    branchName: string;
    archived: boolean;
    lastCompletedAt: string | null;
  })[];
  branches: (TaskRates & { branchId: string; name: string })[];
  reviewers: { membershipId: string; name: string; count: number; averageRating: number | null; distribution: number[]; sameScore: boolean }[];
}

/** Tek görev raporu (43. aşama): bir görevin gün gün geçmişi. */
export interface TaskSingleReport {
  key: string;
  kind: 'recurrence' | 'group' | 'task';
  title: string;
  description: string | null;
  typeLabel: string;
  targetKind: TaskTargetKind;
  targetKindLabel: string;
  targetLabel: string;
  branchName: string;
  archived: boolean;
  paused: boolean;
  photoRequired: boolean;
  noteRequired: boolean;
  urgent: boolean;
  from: string | null;
  to: string | null;
  timeZone: string;
  totals: TaskRates & { notDone: number };
  people: { membershipId: string; name: string; completed: number; onTime: number; late: number; share: number; averageRating: number | null }[];
  days: { day: string; total: number; done: number }[];
  occurrences: {
    id: string;
    day: string;
    dueAt: string | null;
    status: 'OPEN' | 'DONE';
    targetLabel: string;
    completedByName: string | null;
    completedAt: string | null;
    onTime: boolean | null;
    overdue: boolean;
    note: string | null;
    itemsDone: number;
    itemsTotal: number;
    itemNotes: { text: string; note: string }[];
    photos: { id: string; itemId: string | null }[];
    rating: number | null;
    reviewComment: string | null;
    reviewedByName: string | null;
    reviewedAt: string | null;
  }[];
  occurrencesTruncated: boolean;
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
  /** Reddederken neden yazmak zorunlu (izin ayarı). */
  rejectReasonRequired?: boolean;
  /** Onaylayan listesinde karar bağlamı. */
  branchNames?: string[];
  /** Aynı yıl içinde kullandığı onaylı gün (bu talep hariç). */
  usedDaysThisYear?: number;
  /** Aynı şubeden aynı günlere düşen onaylı ya da bekleyen izinler. */
  overlaps?: LeaveOverlap[];
  /** u-rapor-isletme (52): onaylı ve başlamış gün izninde planlanan ile gerçekleşen. */
  actual?: LeaveActual | null;
  /** 40. aşama: iş günü (eski kayıtta boş), saatlik izin saatleri, ücret ve bakiye bilgisi. */
  workDays?: number | null;
  startTime?: string | null;
  endTime?: string | null;
  paid?: boolean | null;
  deductsBalance?: boolean | null;
  /** Yönetici doğrudan atadı. */
  assigned?: boolean;
  /** Onaylıyken yönetici iptal etti. */
  revoked?: boolean;
  cancelledAt?: string | null;
  cancelNote?: string | null;
  /** Onaylayan listesinde, bakiyeden düşen bekleyen talep için. */
  balance?: { status: 'OK' | 'NO_HIRE_DATE'; remaining: number | null; afterThis: number | null } | null;
}

export interface LeaveOverlap {
  membershipId: string;
  personName: string;
  type: LeaveType;
  status: LeaveStatus;
  startDate: string;
  endDate: string;
}

export interface StaffPerson {
  membershipId: string;
  fullName: string;
  /** Rol tabanlı görevde rol seçimi için (43. aşama). Eski sunucu göndermez. */
  roleId?: string;
  roleName: string;
  /** Kartında mesaisi kapalı kişiye yeni vardiya yazılamaz (39. aşama). Eski sunucu göndermez. */
  shiftEnabled?: boolean;
}

// ---- Abonelik ----

export type BillingPeriod = 'MONTHLY' | 'YEARLY';

export interface QuoteModuleLine {
  key: string;
  perBranchMonthlyKurus: number;
  monthlyNetKurus: number;
}

export interface Quote {
  marketRevision?: number;
  yearlyFreeMonths?: number;
  /** Ödeme sayfasında seçilebilecek taksitler (yalnız yıllık); vade farksız yaklaşık tutar. */
  installments?: { count: number; perInstallmentKurus: number }[];
  discountKurus?: number;
  branches: number;
  period: BillingPeriod;
  /** Fiyata dahil modüller. */
  modules?: string[];
  perBranchMonthlyKurus: number;
  /** Aylık temel ücret (modüller hariç). */
  baseMonthlyNetKurus?: number;
  moduleLines?: QuoteModuleLine[];
  /** Aylık toplam (temel + modüller). */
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
  /** İsteğe bağlı modüller ve şube başına aylık ücretleri. */
  modules?: PlanModule[];
}

export interface PlanModule {
  /** Standart abonelikte gelir, ayrıca satılmaz. */
  standard?: boolean;
  open?: boolean;
  key: string;
  label: string;
  description: string;
  requires: string[];
  monthlyPerBranchKurus: number;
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
  /** CARD_UPDATE: kart değiştirirken çekilip hemen iade edilen doğrulama tutarı. */
  kind: 'NEW' | 'RENEWAL' | 'UPGRADE' | 'CARD_UPDATE' | 'AI_CREDITS';
  status: 'PENDING' | 'SUCCEEDED' | 'FAILED';
  /** AI_CREDITS: yüklenen kredi. */
  aiCredits?: number | null;
  period: BillingPeriod;
  branchCount: number;
  modules?: string[];
  netKurus: number;
  taxKurus: number;
  totalKurus: number;
  currency: string;
  periodStart: string;
  periodEnd: string;
  failureReason: string | null;
  refundedAt?: string | null;
  createdAt: string;
  /** Başarılı ödemenin faturası (kart doğrulamasında yok). */
  invoice?: PaymentInvoice | null;
}

export interface PaymentInvoice {
  /** PENDING/FAILED: kesilmeyi bekliyor; MANUAL: entegratör bağlı değil, elle kesilecek. */
  status: 'PENDING' | 'ISSUED' | 'FAILED' | 'MANUAL';
  number: string | null;
  documentType: 'E_ARSIV' | 'E_FATURA' | null;
  issuedAt: string | null;
}

/** Sonraki yenileme faturasının dökümü (sunucu hesaplar). */
export interface NextInvoice {
  dueAt: string;
  lines: { key: string; label: string; netKurus: number }[];
  netKurus: number;
  taxKurus: number;
  totalKurus: number;
  vatPercent: number;
  changes: string[];
  previousTotalKurus: number | null;
  oneOff: { aiCreditsKurus: number; upgradesKurus: number };
}

export interface BillingOverview {
  checkoutOpen?: boolean;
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
    /** Ödenmiş dönem bitti; hesap açıksa yalnız ücretsiz süreyle açıktır. */
    ended?: boolean;
    period: BillingPeriod;
    branchLimit: number;
    nextBranchLimit: number | null;
    nextPeriod: BillingPeriod | null;
    /** Satın alınmış modüller. */
    modules?: string[];
    /** Yenilemede geçerli olacak modül listesi (çıkarma planlandıysa). */
    nextModules?: string[] | null;
    currentPeriodStart: string;
    currentPeriodEnd: string;
    cancelAtPeriodEnd: boolean;
    paymentMethodLabel: string | null;
    /** Kayıtlı kartın son kullanma anı (sağlayıcı bildiriyorsa). */
    paymentMethodExpiresAt?: string | null;
  };
  /** Saklanan öteki kartlar; kullanılan kart `subscription` içindedir. Eski sunucu göndermez. */
  cards?: { id: string; label: string; expiresAt: string | null }[];
  renewal: Quote | null;
  renewalError?: string;
  /** Roof POS'un tanımladığı, süren ya da başlayacak ücretsiz süreler. Modül boşsa standart abonelik, şube boşsa bütün şubeler. */
  freeGrants?: { id: string; module: string | null; startsAt: string; endsAt: string; branchName: string | null }[];
  /** Sonraki fatura önizlemesi (üstünlük turu): satırlar, KDV, değişiklikler. Eski sunucu göndermez. */
  nextInvoice?: NextInvoice | null;
  branches: { active: number; limit: number | null };
  profile: BillingProfile | null;
  payments: Payment[];
  provider: {
    key: string;
    enabled: boolean;
    testMode: boolean;
    /** Kayıtlı kart değiştirilebilir mi (ödeme sağlayıcısına bağlı). */
    cardUpdate?: boolean;
    /** Kart değiştirirken çekilip hemen iade edilen tutar (kuruş). */
    cardCheckKurus?: number | null;
    /** Saklanabilen kart sayısı, kullanılan dahil. */
    maxCards?: number;
  };
}

// ---- Bildirimler ----

export type NotificationEntity = 'LEAVE' | 'TASK' | 'SHIFT' | 'MEMBER' | 'ACCOUNT';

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
  /** Bu tür sessize alınabilir mi (hesap bildirimleri alınamaz). Eski sunucu göndermez. */
  mutable?: boolean;
  category?: string;
}

export interface NotificationList {
  unread: number;
  /** Kişinin bütün bildirimleri (süzgeçten bağımsız). */
  total?: number;
  /** Süzgece uyanların sayısı. */
  matching?: number;
  /** Sonraki sayfanın imleci; null: son sayfa. Anahtar hiç yoksa sunucu eskidir. */
  next?: { before: string; beforeId: string } | null;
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
    /** Net: giriş-çıkış süresi eksi ücretsiz molalar. */
    workedMinutes: number;
    grossMinutes: number;
    unpaidBreakMinutes: number;
    plannedMinutes: number;
    differenceMinutes: number;
    openRecords: number;
    editedRecords: number;
  }[];
  totals: { workedMinutes: number; unpaidBreakMinutes: number; plannedMinutes: number; records: number };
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

// ---- Satış verisi ----

export type SalesSourceKind = 'FILE' | 'API' | 'PULL' | 'POS';
export type SaleType = 'SALE' | 'RETURN';
/** OPEN: kasada henüz kapanmamış adisyon (38. aşama); ciroya girmez. */
export type SaleStatus = 'COMPLETED' | 'CANCELLED' | 'OPEN';

export interface SalesMappingDto {
  rowMode: 'RECEIPT' | 'ITEM';
  columns: Record<string, string>;
  dateOrder: 'DMY' | 'MDY' | 'YMD';
  decimalSeparator: ',' | '.';
}

export interface SalesApiKey {
  id: string;
  name: string;
  prefix: string;
  branchId: string;
  branchName: string;
  lastUsedAt: string | null;
  createdAt: string;
}

export interface SalesSource {
  id: string;
  name: string;
  kind: SalesSourceKind;
  businessId: string;
  businessName: string;
  branchId: string | null;
  branchName: string | null;
  mapping: SalesMappingDto | null;
  salesCount: number;
  lastImport: { createdAt: string; createdCount: number; fileName: string } | null;
  apiKeys: SalesApiKey[];
  createdAt: string;
  /** Kaynak duraklatıldıysa gönderimler reddedilir (52. aşama). */
  paused?: boolean;
  pauseReason?: string | null;
  /** Son 24 saatte kabul / ret / kuru deneme sayıları. */
  today?: SourceCounters | null;
}

export interface SalesImportSummary {
  rowCount: number;
  receiptCount: number;
  newCount: number;
  duplicateCount: number;
  errorCount: number;
  errors: { row: number; message: string }[];
  firstSoldAt: string | null;
  lastSoldAt: string | null;
  /** Kuruş. */
  netTotal: number;
  cancelledCount: number;
  returnCount: number;
}

export interface SalesPreview extends SalesImportSummary {
  mapping: SalesMappingDto;
  sample: {
    row: number;
    externalId: string;
    branchName: string;
    soldAt: string;
    type: SaleType;
    status: SaleStatus;
    total: number;
    itemCount: number;
    payment: string | null;
    paymentMethod: string | null;
    duplicate: boolean;
  }[];
}

export interface SalesImportResult extends SalesImportSummary {
  importId: string;
  createdCount: number;
}

export interface SalesImportRecord {
  id: string;
  fileName: string;
  rowCount: number;
  createdCount: number;
  duplicateCount: number;
  errorCount: number;
  undoneAt: string | null;
  createdAt: string;
}

/** Tutarlar kuruş. */
export interface SalesTotals {
  gross: number;
  returns: number;
  net: number;
  receipts: number;
  avgBasket: number;
  discount: number;
  cancelledCount: number;
  cancelledTotal: number;
  returnCount: number;
  /** D1b: satış ekranının ciro dışı kategorilerinden satış (fişe dahil, ciroya girmez). */
  nonRevenue?: number;
}

export interface SalesUnitRow extends SalesTotals {
  previousNet: number | null;
  change: number | null;
}

// Sürüm geçişinde önceki sunucular bu alanları göndermeyebilir.
export interface SalesCurrency {
  currency?: string | null;
  currencies?: string[];
}

export interface SalesSummary extends SalesCurrency {
  period: { from: string; to: string; timeZone: string };
  totals: SalesTotals;
  compare: {
    kind: 'previous' | 'lastYear';
    from: string;
    to: string;
    totals: SalesTotals;
    change: { net: number | null; gross: number | null; receipts: number | null; avgBasket: number | null };
  } | null;
  branches: (SalesUnitRow & { branchId: string; branchName: string; businessId: string; businessName: string })[];
  businesses: (SalesUnitRow & { businessId: string; businessName: string })[];
  days: { day: string; net: number; receipts: number }[];
  hours: { hour: number; net: number; receipts: number }[];
  payments: { method: string; label: string; amount: number; count: number; share: number }[];
  products: { name: string; code: string | null; category: string | null; quantity: number; revenue: number; receipts: number }[];
  categories: { category: string; quantity: number; revenue: number }[];
}

export interface SaleListRow {
  currency?: string | null;
  id: string;
  externalId: string;
  receiptNo: string | null;
  branchId: string;
  branchName: string;
  soldAt: string;
  type: SaleType;
  status: SaleStatus;
  total: number;
  discountTotal: number;
  /** Ödeme bilgisi gelmemişse null. */
  paidTotal: number | null;
  cancelledAt: string | null;
  /** Fiş önce tamamlanmış geldi, sonra iptal edildi. */
  cancelledAfterClose: boolean;
  staffName: string | null;
  /** Masa, bölüm, kişi sayısı, kanal ve satış türü (kasa gönderdiyse; 57. aşama). */
  tableName?: string | null;
  tableSection?: string | null;
  guestCount?: number | null;
  channel?: string | null;
  orderType?: string | null;
  /** Adisyonun açıldığı ve kapandığı an; kapanış gelmemişse satış anı. */
  openedAt?: string | null;
  closedAt?: string | null;
  /** Açık kalma süresi (dakika); açılış saati yoksa null. */
  openMinutes?: number | null;
  itemCount: number;
  /** Şubenin kurallarına göre şüpheli işlem türleri (yoksa boş). */
  flags: SuspiciousKind[];
  reviewStatus: SaleReviewStatus | null;
  payments: SalePaymentLine[];
}

// ---- Fişler, şüpheli işlemler, indirim raporu (37. aşama). Tutarlar kuruş. ----

export type SuspiciousKind = 'CANCELLED_AFTER_CLOSE' | 'CANCELLED' | 'RETURN' | 'HIGH_DISCOUNT' | 'UNPAID' | 'TREAT';
export type SaleReviewStatus = 'OK' | 'ISSUE';
export interface SalePaymentLine {
  method: string;
  label: string;
  amount: number;
  /** Banka künyesi; yalnızca kasa gönderdiyse gelir (38. aşama). */
  bank?: { bankName: string | null; authCode: string | null; referenceNo: string | null; terminalId: string | null; cardLast4: string | null; paidAt: string | null };
}
export interface ReportPeriodInfo {
  from: string;
  to: string;
  timeZone: string;
}

export interface SalesList extends SalesCurrency {
  period: ReportPeriodInfo;
  total: number;
  /** Süzgece uyan bütün fişlerin toplamı (sayfadan bağımsız). */
  sums: { total: number | null; discountTotal: number | null; guests?: number };
  /** Sunucunun uyguladığı sıralama (57. aşama). */
  sort?: { by: string; dir: 'asc' | 'desc' };
  rows: SaleListRow[];
}

export interface SaleReview {
  status: SaleReviewStatus;
  note: string | null;
  reviewerName: string | null;
  reviewedAt: string;
}

export interface SaleDetail {
  currency?: string | null;
  id: string;
  externalId: string;
  receiptNo: string | null;
  branchId: string;
  branchName: string;
  sourceName: string;
  sourceKind: SalesSourceKind;
  soldAt: string;
  /** Fişin bize ulaştığı an. */
  receivedAt: string;
  type: SaleType;
  status: SaleStatus;
  total: number;
  discountTotal: number;
  /** İndirimin indirimsiz tutara oranı (yüzde). */
  discountPct: number;
  taxTotal: number | null;
  paidTotal: number | null;
  cancelledAt: string | null;
  cancelledAfterClose: boolean;
  staffName: string | null;
  /** Kasadaki garson bir personelle eşlenmiş. */
  staffMapped: boolean;
  flags: SuspiciousKind[];
  /** Şüpheli işlem ve fiş kişinin kendisinin değil. */
  canReview: boolean;
  review: SaleReview | null;
  items: {
    name: string;
    category: string | null;
    productCode: string | null;
    quantity: number;
    unitPrice: number;
    total: number;
    taxLabel: string | null;
    /** KDV oranı, baz puan (1000 = %10). */
    taxRateBp: number | null;
    staffName: string | null;
    /** 38. aşama: ikram, menü içi, liste tutarı, kalem indirimi ve notu. */
    treat?: boolean;
    inBundle?: boolean;
    grossTotal?: number | null;
    discountTotal?: number | null;
    /** Hesabın kalanı "Ödenmez" kapandıysa kalemin ödenmeyen kısmı. */
    treatPart?: number;
    discountName?: string | null;
    note?: string | null;
  }[];
  payments: SalePaymentLine[];
  // ---- 38. aşama: kasa gönderdiyse dolan ayrıntılar ----
  businessDate?: string | null;
  tableName?: string | null;
  tableSection?: string | null;
  guestCount?: number | null;
  channel?: string | null;
  orderType?: string | null;
  /** Bahşiş fiş toplamına girmez. */
  tipTotal?: number | null;
  serviceCharge?: number | null;
  treatTotal?: number | null;
  discountName?: string | null;
  discountReason?: string | null;
  cancelNote?: string | null;
  cancelledByName?: string | null;
  deviceName?: string | null;
  openedAt?: string | null;
  closedAt?: string | null;
  removedItems?: { name: string; quantity: number; total: number; waste: boolean; sentToKitchen: boolean | null; reason: string | null; note: string | null; removedAt: string | null; removedByName: string | null }[];
  voidPayments?: { method: string; label: string; amount: number; state: string; removedByName: string | null }[];
}

export interface SaleAlertRow {
  currency?: string | null;
  id: string;
  externalId: string;
  receiptNo: string | null;
  branchId: string;
  branchName: string;
  soldAt: string;
  type: SaleType;
  status: SaleStatus;
  /** Fişin ilk türü; `kinds` bütün türleridir (eski sunucuda gelmez). */
  kind: SuspiciousKind;
  kinds?: SuspiciousKind[];
  kindLabel: string;
  /** İkramın ve ödenmeze yazılan tutarın değeri. */
  treatValue?: number;
  unpaidValue?: number;
  total: number;
  discountTotal: number;
  discountPct: number;
  cancelledAt: string | null;
  staffMembershipId: string | null;
  staffName: string | null;
  review: SaleReview | null;
}

export interface SaleAlertList extends SalesCurrency {
  period: ReportPeriodInfo;
  total: number;
  rows: SaleAlertRow[];
}

/** İptal sayısı sonradan iptalleri de içerir. */
export interface SaleAlertCounts {
  total: number;
  cancelledCount: number;
  cancelledTotal: number;
  lateCancelledCount: number;
  lateCancelledTotal: number;
  returnCount: number;
  returnTotal: number;
  discountCount: number;
  discountTotal: number;
  /** Tamamı ödenmezle kapanan fiş ikramda da sayılır; ikisi toplanmaz. */
  treatCount?: number;
  treatTotal?: number;
  unpaidCount?: number;
  unpaidTotal?: number;
  pending: number;
  ok: number;
  issue: number;
}

export interface SaleAlertSummary extends SalesCurrency {
  period: ReportPeriodInfo;
  totals: SaleAlertCounts;
  branches: ({ branchId: string; branchName: string } & SaleAlertCounts)[];
  staff: ({ membershipId: string | null; name: string | null } & SaleAlertCounts)[];
}

export interface DiscountReport extends SalesCurrency {
  period: ReportPeriodInfo;
  totals: {
    receipts: number;
    gross: number;
    discountedReceipts: number;
    discountTotal: number;
    /** İndirimin indirimsiz ciroya oranı (yüzde). */
    discountRate: number;
    /** İndirimli fişlerde ortalama indirim oranı (yüzde). */
    avgDiscountPct: number;
    /** İndirimli fişlerin bütün fişlere oranı (yüzde). */
    discountedShare: number;
    highCount: number;
  };
  bands: { label: string; receipts: number; discountTotal: number; share: number }[];
  staff: { membershipId: string | null; name: string | null; receipts: number; discountTotal: number; avgPct: number; share: number }[];
  branches: { branchId: string; branchName: string; receipts: number; discountTotal: number; avgPct: number; share: number }[];
  days: { day: string; receipts: number; discountTotal: number }[];
}

/** Şubenin şüpheli işlem kuralları. Tutarlar kuruş, oran yüzde. */
export interface SaleAlertRules {
  notifyEnabled: boolean;
  cancelEnabled: boolean;
  cancelMinTotal: number;
  returnEnabled: boolean;
  returnMinTotal: number;
  discountEnabled: boolean;
  discountMinPct: number;
  discountMinTotal: number;
  /** Alan yoksa sunucu ikram ve ödenmez kuralını tanımıyordur. */
  treatEnabled?: boolean;
  treatMinTotal?: number;
  unpaidEnabled?: boolean;
  unpaidMinTotal?: number;
}

export interface SaleAlertBranchSettings {
  branchId: string;
  branchName: string;
  businessId: string;
  businessName: string;
  /** false: şube varsayılan kuralları kullanıyor. */
  custom: boolean;
  canManage: boolean;
  rules: SaleAlertRules;
  /** Seçilen bildirim alıcıları; boşsa şubenin satışlarını gören herkes. */
  notifyMemberIds?: string[];
  /** Seçilenlerden bildirimi alabilecek kişi sayısı; seçim yoksa null. */
  activeRecipientCount?: number | null;
  updatedAt: string | null;
}

export interface SaleAlertSettings {
  defaults: SaleAlertRules;
  /** Sunucu fişlere sıra dışılık puanı veriyor; eski sunucuda alan yoktur. */
  oddity?: boolean;
  branches: SaleAlertBranchSettings[];
}

export interface StaffSalesRow {
  membershipId: string | null;
  name: string;
  mapped: boolean;
  net: number;
  receipts: number;
  avgBasket: number;
  itemsPerReceipt: number;
  discount: number;
  share: number;
  /** İkram adedi ve liste değeri; silinen kalem adedi ve tutarı (atık hariç), atık tutarı (kuruş). */
  treatQty: number;
  treatValue: number;
  removedQty: number;
  removedValue: number;
  wasteValue: number;
}

/** Satış kırılımları (yoğunluk, garson, KDV, indirim). Tutarlar kuruş. */
export interface SalesBreakdown extends SalesCurrency {
  period: { from: string; to: string; timeZone: string };
  /** weekday: 1 = Pazartesi … 7 = Pazar; avgNet: o günlerin ortalaması. */
  heatmap: { weekday: number; hour: number; net: number; receipts: number; avgNet: number; avgReceipts: number }[];
  weekdays: { weekday: number; label: string; days: number; net: number; receipts: number; avgNet: number; avgReceipts: number }[];
  staff: StaffSalesRow[];
  tax: { rateBp: number | null; label: string; gross: number; base: number | null; tax: number | null }[];
  taxTotals: { gross: number; base: number; tax: number; unknownGross: number; /** Oranı eşlemeden tanımlanabilecek satırlar. */ unknownLines?: number };
  discount: { total: number; receipts: number; rate: number };
}

/** Tek ürünün satış ayrıntısı. */
export interface SalesProductDetail extends SalesCurrency {
  period: { from: string; to: string; timeZone: string };
  previousPeriod: { from: string; to: string };
  name: string;
  code: string | null;
  category: string | null;
  quantity: number;
  revenue: number;
  receipts: number;
  avgPrice: number;
  previous: { quantity: number; revenue: number | null };
  change: { quantity: number | null; revenue: number | null };
  revenueShare: number;
  receiptShare: number;
  days: { day: string; quantity: number; revenue: number }[];
  hours: { hour: number; quantity: number }[];
  branches: { branchId: string; branchName: string; quantity: number; revenue: number }[];
  staff: { membershipId: string | null; name: string; mapped: boolean; quantity: number; revenue: number }[];
}

// ---- Genel bakış: günlük satış ve personel maliyeti ----

/** Bir günün satış özeti. Tutarlar kuruş. */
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

/** Bir günün personel maliyeti. ratio: maliyetin net ciroya oranı (%), ciro görülemiyorsa null. */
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

export interface DailyOverview extends SalesCurrency {
  currencyTotals?: { currency: string; net: number; receipts: number }[];
  laborCurrency?: string | null;
  laborCurrencies?: string[];
  day: string;
  previousDay: string;
  lastWeekDay: string;
  timeZone: string;
  isToday: boolean;
  asOf: string;
  sales: { lastSaleAt: string | null; total: DaySales; branches: (UnitRef & DaySales)[]; hourly?: HourlySales | null } | null;
  labor: {
    total: { day: DayLabor; previousDay: DayLabor; lastWeek: DayLabor };
    branches: (UnitRef & { day: DayLabor; previousDay: DayLabor; lastWeek: DayLabor })[];
    missingRates: { membershipId: string; personName: string }[];
  } | null;
  /** Seçilen günün ciro hedefi (hedefi olan şubeler); hedef yoksa null. */
  target?: {
    target: number;
    net: number;
    achievement: number;
    /** Bugün seçiliyse bu saate kadar beklenen ciro (kuruş); geçmiş günde null. */
    expectedNow?: number | null;
    branches: { branchId: string; target: number; net: number; achievement: number; expectedNow?: number | null }[];
  } | null;
}

/** Saatlik net ciro (kuruş), günün başından itibaren 24 saat. */
export interface HourlySales {
  day: number[];
  lastWeek: number[];
  /** Bugün seçiliyse şu anki saat (henüz bitmemiş). */
  currentHour: number | null;
}

export type AttentionSeverity = 'critical' | 'warning' | 'info';
export type AttentionKind =
  | 'COUNT_DIFF'
  | 'SALES_BEHIND'
  | 'NO_SALES'
  | 'OPEN_SHIFT'
  | 'MISSING_CLOCK_OUT'
  | 'BREAK_OVER'
  | 'SHIFT_REQUESTS'
  | 'LEAVE_REQUESTS'
  // 51. aşama: stok, cari ve kasa verisi tazeliği.
  | 'STOCK_CRITICAL'
  | 'INVOICE_OVERDUE'
  | 'INVOICE_AWAITING'
  | 'POS_TILL_OPEN'
  | 'POS_TILL_CASH'
  | 'POS_LONG_OPEN'
  | 'POS_NO_SALE'
  | 'POS_TREAT_RATE'
  | 'POS_CASH_DIFF'
  | 'POS_STALE'
  | 'HANDOVER_OPEN'
  | 'SALE_CANCELLED'
  | 'RECIPE_UNIT'
  | 'COST_RISE';

/** Uyarının dayandığı fiş ya da adisyon (yalnız `detail=true`). Tutar kendi para biriminde, kuruş. */
export interface AttentionReceipt {
  kind: 'TREAT' | 'OPEN' | 'CANCELLED' | 'CANCELLED_AFTER_CLOSE';
  saleId: string | null;
  ticketId: string | null;
  receiptNo: string | null;
  tableName: string | null;
  /** İkram ya da iptal eden, açık adisyonda masanın garsonu; bilinmiyorsa null. */
  personName: string | null;
  staffName: string | null;
  at: string;
  minutes: number | null;
  amount: number;
  currency: string;
  reason: string | null;
  link: string | null;
}

/** Birimi ürünün stok birimine uymayan reçete satırı. */
export interface AttentionRecipe {
  recipeId: string;
  recipeName: string;
  recipeKind: 'MENU' | 'SEMI';
  optionName: string | null;
  productId: string;
  productName: string;
  quantity: number;
  unit: string;
  stockUnit: string;
  reason: 'FAMILY' | 'AMOUNT';
}

/** "Dikkat isteyenler" satırı. Para alanları türüne göre: COUNT_DIFF TL, SALES_BEHIND kuruş. */
export interface AttentionItem {
  id: string;
  kind: AttentionKind;
  severity: AttentionSeverity;
  branchId: string | null;
  branchName: string | null;
  at: string;
  link: string;
  data: Record<string, string | number | null>;
  receipts?: { total: number; items: AttentionReceipt[] };
  recipes?: { total: number; items: AttentionRecipe[] };
}

export interface BranchAttention {
  branchId: string;
  count: number;
  critical: number;
}

/** GET /overview/today */
export interface TodayOverview {
  asOf: string;
  presence: { inside: number; onBreak: number } | null;
  attention: { items: AttentionItem[]; total: number; /** Listeden kesilenler de sayılır; eski sunucuda yok. */ byBranch?: BranchAttention[] };
  /** Alan varsa sunucu `detail=true` isteğini tanır. */
  attentionDetail?: boolean;
}

export type PayType = 'HOURLY' | 'MONTHLY';

/** Bir ücret kaydı. amount ve hourlyCost kuruş; effectiveFrom "YYYY-MM-DD". */
export interface PayRate {
  id: string;
  membershipId: string;
  payType: PayType;
  amount: number;
  monthlyHours: number;
  hourlyCost: number;
  effectiveFrom: string;
  createdAt: string;
}

export interface CurrentPayRate {
  membershipId: string;
  personName: string;
  current: PayRate | null;
  upcoming: PayRate | null;
}

export interface PayRateHistory {
  membershipId: string;
  personName: string;
  rates: PayRate[];
}

/** Personel maliyeti raporunun bir hücresi. Tutarlar kuruş. */
export interface LaborCell {
  cost: number;
  minutes: number;
  plannedCost: number;
  plannedMinutes: number;
  /** Net ciro; ciroyu görme yetkisi yoksa null. */
  net: number | null;
  /** Maliyet / net ciro (%). */
  ratio: number | null;
}

export type LaborEffectKey = 'hours' | 'rate' | 'started' | 'absent' | 'rateGap' | 'hidden';
interface LaborWhySide {
  cost: number;
  minutes: number;
}

/** Personel maliyetinin son iki tam dönem arasındaki farkı; etkilerin toplamı farka eşittir. */
export interface LaborWhy {
  before: LaborCell & { from: string; to: string; label: string };
  after: LaborCell & { from: string; to: string; label: string };
  diff: number;
  effects: { key: LaborEffectKey; effect: number; people: number }[];
  people: { items: { membershipId: string; personName: string; before: LaborWhySide; after: LaborWhySide; diff: number; cause: LaborEffectKey; hours: number; rate: number; /** Ücreti girilmemiş günlerin payı; eski sunucuda yoktur. */ gap?: number; /** Ücretli saatin maliyeti. */ hourly?: { before: number; after: number } | null }[]; rest: { count: number; diff: number } };
  ratio: { before: number; after: number; costOnly: number } | null;
}

export interface LaborCostReport {
  /** Eski sunucuda yoktur; iki tam dönem yoksa null. */
  why?: LaborWhy | null;
  from: string;
  to: string;
  groupBy: 'week' | 'month';
  timeZone: string;
  asOf: string;
  salesVisible: boolean;
  branches: (UnitRef & LaborCell & { salesVisible: boolean })[];
  total: LaborCell;
  periods: { key: string; label: string; from: string; to: string; total: LaborCell; branches: ({ id: string } & LaborCell)[] }[];
  people: {
    membershipId: string;
    personName: string;
    branchIds: string[];
    cost: number;
    minutes: number;
    plannedCost: number;
    plannedMinutes: number;
    periods: ({ key: string } & LaborCell)[];
  }[];
  hiddenPeople: number;
  missingRates: { membershipId: string; personName: string }[];
}

export type SalesTargetStatus = 'MET' | 'MISSED' | 'NO_DATA';

/** Şube ciro hedefi. dailyAmounts pazartesi..pazar, kuruş; 0 o gün hedef yok. */
export interface SalesTarget {
  dailyAmounts: number[];
  alertEnabled: boolean;
  alertThresholdPct: number;
  checkHour: number;
  openHour: number;
  closeHour: number;
  intradayEnabled: boolean;
  intradayThresholdPct: number;
  intradayFromHour: number;
  /** 0: kapalı. */
  noSalesMinutes: number;
  updatedAt: string;
}

export type SalesAlertKind = 'BEHIND_TARGET' | 'NO_SALES';

export interface BranchSalesTarget {
  branchId: string;
  branchName: string;
  businessId: string;
  businessName: string;
  timeZone: string;
  /** Hedefin ve satış tutarlarının birimi; eski sunucuda gelmez. */
  currency?: string;
  canManage: boolean;
  target: SalesTarget | null;
  recent: { day: string; target: number; net: number; status: SalesTargetStatus; achievement: number }[];
  /** Kasa bağlantısı son 7 günde veri gönderdi mi: gün içi uyarılar yalnızca bunda çalışır. */
  live: boolean;
  alerts: { day: string; kind: SalesAlertKind; net: number; expected: number | null; at: string }[];
}

export interface NotificationCategoryPref {
  code: 'SALES' | 'REPORTS' | 'SHIFTS' | 'TASKS' | 'LEAVES' | 'COUNTS' | 'PERSONNEL' | 'DOC_ACKS' | 'WEEKLY_SUMMARY' | 'ASSISTANT_BRIEF' | 'ASSISTANT_REPLIES' | 'CATALOG' | 'RESERVATIONS' | 'ACCOUNT';
  label: string;
  description: string;
  /** Hesapla ilgili bildirimler kapatılamaz. */
  locked: boolean;
  inApp: boolean;
  push: boolean;
  /** E-postayla da gelsin mi (Hesap kategorisi her zaman). */
  email: boolean;
}

export type QuietMode = 'DIGEST' | 'SKIP';

/** Sessiz saatler: bu aralıkta telefona ve e-postaya bildirim gitmez. */
export interface QuietHours {
  enabled: boolean;
  /** "22:00" */
  start: string;
  end: string;
  timeZone: string;
  /** DIGEST: aralık bitince toplu gönder; SKIP: hiç gönderme. */
  mode: QuietMode;
}

export interface NotificationPreferences {
  categories: NotificationCategoryPref[];
  /** Asistan planı, erişilebilen şubeler ve bir sonraki kontrol. Eski sunucularda yok. */
  assistantBrief?: {
    enabled: boolean; branchId: string | null; sendHour: number; risksOnly: boolean;
    /** Aynı özete eklenen öteki şubeler. Alan yoksa sunucu yalnız tek şube tanır. */
    moreBranchIds?: string[];
  };
  /** Özete eklenmiş olup şu an giremeyen şube sayısı (yetki, arşiv, saat dilimi). */
  assistantBriefMissing?: number;
  /** Bir özete giren en çok şube, ana şube dahil. */
  assistantBriefMax?: number;
  assistantBriefBranches?: { id: string; businessName: string; name: string; timezone: string; cutoffHour: number }[];
  assistantBriefNextAt?: string | null;
  /** Ay sonu önerisi; şube listesi `assistantBriefBranches`. Eski sunucularda yok. */
  assistantMonthly?: { enabled: boolean; branchId: string | null; comment: boolean };
  assistantMonthlyNextAt?: string | null;
  /** Hemen öneri alınabilecek kapanmış aylar (YYYY-AA), şube başına. Eski sunucularda yok. */
  assistantMonthlyChoices?: { branchId: string; from: string; to: string }[];
  /** Seçili şubeye şu an erişilemiyor. Kimliği yanıtta gizlenir. */
  assistantBriefPaused?: boolean;
  /** Bildirim alabilen kayıtlı telefon sayısı. */
  devices: number;
  /** Sunucuda telefon bildirimi gönderimi açık mı. */
  pushEnabled: boolean;
  /** Sunucuda e-posta bildirimi açık mı. */
  emailEnabled: boolean;
  quietHours: QuietHours;
  /** Tür bazında sessize alınanlar (yalnız şu an sessiz olanlar). */
  mutedKinds?: MutedKind[];
}

/** Sessizdeki bir bildirim türü. */
export interface MutedKind {
  kind: string;
  /** Bitiş anı; null: süresiz. */
  until: string | null;
  /** Bu türden son gelen bildirimin başlığı. */
  sample: string | null;
}

/** Şubenin sessiz saatleri (şubeyle ilgili bildirimler için). */
export interface BranchQuietHours {
  branchId: string;
  timeZone: string;
  enabled: boolean;
  /** Ciro hedefindeki çalışma saatlerinin dışında sessiz. */
  useOpenHours: boolean;
  start: string;
  end: string;
  mode: QuietMode;
  openHours: { open: string; close: string; crossesMidnight: boolean } | null;
  closedWindow: { start: string; end: string } | null;
}

// --- Puantaj (30. aşama) ---------------------------------------------------

export interface TimesheetSettings {
  /** Günlük normal çalışma (dk); null: sınır yok. */
  dailyLimitMinutes: number | null;
  /** Haftalık normal çalışma (dk); null: sınır yok. */
  weeklyLimitMinutes: number | null;
  /** 1 pazartesi … 7 pazar; null: hafta tatili yok. */
  weeklyRestDay: number | null;
  overtimeRatePct: number;
  restDayRatePct: number;
  holidayRatePct: number;
}

export type TimesheetDayStatus = 'WORK' | 'LEAVE' | 'ABSENT' | 'HOLIDAY' | 'REST' | 'NONE';

export interface TimesheetCell {
  day: string;
  status: TimesheetDayStatus;
  netMinutes: number;
  regularMinutes: number;
  overtimeMinutes: number;
  restDayWorkMinutes: number;
  holidayWorkMinutes: number;
  leaveType: string | null;
  restDay: boolean;
  holiday: string | null;
  open: boolean;
}

export interface TimesheetTotals {
  workedDays: number;
  netMinutes: number;
  regularMinutes: number;
  overtimeMinutes: number;
  restDayWorkMinutes: number;
  holidayWorkMinutes: number;
  leaveDays: number;
  leaveDaysByType: Record<string, number>;
  absentDays: number;
  restDays: number;
  holidayDays: number;
  openDays: number;
  weightedMinutes: number;
}

export interface TimesheetRow {
  /** Yönetici onaylı / onay bekleyen fazla mesai bildirimleri (41. aşama). */
  approvedOvertimeMinutes?: number;
  pendingOvertimeMinutes?: number;
  membershipId: string;
  personName: string;
  restDay: number | null;
  restDaySource: 'business' | 'person';
  cells: TimesheetCell[];
  totals: TimesheetTotals;
}

export interface Timesheet {
  business: { id: string; name: string };
  businesses: { id: string; name: string }[];
  from: string;
  to: string;
  timeZone: string;
  branches: { id: string; name: string }[];
  settings: TimesheetSettings;
  days: { day: string; weekday: number; holiday: string | null }[];
  leaveTypes: string[];
  rows: TimesheetRow[];
  totals: {
    people: number;
    workedDays: number;
    netMinutes: number;
    regularMinutes: number;
    overtimeMinutes: number;
    restDayWorkMinutes: number;
    holidayWorkMinutes: number;
    leaveDays: number;
    absentDays: number;
    weightedMinutes: number;
    /** Yönetici onaylı / onay bekleyen fazla mesai bildirimleri (41. aşama). */
    approvedOvertimeMinutes?: number;
    pendingOvertimeMinutes?: number;
  };
}

export interface TimesheetSettingsView {
  businessId: string;
  settings: TimesheetSettings;
  isDefault: boolean;
  canEdit: boolean;
  holidays: { id: string; date: string; name: string }[];
  restDays: { membershipId: string; personName: string; restDay: number }[];
}

// ---- Vardiya şablonları (32. aşama) ----

export interface ShiftTemplateSlot {
  id: string;
  /** 1 = Pazartesi … 7 = Pazar */
  weekday: number;
  start: string;
  end: string;
  overnight: boolean;
  headcount: number;
  label: string | null;
  membershipId: string | null;
  personName: string | null;
  /** Kişi hâlâ aktif mi (kişisiz satırda null). */
  personActive: boolean | null;
}

export interface ShiftTemplate {
  id: string;
  branchId: string;
  branchName: string;
  name: string;
  note: string | null;
  slots: ShiftTemplateSlot[];
  shiftCount: number;
  openCount: number;
  totalHours: number;
  lastAppliedWeek: string | null;
  lastAppliedAt: string | null;
  canManage: boolean;
}

export interface ShiftTemplateSlotInput {
  weekday: number;
  start: string;
  end: string;
  headcount?: number;
  label?: string;
  membershipId?: string;
}

export type ShiftTemplateMode = 'ADD' | 'REPLACE';

export interface ShiftTemplatePlan {
  /** Hafta kopyalarken null. */
  templateId: string | null;
  templateName: string;
  /** Kopyalamada kaynak haftanın Pazartesisi. */
  fromWeek?: string;
  branchId: string;
  branchName: string;
  weekStart: string;
  mode: ShiftTemplateMode;
  items: {
    day: string;
    weekday: number;
    startsAt: string;
    endsAt: string;
    label: string | null;
    membershipId: string | null;
    personName: string | null;
    action: 'SHIFT' | 'OPEN' | 'SKIP';
    reason: string | null;
    availability: AvailabilityCheck | null;
  }[];
  existing: {
    id: string;
    membershipId: string;
    personName: string;
    startsAt: string;
    endsAt: string;
    note: string | null;
    action: 'KEEP' | 'REMOVE';
    protectedReason: string | null;
  }[];
  existingOpen: { id: string; startsAt: string; endsAt: string; note: string | null; applicantCount: number; action: 'KEEP' | 'CANCEL' }[];
  counts: { shifts: number; openShifts: number; skipped: number; removed: number; kept: number; cancelledOpen: number; warnings: number };
  needsConfirmation: boolean;
  /** Yalnız taslağa yazma yanıtında: yazılan taslak sayısı ve atlanan satırlar. */
  target?: 'draft' | 'publish';
  drafted?: number;
  /** Yazılan taslaklardan kişisi atanmamış olanlar. */
  draftUnassigned?: number;
  draftSkipped?: { membershipId: string | null; personName: string | null; startsAt: string; endsAt: string; reason: string }[];
  draftWarnings?: number;
}

// ---- Gün sonu kör sayım (33. aşama) ----

export type CountItemKind = 'CASH' | 'ITEM';
export type CountExpectation = 'NONE' | 'PREVIOUS' | 'SALES';
export type CountNoExpectedReason = 'NOT_TRACKED' | 'SALES_MODULE_OFF' | 'NO_PREVIOUS' | 'NO_PRODUCT_MATCH';

/** Personelin gördüğü kalem: beklenen değere dair bir şey yok. */
export interface StaffCountItem {
  id: string;
  kind: CountItemKind;
  name: string;
  unit: string | null;
}

export interface MyCounts {
  branches: {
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
  }[];
}

export interface CountTemplateItem {
  id: string;
  kind: CountItemKind;
  name: string;
  unit: string | null;
  expectation: CountExpectation;
  expectationLabel: string;
  productMatch: string[];
  /** TL. */
  openingAmount: number | null;
  /** Nakitte TL, üründe birim. */
  tolerance: number | null;
}

export interface CountTemplate {
  id: string;
  businessId: string;
  businessName: string;
  branchId: string | null;
  branchName: string | null;
  name: string;
  canEdit: boolean;
  items: CountTemplateItem[];
  updatedAt: string;
}

export interface CountEntryView {
  id: string;
  itemId: string;
  kind: CountItemKind;
  name: string;
  unit: string | null;
  expectation: CountExpectation;
  counted: number;
  received: number | null;
  openingAmount: number | null;
  cashOutTotal: number | null;
  cashOuts: { amount: number; note: string }[];
  previous: { value: number; at: string | null } | null;
  sales: { from: string; to: string; value: number; receipts: number; missingPayment: number | null } | null;
  expected: number | null;
  difference: number | null;
  tolerance: number | null;
  flagged: boolean;
  reason: CountNoExpectedReason | null;
  reasonText: string | null;
}

export interface CountSessionView {
  id: string;
  businessId: string;
  businessName: string;
  branchId: string;
  branchName: string;
  templateId: string;
  templateName: string;
  businessDate: string;
  countedBy: { id: string; name: string };
  submittedAt: string;
  note: string | null;
  status: 'ACTIVE' | 'VOIDED';
  voided: { at: string | null; byName: string | null; reason: string | null } | null;
  entries: CountEntryView[];
  summary: { items: number; flagged: number; cashDifference: number | null };
}

export interface CountReport {
  from: string;
  to: string;
  salesModuleOn: boolean;
  sessions: CountSessionView[];
  totals: { sessions: number; flaggedSessions: number; flaggedItems: number; cashDifference: number | null };
}

// ---- Prim ve hedef (35. aşama) ----

export type BonusPlanKind = 'TARGET' | 'POINTS';
/** CUSTOM: serbest tarih aralığı (38. aşama). */
export type BonusPeriod = 'WEEKLY' | 'MONTHLY' | 'CUSTOM';
/** Hedef türü (38. aşama): genel, ürün, kategori, ödeme tipi. */
export type BonusTargetScope = 'ALL' | 'PRODUCT' | 'CATEGORY' | 'PAYMENT';
export type BonusPlanState = 'ACTIVE' | 'PAST' | 'DELETED';
/** LOYALTY_MEMBERS: dönemde kişinin kaydettiği yeni sadakat üyesi sayısı (SHIFT: kaydedene; BRANCH: üyeliğin açıldığı şubenin toplamı). */
/** SUBSCRIPTIONS (kapatma turu, P14): plandaki abonelik ürünlerinin satış adedi + yeni sadakat üyesi. */
export type BonusMetric = 'REVENUE' | 'QUANTITY' | 'RECEIPTS' | 'LOYALTY_MEMBERS' | 'SUBSCRIPTIONS';
export type BonusUnavailable = 'SALES_MODULE_OFF' | 'LOYALTY_MODULE_OFF' | null;
export type BonusAttribution = 'SHIFT' | 'BRANCH';

/** Kademe: `min`/`max` metrik biriminde (ciroda TL). Ciroda `rate` yüzde, adet ve fişte birim başına TL. */
export interface BonusTier {
  min: number;
  max: number | null;
  rate: number;
  fixed: number;
}

export interface BonusPointRule {
  match: string[];
  points: number;
}

export interface BonusReward {
  points: number;
  label: string;
}

export interface BonusPlan {
  businessToday?: string;
  id: string;
  businessId: string;
  businessName: string;
  branchId: string | null;
  branchName: string | null;
  name: string;
  kind: BonusPlanKind;
  kindLabel: string;
  period: BonusPeriod;
  periodLabel: string;
  metric: BonusMetric;
  metricLabel: string;
  attribution: BonusAttribution;
  attributionLabel: string;
  productMatch: string[];
  // ---- 38. aşama: hedef türü, tarih aralığı, durum ----
  targetScope?: BonusTargetScope;
  targetScopeLabel?: string | null;
  categoryMatch?: string[];
  paymentMethods?: string[];
  startsOn?: string | null;
  endsOn?: string | null;
  state?: BonusPlanState;
  archivedAt?: string | null;
  roleIds: string[];
  roleNames: string[];
  memberIds: string[];
  tiers: BonusTier[];
  pointsPerTask: number;
  productPoints: BonusPointRule[];
  rewards: BonusReward[];
  createdAt: string;
  updatedAt: string;
  /** Liste yanıtında: içinde bulunulan dönemin özeti. */
  current?: {
    periodStart: string;
    periodEnd: string;
    label: string;
    people: number;
    totalAmount: number | null;
    rewardsEarned: number | null;
    salesUnavailable: BonusUnavailable;
  };
}

export interface BonusPayout {
  id: string;
  rewardPoints: number;
  rewardLabel: string | null;
  value: number;
  /** TL. */
  amount: number;
  paidAt: string;
  paidByName: string;
  note: string | null;
}

export interface BonusNext {
  index: number;
  min: number;
  remaining: number;
}

export interface BonusMemberResult {
  membershipId: string;
  name: string;
  roleName: string;
  value: number | null;
  tierIndex?: number;
  countedValue?: number;
  amount?: number;
  next?: BonusNext | null;
  salesPoints?: number | null;
  taskPoints?: number;
  /** Bitirilip onay bekleyen görevlerin puanı; toplama dahil değildir. Eski sunucuda yok. */
  pendingTaskPoints?: number;
  manualPoints?: number;
  rewardsEarned?: BonusReward[];
  nextReward?: (BonusReward & { remaining: number }) | null;
  payouts: BonusPayout[];
}

export interface BonusResults {
  plan: BonusPlan;
  period: { start: string; end: string; label: string; ended: boolean; current: boolean };
  /** Tarih aralıklı hedefte önceki dönem yoktur. */
  previous: string | null;
  next: string | null;
  salesUnavailable: BonusUnavailable;
  salesUnavailableText: string | null;
  unattributed: number | null;
  totals: { people: number; amount?: number; paid?: number; unpaid?: number; rewardsEarned?: number; rewardsGiven?: number; pendingTaskPoints?: number };
  members: BonusMemberResult[];
}

export interface BonusAdjustment {
  id: string;
  membershipId: string;
  name: string;
  points: number;
  reason: string;
  businessDate: string;
  createdByName: string;
  createdAt: string;
}

export interface MyBonusPeriod {
  periodStart: string;
  periodEnd: string;
  label: string;
  ended: boolean;
  salesUnavailable: BonusUnavailable;
  /** Değer neden hesaplanamıyor (modül kapalı). */
  salesUnavailableText?: string | null;
  value: number | null;
  // Hedef
  tierIndex?: number;
  amount?: number;
  next?: BonusNext | null;
  status?: 'PAID' | 'UNPAID' | 'NONE';
  paidAmount?: number | null;
  paidAt?: string | null;
  // Puan
  salesPoints?: number | null;
  taskPoints?: number;
  /** Bitirilip onay bekleyen görevlerin puanı; toplama dahil değildir. Eski sunucuda yok. */
  pendingTaskPoints?: number;
  manualPoints?: number;
  rewardsEarned?: (BonusReward & { given: boolean })[];
  nextReward?: (BonusReward & { remaining: number }) | null;
}

export interface MyBonusPlan {
  businessToday?: string;
  id: string;
  name: string;
  kind: BonusPlanKind;
  kindLabel: string;
  period: BonusPeriod;
  periodLabel: string;
  metric: BonusMetric | null;
  metricLabel: string | null;
  attribution: BonusAttribution;
  attributionLabel: string;
  businessName: string;
  branchName: string | null;
  productMatch: string[];
  targetScope?: BonusTargetScope | null;
  targetScopeLabel?: string | null;
  categoryMatch?: string[];
  paymentMethods?: string[];
  tiers: BonusTier[];
  pointsPerTask: number;
  productPoints: BonusPointRule[];
  rewards: BonusReward[];
  current: MyBonusPeriod;
  history: MyBonusPeriod[];
}

export interface MyBonus {
  plans: MyBonusPlan[];
}

/** Yönetici: bir kişinin etkin planları ve ilerlemesi (`GET /bonus/people/:id`). */
export interface PersonBonus {
  membershipId: string;
  plans: MyBonusPlan[];
}

// ---- Kasa bağlantı merkezi (34. aşama) ----

export type PosMappingKind = 'CATEGORY' | 'PRODUCT' | 'TAX' | 'PAYMENT' | 'STAFF';
export type PaymentKey = 'CASH' | 'CARD' | 'MEAL_CARD' | 'ONLINE' | 'OTHER';

export interface PosAdapterInfo {
  key: string;
  label: string;
  note: string | null;
}

export interface PosSyncInfo {
  everyMinutes: number | null;
  paused: boolean;
  nextAt: string | null;
  lastAt: string | null;
  lastOkAt: string | null;
  lastError: string | null;
  failures: number;
  lastRun: { at: string; ok: boolean; created: number; updated: number; dayCloses: number; requests: number; done: boolean; error?: string } | null;
  config: { startDate?: string; endDate?: string; storeGoId?: string; baseUrl?: string; restaurantId?: string | null; startFrom?: string | null; maxDetailsPerRun?: number } | null;
  secretHint: string | null;
}

export interface PosSource {
  id: string;
  name: string;
  kind: SalesSourceKind;
  adapter: string | null;
  adapterLabel: string | null;
  businessId: string;
  businessName: string;
  branchId: string | null;
  branchName: string | null;
  salesCount: number;
  lastDataAt: string | null;
  staleAfterMinutes: number | null;
  stale: boolean;
  reconcileToleranceTl: number;
  sync: PosSyncInfo | null;
  unmapped: Partial<Record<PosMappingKind, number>>;
  uncategorizedItems30d: number;
  /** 52. aşama alanları; eski sunucu yanıtlarında bulunmayabilir. "Koptu" eşiği (dakika); null: kapalı. */
  downAfterMinutes?: number | null;
  down?: boolean;
  paused?: boolean;
  pausedAt?: string | null;
  pauseReason?: string | null;
  today?: SourceCounters | null;
  agents?: { total: number; ok: number; late: number; down: number };
}

export interface PosOverview {
  adapters: PosAdapterInfo[];
  sources: PosSource[];
}

export interface PosMappingItem {
  id: string;
  kind: PosMappingKind;
  kindLabel: string;
  externalKey: string;
  externalLabel: string;
  seenCount: number;
  lastSeenAt: string | null;
  ignored: boolean;
  auto: boolean;
  mapped: boolean;
  categoryId: string | null;
  taxRate: number | null;
  paymentMethod: PaymentKey | null;
  membershipId: string | null;
  memberDisabled: boolean;
  target: { id: string | null; label: string | null; via?: string };
  suggestion: { id: string; name: string } | null;
}

export interface PosMappingList {
  source: { id: string; name: string; kind: SalesSourceKind; businessId: string; branchId: string | null; branchName: string | null };
  categories: { id: string; name: string }[];
  members: { id: string; name: string }[];
  paymentMethods: { key: PaymentKey; label: string }[];
  items: PosMappingItem[];
}

export interface ProductCategory {
  id: string;
  name: string;
  sortOrder: number;
}

export interface PosDayCloseEntry {
  id: string;
  zNo: string | null;
  total: number;
  receiptCount: number | null;
  cashTotal: number | null;
  cardTotal: number | null;
  origin: 'MANUAL' | 'PUSH' | 'PULL';
  note: string | null;
  enteredByName: string | null;
  createdAt: string;
}

export interface PosDayCloseGroup {
  branchId: string;
  branchName: string;
  businessDate: string;
  sourceId: string | null;
  sourceName: string | null;
  zTotal: number;
  zReceipts: number | null;
  ourTotal: number;
  ourReceipts: number;
  diff: number;
  status: 'OK' | 'MISMATCH';
  toleranceTl: number;
  closes: PosDayCloseEntry[];
}

export interface PosFlaggedReceipt {
  id: string;
  receiptNo: string;
  soldAt: string;
  branchId: string;
  branchName: string;
  sourceName: string;
  staffName: string | null;
  total: number;
  paid: number | null;
  lines: number | null;
  discount: number;
  issues: { code: string; label: string }[];
}

// ---- Genel bakış: günün ekibi ----

export type TeamShiftState = 'PLANNED' | 'UPCOMING' | 'NOT_ARRIVED' | 'WORKING' | 'ON_BREAK' | 'DONE' | 'ABSENT' | 'ON_LEAVE';

/** Süren mola; sınırı aşıldıysa `over`. */
export interface TeamBreak {
  startedAt: string;
  limitMinutes: number | null;
  over: boolean;
  overMinutes: number;
}

export interface TeamShift {
  id: string;
  branchId: string;
  branchName: string;
  membershipId: string;
  personName: string;
  roleName: string;
  startsAt: string;
  endsAt: string;
  note: string | null;
  state: TeamShiftState;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  firstClockIn: string | null;
  lastClockOut: string | null;
  break?: TeamBreak | null;
}

export interface TeamUnplanned {
  membershipId: string;
  personName: string;
  roleName: string;
  branchId: string;
  branchName: string;
  firstClockIn: string;
  lastClockOut: string | null;
  onBreak: boolean;
  break?: TeamBreak | null;
}

export interface TeamTasks {
  total: number;
  done: number;
  open: number;
  overdue: number;
  photoPending: number;
  branches: { branchId: string; branchName: string; total: number; done: number; overdue: number }[];
  next: { id: string; title: string; branchName: string; dueAt: string | null; assigneeName: string | null }[];
  /** Günün en son biten görevleri (en çok 20). */
  completed?: { id: string; title: string; branchName: string; completedAt: string; completedByName: string | null; note: string | null }[];
}

/** /overview/team: her bölüm kendi izniyle gelir; izin yoksa null. */
export interface TeamDay {
  day: string;
  isToday: boolean;
  timeZone: string;
  asOf: string;
  graceMinutes: number;
  statusKnown: boolean;
  shifts: TeamShift[] | null;
  unplanned: TeamUnplanned[] | null;
  counts: {
    planned: number;
    working: number;
    onBreak: number;
    late: number;
    notArrived: number;
    absent: number;
    onLeave: number;
    unplanned: number;
  } | null;
  tasks: TeamTasks | null;
}

// ---------------------------------------------------------------------------
// Belge ve sözleşme onayı (45. aşama)
// ---------------------------------------------------------------------------

export type AckDocumentStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
export type AckPersonState = 'INFO' | 'CONFIRMED' | 'REJECTED' | 'OVERDUE' | 'PENDING';
export type AckResponseKind = 'QUESTION' | 'REJECTION';

export interface AckType {
  id: string;
  name: string;
  builtIn?: boolean;
}

export interface AckAudience {
  all: boolean;
  businessIds: string[];
  branchIds: string[];
  roleIds: string[];
  membershipIds: string[];
}

export interface AckProgress {
  total: number;
  confirmed: number;
  pending: number;
  overdue: number;
  rejected: number;
  percent: number;
}

export interface AckFile {
  name: string;
  mime: string;
  size: number;
}

export interface AckVersionContent {
  id: string;
  number: number;
  title: string;
  body: string;
  changeNote: string | null;
  file: AckFile | null;
  contentHash: string | null;
  requiresReconfirm: boolean;
  publishedAt: string | null;
  publishedByName: string | null;
  updatedAt: string;
}

export interface AckDocumentSummary {
  id: string;
  title: string;
  type: { id: string; name: string } | null;
  status: AckDocumentStatus;
  requiresConfirmation: boolean;
  dueDate: string | null;
  lateJoinerDays: number;
  reconfirmOnNewVersion: boolean;
  audience: AckAudience;
  audienceSummary: string;
  audienceCount: number;
  currentVersion: { id: string; number: number; publishedAt: string; publishedByName: string | null; hasFile: boolean } | null;
  baselineVersionNumber: number | null;
  hasDraft: boolean;
  progress: AckProgress | null;
  openResponses: number;
  createdByName: string;
  createdAt: string;
  publishedAt: string | null;
  archivedAt: string | null;
  lastReminderAt: string | null;
  reminderCount: number;
  reminderWaitMinutes: number;
  remindable: number;
  canManage: boolean;
  canRemind: boolean;
  canViewRecords: boolean;
}

export interface AckDocumentList {
  documents: AckDocumentSummary[];
  totals: { published: number; draft: number; archived: number; pending: number; overdue: number; openResponses: number };
  canCreate: boolean;
  canViewRecords: boolean;
}

export interface AckResponseView {
  id: string;
  membershipId?: string;
  personName?: string;
  kind: AckResponseKind;
  note: string;
  versionNumber: number;
  createdAt: string;
  answer: string | null;
  answeredAt: string | null;
  answeredByName: string | null;
  canAnswer?: boolean;
}

export interface AckDocumentDetail extends AckDocumentSummary {
  current: AckVersionContent | null;
  draft: AckVersionContent | null;
  versions: {
    id: string;
    number: number;
    title: string;
    changeNote: string | null;
    requiresReconfirm: boolean;
    publishedAt: string;
    publishedByName: string | null;
    contentHash: string;
    hasFile: boolean;
    confirmations: number;
  }[];
  responses: AckResponseView[];
  statement: string;
  legalNote: string;
}

export interface AckOptions {
  types: AckType[];
  canTargetAll: boolean;
  canTargetRolesAlone: boolean;
  canManageTypes: boolean;
  businesses: { id: string; name: string }[];
  branches: { id: string; name: string; businessId: string; businessName: string }[];
  roles: { id: string; name: string }[];
  members: { id: string; name: string; roleId: string; roleName: string; isOwner: boolean; branchIds: string[] }[];
  statement: string;
  legalNote: string;
  maxFileMb: number;
}

export interface AckRecordRow {
  membershipId: string;
  name: string;
  roleId: string | null;
  roleName: string;
  branchIds: string[];
  businessIds: string[];
  branchNames: string[];
  joinedAt: string | null;
  inAudience: boolean;
  state: AckPersonState;
  stateLabel: string;
  dueDate: string | null;
  openedAt: string | null;
  confirmation: {
    id: string;
    recordNo: string;
    versionNumber: number;
    outdated: boolean;
    confirmedAt: string;
    ip: string | null;
    userAgent: string | null;
    contentHash: string;
    method: string;
  } | null;
  lastResponse: { id: string; kind: AckResponseKind; note: string; createdAt: string; versionNumber: number; answered: boolean } | null;
}

export interface AckRecords {
  document: { id: string; title: string; status: AckDocumentStatus; requiresConfirmation: boolean; currentVersionNumber: number | null; dueDate: string | null };
  progress: AckProgress;
  rows: AckRecordRow[];
  filters: { roles: { id: string; name: string }[]; branches: { id: string; name: string }[] };
  legalNote: string;
}

export interface AckPersonRecord {
  account: { name: string };
  document: { id: string; title: string; type: { id: string; name: string } | null; status: AckDocumentStatus };
  person: { membershipId: string; name: string; roleName: string; branchNames: string[] };
  confirmations: {
    id: string;
    recordNo: string;
    versionNumber: number;
    versionTitle: string;
    versionBody: string;
    versionFile: { name: string; sha256: string } | null;
    versionPublishedAt: string | null;
    personName: string;
    statement: string;
    method: string;
    openedAt: string | null;
    confirmedAt: string;
    ip: string | null;
    userAgent: string | null;
    contentHash: string;
    hashMatches: boolean;
  }[];
  responses: AckResponseView[];
  timeZone: string;
  generatedAt: string;
  legalNote: string;
}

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
  confirmation: { recordNo: string; versionNumber: number; confirmedAt: string; contentHash: string } | null;
  canConfirm: boolean;
}

export interface MyAckDocuments {
  documents: MyAckDocument[];
  pendingCount: number;
  overdueCount: number;
}

export interface MyAckDocumentDetail extends MyAckDocument {
  version: { id: string; number: number; title: string; body: string; changeNote: string | null; publishedAt: string; file: AckFile | null };
  openedAt: string | null;
  history: { recordNo: string; versionNumber: number; confirmedAt: string; contentHash: string }[];
  responses: AckResponseView[];
  canRespond: boolean;
  canReject: boolean;
  statement: string;
  legalNote: string;
}

export interface AckConfirmResult {
  recordNo: string;
  versionNumber: number;
  confirmedAt: string;
  contentHash: string;
}

/** GET /shifts/week-summary: vardiya planının haftalık özeti. */
export interface ShiftWeekSummary {
  /** İşletmenin para birimi; eski sunucuda yok (TL). */
  currency?: string;
  branchId: string;
  weekStart: string;
  timeZone: string;
  weeklyLimitMinutes: number | null;
  costVisible: boolean;
  salesVisible: boolean;
  /** Personel maliyeti hedefi (beklenen cironun en çok yüzdesi); yoksa null, eski sunucuda hiç gelmez. */
  laborTargetPct?: number | null;
  lookbackWeeks: number;
  people: {
    membershipId: string;
    personName: string;
    branchMinutes: number;
    weekMinutes: number;
    shiftCount: number;
    overLimit: boolean;
    /** 56. aşama: kişiye geçerli haftalık sınır, kaynağı ve hedef. */
    limitMinutes?: number | null;
    limitSource?: 'PERSON' | 'ROLE' | 'BUSINESS';
    targetMinutes?: number | null;
    workMode?: 'FULL_TIME' | 'PART_TIME' | 'ON_CALL' | null;
  }[];
  leaves: {
    id: string;
    membershipId: string;
    personName: string;
    type: LeaveType;
    status: 'APPROVED' | 'PENDING';
    startDate: string;
    endDate: string;
    days: string[];
    /** 40. aşama; eski sunucu göndermez. */
    startTime?: string | null;
    endTime?: string | null;
    paid?: boolean;
    assigned?: boolean;
    workDays?: number | null;
  }[];
  /** 40. aşama: kişinin hafta tatili (sabit ya da işaretli) ve resmi tatil günleri. */
  offDays?: { membershipId: string; day: string; reason: 'REST' | 'WEEKLY_OFF' | 'HOLIDAY'; weeklyOffId: string | null; name?: string }[];
  days: {
    date: string;
    weekday: number;
    plannedMinutes: number;
    people: number;
    /** Önceki günün vardiyası yazılmış mı. */
    previousPlanned?: boolean;
    coverage: number[];
    plannedCost: number | null;
    expectedNet: number | null;
    expectedHours: number[] | null;
    basisDays: number;
    ratio: number | null;
  }[];
  missingRates: { membershipId: string; personName: string }[];
  totals: { plannedMinutes: number; plannedCost: number | null; expectedNet: number | null; ratio: number | null; overLimit: number };
}

// ---- Personel kartı ve kişi listesi özeti ----

export type MemberNowState = 'WORKING' | 'ON_BREAK' | 'ON_LEAVE' | 'OFF';

export interface MemberNow {
  state: MemberNowState;
  since: string | null;
  branchName: string | null;
  leaveType: LeaveType | null;
}

export interface MemberOverviewRow {
  membershipId: string;
  now: MemberNow;
  workedMinutes: number;
  plannedMinutes: number;
  late: number;
  absent: number;
}

export interface MembersOverview {
  month: string | null;
  people: MemberOverviewRow[];
}

export type ProfileDayStatus = 'ON_TIME' | 'LATE' | 'ABSENT' | 'LEAVE' | 'PLANNED' | 'EXTRA' | 'NONE';

export interface ProfileDay {
  date: string;
  workedMinutes: number;
  plannedMinutes: number;
  status: ProfileDayStatus;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  leaveType: LeaveType | null;
  missingClockOut: boolean;
}

export interface ProfileLeave {
  id: string;
  type: LeaveType;
  status: LeaveStatus;
  startDate: string;
  endDate: string;
  days: number;
  note: string | null;
  createdAt: string;
}

export interface ProfileRate {
  payType: PayType;
  amount: number;
  monthlyHours: number;
  effectiveFrom: string;
}

export interface MemberProfile {
  month: string;
  today: string;
  timeZone: string;
  person: {
    loginType?: Member['loginType'];
    id: string;
    fullName: string;
    email: string;
    phone: string | null;
    status: MembershipStatus;
    role: { id: string; name: string; isOwner: boolean };
    units: { businessId: string | null; branchId: string | null; label: string }[];
    allBranches: boolean;
    memberSince: string;
    self: boolean;
  };
  visible: { attendance: boolean; shifts: boolean; leaves: boolean; pay: boolean; sales: boolean; tasks: boolean };
  now: MemberNow | null;
  attendance: {
    workedMinutes: number;
    plannedMinutes: number;
    workedDays: number;
    breakMinutes: number;
    missingClockOut: number;
    shifts: { total: number; onTime: number; late: number; absent: number; onLeave: number; pending: number; earlyLeave: number; lateMinutes: number; earlyLeaveMinutes: number };
    punctualityPct: number | null;
    averageLateMinutes: number;
    days: ProfileDay[];
    trend: { month: string; workedMinutes: number; plannedMinutes: number }[];
  } | null;
  recent: {
    id: string;
    branchId: string;
    branchName: string;
    clockInAt: string;
    clockOutAt: string | null;
    netMinutes: number;
    breakMinutes: number;
    missingClockOut: boolean;
    method: string;
    manual: boolean;
  }[] | null;
  upcoming: { id: string; branchId: string; branchName: string; startsAt: string; endsAt: string; note: string | null }[] | null;
  leaves: {
    year: number;
    usedByType: { type: LeaveType; days: number }[];
    usedDays: number;
    pending: ProfileLeave[];
    upcoming: ProfileLeave[];
    history: ProfileLeave[];
  } | null;
  pay: { current: ProfileRate | null; upcoming: ProfileRate | null; monthCost: number; plannedCost: number; missingRate: boolean } | null;
  sales: {
    net: number;
    receipts: number;
    averageReceipt: number | null;
    rank: number | null;
    teamSize: number;
    teamAverageNet: number | null;
    days: { date: string; net: number }[];
    topProducts: { name: string; quantity: number; revenue: number }[];
  } | null;
  tasks: { doneThisMonth: number; open: number; overdue: number } | null;
}

// ---------------------------------------------------------------------------
// 52. aşama: olay günlüğü, yerel kasa ajanı, veri API'si
// ---------------------------------------------------------------------------

export interface SourceCounters {
  accepted: number;
  rejected: number;
  dryRun: number;
  lastRejectedAt: string | null;
  lastErrorCode: string | null;
}

export type SourceEventKind = 'PUSH' | 'PRICE_CHANGES' | 'Z_REPORTS' | 'ROWS' | 'PULL' | 'HEARTBEAT' | 'API_WRITE';
export type SourceEventOutcome = 'ACCEPTED' | 'REJECTED' | 'DRY_RUN';

export interface SourceEvent {
  id: string;
  at: string;
  sourceId: string;
  sourceName: string;
  sourceKind: SalesSourceKind | null;
  branchId: string | null;
  branchName: string | null;
  kind: SourceEventKind;
  outcome: SourceEventOutcome;
  rowCount: number | null;
  createdCount: number | null;
  updatedCount: number | null;
  errorCode: string | null;
  message: string | null;
  httpStatus: number | null;
  durationMs: number | null;
  keyPrefix: string | null;
  agentId: string | null;
  agentName: string | null;
  guideTitle: string | null;
}

export interface SourceEventPage {
  items: SourceEvent[];
  nextCursor: string | null;
  totals: { accepted: number; rejected: number; dryRun: number; heartbeat: number };
  reasons: { code: string; count: number; lastAt: string | null; title: string }[];
  from: string;
  to: string;
}

export interface ErrorGuideEntry {
  code: string;
  title: string;
  cause: string;
  steps: string[];
  retryable: boolean;
}

export type PosAgentStatus = 'OK' | 'LATE' | 'DOWN' | 'NEVER';

export interface PosAgentInfo {
  id: string;
  name: string | null;
  sourceId: string;
  sourceName: string;
  sourcePaused: boolean;
  branchId: string;
  branchName: string;
  keyName: string;
  keyPrefix: string;
  keyRevoked: boolean;
  version: string | null;
  hostname: string | null;
  platform: string | null;
  adapter: string | null;
  lastHeartbeatAt: string | null;
  lastReadAt: string | null;
  lastSentAt: string | null;
  queueLength: number;
  lastError: string | null;
  details: Record<string, unknown> | null;
  status: PosAgentStatus;
  createdAt: string;
}

export interface PosAgentSetupResult {
  sourceId: string;
  sourceName: string;
  sourceCreated: boolean;
  keyId: string;
  keyPrefix: string;
  fileName: string;
  config: Record<string, unknown>;
}

export type WebhookDeliveryStatus = 'PENDING' | 'DELIVERED' | 'FAILED' | 'CANCELLED';

export interface WebhookEndpoint {
  id: string;
  name: string;
  url: string;
  events: string[];
  branches: { id: string; name: string }[];
  allBranches: boolean;
  active: boolean;
  pausedReason: 'MANUAL' | 'FAILING' | null;
  consecutiveFailures: number;
  failingSince: string | null;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  /** İmza anahtarı yenilendiyse eskisinin geçerli olduğu son an. */
  previousSecretUntil: string | null;
  pending: number;
  failed: number;
  createdAt: string;
  createdByName: string | null;
}

export interface WebhookList {
  acceptsWebhooks: true;
  /** false: deneme kurulumu, dışarı gönderim kapalı. */
  outboundOpen: boolean;
  events: string[];
  limits: { maxEndpoints: number; timeoutSeconds: number; retryMinutes: number[]; retentionDays: number };
  endpoints: WebhookEndpoint[];
}

/** `secret` yalnız oluşturma ve yenileme yanıtında gelir. */
export interface WebhookSecret {
  id: string;
  secret: string;
  previousSecretUntil?: string | null;
}

export interface WebhookTestResult {
  deliveryId: string;
  eventId: string;
  ok: boolean;
  status: number | null;
  error: string | null;
  durationMs: number;
}

export interface WebhookDelivery {
  id: string;
  eventId: string;
  event: string;
  branchId: string | null;
  status: WebhookDeliveryStatus;
  attempts: number;
  nextAttemptAt: string | null;
  deliveredAt: string | null;
  createdAt: string;
  log: { at: string; durationMs: number; status: number | null; error: string | null }[];
}

export interface WebhookDeliveryDetail extends WebhookDelivery {
  payload: unknown;
}

export type ApiKeyScope = 'READ' | 'READ_WRITE' | 'POS_READ';
export type ApiKeyStatus = 'ACTIVE' | 'EXPIRED' | 'REVOKED';

export interface DataApiKey {
  id: string;
  name: string;
  note: string | null;
  prefix: string;
  scope: ApiKeyScope;
  branches: { id: string; name: string }[];
  allBranches: boolean;
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  archivedAt: string | null;
  createdAt: string;
  createdByName: string | null;
  status: ApiKeyStatus;
  remainingRequests?: number | null;
  today: { requests: number; rejected: number };
  /** Anahtar başına günlük istek tavanı; null: tavan yok. Eski sunucu göndermez. */
  dailyLimit?: number | null;
  /** İzleme kipinin biteceği an; null: hemen engeller. Eski sunucu göndermez. */
  monitorUntil?: string | null;
  /** Seçilmiş veri izinleri; null: satış, personel ve stok. Eski sunucu göndermez. */
  dataGroups?: string[] | null;
  rotatedFromId?: string | null;
  rotatedToId?: string | null;
}

export interface SalesPushKeyInfo {
  id: string;
  name: string;
  prefix: string;
  scope: 'SALES_PUSH';
  branch: { id: string; name: string } | null;
  source: { id: string; name: string; archived: boolean };
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  status: 'ACTIVE' | 'REVOKED';
}

export interface ApiKeyList {
  acceptsDataGroups?: boolean;
  acceptsRotation?: boolean;
  acceptsCatalogGroups?: boolean;
  acceptsOrderGroups?: boolean;
  acceptsTicketCancel?: boolean;
  acceptsPurchases?: boolean;
  acceptsStaffWrite?: boolean;
  acceptsPosActivity?: boolean;
  acceptsTransfers?: boolean;
  acceptsMonitoring?: boolean;
  limits: { perMinute: number; retentionDays: number; prefix: string };
  archivable: number;
  keys: DataApiKey[];
  salesKeys: SalesPushKeyInfo[];
}

export interface CreatedApiKey {
  id: string;
  name: string;
  prefix: string;
  scope: ApiKeyScope;
  expiresAt: string | null;
  createdAt: string;
  key: string;
}

export interface ApiUsage {
  days: number;
  series: { day: string; requests: number; rejected: number; writes: number }[];
  totals: { requests: number; rejected: number; writes: number };
  /** s-ai: anahtar başına kullanım özeti; dönemde isteği olmayan etkin anahtarlar da sıfırla gelir. */
  byKey: {
    keyId: string;
    name: string;
    prefix: string;
    scope?: ApiKeyScope;
    status?: ApiKeyStatus;
    archived?: boolean;
    lastUsedAt?: string | null;
    requests: number;
    rejected: number;
    writes: number;
  }[];
  reasons: { code: string; label: string; count: number }[];
  /** İzleme kipi olmasa engellenecek, ama geçen istekler. */
  watched?: { code: string; label: string; count: number }[];
}

export interface ApiRequestRow {
  id: string;
  at: string;
  keyId: string;
  keyName: string;
  keyPrefix: string;
  method: string;
  path: string;
  status: number;
  ok: boolean;
  /** Geçti; izleme kipi olmasa `reason` nedeniyle engellenecekti. */
  watched?: boolean;
  durationMs: number;
  reason: string | null;
  reasonLabel: string;
  isWrite: boolean;
}

export interface ApiRequestPage {
  items: ApiRequestRow[];
  nextCursor: string | null;
}

export type ApiToolType = 'SALES_PUSH' | 'DATA_API';

export interface ApiWriteRow {
  id: string;
  at: string;
  kind: SourceEventKind;
  tool: { keyId: string | null; name: string; prefix: string; type: ApiToolType };
  rows: number | null;
  created: number | null;
  updated: number | null;
  sourceId: string;
  sourceName: string;
  approvedById: string | null;
  approvedByName: string | null;
  branchId: string | null;
  branchName: string | null;
  via: 'API';
}

export interface ApiWritePage {
  items: ApiWriteRow[];
  nextCursor: string | null;
  filters: { tools: { keyId: string; name: string; prefix: string; type: ApiToolType }[]; approvers: { id: string; name: string }[] };
  from: string;
  to: string;
}

/** İzinde planlanan ile gerçekleşen: izin günlerinde giriş kaydı olan gün ve dakika. */
export interface LeaveActual {
  plannedDays: number;
  elapsedDays: number;
  workedDays: number;
  workedMinutes: number;
  actualDays: number;
  diffDays: number;
}
