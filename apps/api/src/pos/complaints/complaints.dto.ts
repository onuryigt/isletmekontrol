import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateIf } from 'class-validator';

export const SOURCES = ['QR', 'PHONE', 'WHATSAPP', 'EMAIL', 'GOOGLE', 'IN_PERSON', 'OTHER'] as const;
export const CATEGORIES = ['UNCLASSIFIED', 'FOOD_SAFETY', 'PRODUCT', 'SERVICE', 'WAITING', 'BILLING', 'HYGIENE', 'OTHER'] as const;
export const CONSENTS = ['NONE', 'EXPLICIT_CONSENT', 'CONTRACT', 'LEGITIMATE_INTEREST'] as const;
export const ACTIONS = ['CLASSIFY', 'EXPLAIN', 'ASSIGN', 'REPLY', 'CLOSE', 'REOPEN', 'NOTE', 'CONTACT'] as const;
export const CHANNELS = ['PHONE', 'WHATSAPP', 'EMAIL', 'IN_PERSON', 'NO_CONTACT'] as const;

export class ComplaintCreateDto {
  @IsIn(SOURCES) source!: typeof SOURCES[number];
  @IsString() @MaxLength(1000) summary!: string;
  @IsOptional() @IsIn(CATEGORIES) category?: typeof CATEGORIES[number];
  @IsOptional() @IsBoolean() critical?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(5) stars?: number;
  @IsOptional() @IsUUID() tableId?: string;
  @IsOptional() @IsString() @MaxLength(200) contact?: string;
  @IsOptional() @IsIn(CONSENTS) consent?: typeof CONSENTS[number];
}

export class ComplaintActionDto {
  @IsIn(ACTIONS) action!: typeof ACTIONS[number];
  @IsOptional() @IsString() @MaxLength(2000) note?: string;
  @IsOptional() @IsIn(CATEGORIES) category?: typeof CATEGORIES[number];
  @IsOptional() @IsBoolean() critical?: boolean;
  @ValidateIf((_, v) => v !== null) @IsOptional() @IsUUID() assigneeId?: string | null;
  @IsOptional() @IsIn(CHANNELS) channel?: typeof CHANNELS[number];
  @IsOptional() @IsBoolean() satisfied?: boolean;
  @IsOptional() @IsString() @MaxLength(200) contact?: string;
  @IsOptional() @IsIn(CONSENTS) consent?: typeof CONSENTS[number];
}
