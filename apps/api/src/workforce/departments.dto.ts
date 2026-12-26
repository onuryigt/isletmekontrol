import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class DepartmentListQueryDto {
  @IsUUID() businessId: string;
  @IsOptional() @IsIn(['true', 'false']) archived?: 'true' | 'false';
}

export class CreateDepartmentDto {
  @IsUUID() businessId: string;
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(60) name: string;
}

export class UpdateDepartmentDto {
  @ValidateIf((o) => o.name !== undefined) @Transform(trim) @IsString() @MinLength(1) @MaxLength(60) name?: string;
  @ValidateIf((o) => o.sortOrder !== undefined) @IsInt() @Min(0) @Max(10_000) sortOrder?: number;
}

export class ChooseDepartmentDto {
  /** null: bölümsüz. */
  @ValidateIf((o) => o.departmentId !== null) @IsUUID() departmentId: string | null;
}
