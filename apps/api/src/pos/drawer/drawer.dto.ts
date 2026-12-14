import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { ApprovalPinDto } from '../pos.dto';

export class Opening {
  @IsInt() @Min(0) @Max(2_000_000_000) opening!: number;
}

export class Movement {
  @IsIn(['IN', 'OUT', 'DROP', 'HANDOVER']) kind!: 'IN' | 'OUT' | 'DROP' | 'HANDOVER';
  @IsOptional() @IsUUID() cashierId?: string;
  @IsOptional() @IsInt() @Min(1) @Max(2_000_000_000) amount?: number;
  @IsString() @MaxLength(300) reason!: string;
}

export class ExpenseInput {
  @IsOptional() @IsUUID() id?: string;
  @IsOptional() @IsBoolean() remove?: boolean;
  @IsOptional() @IsString() @MaxLength(300) description?: string;
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsInt() @Min(1) @Max(2_000_000_000) amount?: number;
  @IsOptional() @IsString() @MaxLength(300) reason?: string;
  @IsOptional() @ValidateNested() @Type(() => ApprovalPinDto) approval?: ApprovalPinDto;
}

class Denomination {
  @IsInt() value!: number;
  @IsInt() @Min(0) @Max(1_000_000) count!: number;
}
class Bank {
  @IsString() @MaxLength(80) name!: string;
  @IsInt() @Min(-2_000_000_000) @Max(2_000_000_000) amount!: number;
}
export class DayEnd {
  @IsUUID() sessionId!: string;
  @IsInt() @Min(0) @Max(2_000_000_000) carryOver!: number;
  @IsOptional() @IsInt() @Min(0) @Max(2_000_000_000) cash?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(12) @ValidateNested({ each: true }) @Type(() => Denomination) denominations?: Denomination[];
  @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => Bank) banks!: Bank[];
  @IsInt() @Min(-2_000_000_000) @Max(2_000_000_000) mobile!: number;
  @IsOptional() @IsString() @MaxLength(300) reason?: string;
  @IsOptional() @IsBoolean() print?: boolean;
  /** POS-10b: cihaz kuyruğunda gönderilmemiş çevrimdışı ödeme olduğu bilinerek kapat. */
  @IsOptional() @IsBoolean() offlineQueueAck?: boolean;
}

export class ReportFilter {
  @IsOptional() @IsISO8601() from?: string;
  @IsOptional() @IsISO8601() to?: string;
  @IsOptional() @IsUUID() memberId?: string;
  @IsOptional() @IsUUID() terminalId?: string;
  @IsOptional() @IsIn(['shift', 'branch']) scope?: string;
  @IsOptional() @IsIn(['yes']) print?: string;
}

export class DrawerRules {
  @IsInt() @Min(0) @Max(1000) noSaleLimit!: number;
  @IsInt() @Min(0) @Max(100) treatPoints!: number;
  @IsInt() @Min(0) @Max(10000) deviation!: number;
  @IsBoolean() resetStock!: boolean;
}
export class Resolution {
  @IsUUID() saleId!: string;
  @IsString() @MaxLength(300) note!: string;
}
