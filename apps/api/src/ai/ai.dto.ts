/** 56. aşama: yapay zekâ asistanı, kredi, dış asistan bağlantısı DTO'ları. */
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

import { ConversationTopic, TOPICS } from './topics';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MSG = { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' };
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** Görev başına model sırası; boş dizi: genel sırayı kullan. */
export class TaskModelOrderDto {
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(60, { each: true }) ASSISTANT?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(60, { each: true }) INVOICE_READ?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(60, { each: true }) SHIFT_EXPLAIN?: string[];
}

export class UpdateAiSettingsDto {
  @IsOptional() @ValidateNested() @Type(() => TaskModelOrderDto) taskModelOrder?: TaskModelOrderDto;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(60, { each: true }) modelOrder?: string[];
  @IsOptional() @IsBoolean() assistantEnabled?: boolean;
  @IsOptional() @IsBoolean() freeTextEnabled?: boolean;
  @IsOptional() @IsBoolean() documentEnabled?: boolean;
  @IsOptional() @IsBoolean() shiftExplainEnabled?: boolean;
  @IsOptional() @IsBoolean() invoiceReadEnabled?: boolean;
  @IsOptional() @IsBoolean() connectionsEnabled?: boolean;
  /** Kişi başı aylık kredi sınırı; null: sınır yok. */
  @IsOptional() @IsInt() @Min(1) @Max(100_000) perUserMonthlyLimit?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(90) warnPercent?: number;
}

export class AttachmentDto {
  @Transform(trim) @IsString() @Length(1, 120) name!: string;
  /** Belgenin metni (tarayıcıda okunur; .txt, .csv, .md, .json). En çok 100 000 karakter. */
  @IsString() @Length(1, 100_000, { message: 'Belge metni en çok 100 000 karakter olabilir.' }) text!: string;
}

export class AskDto {
  @IsOptional() @IsUUID() conversationId?: string;
  @Transform(trim) @IsString() @Length(1, 2000, { message: 'Soru 1 ile 2000 karakter arasında olmalı.' }) text!: string;
  /** Hazır soru anahtarı (ör. late_today); verilirse metin eşlemesi yapılmaz. */
  @IsOptional() @IsString() @MaxLength(40) tool?: string;
  /** "auto" ya da model anahtarı. */
  @IsOptional() @IsString() @MaxLength(60) model?: string;
  @IsOptional() @ValidateNested() @Type(() => AttachmentDto) attachment?: AttachmentDto;
  /** Yanıtın ayrıntısı: kısa, dengeli ya da ayrıntılı (yanıt uzunluğu ve yönerge). */
  @IsOptional() @IsIn(['low', 'medium', 'high']) effort?: 'low' | 'medium' | 'high';
}

/** Dosyaya soru, ücretsiz denetim: dosyanın kendisi değil yalnız özeti gelir. */
export class FileQuestionDto {
  @IsString() @Matches(/^[0-9a-f]{64}$/, { message: 'Dosya özeti geçersiz.' }) sha256!: string;
  @IsInt() @Min(1) @Max(2_147_483_647) size!: number;
  @IsString() @Length(1, 100) mimeType!: string;
  /** Uzunluk ve karakter denetimi `normalizeQuestion` içinde (satır sonları tekleştikten sonra). */
  @IsString() @MaxLength(20_000, { message: 'Soru 1 ile 2000 karakter arasında olmalı.' }) text!: string;
  @IsOptional() @IsUUID() conversationId?: string;
  @IsOptional() @IsString() @MaxLength(60) model?: string;
}

/** Onaylanan dosya sorusunu çalıştırma (multipart alanları metindir). */
export class RunFileQuestionDto {
  @IsString() @MaxLength(20_000, { message: 'Soru 1 ile 2000 karakter arasında olmalı.' }) text!: string;
  @IsString() @Matches(/^\d{1,9}$/, { message: 'Onaylanan kredi geçersiz.' }) approvedCredits!: string;
  @IsOptional() @IsUUID() conversationId?: string;
  @IsOptional() @Transform(trim) @IsString() @Length(1, 120) @Matches(/^(?:(?![\0\ud800-\udfff])[^])*$/u, { message: 'Metinde geçersiz karakter var.' }) fileName?: string;
}

export class ConversationQueryDto {
  @IsOptional() @Transform(trim) @IsString() @MaxLength(80) q?: string;
  @IsOptional() @IsIn(['newest', 'oldest']) sort?: 'newest' | 'oldest';
  /** s-ai: konu sekmesi; verilmezse bütün konular. */
  @IsOptional() @IsIn(TOPICS) topic?: ConversationTopic;
  /** s-ai: "1" arşivdekiler, verilmezse arşivde olmayanlar. */
  @IsOptional() @IsIn(['0', '1']) archived?: '0' | '1';
}

/** s-ai: konuşmayı yeniden adlandırma, konusunu değiştirme, arşivleme. */
export class UpdateConversationDto {
  @IsOptional() @Transform(trim) @IsString() @Length(1, 80, { message: 'Başlık 1 ile 80 karakter arasında olmalı.' }) title?: string;
  @IsOptional() @IsIn(TOPICS) topic?: ConversationTopic;
  @IsOptional() @IsBoolean() archived?: boolean;
}

/** s-ai: sohbete yüklenen faturadan taslak. */
export class InvoiceDraftQueryDto {
  @IsUUID() branchId!: string;
  @IsOptional() @IsUUID() conversationId?: string;
  /** Alış (varsayılan) ya da satış faturası. */
  @IsOptional() @IsIn(['PURCHASE', 'SALES']) kind?: 'PURCHASE' | 'SALES';
}

export class UsageQueryDto {
  @IsOptional() @Matches(DAY, DAY_MSG) from?: string;
  @IsOptional() @Matches(DAY, DAY_MSG) to?: string;
  @IsOptional() @IsIn(['MONTHLY_GRANT', 'USAGE', 'ADJUSTMENT', 'EXPIRY', 'PURCHASE']) kind?: 'MONTHLY_GRANT' | 'USAGE' | 'ADJUSTMENT' | 'EXPIRY' | 'PURCHASE';
  @IsOptional() @IsIn(['ASSISTANT', 'DOCUMENT', 'SHIFT_EXPLAIN', 'INVOICE_READ']) feature?: 'ASSISTANT' | 'DOCUMENT' | 'SHIFT_EXPLAIN' | 'INVOICE_READ';
  @IsOptional() @IsUUID() membershipId?: string;
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}

export class CreateConnectionDto {
  @Transform(trim) @IsString() @Length(1, 60, { message: 'Bağlantı adı 1 ile 60 karakter arasında olmalı.' }) name!: string;
  /** Geçerlilik (gün): en çok 90. */
  @IsOptional() @IsInt() @Min(1) @Max(90, { message: 'Bağlantı en çok 90 gün geçerli olabilir.' }) days?: number;
  /** Erişilebilecek veri grupları; boş: bütün gruplar (yine kişinin yetkisiyle). */
  @IsOptional() @IsArray() @ArrayMaxSize(4) @IsIn(['SALES', 'FINANCE', 'STAFF', 'OPERATIONS'], { each: true }) categories?: string[];
}

export class ConnectionQueryDto {
  /** Hesaptaki bütün bağlantılar (yalnızca yapay zekâ yöneticisi). */
  @IsOptional() @IsIn(['true', 'false']) all?: string;
  @IsOptional() @IsIn(['true', 'false']) archived?: string;
}

export class ShiftExplainDto {
  @IsUUID() branchId!: string;
  @Matches(DAY, DAY_MSG) weekStart!: string;
  @IsOptional() @IsString() @MaxLength(60) model?: string;
}

export class RateMessageDto {
  @IsIn([1, -1]) rating!: 1 | -1;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(300) note?: string;
}
