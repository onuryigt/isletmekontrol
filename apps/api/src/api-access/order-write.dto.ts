import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';

import { CartLineDto } from '../pos/delivery/delivery.dto';

export const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
/** Tek satır metin: satır sonu, denetim karakteri ve yazı yönünü çeviren karakter fişte sahte satır gösterebilir. */
const LINE = /^[^\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u202A-\u202E\u2066-\u2069]*$/u;
export const Line = () => Matches(LINE, { message: 'Metinde geçersiz karakter var.' });
const Money = () => IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false });
const MAX_MONEY = 1_000_000;

/** Satış ekranının kalemi; notu tek satırdır. */
export class ExternalLineDto extends CartLineDto {
  @IsOptional() @Transform(trim) @Line() declare note?: string | null;
}

export class BranchBodyDto {
  @IsUUID() branchId!: string;
}
export class FindCustomerDto extends BranchBodyDto {
  /** Numaranın tamamı. Parça ya da adla arama yoktur. */
  @IsString() @Length(10, 24) phone!: string;
}
export class WriteCustomerDto extends FindCustomerDto {
  @Transform(trim) @IsString() @Length(1, 80) @Line() name!: string;
  @IsOptional() @Transform(trim) @IsString() @Length(1, 300) @Line() address?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(80) @Line() neighborhood?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(140) @Line() addressNote?: string;
}

/** Fiyat, KDV ve indirim alanı yoktur; `expected*` yalnız karşılaştırılır. */
export class WriteOrderDto extends BranchBodyDto {
  @IsIn(['DELIVERY', 'TAKEAWAY']) orderType!: 'DELIVERY' | 'TAKEAWAY';
  /** Teslimde alınacak ödeme. Önceden alınmış ödeme dışarıdan bildirilmez. */
  @IsIn(['CASH', 'CARD']) paymentOnDelivery!: 'CASH' | 'CARD';
  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() @IsUUID() addressId?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(300) @Line() note?: string;
  /** Şubenin saatiyle istenen teslim anı. */
  @IsOptional() @Matches(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/) promisedLocal?: string;
  @IsOptional() @Money() @Min(0) @Max(MAX_MONEY) expectedTotal?: number;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(40) @ValidateNested({ each: true }) @Type(() => ExternalLineDto) items!: ExternalLineDto[];
}

export class OpenExternalTicketDto extends BranchBodyDto {
  @IsOptional() @IsUUID() tableId?: string;
  @IsOptional() @IsInt() @Min(1) @Max(999) guestCount?: number;
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(40) @ValidateNested({ each: true }) @Type(() => ExternalLineDto) items?: ExternalLineDto[];
}
export class AddItemsDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(40) @ValidateNested({ each: true }) @Type(() => ExternalLineDto) items!: ExternalLineDto[];
}
export class TicketNoteDto {
  @Transform(trim) @IsString() @Length(1, 140) @Line() note!: string;
}
export class CloseTicketDto {
  @IsUUID() paymentMethodId!: string;
  /** Dış programın bildiği kalan. Kasadakinden farklıysa ödeme alınmaz. */
  @Money() @Min(0) @Max(MAX_MONEY) expectedRemaining!: number;
  /** Nakitte müşterinin verdiği; para üstünü sunucu hesaplar. */
  @IsOptional() @Money() @Min(0) @Max(MAX_MONEY) tendered?: number;
}
export class CancelTicketDto {
  /** `GET /v1/tickets/options` yanıtındaki iptal sebeplerinden birinin adı. */
  @Transform(trim) @IsString() @Length(1, 80) @Line() reason!: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) @Line() note?: string;
  /** Dış programın bildiği toplam. Kasada ürün eklendiyse adisyon iptal edilmez. */
  @Money() @Min(0) @Max(MAX_MONEY) expectedTotal!: number;
}
export class LockTicketDto {
  @IsOptional() @IsInt() @Min(10) @Max(300) seconds?: number;
}
