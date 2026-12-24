import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayNotEmpty, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';

import { WEBHOOK_EVENTS, WEBHOOK_TEST_EVENT, type WebhookEvent } from './webhook-events';

const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));
/** Gönderilmeyebilir ama null olamaz. */
const Sent = () => ValidateIf((_, v) => v !== undefined);

export class CreateWebhookDto {
  @trim() @IsString() @MinLength(2) @MaxLength(80) name!: string;
  @IsString() @MaxLength(500) url!: string;
  @IsArray() @ArrayNotEmpty() @ArrayUnique() @IsIn(WEBHOOK_EVENTS, { each: true }) events!: WebhookEvent[];
  /** Boş ya da yok: bütün şubeler. */
  @Sent() @IsArray() @ArrayMaxSize(200) @ArrayUnique() @IsUUID('all', { each: true }) branchIds?: string[];
}

export class UpdateWebhookDto {
  @Sent() @trim() @IsString() @MinLength(2) @MaxLength(80) name?: string;
  @Sent() @IsString() @MaxLength(500) url?: string;
  @Sent() @IsArray() @ArrayNotEmpty() @ArrayUnique() @IsIn(WEBHOOK_EVENTS, { each: true }) events?: WebhookEvent[];
  @Sent() @IsArray() @ArrayMaxSize(200) @ArrayUnique() @IsUUID('all', { each: true }) branchIds?: string[];
  @Sent() @IsBoolean() active?: boolean;
}

export class RotateWebhookSecretDto {
  /** Eski anahtarla da imzalanan süre (saat). 0: eskisi hemen bırakılır. */
  @Sent() @IsInt() @Min(0) @Max(168) graceHours?: number;
}

export class WebhookDeliveriesQueryDto {
  @IsOptional() @IsIn(['PENDING', 'DELIVERED', 'FAILED', 'CANCELLED']) status?: string;
  @IsOptional() @IsIn([...WEBHOOK_EVENTS, WEBHOOK_TEST_EVENT]) event?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
  @IsOptional() @IsString() @MaxLength(200) cursor?: string;
}
