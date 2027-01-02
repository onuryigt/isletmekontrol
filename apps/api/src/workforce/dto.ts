import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsLatitude,
  IsLongitude,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import { PERMISSIONS } from '../access/permissions';
import { MAX_COMPLETION_NOTE } from './task-model';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

// ---- Vardiya ----

export class ShiftQueryDto {
  @IsOptional() @IsISO8601() from?: string;
  @IsOptional() @IsISO8601() to?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() membershipId?: string;
}

export class CreateShiftDto {
  @IsUUID() branchId: string;
  @IsUUID() membershipId: string;
  @IsISO8601() startsAt: string;
  @IsISO8601() endsAt: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) note?: string;
  /** 41. aşama: vardiyanın çalışılacağı istasyon. */
  @IsOptional() @IsUUID() stationId?: string | null;
  /** Kişi o saatlerde uygun olmadığını bildirmişse yine de yaz (25. aşama). */
  @IsOptional() @IsBoolean() allowUnavailable?: boolean;
  /** Bütün uyarıları (kısa dinlenme, haftalık sınır, müsaitlik) görüp onayladım (36. aşama). */
  @IsOptional() @IsBoolean() allowWarnings?: boolean;
  /** Süren vardiyasına gelmeyen kişinin yerine: o vardiya. */
  @IsOptional() @IsUUID() coversShiftId?: string;
}

/** Gelmeyenin yerine: başlangıç verilmezse sonraki çeyrek saat. */
export class ShiftCoverQueryDto {
  @IsOptional() @IsISO8601() start?: string;
}

/** Vardiyayı yazmadan önce çakışma ve uyarı önizlemesi (36. aşama). */
export class CheckShiftDto {
  @IsUUID() branchId: string;
  @IsUUID() membershipId: string;
  @IsISO8601() startsAt: string;
  @IsISO8601() endsAt: string;
  /** Düzenlenen vardiya: kendisiyle çakışma sayılmaz. */
  @IsOptional() @IsUUID() exceptShiftId?: string;
  /** Verilirse kişinin istasyon sınırı da denetlenir. */
  @IsOptional() @IsUUID() stationId?: string | null;
}

export class UpdateShiftDto {
  @IsOptional() @IsUUID() membershipId?: string;
  @IsOptional() @IsISO8601() startsAt?: string;
  @IsOptional() @IsISO8601() endsAt?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) note?: string | null;
  @IsOptional() @IsUUID() stationId?: string | null;
  @IsOptional() @IsBoolean() allowUnavailable?: boolean;
  @IsOptional() @IsBoolean() allowWarnings?: boolean;
}

// ---- Giriş-çıkış ----

export class PositionDto {
  @IsOptional() @IsLatitude() latitude?: number;
  @IsOptional() @IsLongitude() longitude?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(100_000) accuracyM?: number;
  /** İkinci onay (41. aşama): çalışanın kabul ettiği durum. */
  @IsOptional() @IsIn(['EARLY_IN', 'LATE_OUT', 'EARLY_OUT']) confirm?: 'EARLY_IN' | 'LATE_OUT' | 'EARLY_OUT';
  /** Geç çıkış onaylanırken: vardiya sonrası süre fazla mesai olarak bildirilsin. */
  @IsOptional() @IsBoolean() overtime?: boolean;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(300) overtimeNote?: string;
}

export class ClockInDto extends PositionDto {
  @IsOptional() @IsBoolean() automaticBranch?: boolean;
  @IsOptional() @IsUUID() branchId?: string;
  /** Çalışılan bölüm; verilmezse kayıt bölümsüz açılır. */
  @IsOptional() @IsUUID() departmentId?: string;
}

// ---- QR ile giriş-çıkış ve kiosk (28. aşama) ----

export class QrScanDto extends PositionDto {
  /** QR'dan okunan metin: kodun kendisi ya da kodu taşıyan bağlantı. */
  @IsString() @Length(10, 500) token: string;
  /** Varsayılan `auto`: açık giriş varsa çıkış, yoksa giriş. */
  @IsOptional() @IsIn(['auto', 'in', 'out']) action?: 'auto' | 'in' | 'out';
  /** Mola kodu okutulduysa başlayan molanın türü (isteğe bağlı; sonradan da seçilebilir). */
  @IsOptional() @IsUUID() breakTypeId?: string;
  /** Çalışılan bölüm; verilmezse kayıt bölümsüz açılır (çıkışta ve molada yok sayılır). */
  @IsOptional() @IsUUID() departmentId?: string;
}

export class KioskQueryDto {
  @IsOptional() @IsUUID() branchId?: string;
}

export class CreateKioskDto {
  @IsUUID() branchId: string;
  @Transform(trim) @IsString() @Length(1, 60) name: string;
}

export class UpdateKioskDto {
  @Transform(trim) @IsString() @Length(1, 60) name: string;
}

export class PairKioskDto {
  @IsString() @Length(4, 40) code: string;
}

export class AttendanceQueryDto {
  @IsOptional() @IsISO8601() from?: string;
  @IsOptional() @IsISO8601() to?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() membershipId?: string;
}

export class CreateAttendanceDto {
  @IsUUID() membershipId: string;
  @IsUUID() branchId: string;
  @IsISO8601() clockInAt: string;
  @IsOptional() @IsISO8601() clockOutAt?: string;
  @IsOptional() @IsUUID() departmentId?: string | null;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) note?: string;
  /** Düzeltme geçmişine yazılır (41. aşama). */
  @IsOptional() @Transform(trim) @IsString() @MaxLength(300) reason?: string;
}

export class UpdateAttendanceDto {
  @IsOptional() @IsISO8601() clockInAt?: string;
  @IsOptional() @IsISO8601() clockOutAt?: string;
  /** null bölümü kaldırır; verilmezse bölüm değişmez. */
  @IsOptional() @IsUUID() departmentId?: string | null;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) note?: string | null;
  /** Saatler değişiyorsa zorunlu; düzeltme geçmişine yazılır (41. aşama). */
  @IsOptional() @Transform(trim) @IsString() @MaxLength(300) reason?: string;
  /** Öneriyle tamamlama: çıkışı bu arada yazılmışsa üstüne yazılmaz, 409. */
  @IsOptional() @IsBoolean() onlyIfMissing?: boolean;
}

// ---- Görev ----

const TARGET_KINDS = ['TEAM', 'PERSON', 'ROLE'] as const;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const FREQUENCIES = ['DAILY', 'WEEKDAYS', 'WEEKLY', 'MONTHLY', 'MULTI_DAILY'] as const;

export class ChecklistItemDto {
  /** Var olan maddenin kimliği: notu, işareti ve fotoğrafları korunur. */
  @IsOptional() @IsString() @MaxLength(40) id?: string;
  @Transform(trim) @IsString() @Length(1, 200) text: string;
  @IsOptional() @IsBoolean() done?: boolean;
  @IsOptional() @IsBoolean() photoRequired?: boolean;
}

/** Yeni görev, kural ya da şablon için madde tanımı (43. aşama). */
export class ChecklistDefDto {
  @Transform(trim) @IsString() @Length(1, 200) text: string;
  /** İşaretlemeden önce bu maddeye fotoğraf eklenmeli mi. */
  @IsOptional() @IsBoolean() photoRequired?: boolean;
}

/** Madde listesi düz metin ("Zemin") ya da nesne ({ text, photoRequired }) olarak gelebilir. */
const toDefs = ({ value }: { value: unknown }) =>
  Array.isArray(value)
    ? value.map((v) => (typeof v === 'string' ? Object.assign(new ChecklistDefDto(), { text: v.trim() }) : v))
    : value;

export class TaskAssigneeDto {
  @IsUUID() membershipId: string;
  /** false: bu kişiye görev bildirimi gitmez (acil görev hariç). */
  @IsOptional() @IsBoolean() notify?: boolean;
}

export class TaskRoleDto {
  @IsUUID() roleId: string;
  /** false: bu roldeki kişilere görev bildirimi gitmez (acil görev hariç). */
  @IsOptional() @IsBoolean() notify?: boolean;
}

export class TaskQueryDto {
  @IsOptional() @IsIn(['OPEN', 'DONE']) status?: 'OPEN' | 'DONE';
  @IsOptional() @IsUUID() branchId?: string;
  /** Yalnızca bu kişiye atanmış görevler (personel kartı): son 90 günün tamamlananları da gelir. */
  @IsOptional() @IsUUID() assigneeId?: string;
}

export class CreateTaskDto {
  @IsUUID() branchId: string;
  @Transform(trim) @IsString() @Length(2, 160) title: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(2000) description?: string;
  /** Hedef (43. aşama). Verilmezse: kişi seçildiyse bireysel, rol seçildiyse rol tabanlı, yoksa ekip. */
  @IsOptional() @IsIn(TARGET_KINDS) targetKind?: (typeof TARGET_KINDS)[number];
  /** Tek kişi (eski alan). Birden çok kişi için `assignees`. */
  @IsOptional() @IsUUID() assigneeId?: string;
  /** Bireysel: her kişiye ayrı görev açılır. */
  @IsOptional() @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => TaskAssigneeDto)
  assignees?: TaskAssigneeDto[];
  /** Rol tabanlı: bu rolleri taşıyan, şubede çalışan kişiler. */
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => TaskRoleDto)
  roles?: TaskRoleDto[];
  @IsOptional() @IsISO8601() dueAt?: string;
  /** Planlanan başlama; planlanan bitiş `dueAt`tir. */
  @IsOptional() @IsISO8601() plannedStartAt?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => ChecklistDefDto) @Transform(toDefs)
  checklist?: ChecklistDefDto[];
  /** Tamamlarken fotoğraf zorunlu mu (31. aşama). */
  @IsOptional() @IsBoolean() photoRequired?: boolean;
  /** Tamamlarken açıklama zorunlu mu (43. aşama). */
  @IsOptional() @IsBoolean() noteRequired?: boolean;
  /** Acil görev: hedefteki herkese hemen bildirim gider. */
  @IsOptional() @IsBoolean() urgent?: boolean;
  /** Şablondan açılıyorsa şablon; `checklist` verilmezse maddeler şablondan gelir. */
  @IsOptional() @IsUUID() templateId?: string;
  /** Şube bitirince kapanmaz, merkez onayı bekler. Yalnız işletme ya da hesap kapsamındaki görev yöneticisi. */
  @IsOptional() @IsBoolean() approvalRequired?: boolean;
  /** Yanıtı kaybolan isteğin tekrarını tanır (docs/istek-tekrari.md). */
  @IsOptional() @IsUUID() clientRequestId?: string | null;
}

/** "Yeni acil görev" kısayolu: yalnızca başlık ve şube zorunlu; ekip görevi, tek seferlik, acil. */
export class CreateUrgentTaskDto extends CreateTaskDto {}

export class UpdateTaskDto {
  @IsOptional() @Transform(trim) @IsString() @Length(2, 160) title?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(2000) description?: string | null;
  /** null: atamayı kaldırır (şubedeki herkese açık). */
  @IsOptional() @IsUUID() assigneeId?: string | null;
  /** Devrederken görülen sahip: görev bu arada bitmiş ya da başkasına verilmişse 409, hiçbir şey değişmez. */
  @IsOptional() @IsUUID() fromAssigneeId?: string;
  /** Rol tabanlı görevde roller değiştirilebilir (hedef türü değişmez). */
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsUUID(undefined, { each: true }) roleIds?: string[];
  @IsOptional() @IsISO8601() dueAt?: string | null;
  @IsOptional() @IsISO8601() plannedStartAt?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => ChecklistItemDto)
  checklist?: ChecklistItemDto[];
  @IsOptional() @IsBoolean() photoRequired?: boolean;
  @IsOptional() @IsBoolean() noteRequired?: boolean;
  @IsOptional() @IsBoolean() urgent?: boolean;
  @IsOptional() @IsBoolean() approvalRequired?: boolean;
}

/** Onaya gönderilen görevi şubeye geri gönderme gerekçesi. */
export class ReturnTaskDto {
  @Transform(trim) @IsString() @Length(3, 1000) reason: string;
}

export class TaskDoneDto {
  @IsBoolean() done: boolean;
  /** Tamamlayan kişinin açıklaması (görev "açıklama zorunlu" ise gerekli). */
  @IsOptional() @Transform(trim) @IsString() @MaxLength(MAX_COMPLETION_NOTE) note?: string;
}

export class TaskStartDto {
  /** false: başlatmayı geri alır. Verilmezse başlatır. */
  @IsOptional() @IsBoolean() started?: boolean;
}

/** Görev takvimi: iki gün dahil, şubenin yerel günleri. */
export class TaskCalendarQueryDto {
  @Matches(DAY) from: string;
  @Matches(DAY) to: string;
  @IsOptional() @IsUUID() branchId?: string;
  /** Yalnız bu kişiye atanmış görevler. */
  @IsOptional() @IsUUID() membershipId?: string;
}

export class ChecklistItemUpdateDto {
  @IsOptional() @IsBoolean() done?: boolean;
  /** Maddeye not; boş metin ya da null notu siler. */
  @IsOptional() @Transform(trim) @IsString() @MaxLength(500) note?: string | null;
}

export class TaskPhotoQueryDto {
  /** Fotoğrafın bağlanacağı kontrol listesi maddesi. Verilmezse görevin geneline eklenir. */
  @IsOptional() @IsString() @MaxLength(40) itemId?: string;
}

export class ReviewTaskDto {
  @IsInt() @Min(1) @Max(5) rating: number;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(1000) comment?: string;
}

export class TaskQueueQueryDto {
  @IsOptional() @IsUUID() branchId?: string;
}

export class TaskDayQueryDto {
  /** "YYYY-MM-DD"; verilmezse bugün. */
  @IsOptional() @Matches(DAY) day?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsIn(TARGET_KINDS) targetKind?: (typeof TARGET_KINDS)[number];
  @IsOptional() @IsUUID() roleId?: string;
}

const trimList = ({ value }: { value: unknown }) => (Array.isArray(value) ? value.map((v) => (typeof v === 'string' ? v.trim() : v)) : value);

/** `trimList` gibi; boş satırları da atar (toplu yapıştırma için). */
const trimLines = ({ value }: { value: unknown }) =>
  Array.isArray(value) ? value.map((v) => (typeof v === 'string' ? v.trim() : v)).filter((v) => v !== '') : value;

/** Tekrarlı görev kuralı (31. aşama). Gün ve saatler şubenin yerel saatiyle. */
export class CreateTaskRecurrenceDto {
  @IsUUID() branchId: string;
  @Transform(trim) @IsString() @Length(2, 160) title: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(2000) description?: string;
  @IsOptional() @IsIn(TARGET_KINDS) targetKind?: (typeof TARGET_KINDS)[number];
  @IsOptional() @IsUUID() assigneeId?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => TaskAssigneeDto)
  assignees?: TaskAssigneeDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => TaskRoleDto)
  roles?: TaskRoleDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => ChecklistDefDto) @Transform(toDefs)
  checklist?: ChecklistDefDto[];
  @IsOptional() @IsBoolean() photoRequired?: boolean;
  @IsOptional() @IsBoolean() noteRequired?: boolean;
  /** Acil: her açılan görevde hedefteki herkese bildirim gider. */
  @IsOptional() @IsBoolean() urgent?: boolean;
  @IsOptional() @IsUUID() templateId?: string;
  @IsIn(FREQUENCIES) frequency: (typeof FREQUENCIES)[number];
  /** 1 = Pazartesi … 7 = Pazar */
  @IsOptional() @IsArray() @ArrayMaxSize(7) @IsInt({ each: true }) @Min(1, { each: true }) @Max(7, { each: true })
  weekdays?: number[];
  /** MONTHLY: ayın günleri (1–31). */
  @IsOptional() @IsArray() @ArrayMaxSize(31) @IsInt({ each: true }) @Min(1, { each: true }) @Max(31, { each: true })
  monthDays?: number[];
  /** MULTI_DAILY: günün saatleri ("SS:DD", 1–24 adet). */
  @IsOptional() @IsArray() @ArrayMaxSize(24) @Transform(trimList) @Matches(TIME, { each: true, message: 'times must match' })
  times?: string[];
  /** "SS:DD" */
  @IsOptional() @Matches(TIME, { message: 'dueTime must match' }) dueTime?: string;
  /** WEEKDAYS: güne özel saat, { "1": "08:00", "6": "10:30" } (ayrıntılı denetim kuralda). */
  @IsOptional() @IsObject() dayTimes?: Record<string, string | null>;
  /** "YYYY-MM-DD"; verilmezse bugün. */
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) startsOn?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) endsOn?: string;
}

export class UpdateTaskRecurrenceDto {
  @IsOptional() @Transform(trim) @IsString() @Length(2, 160) title?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(2000) description?: string | null;
  /** null: şubedeki herkes (eski alan). */
  @IsOptional() @IsUUID() assigneeId?: string | null;
  /** Bireysel kuralda kişiler ve bildirim seçimi (hedef türü değişmez). */
  @IsOptional() @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => TaskAssigneeDto)
  assignees?: TaskAssigneeDto[];
  /** Rol tabanlı kuralda roller ve bildirim seçimi. */
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => TaskRoleDto)
  roles?: TaskRoleDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => ChecklistDefDto) @Transform(toDefs)
  checklist?: ChecklistDefDto[];
  @IsOptional() @IsBoolean() photoRequired?: boolean;
  @IsOptional() @IsBoolean() noteRequired?: boolean;
  @IsOptional() @IsBoolean() urgent?: boolean;
  @IsOptional() @IsIn(FREQUENCIES) frequency?: (typeof FREQUENCIES)[number];
  @IsOptional() @IsArray() @ArrayMaxSize(7) @IsInt({ each: true }) @Min(1, { each: true }) @Max(7, { each: true })
  weekdays?: number[];
  @IsOptional() @IsArray() @ArrayMaxSize(31) @IsInt({ each: true }) @Min(1, { each: true }) @Max(31, { each: true })
  monthDays?: number[];
  @IsOptional() @IsArray() @ArrayMaxSize(24) @Transform(trimList) @Matches(TIME, { each: true, message: 'times must match' })
  times?: string[];
  /** null: saat yok. */
  @IsOptional() @Matches(TIME, { message: 'dueTime must match' }) dueTime?: string | null;
  /** WEEKDAYS: güne özel saatler; {} hepsini kaldırır. */
  @IsOptional() @IsObject() dayTimes?: Record<string, string | null>;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) startsOn?: string;
  /** null: bitiş yok. */
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) endsOn?: string | null;
  /** true: durdur, false: devam ettir. */
  @IsOptional() @IsBoolean() paused?: boolean;
}

export class TaskRecurrenceQueryDto {
  @IsOptional() @IsUUID() branchId?: string;
  /** true: arşivdeki kurallar. */
  @IsOptional() @IsIn(['true', 'false']) archived?: 'true' | 'false';
}

// ---- Görev şablonları ve madde havuzu (43. aşama) ----

export class TaskLibraryQueryDto {
  /** true: arşivdekiler. */
  @IsOptional() @IsIn(['true', 'false']) archived?: 'true' | 'false';
}

export class CreateTaskTemplateDto {
  @Transform(trim) @IsString() @Length(2, 120) name: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(2000) description?: string;
  @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => ChecklistDefDto) @Transform(toDefs)
  items: ChecklistDefDto[];
  @IsOptional() @IsBoolean() photoRequired?: boolean;
  @IsOptional() @IsBoolean() noteRequired?: boolean;
}

export class UpdateTaskTemplateDto {
  @IsOptional() @Transform(trim) @IsString() @Length(2, 120) name?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(2000) description?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => ChecklistDefDto) @Transform(toDefs)
  items?: ChecklistDefDto[];
  @IsOptional() @IsBoolean() photoRequired?: boolean;
  @IsOptional() @IsBoolean() noteRequired?: boolean;
}

/** Havuza madde ekleme: bir ya da birden çok madde ("her satır ayrı madde"). */
export class CreateTaskPoolItemsDto {
  /** Her satır bir madde. Boş satırlar atlanır. */
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @Transform(trimLines) @IsString({ each: true }) @Length(1, 200, { each: true })
  texts: string[];
  @IsOptional() @Transform(trim) @IsString() @MaxLength(60) category?: string;
  @IsOptional() @IsBoolean() photoRequired?: boolean;
}

export class UpdateTaskPoolItemDto {
  @IsOptional() @Transform(trim) @IsString() @Length(1, 200) text?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(60) category?: string | null;
  @IsOptional() @IsBoolean() photoRequired?: boolean;
}

// ---- Görev raporları (43. aşama) ----

export class TaskStatsQueryDto {
  /** "YYYY-MM-DD" (dahil). Verilmezse son 30 gün. */
  @IsOptional() @Matches(DAY) from?: string;
  @IsOptional() @Matches(DAY) to?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsIn(['xlsx', 'csv']) format?: 'xlsx' | 'csv';
  /** Dışa aktarılacak tablo (genel rapor): kişiler, görevler, şubeler ya da değerlendirenler. */
  @IsOptional() @IsIn(['people', 'tasks', 'branches', 'reviewers']) table?: 'people' | 'tasks' | 'branches' | 'reviewers';
}

export class SingleTaskStatsQueryDto extends TaskStatsQueryDto {
  /** Raporu istenen görev: "recurrence:<kimlik>", "group:<kimlik>" ya da "task:<kimlik>". */
  @Matches(/^(recurrence|group|task):[0-9a-f-]{36}$/i, { message: 'Geçerli bir görev anahtarı verin.' }) key: string;
}

// ---- İzin ----

export const LEAVE_TYPES = ['ANNUAL', 'SICK', 'EXCUSE', 'UNPAID', 'OTHER'] as const;

export class CreateLeaveDto {
  @IsIn(LEAVE_TYPES) type: (typeof LEAVE_TYPES)[number];
  @Matches(DAY) startDate: string;
  @Matches(DAY) endDate: string;
  /** Saatlik izin (40. aşama): tek gün, başlangıç ve bitiş saati "SS:DD". */
  @IsOptional() @Matches(/^\d{1,2}:\d{2}$/, { message: 'Saat SS:DD biçiminde olmalı.' }) startTime?: string;
  @IsOptional() @Matches(/^\d{1,2}:\d{2}$/, { message: 'Saat SS:DD biçiminde olmalı.' }) endTime?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(500) note?: string;
}

export class LeaveQueryDto {
  @IsOptional() @IsIn(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED']) status?: string;
  /** Yalnızca bu kişinin talepleri (personel kartı): geçmişin tamamı gelir. */
  @IsOptional() @IsUUID() membershipId?: string;
  @IsOptional() @IsIn(LEAVE_TYPES) type?: string;
  /** Aralıkla kesişen izinler (40. aşama). Verilirse varsayılan 60 günlük pencere kullanılmaz. */
  @IsOptional() @Matches(DAY) from?: string;
  @IsOptional() @Matches(DAY) to?: string;
}

export class MyBranchesQueryDto {
  @IsIn(PERMISSIONS.map((p) => p.key), { message: 'Geçerli bir izin adı verin.' }) permission: string;
}

/** İzinle boşalan vardiyanın yerine yazılacak kişi. */
export class CoverShiftDto {
  @IsUUID() shiftId: string;
  @IsUUID() membershipId: string;
}

export class LeaveImpactQueryDto {
  /** Pencerede seçilmiş devirler: "vardiya:kişi,vardiya:kişi". */
  @IsOptional() @Matches(/^[0-9a-f-]{36}:[0-9a-f-]{36}(,[0-9a-f-]{36}:[0-9a-f-]{36}){0,30}$/i) cover?: string;
}

export class DecideLeaveDto {
  @IsOptional() @IsArray() @ArrayMaxSize(31) @ValidateNested({ each: true }) @Type(() => CoverShiftDto) cover?: CoverShiftDto[];
  /** Görülüp onaylanan uyarıların özeti (`impact` ya da `SHIFT_WARNING` yanıtından). */
  @IsOptional() @IsString() @MaxLength(64) warningKey?: string;
  @IsIn(['APPROVED', 'REJECTED']) decision: 'APPROVED' | 'REJECTED';
  @IsOptional() @Transform(trim) @IsString() @MaxLength(500) note?: string;
}

// ---- Vardiya talepleri (22. aşama) ----

export class CreateShiftRequestDto {
  @IsIn(['CHANGE', 'SWAP', 'HANDOVER']) type: 'CHANGE' | 'SWAP' | 'HANDOVER';
  @IsUUID() shiftId: string;
  /** Takas: iş arkadaşının vardiyası. */
  @IsOptional() @IsUUID() targetShiftId?: string;
  /** Devir: vardiyayı devralacak iş arkadaşı. */
  @IsOptional() @IsUUID() targetMembershipId?: string;
  /** Saat değişikliği: istenen saatler. */
  @IsOptional() @IsISO8601() startsAt?: string;
  @IsOptional() @IsISO8601() endsAt?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(300) note?: string;
}

export class RespondShiftRequestDto {
  @IsBoolean() accept: boolean;
}

export class DecideShiftRequestDto {
  @IsIn(['APPROVED', 'REJECTED']) decision: 'APPROVED' | 'REJECTED';
  @IsOptional() @Transform(trim) @IsString() @MaxLength(500) note?: string;
}

export class ShiftRequestQueryDto {
  @IsOptional() @IsIn(['OPEN', 'DONE']) state?: 'OPEN' | 'DONE';
  @IsOptional() @IsUUID() branchId?: string;
}

export class ShiftRequestOptionsQueryDto {
  @IsUUID() shiftId: string;
}

// ---- Müsaitlik (25. aşama) ----

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const CLOCK_END = /^(([01]\d|2[0-3]):[0-5]\d|24:00)$/;

export class AvailabilityRangeDto {
  /** "09:00" */
  @Matches(CLOCK, { message: 'Başlangıç saati SS:DD biçiminde olmalı.' }) start: string;
  /** "17:00"; günün sonu için "24:00". */
  @Matches(CLOCK_END, { message: 'Bitiş saati SS:DD biçiminde olmalı.' }) end: string;
  @IsIn(['AVAILABLE', 'UNAVAILABLE']) kind: 'AVAILABLE' | 'UNAVAILABLE';
  @IsOptional() @Transform(trim) @IsString() @MaxLength(120) note?: string;
}

export class WeeklySlotDto extends AvailabilityRangeDto {
  /** 1 = Pazartesi … 7 = Pazar */
  @IsInt() @Min(1) @Max(7) weekday: number;
}

export class ReplaceWeeklyAvailabilityDto {
  @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => WeeklySlotDto) slots: WeeklySlotDto[];
}

export class DateSlotDto extends AvailabilityRangeDto {
  @Matches(DAY, { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' }) date: string;
}

export class BranchAvailabilityQueryDto {
  @IsUUID() branchId: string;
  @Matches(DAY) from: string;
  @Matches(DAY) to: string;
}

// ---- Açık vardiyalar (25. aşama) ----

export class CreateOpenShiftDto {
  @IsUUID() branchId: string;
  @IsISO8601() startsAt: string;
  @IsISO8601() endsAt: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) note?: string;
  /** Yanıtı kaybolan isteğin tekrarını tanır (docs/istek-tekrari.md). */
  @IsOptional() @IsUUID() clientRequestId?: string | null;
}

export class OpenShiftQueryDto {
  @IsOptional() @IsIn(['OPEN', 'DONE']) state?: 'OPEN' | 'DONE';
  @IsOptional() @IsUUID() branchId?: string;
}

export class ApplyOpenShiftDto {
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) note?: string;
}

export class SelectOpenShiftDto {
  @IsUUID() applicationId: string;
  /** Seçilen kişi o saatlerde uygun olmadığını bildirmişse yine de seç. */
  @IsOptional() @IsBoolean() allowUnavailable?: boolean;
}

// ---- Mola (29. aşama) ----

export class StartBreakDto {
  @IsOptional() @IsUUID() breakTypeId?: string;
}

export class BreakQueryDto {
  @IsOptional() @IsISO8601() from?: string;
  @IsOptional() @IsISO8601() to?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() membershipId?: string;
}

export class CreateBreakDto {
  @IsISO8601() startedAt: string;
  @IsISO8601() endedAt: string;
  @IsOptional() @IsUUID() breakTypeId?: string;
}

export class UpdateBreakDto {
  @IsOptional() @IsISO8601() startedAt?: string;
  /** `null`: mola sürüyor (yalnızca açık girişte). */
  @IsOptional() @IsISO8601() endedAt?: string | null;
}

export class BreakTypeQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
}

export class CreateBreakTypeDto {
  @IsUUID() businessId: string;
  @Transform(trim) @IsString() @Length(1, 40) name: string;
  @IsBoolean() paid: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(600) maxMinutes?: number | null;
}

export class UpdateBreakTypeDto {
  @IsOptional() @Transform(trim) @IsString() @Length(1, 40) name?: string;
  @IsOptional() @IsBoolean() paid?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(600) maxMinutes?: number | null;
}

// ---- Vardiya şablonları (32. aşama) ----

export class ShiftTemplateSlotDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(7) weekday: number;
  @IsString() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'Başlangıç SS:DD biçiminde olmalı.' }) start: string;
  @IsString() @Matches(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/, { message: 'Bitiş SS:DD biçiminde olmalı.' }) end: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(20) headcount?: number;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(40) label?: string | null;
  @IsOptional() @IsUUID() membershipId?: string | null;
}

export class ShiftTemplateQueryDto {
  @IsOptional() @IsUUID() branchId?: string;
}

export class CreateShiftTemplateDto {
  @IsUUID() branchId: string;
  @Transform(trim) @IsString() @Length(1, 60) name: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) note?: string | null;
  @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => ShiftTemplateSlotDto) slots: ShiftTemplateSlotDto[];
}

export class UpdateShiftTemplateDto {
  @IsOptional() @Transform(trim) @IsString() @Length(1, 60) name?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) note?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => ShiftTemplateSlotDto) slots?: ShiftTemplateSlotDto[];
}

export class ShiftTemplateFromWeekDto {
  @IsUUID() branchId: string;
  @Transform(trim) @IsString() @Length(1, 60) name: string;
  @Matches(DAY, { message: 'Hafta YYYY-AA-GG biçiminde olmalı.' }) weekStart: string;
}

/** Son N haftanın düzenli planından şablon üretir (en az 2, en çok 13 hafta). */
export class ShiftTemplateFromHistoryDto {
  @IsUUID() branchId: string;
  @Transform(trim) @IsString() @Length(1, 60) name: string;
  @Type(() => Number) @IsInt() @Min(2) @Max(13) weeks: number;
  /** Analize giren son haftanın Pazartesisi; verilmezse geçen hafta. */
  @IsOptional() @Matches(DAY, { message: 'Hafta YYYY-AA-GG biçiminde olmalı.' }) lastWeek?: string;
  /** Yalnız önizle: şablonu kaydetmeden çıkan satırları döndür. */
  @IsOptional() @IsBoolean() preview?: boolean;
}

export class ApplyShiftTemplateDto {
  /** Haftanın Pazartesisi, şubenin yerel günü. */
  @Matches(DAY, { message: 'Hafta YYYY-AA-GG biçiminde olmalı.' }) weekStart: string;
  /** ADD: mevcut planın üzerine ekle. REPLACE: korunmayan vardiyaları silip yeniden kur. */
  @IsIn(['ADD', 'REPLACE']) mode: 'ADD' | 'REPLACE';
  /** REPLACE'te silinmeyecek ek vardiyalar. */
  @IsOptional() @IsArray() @ArrayMaxSize(2000) @IsUUID('all', { each: true }) keepShiftIds?: string[];
  /** Kişi uygun olmadığını bildirmişse yine de yaz. */
  @IsOptional() @IsBoolean() allowUnavailable?: boolean;
  /** draft: kişili satırlar taslağa yazılır (yayınlanmaz, bildirim gitmez, yalnız "Üzerine ekle"); publish (varsayılan): yayınlanır. */
  @IsOptional() @IsIn(['draft', 'publish']) target?: 'draft' | 'publish';
}

/** Bir haftanın vardiyalarını başka bir haftaya kopyalama (şablon kaydetmeden). */
export class CopyShiftWeekDto extends ApplyShiftTemplateDto {
  @IsUUID() branchId: string;
  /** Kopyalanacak haftanın Pazartesisi. */
  @Matches(DAY, { message: 'Hafta YYYY-AA-GG biçiminde olmalı.' }) fromWeek: string;
}

/** Vardiya planının haftalık özeti (izinler, haftalık saat, maliyet, beklenen ciro). */
export class SaveLaborTargetDto {
  @IsUUID() branchId: string;
  /** Yüzde; null hedefi kaldırır. */
  @ValidateIf((o) => o.targetPct !== null) @IsInt({ message: 'Hedef 1 ile 99 arasında tam sayı olmalı.' }) @Min(1, { message: 'Hedef 1 ile 99 arasında tam sayı olmalı.' }) @Max(99, { message: 'Hedef 1 ile 99 arasında tam sayı olmalı.' }) targetPct: number | null;
}

export class SolePeopleQueryDto {
  @IsUUID() branchId: string;
}

export class OpeningTimesQueryDto {
  @IsOptional() @IsUUID() branchId?: string;
}

export class ShiftWeekSummaryQueryDto {
  @IsUUID() branchId: string;
  @Matches(DAY, { message: 'Hafta YYYY-AA-GG biçiminde olmalı.' }) weekStart: string;
}
