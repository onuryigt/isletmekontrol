/**
 * Özlük dosyasının alan kataloğu (39. aşama): hangi alan var, hangisi
 * hassas, seçenek listeleri ve girdinin saklanacak biçime çevrilmesi.
 *
 * Hassas alanlar (kimlik numarası, IBAN, hesap numarası) ayrı tutulur:
 * düz alanlarla aynı nesnede dolaşmaz, işlem kaydına yalnızca adları yazılır.
 * Sağlık verisi (kan grubu, engel durumu, sağlık notu) bilerek yoktur.
 */
import { tmsg } from '../i18n/msg';
import { BadRequestException } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, MaxLength, Min } from 'class-validator';

import { dayDate, isRealDay, isValidIban, nationalIdError, normalizeIban } from './validators';

export const GENDERS = ['FEMALE', 'MALE', 'UNDISCLOSED'] as const;
export const MARITAL_STATUSES = ['SINGLE', 'MARRIED', 'DIVORCED', 'WIDOWED'] as const;
export const EDUCATION_STATUSES = ['GRADUATE', 'STUDENT'] as const;
export const EDUCATION_LEVELS = ['PRIMARY', 'MIDDLE', 'HIGH', 'ASSOCIATE', 'BACHELOR', 'MASTER', 'DOCTORATE'] as const;
export const BANK_ACCOUNT_TYPES = ['DEMAND', 'TIME', 'OTHER'] as const;

const PHONE = /^\+?[0-9 ()-]{7,20}$/;
const PHONE_MESSAGE = 'Telefon numarası yalnızca rakam, boşluk ve + içerebilir.';
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const COUNTRY = /^[A-Z]{2}$/;

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
/** Boş metin "temizle" demektir. */
const trimOrNull = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const t = value.trim();
  return t === '' ? null : t;
};
const upperOrNull = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const t = value.trim().toUpperCase();
  return t === '' ? null : t;
};

/** Düz (hassas olmayan) alanlar: sütun adlarıyla aynı. */
export const PLAIN_FIELDS = [
  'birthDate',
  'nationality',
  'gender',
  'maritalStatus',
  'childCount',
  'educationStatus',
  'educationLevel',
  'lastSchool',
  'addressLine',
  'country',
  'city',
  'district',
  'postalCode',
  'homePhone',
  'mobilePhone',
  'salaryDay',
  'bankName',
  'bankAccountType',
  'emergencyName',
  'emergencyPhone',
  'emergencyRelation',
] as const;
export type PlainField = (typeof PLAIN_FIELDS)[number];

/** Şifreli saklanan alanlar ve sütunları. */
export const SENSITIVE_FIELDS = ['nationalId', 'iban', 'accountNumber'] as const;
export type SensitiveField = (typeof SENSITIVE_FIELDS)[number];
export const SENSITIVE_COLUMN: Record<SensitiveField, 'nationalIdEnc' | 'ibanEnc' | 'accountNumberEnc'> = {
  nationalId: 'nationalIdEnc',
  iban: 'ibanEnc',
  accountNumber: 'accountNumberEnc',
};

export const FIELD_LABELS: Record<PlainField | SensitiveField, string> = {
  birthDate: tmsg('Doğum tarihi'),
  nationality: tmsg('Uyruk'),
  gender: tmsg('Cinsiyet'),
  maritalStatus: tmsg('Medeni durum'),
  childCount: tmsg('Çocuk sayısı'),
  educationStatus: tmsg('Eğitim durumu'),
  educationLevel: tmsg('Tamamlanan en yüksek eğitim'),
  lastSchool: tmsg('Son tamamlanan eğitim kurumu'),
  addressLine: tmsg('Adres'),
  country: tmsg('Ülke'),
  city: tmsg('Şehir'),
  district: tmsg('İlçe'),
  postalCode: tmsg('Posta kodu'),
  homePhone: tmsg('Ev telefonu'),
  mobilePhone: tmsg('Cep telefonu'),
  salaryDay: tmsg('Maaş ödeme günü'),
  bankName: tmsg('Banka adı'),
  bankAccountType: tmsg('Hesap türü'),
  emergencyName: tmsg('Acil durumda aranacak kişi'),
  emergencyPhone: tmsg('Acil durum telefonu'),
  emergencyRelation: tmsg('Yakınlık derecesi'),
  nationalId: tmsg('Kimlik numarası'),
  iban: 'IBAN',
  accountNumber: tmsg('Hesap numarası'),
};

/**
 * Özlük alanları girdisi. Her alan isteğe bağlıdır; `null` (ya da boş metin)
 * alanı temizler, gönderilmeyen alan olduğu gibi kalır.
 */
export class ProfileInputDto {
  @IsOptional() @Transform(trimOrNull) @Matches(DAY, { message: 'Doğum tarihi YYYY-AA-GG biçiminde olmalı.' }) birthDate?: string | null;
  @IsOptional() @Transform(upperOrNull) @Matches(COUNTRY, { message: 'Uyruk iki harfli ülke kodu olmalı.' }) nationality?: string | null;
  @IsOptional() @Transform(trimOrNull) @IsIn(GENDERS, { message: 'Cinsiyet seçeneği geçersiz.' }) gender?: string | null;
  @IsOptional() @Transform(trimOrNull) @IsIn(MARITAL_STATUSES, { message: 'Medeni durum seçeneği geçersiz.' }) maritalStatus?: string | null;
  @IsOptional() @IsInt({ message: 'Çocuk sayısı tam sayı olmalı.' }) @Min(0) @Max(20) childCount?: number | null;
  @IsOptional() @Transform(trimOrNull) @IsIn(EDUCATION_STATUSES, { message: 'Eğitim durumu seçeneği geçersiz.' }) educationStatus?: string | null;
  @IsOptional() @Transform(trimOrNull) @IsIn(EDUCATION_LEVELS, { message: 'Eğitim seviyesi seçeneği geçersiz.' }) educationLevel?: string | null;
  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(160) lastSchool?: string | null;
  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(400) addressLine?: string | null;
  @IsOptional() @Transform(upperOrNull) @Matches(COUNTRY, { message: 'Ülke iki harfli ülke kodu olmalı.' }) country?: string | null;
  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(80) city?: string | null;
  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(80) district?: string | null;
  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(12) postalCode?: string | null;
  @IsOptional() @Transform(trimOrNull) @Matches(PHONE, { message: PHONE_MESSAGE }) homePhone?: string | null;
  @IsOptional() @Transform(trimOrNull) @Matches(PHONE, { message: PHONE_MESSAGE }) mobilePhone?: string | null;
  @IsOptional() @IsInt({ message: 'Maaş ödeme günü 1 ile 31 arasında olmalı.' }) @Min(1) @Max(31) salaryDay?: number | null;
  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(80) bankName?: string | null;
  @IsOptional() @Transform(trimOrNull) @IsIn(BANK_ACCOUNT_TYPES, { message: 'Hesap türü seçeneği geçersiz.' }) bankAccountType?: string | null;
  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(120) emergencyName?: string | null;
  @IsOptional() @Transform(trimOrNull) @Matches(PHONE, { message: PHONE_MESSAGE }) emergencyPhone?: string | null;
  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(60) emergencyRelation?: string | null;
  // Hassas alanlar: şifreli saklanır.
  @IsOptional() @Transform(trimOrNull) @IsString() @Length(5, 20) nationalId?: string | null;
  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(42) iban?: string | null;
  @IsOptional() @Transform(trimOrNull) @IsString() @Matches(/^[0-9 -]{4,30}$/, { message: 'Hesap numarası yalnızca rakam içerebilir.' }) accountNumber?: string | null;
}

export { trim };

export type PlainValues = Partial<Record<PlainField, string | number | null>>;
export type SensitiveValues = Partial<Record<SensitiveField, string | null>>;

export interface ParsedProfileInput {
  plain: PlainValues;
  sensitive: SensitiveValues;
}

const MIN_WORKING_AGE = 14;

/**
 * Girdiyi düz ve hassas alanlara ayırır, alanlar arası kuralları denetler.
 * `currentNationality`: girdide uyruk yoksa kimlik numarası denetiminde
 * kartta kayıtlı uyruk kullanılır.
 */
export function parseProfileInput(dto: ProfileInputDto, today: string, currentNationality?: string | null): ParsedProfileInput {
  const plain: PlainValues = {};
  for (const f of PLAIN_FIELDS) {
    const v = (dto as Record<string, unknown>)[f];
    if (v !== undefined) plain[f] = v as string | number | null;
  }
  if (typeof plain.birthDate === 'string') {
    if (!isRealDay(plain.birthDate) || plain.birthDate < '1900-01-01') throw new BadRequestException('Doğum tarihi geçersiz.');
    const limit = `${Number(today.slice(0, 4)) - MIN_WORKING_AGE}${today.slice(4)}`;
    if (plain.birthDate > limit) throw new BadRequestException(tmsg('Doğum tarihi en az {yas} yaşı gösterecek kadar eski olmalı.', { yas: MIN_WORKING_AGE }));
  }
  const sensitive: SensitiveValues = {};
  if (dto.nationalId !== undefined) {
    if (dto.nationalId !== null) {
      const nationality = plain.nationality !== undefined ? (plain.nationality as string | null) : currentNationality;
      const err = nationalIdError(dto.nationalId, nationality);
      if (err) throw new BadRequestException(err);
    }
    sensitive.nationalId = dto.nationalId;
  }
  if (dto.iban !== undefined) {
    if (dto.iban !== null) {
      if (!isValidIban(dto.iban)) throw new BadRequestException('IBAN geçersiz. TR ile başlayan 26 karakterli IBAN yazın.');
      sensitive.iban = normalizeIban(dto.iban);
    } else sensitive.iban = null;
  }
  if (dto.accountNumber !== undefined) {
    sensitive.accountNumber = dto.accountNumber === null ? null : dto.accountNumber.replace(/[\s-]+/g, '');
  }
  return { plain, sensitive };
}

/** Düz alanları Prisma verisine çevirir (tarih alanı Date olur). */
export function plainToData(plain: PlainValues): Record<string, unknown> {
  const data: Record<string, unknown> = { ...plain };
  if (typeof plain.birthDate === 'string') data.birthDate = dayDate(plain.birthDate);
  return data;
}
