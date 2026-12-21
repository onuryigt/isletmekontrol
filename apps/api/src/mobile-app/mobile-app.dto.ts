import { Type } from 'class-transformer';
import { ArrayMaxSize, Equals, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Length, Max, Min, ValidateIf, ValidateNested } from 'class-validator';

const nullable = (_: unknown, v: unknown) => v !== null;

export class AppJoinDto {
  @IsString() @Length(2, 60) name!: string;
  @Equals(true, { message: 'Üyelik için açık rıza gerekli.' }) consent!: boolean;
}
export class AppCodeDto {
  @IsString() @Length(7, 20) phone!: string;
}
export class AppVerifyDto extends AppCodeDto {
  @IsString() @Length(4, 10) code!: string;
}
export class AppGiftDto {
  @IsString() @Length(4, 20) toCode!: string;
  @IsInt() @Min(1) @Max(10_000_000) points!: number;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 140) note?: string | null;
}
export class AppSubscribeDto {
  @IsString() @Length(10, 1000) endpoint!: string;
  @IsString() @Length(60, 120) p256dh!: string;
  @IsString() @Length(16, 60) auth!: string;
}
export class AppUnsubscribeDto {
  @IsString() @Length(10, 1000) endpoint!: string;
}
export class AppOpenedDto {
  @IsString() @Length(10, 200) token!: string;
}
export class AppPayDto {
  @IsInt() @Min(100) @Max(5_000_000) amount!: number;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 140) note?: string | null;
}

export class BusinessQueryDto {
  @IsUUID() businessId!: string;
}
export class FrameDto {
  @IsString() @Length(1, 560_000) imageUrl!: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 140) caption?: string | null;
}
export class ContentDto extends BusinessQueryDto {
  @IsIn(['STORY', 'SLIDER', 'POPUP']) kind!: 'STORY' | 'SLIDER' | 'POPUP';
  @IsString() @Length(1, 80) title!: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 600) body?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 560_000) imageUrl?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => FrameDto) frames?: FrameDto[] | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 2000) linkUrl?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsISO8601() startsAt?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsISO8601() endsAt?: string | null;
  @IsOptional() @IsInt() @Min(0) @Max(999) sortOrder?: number;
  @IsOptional() @IsBoolean() active?: boolean;
}
export class AudienceDto extends BusinessQueryDto {
  @IsIn(['ALL', 'MIN_BALANCE', 'INACTIVE']) audience!: 'ALL' | 'MIN_BALANCE' | 'INACTIVE';
  @IsOptional() @ValidateIf(nullable) @Type(() => Number) @IsInt() @Min(0) @Max(100_000_000) audienceValue?: number | null;
}
export class CampaignDto extends AudienceDto {
  @IsString() @Length(1, 60) title!: string;
  @IsString() @Length(1, 200) body!: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 2000) url?: string | null;
}
export class DeliveriesQueryDto extends BusinessQueryDto {
  @IsOptional() @IsUUID() campaignId?: string;
  @IsOptional() @IsIn(['CAMPAIGN', 'GIFT']) kind?: 'CAMPAIGN' | 'GIFT';
}
export class ClosePaymentDto extends BusinessQueryDto {
  @IsIn(['REFUND', 'CANCEL']) action!: 'REFUND' | 'CANCEL';
  @IsString() @Length(2, 200) reason!: string;
}
