import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsInt, IsOptional, IsString, IsUUID, Length, Max, Min } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class RevenueCenterQueryDto {
  @IsUUID() branchId!: string;
}

export class CreateRevenueCenterDto {
  @IsUUID() branchId!: string;
  @Transform(trim) @IsString() @Length(1, 40) name!: string;
}

export class UpdateRevenueCenterDto {
  @IsOptional() @Transform(trim) @IsString() @Length(1, 40) name?: string;
  @IsOptional() @IsInt() @Min(0) @Max(1000) sortOrder?: number;
  /** Merkezde çalışan kişiler, bütün liste. */
  @IsOptional() @IsArray() @ArrayMaxSize(500) @ArrayUnique() @IsUUID('all', { each: true }) memberIds?: string[];
}
