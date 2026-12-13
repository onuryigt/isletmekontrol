import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsEmail, IsEnum, IsOptional, IsUUID, Matches, ValidateNested } from 'class-validator';
import { MembershipStatus } from '@prisma/client';

export class UnitDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
}

export class UpdateMemberDto {
  @IsOptional() @IsUUID() roleId?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => UnitDto)
  units?: UnitDto[];
  @IsOptional() @IsEnum(MembershipStatus) status?: MembershipStatus;
}

export class CreateInvitationDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsEmail()
  email: string;
  @IsUUID() roleId: string;
  @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => UnitDto)
  units: UnitDto[];
}

/** Personel kartı ve kişi listesi özeti için ay (YYYY-AA); verilmezse bu ay. */
export class MemberMonthQueryDto {
  @IsOptional() @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'Ay YYYY-AA biçiminde olmalı.' }) month?: string;
}
