/** POS-10a istek gövdeleri: kuyruğun toplu yeniden oynatılması ve eşitleme raporu (docs/pos-cevrimdisi.md §7). */
import { plainToInstance, Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateIf, ValidateNested } from 'class-validator';

import { ApprovalPinDto, OpenTicketDto, TicketCommandDto } from './pos.dto';
import { tmsg } from '../i18n/msg';

/** Bir istekte en çok bu kadar işlem. */
export const REPLAY_MAX_OPS = 100;
/** Eşitleme raporundaki günlük kaydı sınırı. */
export const SYNC_DETAIL_MAX = 200;

const REPLAY_KINDS = ['OPEN', 'COMMAND'] as const;
export type ReplayKind = (typeof REPLAY_KINDS)[number];

/** Ana kasanın `tmp-…` kalem kimliğine sunucudan aldığı gerçek kimlik (imza doğrulamasında geri çevrilir). */
export class ReplayTmpLineDto {
  @Matches(/^tmp-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:-\d{1,3})?$/i, { message: 'Geçici kalem kimliği tmp-<işlem>[-n] biçiminde olmalı.' }) tmp!: string;
  @IsUUID() id!: string;
}

/**
 * Yerel merkez (docs/pos-cevrimdisi.md §23.9): işlemi yapan cihaz ve personel.
 * Yalnız `POST /pos/hub/replay` kabul eder; `sig` işlemi yapan cihazın `opKey`'iyle.
 */
export class ReplayOriginDto {
  @IsUUID() terminalId!: string;
  @IsUUID() membershipId!: string;
  @IsOptional() @IsString() @Length(0, 80) staffName?: string;
  @IsOptional() @IsDateString({ strict: true }) deviceTime?: string;
  @IsString() @Matches(/^[A-Za-z0-9_-]{43}$/, { message: 'İşlem imzası base64url (32 bayt) olmalı.' }) sig!: string;
  /** İmzada kullanılan `opKey`'in dönemi; yoksa sunucu sakladığı dönemleri sırayla dener. */
  @IsOptional() @IsInt() @Min(0) @Max(2_000_000_000) epoch?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => ReplayTmpLineDto) lines?: ReplayTmpLineDto[];
  /** Ana kasanın işlemi kabul ettiği an (ana kasa saati, ms; asıl cihaz yazamaz). */
  @IsOptional() @IsInt() @Min(0) @Max(9_000_000_000_000) hubAt?: number;
  /** Ana kasanın o an bildiği taşıma dönemi. */
  @IsOptional() @IsInt() @Min(0) @Max(2_000_000_000) hubEpoch?: number;
}

/**
 * Kuyruk kaydı: `OPEN` (gövde `POST /pos/tickets` ile aynı) ya da `COMMAND`
 * (gövde `POST /pos/tickets/:id/commands` ile aynı, adisyon `ticketId`).
 * Gövde türe göre ilgili sınıfa çevrilir ve aynı kurallarla doğrulanır.
 */
export class ReplayOpDto {
  @IsIn(REPLAY_KINDS, { message: 'İşlem türü OPEN ya da COMMAND olmalı.' }) kind!: ReplayKind;
  @ValidateIf((o: ReplayOpDto) => o.kind === 'COMMAND')
  @IsUUID(undefined, { message: 'Komutun adisyon kimliği (ticketId) gerekli.' })
  ticketId?: string;
  @Transform(({ value, obj }) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    const kind = (obj as { kind?: unknown }).kind;
    return kind === 'OPEN' ? plainToInstance(OpenTicketDto, value) : kind === 'COMMAND' ? plainToInstance(TicketCommandDto, value) : value;
  })
  @ValidateNested()
  body!: OpenTicketDto | TicketCommandDto;
  /** Yerel merkez: yalnız ana kasanın aktarım ucunda (`POST /pos/hub/replay`). */
  @IsOptional() @ValidateNested() @Type(() => ReplayOriginDto) origin?: ReplayOriginDto;
  /** Ana kasada sonradan verilen yönetici PIN'i: imzalı gövdenin dışındadır, yalnız aktarım ucunda kabul edilir. */
  @IsOptional() @ValidateNested() @Type(() => ApprovalPinDto) approval?: ApprovalPinDto;
}

export class ReplayDto {
  @IsArray() @ArrayMaxSize(REPLAY_MAX_OPS, { message: tmsg('Bir gönderimde en çok {REPLAY_MAX_OPS} işlem olabilir.', { REPLAY_MAX_OPS }) }) @ValidateNested({ each: true }) @Type(() => ReplayOpDto) ops!: ReplayOpDto[];
  /** Yerel merkez: gönderen ana kasanın saati (ms); `origin.hubAt`'ı sunucu saatine çevirmek için. */
  @IsOptional() @IsInt() @Min(0) @Max(9_000_000_000_000) sentAt?: number;
}

/** Eşitleme günlüğünün bir kaydı (kısa; serbest alan yok). */
export class SyncLogItemDto {
  @IsDateString({ strict: true }) at!: string;
  /** Olay türü: ör. offline, online, queued, sent, conflict, discarded, auth, test_on, test_off. */
  @IsString() @Length(1, 40) type!: string;
  @IsOptional() @IsUUID() opId?: string;
  @IsOptional() @IsUUID() ticketId?: string;
  @IsOptional() @IsString() @Length(1, 60) code?: string;
  @IsOptional() @IsString() @Length(0, 300) message?: string;
  @IsOptional() @IsString() @Length(0, 80) staffName?: string;
  @IsOptional() @IsInt() @Min(0) @Max(100_000) count?: number;
}

export class SyncReportDto {
  /** İsteğe bağlı istemci kimliği: aynı rapor yeniden gönderilirse tek kayıt. */
  @IsOptional() @IsUUID() id?: string;
  /** Bağlantının koptuğu an (cihaz saati). */
  @IsDateString({ strict: true }, { message: 'startedAt ISO 8601 tarih-saat olmalı.' }) startedAt!: string;
  /** Bağlantının geldiği / kuyruğun boşaldığı an. */
  @IsOptional() @IsDateString({ strict: true }, { message: 'endedAt ISO 8601 tarih-saat olmalı.' }) endedAt?: string;
  @IsInt() @Min(0) @Max(100_000) queued!: number;
  @IsInt() @Min(0) @Max(100_000) sent!: number;
  @IsInt() @Min(0) @Max(100_000) conflicts!: number;
  @IsOptional() @IsInt() @Min(0) @Max(100_000) discarded?: number;
  /** "Çevrimdışını dene" (test kipi). */
  @IsOptional() @IsBoolean() test?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(SYNC_DETAIL_MAX, { message: tmsg('Eşitleme günlüğünde en çok {SYNC_DETAIL_MAX} kayıt olabilir.', { SYNC_DETAIL_MAX }) }) @ValidateNested({ each: true }) @Type(() => SyncLogItemDto) detail?: SyncLogItemDto[];
}

// ---- POS-10b ----

export const CASH_DIFF_RESOLUTIONS = ['REFUNDED', 'KEPT'] as const;
export const CASH_DIFF_REASONS = ['TICKET_CLOSED', 'AMOUNT_CHANGED', 'OVERPAID'] as const;

/**
 * Kuyruktaki çevrimdışı nakit ödeme adisyona işlenemediğinde (adisyon başka
 * cihazda kapandı, tutar değişti) kasiyerin kararı: tutar müşteriye geri
 * verildi (REFUNDED) ya da kasada fazla olarak kaldı (KEPT). `clientOpId`
 * kuyruktaki PAY'inkidir: aynı fark iki kez yazılmaz.
 */
export class AbandonPaymentDto {
  @IsUUID() ticketId!: string;
  /** Ödemeyi başlatan personel (cihazın niyet kaydından). */
  @IsUUID() startedByMembershipId!: string;
  @IsInt() @Min(1) @Max(100_000_000) amount!: number;
  /** Kart çekilmişti, tutar ödeme cihazından iade ya da iptal edildi. Her zaman `approval` ister. */
  @IsOptional() @IsBoolean() returnedOnDevice?: boolean;
  /** Başkasının başlattığı ödemede oturumdaki kişinin onay yetkisi yoksa, `returnedOnDevice` ile her zaman. Gönderildiyse PIN hep sınanır. */
  @IsOptional() @ValidateNested() @Type(() => ApprovalPinDto) approval?: ApprovalPinDto;
}

export class CashDiffDto {
  @IsUUID() clientOpId!: string;
  @IsOptional() @IsUUID() ticketId?: string;
  @IsOptional() @IsUUID() paymentMethodId?: string;
  @IsInt() @Min(1) @Max(100_000_000) amount!: number;
  @IsIn(CASH_DIFF_RESOLUTIONS, { message: 'Karar REFUNDED ya da KEPT olmalı.' }) resolution!: (typeof CASH_DIFF_RESOLUTIONS)[number];
  @IsIn(CASH_DIFF_REASONS, { message: 'Neden TICKET_CLOSED, AMOUNT_CHANGED ya da OVERPAID olmalı.' }) reason!: (typeof CASH_DIFF_REASONS)[number];
  @IsOptional() @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value)) @IsString() @Length(0, 200) note?: string;
  @IsOptional() @IsDateString({ strict: true }) clientAt?: string;
}

/** Terminalin kuyruk özeti (bağlantı varken kuyruk değiştikçe; gün sonu uyarısı için). */
export class QueueStatusDto {
  @IsInt() @Min(0) @Max(100_000) pending!: number;
  @IsInt() @Min(0) @Max(100_000) payments!: number;
  @IsInt() @Min(0) @Max(2_000_000_000) paymentTotal!: number;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsDateString({ strict: true }) oldestAt?: string | null;
}
