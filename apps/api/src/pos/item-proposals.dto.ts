import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateIf } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const nullable = (_: unknown, v: unknown) => v !== null;
const BARCODE = /^[0-9A-Za-z\-.]{3,40}$/;
const BARCODE_MSG = { message: 'Barkod 3-40 karakter, rakam ve harf olmalı.' };

export const PROPOSAL_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN'] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

export class ItemProposalQueryDto {
  @IsUUID() businessId!: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsIn(PROPOSAL_STATUSES) status?: ProposalStatus;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10_000) page?: number;
}

export class CreateItemProposalDto {
  @IsUUID() branchId!: string;
  @Transform(trim) @IsString() @Length(1, 120) name!: string;
  /** Kuruş, KDV dahil. */
  @IsInt() @Min(0) @Max(100_000_000) price!: number;
  /** On binde: 1000 = %10. */
  @IsOptional() @IsInt() @Min(0) @Max(10_000) taxRateBp?: number;
  @IsOptional() @ValidateIf(nullable) @IsUUID() menuCategoryId?: string | null;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 30) code?: string | null;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Matches(BARCODE, BARCODE_MSG) barcode?: string | null;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 1000) description?: string | null;
  /** Merkeze not: neden istendiği. */
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 500) note?: string | null;
}

/** Verilmeyen alan önerideki gibi kalır. */
export class ApproveItemProposalDto {
  @IsOptional() @Transform(trim) @IsString() @Length(1, 120) name?: string;
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000) price?: number;
  @IsOptional() @IsInt() @Min(0) @Max(10_000) taxRateBp?: number;
  @IsOptional() @ValidateIf(nullable) @IsUUID() menuCategoryId?: string | null;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 30) code?: string | null;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Matches(BARCODE, BARCODE_MSG) barcode?: string | null;
  /** Bütün şubelerde satışa açılsın (varsayılan: yalnız öneren şubede). */
  @IsOptional() @IsBoolean() allBranches?: boolean;
}

export class RejectItemProposalDto {
  @Transform(trim) @IsString() @Length(3, 300, { message: 'Ret sebebini yazın (3-300 karakter).' }) reason!: string;
}
