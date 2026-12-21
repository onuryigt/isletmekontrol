import { plainToInstance, Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const trimOrUndef = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || undefined : value);

/** Talep türleri: acil, teknik destek, kurulum, eğitim, yeni özellik isteği, muhasebe ve ödeme. */
export const SUPPORT_CATEGORIES = ['URGENT', 'TECHNICAL', 'SETUP', 'TRAINING', 'FEATURE', 'BILLING'] as const;
export const SUPPORT_CATEGORY_LABELS: Record<(typeof SUPPORT_CATEGORIES)[number], string> = {
  URGENT: 'Acil',
  TECHNICAL: 'Teknik destek',
  SETUP: 'Kurulum',
  TRAINING: 'Eğitim',
  FEATURE: 'Yeni özellik isteği',
  BILLING: 'Muhasebe ve ödeme',
};
export const SUPPORT_STATUS_LABELS: Record<string, string> = { OPEN: 'Açık', ANSWERED: 'Yanıtlandı', CLOSED: 'Kapandı', CANCELLED: 'İptal edildi' };

/**
 * Talep türüne göre hedef ilk yanıt süresi (dakika). Arayüz "hedef aşıldı"
 * uyarısını buna göre gösterir; platform kutusunda da aynı hedef kullanılır.
 */
export const SUPPORT_REPLY_TARGET_MIN: Record<(typeof SUPPORT_CATEGORIES)[number], number> = {
  URGENT: 60,
  TECHNICAL: 240,
  SETUP: 480,
  BILLING: 480,
  TRAINING: 1440,
  FEATURE: 2880,
};

/** Talebe kendiliğinden eklenen ortam bilgisi (arayüz gönderir; sunucu tarayıcıyı ve hesabı ekler). */
export class SupportContextDto {
  @IsOptional() @Transform(trimOrUndef) @IsString() @MaxLength(300) page?: string;
  @IsOptional() @Transform(trimOrUndef) @IsString() @MaxLength(40) appVersion?: string;
  @IsOptional() @Transform(trimOrUndef) @IsString() @MaxLength(40) screen?: string;
  @IsOptional() @Transform(trimOrUndef) @IsString() @MaxLength(60) timeZone?: string;
  @IsOptional() @Transform(trimOrUndef) @IsString() @MaxLength(20) language?: string;
}

/** Çok parçalı formda bağlam JSON metni olarak gelir. */
const parseContext = ({ value }: { value: unknown }) => {
  let v = value;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      v = {};
    }
  }
  return v && typeof v === 'object' && !Array.isArray(v) ? plainToInstance(SupportContextDto, v) : v;
};

export class CreateTicketDto {
  @IsIn(SUPPORT_CATEGORIES, { message: 'Talep türü geçersiz.' }) category: string;
  @Transform(trim) @IsString() @Length(3, 150, { message: 'Konu 3 ile 150 karakter arasında olmalı.' }) subject: string;
  @Transform(trim) @IsString() @Length(5, 5000, { message: 'Açıklama 5 ile 5000 karakter arasında olmalı.' }) body: string;
  @IsOptional() @Transform(trimOrUndef) @Matches(/^\+?[0-9 ()-]{7,20}$/, { message: 'Telefon numarası geçersiz.' }) phone?: string;
  @IsOptional() @Transform(parseContext) @ValidateNested() context?: SupportContextDto;
}

export class TicketMessageDto {
  @Transform(trim) @IsString() @Length(1, 5000, { message: 'Mesaj 1 ile 5000 karakter arasında olmalı.' }) body: string;
}

export class TicketListQueryDto {
  @IsOptional() @IsIn(['all', 'active', 'open', 'answered', 'closed', 'cancelled']) status?: string;
}

export class PlatformTicketQueryDto {
  @IsOptional() @Transform(trimOrUndef) @IsString() @MaxLength(100) q?: string;
  @IsOptional() @IsIn(['all', 'active', 'open', 'answered', 'closed', 'cancelled']) status?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) offset?: number;
}

export class PlatformTicketStatusDto {
  @IsIn(['OPEN', 'CLOSED']) status: 'OPEN' | 'CLOSED';
}

export class InboundEmailDto {
  @IsString() @MaxLength(320) to: string;
  @IsString() @MaxLength(320) from: string;
  @IsString() @MaxLength(100_000) text: string;
}
