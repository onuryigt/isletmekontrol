import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Max, MaxLength, Min, ValidateIf } from 'class-validator';

import { NEED_PRIORITIES, NEED_SOURCES, NEED_STATUSES, SESSION_STATUSES } from './training-sessions';

const INVITE_MAX = 500;

export class SessionBaseDto {
  @IsOptional() @IsString() @MaxLength(2000) description?: string | null;
  @IsOptional() @IsUUID() courseId?: string | null;
  @IsOptional() @IsUUID() branchId?: string | null;
  @IsOptional() @IsUUID() trainerMembershipId?: string | null;
  @IsOptional() @IsInt() @Min(1) @Max(1000) capacity?: number | null;
  @IsOptional() @IsBoolean() waitlist?: boolean;
  @IsOptional() @IsBoolean() certificate?: boolean;
}

export class CreateSessionDto extends SessionBaseDto {
  @IsOptional() @IsString() @Length(3, 160) title?: string;
  @IsString() @Length(2, 200) location!: string;
  @IsString() @Length(2, 120) trainerName!: string;
  @IsDateString() startsAt!: string;
  @IsDateString() endsAt!: string;
  @IsOptional() @IsArray() @ArrayMaxSize(INVITE_MAX) @IsUUID('all', { each: true }) membershipIds?: string[];
  /** u-personel: ihtiyaç ekranındaki kısayol; oturum bu ihtiyaca bağlanır, ihtiyacın kişisi davet edilir. */
  @IsOptional() @IsUUID() needId?: string;
}

export class UpdateSessionDto extends SessionBaseDto {
  @IsOptional() @IsString() @Length(3, 160) title?: string;
  @IsOptional() @IsString() @Length(2, 200) location?: string;
  @IsOptional() @IsString() @Length(2, 120) trainerName?: string;
  @IsOptional() @IsDateString() startsAt?: string;
  @IsOptional() @IsDateString() endsAt?: string;
}

export class SessionListQueryDto {
  @IsOptional() @IsIn(SESSION_STATUSES) status?: (typeof SESSION_STATUSES)[number];
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() courseId?: string;
  /** Oturum, eğitmen, yer, kurs ya da katılımcı adı. */
  @IsOptional() @IsString() @MaxLength(100) q?: string;
}

export class InviteDto {
  @IsArray() @ArrayMaxSize(INVITE_MAX) @IsUUID('all', { each: true }) membershipIds!: string[];
}

export class PanelCheckInDto {
  @IsUUID() membershipId!: string;
  @IsBoolean() present!: boolean;
  /** `present: false` ile: kişi gelmedi. Verilmezse yoklama yalnız geri alınır. */
  @IsOptional() @IsBoolean() absent?: boolean;
  /** `present: true` ile: katılanın puanı. Verilmezse puana dokunulmaz. */
  @IsOptional() @IsInt() @Min(0) @Max(100) score?: number | null;
}

export class AttendeeScoreDto {
  /** null: puanı siler. */
  @ValidateIf((_, v) => v !== null) @IsInt() @Min(0) @Max(100) score!: number | null;
}

export class CancelSessionDto {
  @IsString() @Length(3, 300) reason!: string;
}

export class RespondDto {
  @IsIn(['ACCEPT', 'DECLINE']) answer!: 'ACCEPT' | 'DECLINE';
  @IsOptional() @IsString() @MaxLength(300) reason?: string;
}

export class CodeCheckInDto {
  @IsString() @Length(4, 12) code!: string;
}

export class FeedbackDto {
  @IsInt() @Min(1) @Max(5) rating!: number;
  @IsOptional() @IsString() @MaxLength(1000) comment?: string;
}

export class CreateNeedDto {
  @IsString() @Length(3, 160) subject!: string;
  @IsString() @Length(3, 1000) reason!: string;
  @IsOptional() @IsIn(NEED_PRIORITIES) priority?: (typeof NEED_PRIORITIES)[number];
  @IsOptional() @IsUUID() membershipId?: string | null;
  @IsOptional() @IsUUID() branchId?: string | null;
  @IsOptional() @IsIn(NEED_SOURCES) sourceType?: (typeof NEED_SOURCES)[number];
  @IsOptional() @IsUUID() sourceId?: string;
}

export class MyNeedDto {
  @IsString() @Length(3, 160) subject!: string;
  @IsString() @Length(3, 1000) reason!: string;
  @IsOptional() @IsIn(NEED_PRIORITIES) priority?: (typeof NEED_PRIORITIES)[number];
}

export class UpdateNeedDto {
  @IsOptional() @IsString() @Length(3, 160) subject?: string;
  @IsOptional() @IsString() @Length(3, 1000) reason?: string;
  @IsOptional() @IsIn(NEED_PRIORITIES) priority?: (typeof NEED_PRIORITIES)[number];
  @IsOptional() @IsIn(NEED_STATUSES) status?: (typeof NEED_STATUSES)[number];
  @IsOptional() @IsUUID() courseId?: string | null;
  @IsOptional() @IsUUID() sessionId?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) note?: string | null;
}

export class NeedListQueryDto {
  @IsOptional() @IsIn(NEED_STATUSES) status?: (typeof NEED_STATUSES)[number];
  @IsOptional() @IsIn(NEED_PRIORITIES) priority?: (typeof NEED_PRIORITIES)[number];
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() sourceId?: string;
}
