import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';

import { CartLineDto } from '../pos/delivery/delivery.dto';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const Money = () => IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false });
const MAX_MONEY = 1_000_000;

export class BranchBodyDto {
  @IsUUID() branchId!: string;
}
export class FindCustomerDto extends BranchBodyDto {
  /** Numaranın tamamı. Parça ya da adla arama yoktur. */
  @IsString() @Length(10, 24) phone!: string;
}
export class WriteCustomerDto extends FindCustomerDto {
  @Transform(trim) @IsString() @Length(1, 80) name!: string;
  @IsOptional() @Transform(trim) @IsString() @Length(1, 300) address?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(80) neighborhood?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(140) addressNote?: string;
}

/** Fiyat, KDV ve indirim alanı yoktur; `expected*` yalnız karşılaştırılır. */
export class WriteOrderDto extends BranchBodyDto {
  @IsIn(['DELIVERY', 'TAKEAWAY']) orderType!: 'DELIVERY' | 'TAKEAWAY';
  /** Teslimde alınacak ödeme. Önceden alınmış ödeme dışarıdan bildirilmez. */
  @IsIn(['CASH', 'CARD']) paymentOnDelivery!: 'CASH' | 'CARD';
  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() @IsUUID() addressId?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(300) note?: string;
  /** Şubenin saatiyle istenen teslim anı. */
  @IsOptional() @Matches(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/) promisedLocal?: string;
  @IsOptional() @Money() @Min(0) @Max(MAX_MONEY) expectedTotal?: number;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(40) @ValidateNested({ each: true }) @Type(() => CartLineDto) items!: CartLineDto[];
}

export class OpenExternalTicketDto extends BranchBodyDto {
  @IsOptional() @IsUUID() tableId?: string;
  @IsOptional() @IsInt() @Min(1) @Max(999) guestCount?: number;
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(40) @ValidateNested({ each: true }) @Type(() => CartLineDto) items?: CartLineDto[];
}
export class AddItemsDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(40) @ValidateNested({ each: true }) @Type(() => CartLineDto) items!: CartLineDto[];
}
export class TicketNoteDto {
  @Transform(trim) @IsString() @Length(1, 140) note!: string;
}
export class CloseTicketDto {
  @IsUUID() paymentMethodId!: string;
  /** Dış programın bildiği kalan. Kasadakinden farklıysa ödeme alınmaz. */
  @Money() @Min(0) @Max(MAX_MONEY) expectedRemaining!: number;
  /** Nakitte müşterinin verdiği; para üstünü sunucu hesaplar. */
  @IsOptional() @Money() @Min(0) @Max(MAX_MONEY) tendered?: number;
}
