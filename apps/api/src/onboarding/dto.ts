import { Transform } from 'class-transformer';
import { IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';

import { BusinessIdentityFields, CURRENCY_RE, currencyCode } from '../businesses/dto';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const empty = ({ value }: { value: unknown }) => (typeof value === 'string' && value.trim() === '' ? undefined : typeof value === 'string' ? value.trim() : value);

export class OnboardingBusinessDto extends BusinessIdentityFields {
  @Transform(trim) @IsString() @Length(2, 120) name: string;
  @IsOptional() @Transform(empty) @IsString() @MaxLength(60) sector?: string;
  @IsOptional() @Transform(empty) @IsString() @MaxLength(200) legalName?: string;
  @IsOptional() @Transform(empty) @IsString() @MaxLength(20) taxNumber?: string;
  @IsOptional() @Transform(empty) @IsString() @MaxLength(80) taxOffice?: string;
  @IsOptional() @Transform(empty) @IsString() @MaxLength(60) city?: string;
  @IsOptional() @Transform(empty) @IsString() @MaxLength(60) district?: string;
  @IsOptional() @IsString() @MaxLength(60) timezone?: string;
  @IsOptional() @Transform(currencyCode) @Matches(CURRENCY_RE, { message: 'Para birimi üç harfli kod olmalı (TRY, EUR, USD).' }) currency?: string;
}
