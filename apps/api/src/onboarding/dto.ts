import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsLatitude, IsLongitude, IsOptional, IsString, Length, Max, MaxLength, Min } from 'class-validator';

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

export class OnboardingBranchDto {
  @Transform(trim) @IsString() @Length(2, 120) name: string;
  @IsOptional() @Transform(empty) @IsString() @MaxLength(300) address?: string;
  @IsOptional() @IsLatitude() latitude?: number;
  @IsOptional() @IsLongitude() longitude?: number;
  @IsOptional() @IsInt() @Min(10) @Max(5000) geofenceRadiusM?: number;
  /** Şubenin saati (0-23) ve kapanışı (1-24). Kapanış açılıştan küçükse gece yarısını geçer. */
  @IsInt() @Min(0) @Max(23) openHour: number;
  @IsInt() @Min(1) @Max(24) closeHour: number;
}

export class OnboardingSalesDto {
  @IsIn(['FILE', 'API', 'LATER']) method: 'FILE' | 'API' | 'LATER';
}
