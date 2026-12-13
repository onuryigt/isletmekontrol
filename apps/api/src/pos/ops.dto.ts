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
  /** POS-4b: yalnız şube kuralında; şube kuralı silinir, işletme kuralı geçerli olur (enabled/threshold gerekmez). */
  @IsOptional() @IsBoolean() inherit?: boolean;
  @ValidateIf((o: RuleDto) => !o.inherit) @IsBoolean() enabled!: boolean;
  @ValidateIf((o: RuleDto) => !o.inherit) @IsInt() @Min(0) @Max(100_000_000) threshold!: number;
}

export class PutRulesDto {
  @IsUUID() businessId!: string;
  /** POS-4b: verilirse kurallar o şubenin kuralıdır (işletme kuralını ezer). */
  @IsOptional() @IsUUID() branchId?: string;
  @IsArray() @ArrayMaxSize(APPROVAL_ACTIONS.length) @ValidateNested({ each: true }) @Type(() => RuleDto) rules!: RuleDto[];
}

export class PreviewRuleDto {
  @IsIn(APPROVAL_ACTIONS) action!: (typeof APPROVAL_ACTIONS)[number];
  @IsBoolean() enabled!: boolean;
  @IsInt() @Min(0) @Max(100_000_000) threshold!: number;
}

/** POS-4b: "son 30 günde kaç işlem onaya düşerdi". */
export class PreviewRulesDto {
  @IsUUID() businessId!: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsArray() @ArrayMaxSize(APPROVAL_ACTIONS.length) @ValidateNested({ each: true }) @Type(() => PreviewRuleDto) rules!: PreviewRuleDto[];
}

/** POS-4b: onay talepleri / onay geçmişi. */
export class ApprovalsQueryDto {
  @IsUUID() businessId!: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsIn(['APPROVED', 'PIN_FAILED']) status?: 'APPROVED' | 'PIN_FAILED';
  @IsOptional() @IsIn([...APPROVAL_ACTIONS, 'MOVE_TABLE', 'MERGE', 'MOVE_LINES']) action?: string;
  /** İsteyen personel (üyelik kimliği). */
  @IsOptional() @IsUUID() requester?: string;
  /** Onaylayan (üyelik kimliği). */
  @IsOptional() @IsUUID() approver?: string;
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
  @IsOptional() @IsString() @Length(1, 200) cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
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

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** POS-4: promosyon (kampanya, happy hour, süreli indirim). */
export class PromotionDto {
  @Transform(trim) @IsString() @Length(1, 80) name!: string;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 300) description?: string | null;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsInt() @Min(-1000) @Max(1000) priority?: number;
  @IsOptional() @IsBoolean() stackable?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) itemIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) categoryIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) triggerItemIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) triggerCategoryIds?: string[];
  @IsOptional() @IsInt() @Min(1) @Max(999) triggerQty?: number;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(100_000_000) minSubtotal?: number | null;
  @IsOptional() @IsArray() @ArrayMaxSize(3) @IsIn(['DINE_IN', 'TAKEAWAY', 'DELIVERY'], { each: true }) orderTypes?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) branchIds?: string[];
  @IsOptional() @IsBoolean() requireCustomer?: boolean;
  @IsOptional() @ValidateIf(nullable) @IsDateString() startsAt?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsDateString() endsAt?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(7) @IsInt({ each: true }) @Min(1, { each: true }) @Max(7, { each: true }) weekdays?: number[];
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(5, 5) dailyStart?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(5, 5) dailyEnd?: string | null;
  @IsIn(['PERCENT', 'AMOUNT', 'FIXED_PRICE', 'BUY_X_PAY_Y']) effectType!: 'PERCENT' | 'AMOUNT' | 'FIXED_PRICE' | 'BUY_X_PAY_Y';
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000) effectValue?: number;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(2) @Max(99) buyQty?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(98) payQty?: number | null;
  @IsOptional() @IsIn(['LINE', 'TICKET']) scope?: 'LINE' | 'TICKET';
}

export class CreatePromotionDto extends PromotionDto {
  @IsUUID() businessId!: string;
}

export class UpdatePromotionDto extends PromotionDto {
  @IsOptional() @IsBoolean() archived?: boolean;
}

export { HHMM };
