import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';

import { SUPPORT_CATEGORIES } from '../support/support.dto';
import { HQ_CATEGORIES } from './hq-side';
import { tmsg } from '../i18n/msg';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const trimOrUndef = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || undefined : value);
/** Çok parçalı formda dizi JSON metni ya da virgüllü metin olarak gelir. */
const idList = ({ value }: { value: unknown }) => {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string') return value;
  const v = value.trim();
  if (v.startsWith('[')) {
    try {
      return JSON.parse(v);
    } catch {
      return [];
    }
  }
  return v ? v.split(',').map((s) => s.trim()) : [];
};
const bool = ({ value }: { value: unknown }) => (value === 'true' ? true : value === 'false' ? false : value);

class NewConversationDto {
  @Transform(trim) @IsString() @Length(3, 150, { message: 'Konu 3 ile 150 karakter arasında olmalı.' }) subject: string;
  @Transform(trim) @IsString() @Length(1, 5000, { message: 'Mesaj 1 ile 5000 karakter arasında olmalı.' }) body: string;
  @IsOptional() @IsIn(HQ_CATEGORIES) category?: string;
  @IsOptional() @Transform(bool) @IsBoolean() urgent?: boolean;
  /** Karşı yandan yanıt beklenen son zaman. */
  @IsOptional() @Transform(trimOrUndef) @IsISO8601() replyDueAt?: string;
  /** Konunun bitmesi beklenen zaman. */
  @IsOptional() @Transform(trimOrUndef) @IsISO8601() resolveDueAt?: string;
}

export class StartConversationDto extends NewConversationDto {
  /** Genel merkez birden çok şubeye aynı konuyu tek seferde açabilir (her şubeye ayrı dizi). */
  @Transform(idList) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @IsUUID('all', { each: true }) branchIds: string[];
}

/** Şubeden başka bir şubeye yazışma. */
export class StartPeerConversationDto extends NewConversationDto {
  @IsUUID() fromBranchId: string;
  @IsUUID() toBranchId: string;
}

export class HqMessageDto {
  @Transform(trim) @IsString() @Length(1, 5000, { message: 'Mesaj 1 ile 5000 karakter arasında olmalı.' }) body: string;
}

export class HqListQueryDto {
  @IsOptional() @IsIn(['active', 'closed', 'all', 'waiting', 'unread', 'overdue']) status?: string;
  /** hq: genel merkezle (varsayılan), branch: şubeler arası, all: ikisi. */
  @IsOptional() @IsIn(['hq', 'branch', 'all']) kind?: string;
  /** me: bende, none: sorumlusu yok, ya da kişinin üyelik kimliği. Yalnız kendi yanının sorumlusuna bakar. */
  @IsOptional() @Matches(/^(me|none|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i) assignee?: string;
  /** Verilirse liste sayfalıdır. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100_000) page?: number;
  @IsOptional() @Type(() => Number) @IsIn([20, 50, 100]) pageSize?: number;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @Transform(trimOrUndef) @IsString() @MaxLength(100) q?: string;
}

export class HqToTaskDto {
  @IsOptional() @Transform(trimOrUndef) @IsString() @Length(2, 160) title?: string;
  @IsOptional() @IsISO8601() dueAt?: string;
  @IsOptional() @IsBoolean() urgent?: boolean;
}

export class HqToTicketDto {
  @IsIn(SUPPORT_CATEGORIES, { message: 'Talep türü geçersiz.' }) category: string;
}

export class HqDueDto {
  @IsOptional() @IsISO8601() replyDueAt?: string | null;
}

export class HqAssigneeDto {
  /** Boş: sorumlu kaldırılır. */
  @ValidateIf((o: HqAssigneeDto) => o.membershipId !== null) @IsUUID() membershipId: string | null;
}

export class HqTargetDto {
  /** Boş: çözüm hedefi kaldırılır. */
  @ValidateIf((o: HqTargetDto) => o.resolveDueAt !== null) @IsISO8601() resolveDueAt: string | null;
}

// ---- Öneri ve geri bildirim ----

export const FEEDBACK_KINDS = ['IDEA', 'BUG', 'PRAISE', 'OTHER'] as const;
export const FEEDBACK_STATUSES = ['NEW', 'REVIEWING', 'PLANNED', 'DONE', 'DECLINED'] as const;
export const FEEDBACK_KIND_LABELS: Record<(typeof FEEDBACK_KINDS)[number], string> = {
  IDEA: 'Öneri',
  BUG: 'Hata bildirimi',
  PRAISE: 'Beğeni',
  OTHER: 'Diğer',
};
/** Bildirim metnine de girer: sözlük anahtarı olarak işaretli. */
export const FEEDBACK_STATUS_LABELS: Record<(typeof FEEDBACK_STATUSES)[number], string> = {
  NEW: tmsg('Yeni'),
  REVIEWING: tmsg('İnceleniyor'),
  PLANNED: tmsg('Planlandı'),
  DONE: tmsg('Yayında'),
  DECLINED: tmsg('Şimdilik yok'),
};

export class CreateFeedbackDto {
  @IsIn(FEEDBACK_KINDS, { message: 'Tür geçersiz.' }) kind: string;
  @Transform(trim) @IsString() @Length(3, 150, { message: 'Başlık 3 ile 150 karakter arasında olmalı.' }) title: string;
  @Transform(trim) @IsString() @Length(5, 5000, { message: 'Açıklama 5 ile 5000 karakter arasında olmalı.' }) body: string;
  @IsOptional() @Transform(trimOrUndef) @IsString() @MaxLength(300) page?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(5) rating?: number;
}

export class PlatformFeedbackQueryDto {
  @IsOptional() @Transform(trimOrUndef) @IsString() @MaxLength(100) q?: string;
  @IsOptional() @IsIn(['all', 'active', 'new', 'reviewing', 'planned', 'done', 'declined']) status?: string;
  @IsOptional() @IsIn(['all', 'idea', 'bug', 'praise', 'other']) kind?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) offset?: number;
}

export class PlatformFeedbackUpdateDto {
  @IsIn(FEEDBACK_STATUSES) status: string;
  @IsOptional() @Transform(trimOrUndef) @IsString() @MaxLength(2000) teamNote?: string;
}
