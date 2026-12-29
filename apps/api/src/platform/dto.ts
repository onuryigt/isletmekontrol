import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsEmail, IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { FREE_LIMITS, FREE_UNITS, type FreeUnit } from '../billing/free-grants';
import { MODULE_KEYS, paidModules, type ModuleKey } from '../modules/modules';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export const ACCOUNT_FILTERS = ['all', 'new_7d', 'trial', 'trial_ending_3d', 'trial_ended', 'multi_branch', 'no_branch', 'at_capacity', 'active', 'past_due', 'read_only', 'suspended', 'closing'] as const;
export const INVOICE_FILTERS = ['attention', 'retrying', 'all'] as const;
export const NOTICE_FILTERS = ['failed', 'retrying', 'all'] as const;
export const PAYMENT_FILTERS = ['failed', 'succeeded', 'pending', 'all'] as const;

export class PageQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1_000_000) offset?: number;
}

export class AccountsQuery extends PageQuery {
  @IsOptional() @Transform(trim) @IsString() @MaxLength(120) q?: string;
  @IsOptional() @IsIn(ACCOUNT_FILTERS) filter?: (typeof ACCOUNT_FILTERS)[number];
}

export class InvoicesQuery extends PageQuery {
  @IsOptional() @IsIn(INVOICE_FILTERS) filter?: (typeof INVOICE_FILTERS)[number];
}

export class NoticesQuery extends PageQuery {
  @IsOptional() @IsIn(NOTICE_FILTERS) filter?: (typeof NOTICE_FILTERS)[number];
}

export class PaymentsQuery extends PageQuery {
  @IsOptional() @IsIn(PAYMENT_FILTERS) status?: (typeof PAYMENT_FILTERS)[number];
}

export class PlatformAuditQuery {
  @IsOptional() @IsUUID() actorId?: string;
  @IsOptional() @IsUUID() targetId?: string;
  @IsOptional() @IsUUID() beforeId?: string;
  @IsOptional() @IsDateString({ strict: true }) since?: string;
  @IsOptional() @IsDateString({ strict: true }) until?: string;
  @IsOptional() @IsUUID() accountId?: string;
  @IsOptional() @IsString() @MaxLength(60) action?: string;
  @IsOptional() @IsDateString() before?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
}

/** Her destek işleminde neden yazılır (işlem kaydına girer). */
export class ReasonDto {
  @Transform(trim) @IsString() @Length(5, 500) reason: string;
}

export class ExtendTrialDto extends ReasonDto {
  @IsInt() @Min(1) @Max(30) days: number;
}

export class GrantFreeDto extends ReasonDto {
  /** Onayın kimliği, istemci üretir: yanıtı kaybolan istek yinelenirse süre ikinci kez eklenmez. */
  @IsUUID() id: string;
  /** STANDARD ya da ek modülün anahtarı. */
  @IsIn(['STANDARD', ...paidModules(MODULE_KEYS)]) membership: 'STANDARD' | ModuleKey;
  /** Verilmezse bütün şubeler. */
  @IsOptional() @IsUUID() branchId?: string;
  @IsInt() @Min(1) @Max(FREE_LIMITS.DAY) amount: number;
  @IsIn(FREE_UNITS) unit: FreeUnit;
}

export class MarkInvoiceIssuedDto extends ReasonDto {
  /** GİB fatura numarası: 3 harf/rakam + 13 rakam (ör. ABC2026000000001). */
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @Matches(/^[A-Z0-9]{3}\d{13}$/, { message: 'Fatura numarası 3 harf/rakam ve 13 rakamdan oluşmalı (ör. ABC2026000000001).' })
  number: string;
  @IsIn(['E_ARSIV', 'E_FATURA']) documentType: 'E_ARSIV' | 'E_FATURA';
  @IsOptional() @IsDateString() issuedAt?: string;
}

export class SettlePaymentDto extends ReasonDto {
  /** Sağlayıcı panelinde görülen kesin sonuç. */
  @IsIn(['SUCCEEDED', 'FAILED']) outcome: 'SUCCEEDED' | 'FAILED';
  /** Sağlayıcının ödeme numarası. Çekildi olarak işaretlerken zorunludur (iade ve mutabakat için). */
  @ValidateIf((o: SettlePaymentDto) => o.outcome === 'SUCCEEDED')
  @Transform(trim) @IsString() @Matches(/^[A-Za-z0-9_-]{1,64}$/, { message: 'Sağlayıcı ödeme numarası yalnızca harf, rakam, tire ve alt çizgi içerebilir.' })
  providerPaymentId?: string;
}

export class IssueSupportCodeDto {
  @IsIn([15, 30, 60]) minutes: number;
  /** Doluysa görevli yalnız bu işletmeyi görür. */
  @IsOptional() @IsUUID() businessId?: string;
}

export class StartViewDto {
  @Transform(trim) @IsString() @Length(5, 300) reason: string;

  @Transform(({ value }) => typeof value === 'string' ? value.toUpperCase().replace(/[\s-]/g, '') : value)
  @Matches(/^[A-Z2-9]{12}$/, { message: '12 karakterli destek kodunu girin.' })
  code: string;

  @IsOptional() @IsUUID() expectedAccountId?: string;
}

export class PasswordDto {
  @IsString() @Length(1, 200) password: string;
}

export class CodeDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.replace(/\s/g, '') : value))
  @Matches(/^\d{6}$/, { message: 'Kod 6 haneli olmalı.' })
  code: string;
}


export class AddStaffDto {
  @Transform(trim) @IsEmail() @MaxLength(254) email!: string;
  @IsIn(['OPERATIONS', 'SUPPORT']) role!: 'OPERATIONS' | 'SUPPORT';
}

export class UpdateStaffDto {
  @IsOptional() @IsIn(['OPERATIONS', 'SUPPORT']) role?: 'OPERATIONS' | 'SUPPORT';
  @IsOptional() @IsBoolean() disabled?: boolean;
  @IsOptional() @IsIn([true]) revokeSessions?: true;
}
