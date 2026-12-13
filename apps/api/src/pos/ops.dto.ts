/** POS-4: işlem kuralları panelinin istek gövdeleri. */
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Max, Min, ValidateIf, ValidateNested } from 'class-validator';

import { APPROVAL_ACTIONS, REASON_KINDS } from './ops-policy';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const nullable = (_: unknown, v: unknown) => v !== null;

export class OpsQueryDto {
  @IsUUID() businessId!: string;
}

export class CreateReasonDto {
  @IsUUID() businessId!: string;
  @IsIn(REASON_KINDS) kind!: (typeof REASON_KINDS)[number];
  @Transform(trim) @IsString() @Length(1, 80) name!: string;
  @IsOptional() @IsBoolean() needsNote?: boolean;
}

export class UpdateReasonDto {
  @IsOptional() @Transform(trim) @IsString() @Length(1, 80) name?: string;
  @IsOptional() @IsBoolean() needsNote?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(10_000) sortOrder?: number;
  @IsOptional() @IsBoolean() archived?: boolean;
}

export class CreateDiscountDto {
  @IsUUID() businessId!: string;
  @Transform(trim) @IsString() @Length(1, 80) name!: string;
  @IsIn(['PERCENT', 'AMOUNT']) type!: 'PERCENT' | 'AMOUNT';
  /** PERCENT: on binde (1000 = %10); AMOUNT: kuruş. */
  @IsInt() @Min(1) @Max(100_000_000) value!: number;
  @IsOptional() @IsIn(['ANY', 'LINE', 'TICKET']) scope?: 'ANY' | 'LINE' | 'TICKET';
}

export class UpdateDiscountDto {
  @IsOptional() @Transform(trim) @IsString() @Length(1, 80) name?: string;
  @IsOptional() @IsIn(['PERCENT', 'AMOUNT']) type?: 'PERCENT' | 'AMOUNT';
  @IsOptional() @IsInt() @Min(1) @Max(100_000_000) value?: number;
  @IsOptional() @IsIn(['ANY', 'LINE', 'TICKET']) scope?: 'ANY' | 'LINE' | 'TICKET';
  @IsOptional() @IsInt() @Min(0) @Max(10_000) sortOrder?: number;
  @IsOptional() @IsBoolean() archived?: boolean;
}

export class PutPolicyDto {
  @IsUUID() businessId!: string;
  @IsIn(['NONE', 'FIXED', 'PERCENT', 'PER_GUEST']) serviceChargeType!: 'NONE' | 'FIXED' | 'PERCENT' | 'PER_GUEST';
  @IsInt() @Min(0) @Max(100_000_000) serviceChargeValue!: number;
  @IsBoolean() serviceChargeAuto!: boolean;
  @IsArray() @ArrayMaxSize(3) @IsIn(['DINE_IN', 'TAKEAWAY', 'DELIVERY'], { each: true }) serviceChargeOrderTypes!: string[];
  @IsArray() @ArrayMaxSize(20) @IsInt({ each: true }) @Min(1, { each: true }) @Max(100, { each: true }) allowedDiscountRates!: number[];
  @IsBoolean() onlyDefinedDiscounts!: boolean;
}

export class RuleDto {
  @IsIn(APPROVAL_ACTIONS) action!: (typeof APPROVAL_ACTIONS)[number];
  @IsBoolean() enabled!: boolean;
  @IsInt() @Min(0) @Max(100_000_000) threshold!: number;
}

export class PutRulesDto {
  @IsUUID() businessId!: string;
  @IsArray() @ArrayMaxSize(APPROVAL_ACTIONS.length) @ValidateNested({ each: true }) @Type(() => RuleDto) rules!: RuleDto[];
}

export class LimitDto {
  @IsUUID() roleId!: string;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(100) maxDiscountPercent?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(100_000_000) maxDiscountAmount?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(100_000_000) maxTreatDaily?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(10_000) maxVoidCountDaily?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(100_000_000) maxVoidAmountDaily?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(100) maxPriceDropPercent?: number | null;
}

export class PutLimitsDto {
  @IsUUID() businessId!: string;
  @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => LimitDto) limits!: LimitDto[];
}

export class OpsLogQueryDto {
  @IsUUID() businessId!: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
  /** Yalnız şüpheli işaretliler. */
  @IsOptional() @IsIn(['true', 'false']) suspicious?: 'true' | 'false';
}

export class ApproversQueryDto {
  @IsIn([...APPROVAL_ACTIONS, 'MOVE_TABLE', 'MERGE', 'MOVE_LINES']) action!: string;
}
