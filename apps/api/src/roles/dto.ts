import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsEnum, IsOptional, IsString, Length, MaxLength, ValidateNested } from 'class-validator';
import { PermissionScope } from '@prisma/client';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class RolePermissionDto {
  @IsString() @MaxLength(60) permission: string;
  @IsEnum(PermissionScope) scope: PermissionScope;
}

export class CreateRoleDto {
  @Transform(trim) @IsString() @Length(2, 60) name: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(300) description?: string;
  @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => RolePermissionDto)
  permissions: RolePermissionDto[];
  /**
   * Satış yetkisi veren rolde "yalnız kendi adisyonları" bilerek mi seçildi. Bu alanı bilmeyen
   * ekran yeni rolü bugünkü gibi (bütün adisyonları görür) açsın diye boş bırakılınca izin eklenir.
   */
  @IsOptional() @IsBoolean() ownTickets?: boolean;
}

export class UpdateRoleDto {
  @IsOptional() @Transform(trim) @IsString() @Length(2, 60) name?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(300) description?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => RolePermissionDto)
  permissions?: RolePermissionDto[];
  /** Bkz. CreateRoleDto.ownTickets; yalnız satış yetkisi role yeni ekleniyorsa etkilidir. */
  @IsOptional() @IsBoolean() ownTickets?: boolean;
}
