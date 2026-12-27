import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateIf, ValidateNested } from 'class-validator';

import { MAX_QUANTITY } from '../stock/stock';
import { FULL_SHARE, MAX_CUTS } from './cutting';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MSG = { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' };
const nullable = (_: unknown, v: unknown) => v !== null;
const QTY = { maxDecimalPlaces: 4 } as const;
const QTY_MSG = { message: 'Miktar en çok 4 ondalık haneli bir sayı olmalı.' };

export class CuttingLineDto {
  @IsUUID() productId!: string;
  @IsNumber(QTY, QTY_MSG) @Min(0.0001) @Max(MAX_QUANTITY) quantity!: number;
  @IsUUID() unitId!: string;
  /** Maliyetin bu parçaya yazılan payı, onbinde (2500 = yüzde 25). Ya hepsinde ya hiçbirinde. */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(FULL_SHARE) costShareBp?: number | null;
  /** Parti takipli parçada; boşsa kendiliğinden verilir. */
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(1, 60, { message: 'Parti numarası 1–60 karakter olmalı.' }) lotNo?: string | null;
  @IsOptional() @ValidateIf(nullable) @Matches(DAY_RE, DAY_MSG) expiryDate?: string | null;
}

export class CreateCuttingDto {
  /** Yanıtı kaybolan isteğin tekrarı aynı kimlikle gelir; ilk kayıt döner, stok ikinci kez oynamaz. */
  @IsOptional() @IsUUID() clientRequestId?: string;
  @IsUUID() sourceWarehouseId!: string;
  /** Boşsa parçalar aynı depoya girer. */
  @IsOptional() @ValidateIf(nullable) @IsUUID() outputWarehouseId?: string | null;
  @IsUUID() productId!: string;
  @IsNumber(QTY, QTY_MSG) @Min(0.0001) @Max(MAX_QUANTITY) quantity!: number;
  @IsUUID() unitId!: string;
  /** Parti takipli girdide önce düşecek parti. */
  @IsOptional() @ValidateIf(nullable) @IsUUID() lotId?: string | null;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) day?: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 300) note?: string | null;
  /** Depoda yeterli miktar yokken de kaydet (stok düzeltme izni ister). */
  @IsOptional() @IsBoolean() force?: boolean;
  @IsArray() @ArrayMinSize(1, { message: 'En az bir parça ekleyin.' }) @ArrayMaxSize(MAX_CUTS) @ValidateNested({ each: true }) @Type(() => CuttingLineDto) lines!: CuttingLineDto[];
}

export class CuttingQueryDto {
  @IsUUID() businessId!: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() productId?: string;
  @IsOptional() @IsIn(['DONE', 'REVERSED']) status?: 'DONE' | 'REVERSED';
  @IsOptional() @Matches(DAY_RE, DAY_MSG) from?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) to?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page?: number;
}

export class CuttingYieldQueryDto {
  @IsUUID() businessId!: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() productId?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) from?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) to?: string;
}
