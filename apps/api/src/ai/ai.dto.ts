/** 56. aşama: yapay zekâ asistanı, kredi, dış asistan bağlantısı DTO'ları. */
import { applyDecorators } from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsObject, IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
  ArrayMinSize,
  ValidateIf,
} from 'class-validator';

import { CONNECTION_CATEGORIES, GRANTABLE_READ_TOOLS } from './connection-scope';
import { MAX_FILES } from './file-question';
import { type Effort, EFFORTS } from './own-key/effort';
import { ConversationTopic, TOPICS } from './topics';
import { GRANTABLE_WRITE_TOOLS } from './write-tools';

export const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const DAY_MSG = { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' };
/** Veritabanının kabul etmediği karakterler (NUL, eşsiz vekil) alana girmesin. */
const Storable = () => Matches(/^(?:(?![\0\ud800-\udfff])[^])*$/u, { message: 'Metinde geçersiz karakter var.' });
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** Görev başına model sırası; boş dizi: genel sırayı kullan. */
export class TaskModelOrderDto {
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(60, { each: true }) ASSISTANT?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(60, { each: true }) INVOICE_READ?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(60, { each: true }) SHIFT_EXPLAIN?: string[];
}

export class UpdateAiSettingsDto {
  /** Sıradaki satırların adı ve derinliği: { GENERAL | görev: { model: { name?, effort? } } }. Gönderilen sıranın hepsinin yerine geçer; serviste denetlenir. */
  @IsOptional() @IsObject() modelRows?: Record<string, unknown>;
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

/** Saklanan metinler kaydedilemeyen karaktere karşı `assertAskable` içinde denetlenir: yanıt alanı kodla söyler. */
export class AskDto {
  @IsOptional() @IsUUID() conversationId?: string;
  @Transform(trim) @IsString() @Length(1, 8000, { message: 'Soru 1 ile 8000 karakter arasında olmalı.' }) text!: string;
  /** Hazır soru anahtarı (ör. late_today); verilirse metin eşlemesi yapılmaz. */
  @IsOptional() @IsString() @MaxLength(40) tool?: string;
  /** "auto" ya da model anahtarı. */
  @IsOptional() @IsString() @MaxLength(60) model?: string;
  @IsOptional() @ValidateNested() @Type(() => AttachmentDto) attachment?: AttachmentDto;
  /** Yanıtın ayrıntısı: kısa, dengeli ya da ayrıntılı (yanıt uzunluğu ve yönerge). */
  @IsOptional() @IsIn(EFFORTS) effort?: Effort;
  /** Bu soru sohbetteki hangi sorunun düzenlenmiş hâli; yalnız etiket içindir, yanıtı değiştirmez. */
  @IsOptional() @IsUUID() editedFrom?: string;
}

/** Arka planda yanıtlanan soru. `requestId`: yinelenen istek aynı işi döndürür. */
export class StartRunDto extends AskDto {
  @IsUUID() requestId!: string;
}

/** Aynı sorunun yeni denemesi; verilmeyen seçimler önceki denemeden alınır. */
export class RetryRunDto {
  @IsUUID() requestId!: string;
  @IsOptional() @IsString() @MaxLength(60) @Storable() model?: string;
  @IsOptional() @IsIn(EFFORTS) effort?: Effort;
  /** Belgenin metni saklanmaz; belgeli soru yeniden denenirken yeniden gönderilir. */
  @IsOptional() @ValidateNested() @Type(() => AttachmentDto) attachment?: AttachmentDto;
}

/** Dosyaya sorunun en yüksek tutarı: dosyanın kendisi gelmez. */
export class QuotedFileDto {
  @IsString() @Length(1, 100) mimeType!: string;
  @IsInt() @Min(1) @Max(2_147_483_647) size!: number;
  @IsOptional() @IsInt() @Min(1) @Max(10_000) pages?: number;
}

export class QuoteFileDto {
  /** Uzunluk ve karakter denetimi `normalizeQuestion` içinde (satır sonları tekleştikten sonra). */
  @IsString() @MaxLength(20_000, { message: 'Soru 1 ile 8000 karakter arasında olmalı.' }) text!: string;
  @ValidateIf((o: QuoteFileDto) => !o.files) @IsString() @Length(1, 100) mimeType?: string;
  @ValidateIf((o: QuoteFileDto) => !o.files) @IsInt() @Min(1) @Max(2_147_483_647) size?: number;
  /** PDF'in sayfa sayısı; verilmezse izin verilen en çok sayfa sayılır. */
  @IsOptional() @IsInt() @Min(1) @Max(10_000) pages?: number;
  /** Birden çok dosya; verilirse yukarıdaki üç alanın yerine geçer. */
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(MAX_FILES) @ValidateNested({ each: true }) @Type(() => QuotedFileDto) files?: QuotedFileDto[];
  @IsOptional() @IsUUID() conversationId?: string;
  @IsOptional() @IsString() @MaxLength(60) @Storable() model?: string;
  @IsOptional() @IsIn(EFFORTS) effort?: Effort;
}

/** Dosyalı sorunun yeniden denenmesi (multipart; dosya alanı `file`). */
export class RetryFileRunDto {
  @IsUUID() requestId!: string;
  /** Kişinin onayladığı en yüksek kredi. */
  @Type(() => Number) @IsInt({ message: 'Onaylanan kredi geçersiz.' }) @Min(0) @Max(1_000_000) approvedCredits!: number;
  @IsOptional() @IsString() @MaxLength(60) @Storable() model?: string;
  @IsOptional() @IsIn(EFFORTS) effort?: Effort;
}

/** Fotoğraf ya da PDF ile yeni soru (multipart; dosya alanı `file`). */
export class StartFileRunDto extends RetryFileRunDto {
  @IsString() @MaxLength(20_000, { message: 'Soru 1 ile 8000 karakter arasında olmalı.' }) text!: string;
  @IsOptional() @IsUUID() conversationId?: string;
  @IsOptional() @Transform(trim) @IsString() @Length(1, 120) @Storable() fileName?: string;
  /** Sohbetteki hangi sorunun düzenlenmiş hâli; yalnız etiket içindir. */
  @IsOptional() @IsUUID() editedFrom?: string;
}

export class ConversationQueryDto {
  @IsOptional() @Transform(trim) @IsString() @MaxLength(80) q?: string;
  @IsOptional() @IsIn(['newest', 'oldest']) sort?: 'newest' | 'oldest';
  /** s-ai: konu sekmesi; verilmezse bütün konular. */
  @IsOptional() @IsIn(TOPICS) topic?: ConversationTopic;
  /** s-ai: "1" arşivdekiler, verilmezse arşivde olmayanlar. */
  @IsOptional() @IsIn(['0', '1']) archived?: '0' | '1';
  /** "1" yalnız okunmamış yanıtı olanlar. */
  @IsOptional() @IsIn(['0', '1']) unread?: '0' | '1';
}

/** Konuşmanın yalnız son iletileri; verilmezse hepsi (`docs/sozlesme/uzun-sohbet.md`). */
export class ConversationWindowDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(2000) last?: number;
}

/** s-ai: konuşmayı yeniden adlandırma, konusunu değiştirme, arşivleme. */
export class UpdateConversationDto {
  @IsOptional() @Transform(trim) @IsString() @Length(1, 80, { message: 'Başlık 1 ile 80 karakter arasında olmalı.' }) @Storable() title?: string;
  @IsOptional() @IsIn(TOPICS) topic?: ConversationTopic;
  @IsOptional() @IsBoolean() archived?: boolean;
  /** Düşünme derinliği; null: seçimi kaldırır. */
  @IsOptional() @IsIn(EFFORTS) effort?: Effort | null;
}

/** s-ai: sohbete yüklenen faturadan taslak. */
export class InvoiceDraftQueryDto {
  @IsUUID() branchId!: string;
  @IsOptional() @IsUUID() conversationId?: string;
  /** Alış (varsayılan) ya da satış faturası. */
  @IsOptional() @IsIn(['PURCHASE', 'SALES']) kind?: 'PURCHASE' | 'SALES';
  /** Belge başka para birimindeyse kur (1 birim = ? işletme parası). */
  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 6 }) @Min(0.000001) @Max(100_000) exchangeRate?: number;
}

export class UsageQueryDto {
  @IsOptional() @Matches(DAY, DAY_MSG) from?: string;
  @IsOptional() @Matches(DAY, DAY_MSG) to?: string;
  @IsOptional() @IsIn(['MONTHLY_GRANT', 'USAGE', 'ADJUSTMENT', 'EXPIRY', 'PURCHASE']) kind?: 'MONTHLY_GRANT' | 'USAGE' | 'ADJUSTMENT' | 'EXPIRY' | 'PURCHASE';
  @IsOptional() @IsIn(['ASSISTANT', 'DOCUMENT', 'SHIFT_EXPLAIN', 'INVOICE_READ']) feature?: 'ASSISTANT' | 'DOCUMENT' | 'SHIFT_EXPLAIN' | 'INVOICE_READ';
  @IsOptional() @IsUUID() membershipId?: string;
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}

/** Bağlantıda izin verilen yazma araçlarının adları. */
export const WriteToolNames = () => applyDecorators(IsArray(), ArrayMaxSize(GRANTABLE_WRITE_TOOLS.length), IsIn(GRANTABLE_WRITE_TOOLS, { each: true }));

/** Bağlantıya tek tek verilen raporların adları. */
export const ReadToolNames = () => applyDecorators(IsArray(), ArrayMaxSize(GRANTABLE_READ_TOOLS.length), IsIn(GRANTABLE_READ_TOOLS, { each: true }));

/** Bağlantının listede görünen adı. */
export const ConnectionName = () => applyDecorators(Transform(trim), IsString(), Length(1, 60, { message: 'Bağlantı adı 1 ile 60 karakter arasında olmalı.' }), Storable());

export class CreateConnectionDto {
  @ConnectionName() name!: string;
  /** Geçerlilik (gün): en çok 90. */
  @IsOptional() @IsInt() @Min(1) @Max(90, { message: 'Bağlantı en çok 90 gün geçerli olabilir.' }) days?: number;
  /** Erişilebilecek veri grupları (yine kişinin yetkisiyle). Boş dizi reddedilir; alan hiç yoksa eski ekrandır. */
  @IsOptional() @IsArray() @ArrayMaxSize(4) @IsIn(CONNECTION_CATEGORIES, { each: true }) categories?: string[];
  /** Bütün gruplar açıkça seçildi. */
  @IsOptional() @IsBoolean() allCategories?: boolean;
  /** Grup yerine tek tek seçilen raporlar; `categories` ve `allCategories` ile birlikte gönderilmez. */
  @IsOptional() @ReadToolNames() readTools?: string[];
  /** İzin verilen yazma araçları; verilmezse bağlantı yalnız okur. */
  @IsOptional() @WriteToolNames() writeTools?: string[];
}

export class RenameConnectionDto {
  @ConnectionName() name!: string;
}

export class ConnectionQueryDto {
  /** Hesaptaki bütün bağlantılar (yalnızca yapay zekâ yöneticisi). */
  @IsOptional() @IsIn(['true', 'false']) all?: string;
  @IsOptional() @IsIn(['true', 'false']) archived?: string;
}

export class ConnectionCallQueryDto {
  /** Hesaptaki bütün bağlantıların çağrıları (yalnızca yapay zekâ yöneticisi). */
  @IsOptional() @IsIn(['true', 'false']) all?: string;
  @IsOptional() @IsUUID() connectionId?: string;
  /** Çağrının günü (İstanbul), iki uç dahil. Boşsa son 30 gün; en çok 366 gün. */
  @IsOptional() @Matches(DAY, DAY_MSG) from?: string;
  @IsOptional() @Matches(DAY, DAY_MSG) to?: string;
  @IsOptional() @IsIn(['ok', 'error']) result?: 'ok' | 'error';
  @IsOptional() @IsString() @MaxLength(80) @Storable() tool?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100_000) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

export class ShiftExplainDto {
  @IsUUID() branchId!: string;
  @Matches(DAY, DAY_MSG) weekStart!: string;
  @IsOptional() @IsString() @MaxLength(60) @Storable() model?: string;
}

/** Ekranda açık satış raporu: kısa adı ve sayfanın adres parametreleri. */
export class ReportCommentDto {
  @IsString() @MaxLength(40) slug!: string;
  @IsObject() params!: Record<string, unknown>;
  @IsOptional() @IsString() @MaxLength(60) @Storable() model?: string;
  /** Yanıtı kaybolan istek aynı kimlikle yinelenir; ikinci kez kredi harcanmaz. */
  @IsOptional() @IsUUID() clientRequestId?: string;
}

/** Kişinin seçtiği kapanmış ay için öneri. */
export class MonthlyAdviceDto {
  /** Yanıtı kaybolan istek aynı kimlikle yinelenir; ikinci sohbet açılmaz, kredi düşmez. */
  @IsUUID() requestId!: string;
  @IsUUID() branchId!: string;
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'Ay YYYY-AA biçiminde olmalı.' }) month!: string;
  /** Yapay zekâ yorumu; kredi harcar. */
  @IsBoolean() comment!: boolean;
}

export class RateMessageDto {
  @IsIn([1, -1]) rating!: 1 | -1;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(300) @Storable() note?: string;
}
