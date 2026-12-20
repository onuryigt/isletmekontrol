import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsString, Length, Matches, MaxLength, Validate, ValidateIf, ValidatorConstraint, type ValidatorConstraintInterface } from 'class-validator';

import { DOWNLOAD_PLATFORMS, type DownloadPlatform, isKnownSku, PRODUCT_KEY_RE, VERSION_RE } from './downloads';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const emptyToNull = ({ value }: { value: unknown }) => (typeof value === 'string' && value.trim() === '' ? null : typeof value === 'string' ? value.trim() : value);

@ValidatorConstraint({ name: 'knownSku' })
class KnownSku implements ValidatorConstraintInterface {
  validate(value: unknown) {
    return value === null || (typeof value === 'string' && isKnownSku(value));
  }
  defaultMessage() {
    return 'Gereken ürün geçersiz: bir modül ya da market entegrasyonu anahtarı olmalı.';
  }
}

export class ReleaseCreateDto {
  @Transform(trim) @IsString() @Matches(PRODUCT_KEY_RE, { message: 'Ürün anahtarı küçük harf, rakam ve tireden oluşmalı (ör. windows-kasa).' }) productKey!: string;
  @IsIn(DOWNLOAD_PLATFORMS, { message: 'Platform geçersiz.' }) platform!: DownloadPlatform;
  @Transform(trim) @IsString() @Length(2, 120, { message: 'Ad 2 ile 120 karakter arasında olmalı.' }) name!: string;
  @Transform(trim) @IsString() @Length(2, 400, { message: 'Açıklama 2 ile 400 karakter arasında olmalı.' }) summary!: string;
  @Transform(trim) @IsString() @Matches(VERSION_RE, { message: 'Sürüm numarası geçersiz (ör. 1.4.2).' }) version!: string;
  @IsOptional() @IsString() @MaxLength(4000, { message: 'Kurulum notu en fazla 4000 karakter olabilir.' }) notes?: string;
  @IsOptional() @Transform(emptyToNull) @ValidateIf((_, v) => v !== null) @Validate(KnownSku) requiredSku?: string | null;
}

export class ReleaseUpdateDto {
  @IsOptional() @Transform(trim) @IsString() @Matches(PRODUCT_KEY_RE, { message: 'Ürün anahtarı geçersiz.' }) productKey?: string;
  @IsOptional() @IsIn(DOWNLOAD_PLATFORMS, { message: 'Platform geçersiz.' }) platform?: DownloadPlatform;
  @IsOptional() @Transform(trim) @IsString() @Length(2, 120) name?: string;
  @IsOptional() @Transform(trim) @IsString() @Length(2, 400) summary?: string;
  @IsOptional() @Transform(trim) @IsString() @Matches(VERSION_RE, { message: 'Sürüm numarası geçersiz.' }) version?: string;
  @IsOptional() @IsString() @MaxLength(4000) notes?: string;
  @IsOptional() @Transform(emptyToNull) @ValidateIf((_, v) => v !== null) @Validate(KnownSku) requiredSku?: string | null;
}

export class ReleasePublishDto {
  /** false: güncel sürüm değişmez (eski bir sürümü sonradan yayımlamak için). */
  @IsOptional() @IsBoolean() makeCurrent?: boolean;
}

export class ReleaseWithdrawDto {
  @Transform(trim) @IsString() @Length(5, 300, { message: 'Geri çekme gerekçesi 5 ile 300 karakter arasında olmalı.' }) reason!: string;
}

export class UploadQueryDto {
  @Transform(trim) @IsString() @Length(5, 200, { message: 'Dosya adı gerekli (ör. ?ad=Kasa-Kurulum.zip).' }) ad!: string;
}
