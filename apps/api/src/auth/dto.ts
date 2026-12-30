import { Transform, Type } from 'class-transformer';
import { Allow, Equals, IsBoolean, IsEmail, IsIn, IsOptional, IsString, Length, Matches, MaxLength, MinLength, ValidateNested } from 'class-validator';

import { CUSTOMER_MODELS } from '../accounts/business-model';
import { ProfileInputDto } from '../personnel/profile-fields';

type CustomerModel = (typeof CUSTOMER_MODELS)[number];

const MUST_ACCEPT = 'Kullanım koşullarını ve KVKK aydınlatma metnini onaylamanız gerekiyor.';

const PHONE = /^\+?[0-9 ]{10,20}$/;
const PHONE_MESSAGE = 'Telefonu 05xx xxx xx xx biçiminde yazın.';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const empty = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || undefined : value);
const lower = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

export class SignupDto {
  @Transform(trim) @IsString() @Length(2, 120) fullName: string;
  @Transform(lower) @IsEmail() @MaxLength(254) email: string;
  @IsString() @MinLength(8) @MaxLength(200) password: string;
  /** Zorunlu: ücretsiz deneme telefon numarası başına bir kez verilir. */
  @Transform(trim) @IsString() @Matches(PHONE, { message: PHONE_MESSAGE }) phone: string;
  /** SMS doğrulama kodu (`POST /auth/phone/code`). SMS doğrulaması açıkken zorunlu. */
  @IsOptional() @Transform(trim) @IsString() @MaxLength(12) phoneCode?: string;
  @IsOptional() @Transform(trim) @IsString() @Length(2, 120) accountName?: string;
  @Transform(trim) @IsString() @Length(2, 120) businessName: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(60) sector?: string;
  @IsOptional() @Transform(empty) @IsString() @MaxLength(60) city?: string;
  @IsOptional() @Transform(empty) @IsString() @MaxLength(60) district?: string;
  @IsOptional() @Transform(trim) @IsString() @Length(2, 120) branchName?: string;
  /** İşletme türü: tek işletme (varsayılan) ya da çok şubeli. Franchise'ı yalnız destek ekibi açar. */
  @IsOptional() @IsIn(CUSTOMER_MODELS, { message: 'İşletme türü "tek işletme" ya da "çok şubeli" olmalı.' }) businessModel?: CustomerModel;
  /** Kullanım koşullarını kabul ediyorum (zorunlu). */
  @IsBoolean() @Equals(true, { message: MUST_ACCEPT }) acceptTerms: boolean;
  /** KVKK aydınlatma metnini okudum (zorunlu). */
  @IsBoolean() @Equals(true, { message: MUST_ACCEPT }) acceptPrivacyNotice: boolean;
  /** Tanıtım e-postası izni (isteğe bağlı); gönderilmezse izin yoktur. */
  @IsOptional() @IsBoolean() marketingEmails?: boolean;
  /** Kaydın geldiği kampanya. Bozuk değer kaydı düşürmesin diye `signupSource` süzer. */
  @Allow() source?: unknown;
  /** `GET /auth/signup/form` ile alınan imzalı zaman; eski form göndermez. */
  @Allow() formToken?: unknown;
  /** Ekranda görünmeyen alan: yalnız otomatik doldurucular doldurur. Doğrulama iletisi alanı ele vermesin diye ikisini `form-guard` denetler. */
  @Allow() referralNote?: unknown;
}

export class LoginDto {
  @Transform(lower) @IsEmail() email: string;
  @IsString() @MaxLength(200) password: string;
  /** u-merkez G10: "bu cihazı hatırla" jetonu (varsa ikinci adım sorulmaz). */
  @IsOptional() @IsString() @MaxLength(200) deviceToken?: string;
}

/** u-merkez G10: girişin ikinci adımı. */
export class LoginTwoFactorDto {
  @IsString() @MaxLength(2000) challenge: string;
  @IsString() @MaxLength(20) code: string;
  @IsOptional() @IsBoolean() rememberDevice?: boolean;
}

export class CreateAccountDto {
  @Transform(trim) @IsString() @Length(2, 120) accountName: string;
  @Transform(trim) @IsString() @Length(2, 120) businessName: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(60) sector?: string;
  @IsOptional() @Transform(empty) @IsString() @MaxLength(60) city?: string;
  @IsOptional() @Transform(empty) @IsString() @MaxLength(60) district?: string;
  @IsOptional() @Transform(trim) @IsString() @Length(2, 120) branchName?: string;
  @IsOptional() @IsIn(CUSTOMER_MODELS, { message: 'İşletme türü "tek işletme" ya da "çok şubeli" olmalı.' }) businessModel?: CustomerModel;
  /** Kullanıcının kayıtlı telefonu yoksa gerekli (deneme telefon başına bir kez). */
  @IsOptional() @Transform(trim) @IsString() @Matches(PHONE, { message: PHONE_MESSAGE }) phone?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(12) phoneCode?: string;
}

export class AcceptInvitationDto {
  @IsString() @MaxLength(300) token: string;
  @IsOptional() @Transform(trim) @IsString() @Length(2, 120) fullName?: string;
  @IsOptional() @IsString() @MinLength(8) @MaxLength(200) password?: string;
  /** Yeni kullanıcı oluşturuluyorsa zorunlu. */
  @IsOptional() @IsBoolean() acceptTerms?: boolean;
  @IsOptional() @IsBoolean() acceptPrivacyNotice?: boolean;
  /**
   * Kişinin kendi doldurduğu özlük bilgileri (39. aşama, isteğe bağlı).
   * Karta doğrudan yazılmaz; yönetici onayına düşer.
   */
  @IsOptional() @ValidateNested() @Type(() => ProfileInputDto) profile?: ProfileInputDto;
}

export class ForgotPasswordDto {
  @Transform(lower) @IsEmail() @MaxLength(254) email: string;
}

export class ResetLinkDto {
  @IsString() @MaxLength(100) token: string;
}

export class InvitationLinkDto {
  @IsString() @MaxLength(300) token: string;
}

export class ResetPasswordDto {
  @IsString() @MaxLength(100) token: string;
  @IsString() @MinLength(8) @MaxLength(200) password: string;
}

export class VerifyEmailCodeDto {
  @IsString() @MaxLength(20) code: string;
}

export class VerifyEmailLinkDto {
  @IsString() @MaxLength(100) token: string;
}

/** Kayıt öncesi telefon doğrulama kodu isteği (giriş gerekmez). */
export class SignupPhoneCodeDto {
  @Transform(trim) @IsString() @Matches(PHONE, { message: PHONE_MESSAGE }) phone: string;
}

/** Giriş yapmış kişinin kod isteği: yeni hesap açarken ya da telefon değiştirirken. */
export class MyPhoneCodeDto {
  @Transform(trim) @IsString() @Matches(PHONE, { message: PHONE_MESSAGE }) phone: string;
  @IsIn(['NEW_ACCOUNT', 'CHANGE']) purpose: 'NEW_ACCOUNT' | 'CHANGE';
}

export class ChangePhoneDto {
  @Transform(trim) @IsString() @Matches(PHONE, { message: PHONE_MESSAGE }) phone: string;
  /** SMS doğrulaması açıkken zorunlu (`POST /me/phone/code`, amaç CHANGE). */
  @IsOptional() @Transform(trim) @IsString() @MaxLength(12) phoneCode?: string;
}
