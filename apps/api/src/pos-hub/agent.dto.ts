/** Yerel kasa ajanının uçları (52. aşama): kalp atışı, tablo satırları, kurulum. */
import { Type } from 'class-transformer';
import {
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class AgentHeartbeatDto {
  /** Ajanın ilk açılışta ürettiği kimlik. */
  @IsString() @MinLength(8) @MaxLength(100) @Matches(/^[A-Za-z0-9_-]+$/) instanceId!: string;
  @IsOptional() @IsString() @MaxLength(100) name?: string;
  @IsOptional() @IsString() @MaxLength(40) version?: string;
  @IsOptional() @IsString() @MaxLength(120) hostname?: string;
  @IsOptional() @IsString() @MaxLength(60) platform?: string;
  @IsOptional() @IsString() @MaxLength(40) adapter?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10_000_000) queueLength?: number;
  @IsOptional() @IsDateString() lastReadAt?: string;
  @IsOptional() @IsDateString() lastSentAt?: string;
  /** Ajanın son hatası: kod (bkz. arıza kılavuzu) ve kısa ileti. */
  @IsOptional() @IsString() @MaxLength(40) lastErrorCode?: string;
  @IsOptional() @IsString() @MaxLength(500) lastError?: string;
  /** İzlenen klasör, okunan dosya sayısı, geçmiş aktarma ilerlemesi gibi gizli olmayan ayrıntılar. */
  @IsOptional() @IsObject() details?: Record<string, unknown>;
}

export class AgentRowsDto {
  @IsString() @MinLength(1) @MaxLength(200) fileName!: string;
  /** İlk satır başlık. Hücre: metin, sayı ya da boş. */
  @IsArray() rows!: unknown[][];
}

export const AGENT_ADAPTERS = ['klasor', 'ornek'] as const;
export const AGENT_FORMATS = ['json', 'csv'] as const;

export class AgentSetupDto {
  @IsUUID() businessId!: string;
  @IsUUID() branchId!: string;
  /** Var olan bir kasa bağlantısı (API) kaynağı; verilmezse işletmeye "Yerel kasa ajanı" kaynağı açılır ya da o kullanılır. */
  @IsOptional() @IsUUID() sourceId?: string;
  @IsOptional() @IsString() @MaxLength(80) name?: string;
  @IsIn(AGENT_ADAPTERS) adapter!: (typeof AGENT_ADAPTERS)[number];
  /** Kasanın dışa verdiği klasör (kasa bilgisayarındaki yol). */
  @IsOptional() @IsString() @MaxLength(300) folder?: string;
  @IsOptional() @IsIn(AGENT_FORMATS) format?: (typeof AGENT_FORMATS)[number];
  /** CSV için sütun eşlemesi bu dosya kaynağından kopyalanır. */
  @IsOptional() @IsUUID() mappingFromSourceId?: string;
}

export class AgentListQueryDto {
  @IsOptional() @IsUUID() sourceId?: string;
}

export class SourceEventsQueryDto {
  @IsOptional() @IsUUID() sourceId?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsIn(['PUSH', 'PRICE_CHANGES', 'Z_REPORTS', 'ROWS', 'PULL', 'HEARTBEAT', 'API_WRITE']) kind?: string;
  @IsOptional() @IsIn(['ACCEPTED', 'REJECTED', 'DRY_RUN']) outcome?: string;
  @IsOptional() @IsString() @MaxLength(40) errorCode?: string;
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) limit?: number;
  @IsOptional() @IsString() @MaxLength(200) cursor?: string;
}

export class PauseSourceDto {
  @IsOptional() @IsString() @MaxLength(300) reason?: string;
}

/** u-merkez F12: arıza kayıtları süzgeci. */
export class AgentFaultsQueryDto {
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
  @IsOptional() @IsUUID() branchId?: string;
}
