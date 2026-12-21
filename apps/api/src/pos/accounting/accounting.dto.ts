import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsISO8601, IsOptional, IsString, Length, Matches, ValidateIf, ValidateNested } from 'class-validator';

import { ACCOUNTING_PROVIDERS, TARGET_KINDS, TRANSFER_TYPES } from './transfer-logic';

export class AccountingSettingsDto {
  @IsIn(ACCOUNTING_PROVIDERS) provider!: string;
  /** Yeni anahtar; boş bırakılırsa kayıtlı anahtar korunur. */
  @IsOptional() @IsString() @Length(1, 500) @Matches(/\S/) apiKey?: string;
  @IsOptional() @IsBoolean() clearKey?: boolean;
  @IsBoolean() autoHourly!: boolean;
  /** Bu günden önce kapanan adisyonlar aktarılmaz (YYYY-AA-GG). */
  @IsOptional() @IsISO8601({ strict: true }) @Matches(/^\d{4}-\d{2}-\d{2}$/) transferFrom?: string;
}

export class AccountingRuleDto {
  @IsString() @Matches(/^([0-9a-f-]{36}|delivery-[A-Z_]{2,20})$/) methodKey!: string;
  @IsIn(TRANSFER_TYPES) type!: string;
  @ValidateIf((o) => o.targetKind != null) @IsIn(TARGET_KINDS) targetKind?: string | null;
  @ValidateIf((o) => o.targetCode != null) @IsString() @Length(1, 40) targetCode?: string | null;
  @ValidateIf((o) => o.targetName != null) @IsString() @Length(0, 80) targetName?: string | null;
}

export class AccountingMappingsDto {
  @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => AccountingRuleDto) mappings!: AccountingRuleDto[];
}
