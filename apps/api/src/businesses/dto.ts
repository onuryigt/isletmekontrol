import { Transform } from 'class-transformer';
import { IsInt, IsLatitude, IsLongitude, IsOptional, IsString, IsUUID, Length, Max, MaxLength, Min } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreateBusinessDto {
  @Transform(trim) @IsString() @Length(2, 120) name: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) legalName?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(20) taxNumber?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(80) taxOffice?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(60) sector?: string;
  @IsOptional() @IsString() @MaxLength(60) timezone?: string;
  @IsOptional() @IsString() @Length(3, 3) currency?: string;
}

export class UpdateBusinessDto {
  @IsOptional() @Transform(trim) @IsString() @Length(2, 120) name?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) legalName?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(20) taxNumber?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(80) taxOffice?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(60) sector?: string;
  @IsOptional() @IsString() @MaxLength(60) timezone?: string;
  @IsOptional() @IsString() @Length(3, 3) currency?: string;
}

export class CreateBranchDto {
  @IsUUID() businessId: string;
  @Transform(trim) @IsString() @Length(2, 120) name: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(300) address?: string;
  @IsOptional() @IsLatitude() latitude?: number;
  @IsOptional() @IsLongitude() longitude?: number;
  @IsOptional() @IsInt() @Min(10) @Max(5000) geofenceRadiusM?: number;
  @IsOptional() @IsString() @MaxLength(60) timezone?: string;
}

export class UpdateBranchDto {
  @IsOptional() @Transform(trim) @IsString() @Length(2, 120) name?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(300) address?: string;
  @IsOptional() @IsLatitude() latitude?: number;
  @IsOptional() @IsLongitude() longitude?: number;
  @IsOptional() @IsInt() @Min(10) @Max(5000) geofenceRadiusM?: number;
  @IsOptional() @IsString() @MaxLength(60) timezone?: string;
}
