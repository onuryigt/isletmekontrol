import { Transform } from 'class-transformer';
import { IsOptional, IsString, Length, MaxLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const empty = ({ value }: { value: unknown }) => (typeof value === 'string' && value.trim() === '' ? undefined : typeof value === 'string' ? value.trim() : value);

export class OnboardingBusinessDto {
  @Transform(trim) @IsString() @Length(2, 120) name: string;
  @IsOptional() @Transform(empty) @IsString() @MaxLength(60) sector?: string;
  @IsOptional() @Transform(empty) @IsString() @MaxLength(200) legalName?: string;
  @IsOptional() @Transform(empty) @IsString() @MaxLength(20) taxNumber?: string;
  @IsOptional() @Transform(empty) @IsString() @MaxLength(80) taxOffice?: string;
  @IsOptional() @IsString() @MaxLength(60) timezone?: string;
  @IsOptional() @IsString() @Length(3, 3) currency?: string;
}
