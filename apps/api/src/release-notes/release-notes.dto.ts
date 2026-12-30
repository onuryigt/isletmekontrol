import { Transform } from 'class-transformer';
import { IsBoolean, IsDateString, IsIn, IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';

import { RELEASE_KINDS, RELEASE_SCOPES, ReleaseKind, ReleaseScope } from './release-notes';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const bool = ({ value }: { value: unknown }) => (value === 'true' || value === '1' ? true : value === 'false' || value === '0' ? false : value);

export const BANNER_TONES = ['INFO', 'SUCCESS', 'WARNING', 'ERROR'] as const;
export const NOTE_STATES = ['DRAFT', 'SCHEDULED', 'PUBLISHED', 'ARCHIVED'] as const;

export class ReleaseNoteListDto {
  @IsOptional() @Transform(trim) @IsString() @MaxLength(80) q?: string;
  @IsOptional() @IsIn(RELEASE_KINDS, { message: 'Yenilik türü geçersiz.' }) kind?: ReleaseKind;
  @IsOptional() @IsIn(RELEASE_SCOPES, { message: 'Kapsam geçersiz.' }) scope?: ReleaseScope;
  @IsOptional() @IsString() @MaxLength(30) module?: string;
  @IsOptional() @Transform(bool) @IsBoolean() unread?: boolean;
}

export class PlatformReleaseNoteListDto {
  @IsOptional() @Transform(trim) @IsString() @MaxLength(80) q?: string;
  @IsOptional() @IsIn(NOTE_STATES, { message: 'Durum geçersiz.' }) state?: (typeof NOTE_STATES)[number];
}

export class ReleaseNoteDto {
  @Transform(trim) @IsString() @Length(3, 120, { message: 'Başlık 3 ile 120 karakter arasında olmalı.' }) title!: string;
  @Transform(trim) @IsString() @Length(3, 300, { message: 'Özet 3 ile 300 karakter arasında olmalı.' }) summary!: string;
  @Transform(trim) @IsString() @Length(3, 10000, { message: 'Metin 3 ile 10000 karakter arasında olmalı.' }) body!: string;
  @IsIn(RELEASE_KINDS, { message: 'Yenilik türü geçersiz.' }) kind!: ReleaseKind;
  @IsOptional() @IsIn(RELEASE_SCOPES, { message: 'Kapsam geçersiz.' }) scope?: ReleaseScope;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(70) @Matches(/^[a-z0-9]+(-[a-z0-9]+)*$/, { message: 'Adres parçası yalnızca küçük harf, rakam ve tire içerebilir.' }) slug?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) relatedPath?: string | null;
  @IsOptional() @IsString() @MaxLength(30) moduleKey?: string | null;
  @IsOptional() @IsString() @MaxLength(40) permission?: string | null;
  @IsOptional() @IsBoolean() breaking?: boolean;
  @IsOptional() @IsDateString({}, { message: 'Yürürlük tarihi geçersiz.' }) effectiveAt?: string | null;
  @IsOptional() @IsBoolean() notify?: boolean;
  /** Panelin üstünde duyuru bandı; `bannerUntil` ile birlikte verilir. */
  @IsOptional() @IsIn(BANNER_TONES, { message: 'Duyuru bandı türü geçersiz.' }) banner?: (typeof BANNER_TONES)[number] | null;
  @IsOptional() @IsDateString({}, { message: 'Duyuru bandının bitişi geçersiz.' }) bannerUntil?: string | null;
  /** Panelin ana sayfasında bu ana kadar metniyle durur; boşsa ana sayfaya çıkmaz. */
  @IsOptional() @IsDateString({}, { message: 'Ana sayfadaki duyurunun bitişi geçersiz.' }) homeUntil?: string | null;
}

export class PublishDto {
  /** Boşsa hemen; ileri bir an verilirse o an yayına girer. */
  @IsOptional() @IsDateString({}, { message: 'Yayın anı geçersiz.' }) at?: string;
}
