import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsEmail, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { tmsg } from '../../i18n/msg';
import { CartLineDto } from '../delivery/delivery.dto';
import { MAX_DURATION } from './time';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value);
const trimText = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
/** Kimlik küçük harfle saklanır; masa kilidinin anahtarı ve masa eşlemesi metinle bakar. */
const lower = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.toLowerCase() : Array.isArray(value) ? value.map((v) => (typeof v === 'string' ? v.toLowerCase() : v)) : value);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
/** Gönderilmeyen alan değişmez, `null` boşaltır. */
const Sent = () => ValidateIf((_, v) => v !== undefined && v !== null);

export class DayQueryDto {
  @IsOptional() @Matches(DAY, { message: tmsg('Gün YYYY-AA-GG biçiminde olmalı.') }) day?: string;
}

/** Gün ve saat şubenin saatidir. */
export class SlotDto {
  @IsOptional() @Matches(DAY, { message: tmsg('Gün YYYY-AA-GG biçiminde olmalı.') }) day?: string;
  @IsOptional() @Matches(TIME, { message: tmsg('Saat SS:DD biçiminde olmalı.') }) time?: string;
  @IsOptional() @IsInt() @Min(15, { message: tmsg('Süre 15 dakika ile 24 saat arasında olmalı.') }) @Max(MAX_DURATION, { message: tmsg('Süre 15 dakika ile 24 saat arasında olmalı.') }) durationMinutes?: number;
}

export class SuggestDto extends SlotDto {
  @IsInt() @Min(1) @Max(999) partySize!: number;
  /** Düzenlenen rezervasyon: kendi masaları boş sayılır. */
  @IsOptional() @Transform(lower) @IsUUID() exceptId?: string;
}

class TablesDto extends SlotDto {
  /** İlk masa adisyonun açılacağı masadır. */
  @IsOptional() @Transform(lower) @IsArray() @ArrayMaxSize(10, { message: tmsg('Bir rezervasyona en çok 10 masa verilir.') }) @ArrayUnique() @IsUUID('all', { each: true }) tableIds?: string[];
  /** Engelli misafir uyarısını görüp devam eden yetkili. */
  @IsOptional() @IsBoolean() acceptBlocked?: boolean;
}

export class CreateReservationDto extends TablesDto {
  @Transform(lower) @IsUUID() clientRequestId!: string;
  /** Verilmezse CONFIRMED. PENDING: onay bekleyen istek. WAITING: bekleme listesi; gün ve saat gerekmez. */
  @IsOptional() @IsIn(['CONFIRMED', 'PENDING', 'WAITING']) status?: 'CONFIRMED' | 'PENDING' | 'WAITING';
  @Transform(trim) @IsString() @Length(1, 60, { message: tmsg('Misafirin adını girin (en çok 60 harf).') }) name!: string;
  @Sent() @Transform(trim) @IsString() @MaxLength(20) phone?: string | null;
  @IsInt() @Min(1) @Max(999) partySize!: number;
  @Sent() @Transform(trimText) @IsString() @MaxLength(500) note?: string | null;
}

class ChangeDto extends TablesDto {
  @Transform(lower) @IsUUID() clientRequestId!: string;
  /** Ekranda görülen sürüm; arada başkası değiştirdiyse 409. */
  @IsInt() @Min(1) version!: number;
}

export class UpdateReservationDto extends ChangeDto {
  @IsOptional() @Transform(trim) @IsString() @Length(1, 60, { message: tmsg('Misafirin adını girin (en çok 60 harf).') }) name?: string;
  @Sent() @Transform(trim) @IsString() @MaxLength(20) phone?: string | null;
  @IsOptional() @IsInt() @Min(1) @Max(999) partySize?: number;
  @Sent() @Transform(trimText) @IsString() @MaxLength(500) note?: string | null;
}

export class ConfirmReservationDto extends ChangeDto {}

export class CloseReservationDto {
  @Transform(lower) @IsUUID() clientRequestId!: string;
  @IsInt() @Min(1) version!: number;
  @IsOptional() @Transform(trimText) @IsString() @MaxLength(200) reason?: string;
}

export class SeatReservationDto {
  @Transform(lower) @IsUUID() clientRequestId!: string;
  @IsInt() @Min(1) version!: number;
  /** Verilmezse rezervasyonun masaları. */
  @IsOptional() @Transform(lower) @IsArray() @ArrayMaxSize(10, { message: tmsg('Bir rezervasyona en çok 10 masa verilir.') }) @ArrayUnique() @IsUUID('all', { each: true }) tableIds?: string[];
  /** Masadaki açık adisyona bağla. */
  @IsOptional() @Transform(lower) @IsUUID() ticketId?: string;
  /** Masada açık adisyon varken yeni adisyon aç (masada birden çok adisyon ayarı açıksa). */
  @IsOptional() @IsBoolean() newTicket?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(999) guestCount?: number;
  @IsOptional() @IsInt() @Min(15, { message: tmsg('Süre 15 dakika ile 24 saat arasında olmalı.') }) @Max(MAX_DURATION, { message: tmsg('Süre 15 dakika ile 24 saat arasında olmalı.') }) durationMinutes?: number;
}

export class GuestLookupDto {
  @Transform(trim) @IsString() @MaxLength(20) phone!: string;
}

export class GuestCardDto {
  @Sent() @Transform(trimText) @IsString() @MaxLength(500) note?: string | null;
  /** Doluysa misafir engellenir, `null` engeli kaldırır. Yalnız POS_GUEST_HISTORY. */
  @Sent() @Transform(trimText) @IsString() @Length(1, 500, { message: tmsg('Engel nedenini yazın (en çok 500 harf).') }) block?: string | null;
}

/** Misafirin internet sayfası; yalnız satış ekranını yöneten değiştirir. */
export class ReservationPageDto {
  @IsBoolean() enabled!: boolean;
  @IsIn([15, 30, 60]) stepMinutes!: 15 | 30 | 60;
  /** İstek en geç bu kadar dakika önceden bırakılır. */
  @IsInt() @Min(0) @Max(10080) noticeMinutes!: number;
  @IsInt() @Min(1) @Max(180) daysAhead!: number;
  @IsInt() @Min(1) @Max(50) maxParty!: number;
  @IsInt() @Min(30) @Max(480) durationMinutes!: number;
  @IsInt() @Min(0) @Max(360) lastMinutes!: number;
  /** Misafirin arayacağı numara; sayfada görünür. */
  @Sent() @Transform(trim) @Matches(/^[+\d][\d ()-]{4,19}$/, { message: tmsg('Geçerli bir telefon girin.') }) phone?: string | null;
  @Sent() @Transform(trimText) @IsString() @MaxLength(300) note?: string | null;
  /** Kapıdaki misafir sıraya kendisi girer. Eski ekran göndermez, değer korunur. */
  @IsOptional() @IsBoolean() queue?: boolean;
  /** Misafir yemeğini önceden seçer. Eski ekran göndermez, değer korunur. */
  @IsOptional() @IsBoolean() preorder?: boolean;
  /** Ekranda görülen sürüm; hiç kaydedilmemişse 0. */
  @IsInt() @Min(0) version!: number;
}

/** Kapıdaki misafirin bekleme listesine girmesi. */
export class QueueRequestDto {
  @Transform(lower) @IsUUID() clientRequestId!: string;
  @IsInt() @Min(1) @Max(999) partySize!: number;
  @Transform(trim) @IsString() @Length(2, 60, { message: tmsg('Adınızı girin (en çok 60 harf).') }) name!: string;
  @Transform(trim) @IsString() @Length(1, 20, { message: tmsg('Telefonunuzu girin.') }) phone!: string;
}

export class OnlineSlotsDto {
  @Matches(DAY, { message: tmsg('Gün YYYY-AA-GG biçiminde olmalı.') }) day!: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(999) partySize!: number;
}

/** Misafirin kendi rezervasyonunda değiştirebildikleri. */
export class ChangeRequestDto {
  @Matches(DAY, { message: tmsg('Gün YYYY-AA-GG biçiminde olmalı.') }) day!: string;
  @Matches(TIME, { message: tmsg('Saat SS:DD biçiminde olmalı.') }) time!: string;
  @IsInt() @Min(1) @Max(999) partySize!: number;
}

/** Misafirin önceden seçtikleri; boş liste seçimi siler. */
export class PreorderDto {
  @IsArray() @ArrayMaxSize(40) @ValidateNested({ each: true }) @Type(() => CartLineDto) lines!: CartLineDto[];
}
export class PreorderQuoteDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(40) @ValidateNested({ each: true }) @Type(() => CartLineDto) lines!: CartLineDto[];
}

export class ReviewDto {
  @IsInt() @Min(1) @Max(5) stars!: number;
  @IsOptional() @Transform(trimText) @IsString() @MaxLength(500) comment?: string | null;
}

export class OnlineRequestDto {
  @Transform(lower) @IsUUID() clientRequestId!: string;
  @Matches(DAY, { message: tmsg('Gün YYYY-AA-GG biçiminde olmalı.') }) day!: string;
  @Matches(TIME, { message: tmsg('Saat SS:DD biçiminde olmalı.') }) time!: string;
  @IsInt() @Min(1) @Max(999) partySize!: number;
  @Transform(trim) @IsString() @Length(2, 60, { message: tmsg('Adınızı girin (en çok 60 harf).') }) name!: string;
  @Transform(trim) @IsString() @Length(1, 20, { message: tmsg('Telefonunuzu girin.') }) phone!: string;
  @Sent() @Transform(trimText) @IsString() @MaxLength(300) note?: string | null;
  /** Onay, değişiklik ve hatırlatma buraya gider; sayfa ancak `acceptsEmail` ise sorar. */
  @ValidateIf((_, v) => v !== undefined && v !== null && v !== '') @Transform(trimText) @IsEmail({}, { message: 'E-posta adresi geçersiz.' }) @MaxLength(120) email?: string | null;
}
