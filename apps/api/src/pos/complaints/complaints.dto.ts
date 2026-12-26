import { IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateIf } from 'class-validator';

export const SOURCES = ['QR', 'PHONE', 'WHATSAPP', 'EMAIL', 'GOOGLE', 'IN_PERSON', 'OTHER'] as const;
export const CATEGORIES = ['UNCLASSIFIED', 'FOOD_SAFETY', 'PRODUCT', 'SERVICE', 'WAITING', 'BILLING', 'HYGIENE', 'OTHER'] as const;
export const CONSENTS = ['NONE', 'EXPLICIT_CONSENT', 'CONTRACT', 'LEGITIMATE_INTEREST'] as const;
export const ACTIONS = ['CLASSIFY', 'EXPLAIN', 'ASSIGN', 'REPLY', 'CLOSE', 'REOPEN', 'NOTE', 'CONTACT'] as const;
export const CHANNELS = ['PHONE', 'WHATSAPP', 'EMAIL', 'IN_PERSON', 'NO_CONTACT', 'APP'] as const;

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
  /** Metin bir yanıt şablonundan geldiyse: şablonun kullanım sayısı artar, zaman çizelgesine yazılır. */
  @IsOptional() @IsUUID() templateId?: string;
}

export const TEMPLATE_USAGES = ['ANY', 'EXPLAIN', 'REPLY'] as const;
export const TEMPLATE_SCOPES = ['BRANCH', 'BUSINESS'] as const;
export const TEMPLATE_CATEGORIES = CATEGORIES.filter(c => c !== 'UNCLASSIFIED');

export class ComplaintTemplateDto {
  @IsString() @MaxLength(80) name!: string;
  @IsString() @MaxLength(2000) body!: string;
  @IsOptional() @IsIn(TEMPLATE_USAGES) usage?: typeof TEMPLATE_USAGES[number];
  @ValidateIf((_, v) => v !== null) @IsOptional() @IsIn(TEMPLATE_CATEGORIES) category?: string | null;
  @IsOptional() @IsIn(TEMPLATE_SCOPES) scope?: typeof TEMPLATE_SCOPES[number];
}

export class ComplaintTemplatePatchDto {
  @IsOptional() @IsString() @MaxLength(80) name?: string;
  @IsOptional() @IsString() @MaxLength(2000) body?: string;
  @IsOptional() @IsIn(TEMPLATE_USAGES) usage?: typeof TEMPLATE_USAGES[number];
  @ValidateIf((_, v) => v !== null) @IsOptional() @IsIn(TEMPLATE_CATEGORIES) category?: string | null;
  @IsOptional() @IsIn(TEMPLATE_SCOPES) scope?: typeof TEMPLATE_SCOPES[number];
  @IsOptional() @IsBoolean() archived?: boolean;
}

export class ComplaintSettingsDto {
  @IsInt() @Min(1) @Max(168) responseHours!: number;
  @ValidateIf((_, v) => v !== null) @IsInt() @Min(1) @Max(168) criticalHours!: number | null;
  @IsBoolean() autoEscalate!: boolean;
  @IsIn(['HQ', 'MEMBER']) escalateTo!: 'HQ' | 'MEMBER';
  @ValidateIf((_, v) => v !== null) @IsOptional() @IsUUID() escalateMemberId?: string | null;
  /** Sınıf → görevli üyelik. */
  @IsOptional() @IsObject() defaultAssignees?: Record<string, string>;
}
