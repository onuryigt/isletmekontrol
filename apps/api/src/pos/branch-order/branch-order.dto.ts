import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsUUID, ValidateIf } from 'class-validator';

export class BranchOrderQueryDto {
  @IsUUID() branchId!: string;
}

export class BranchOrderDto {
  @IsUUID() branchId!: string;
  /** `null`: kategorisiz ürünler. Alan zorunludur. */
  @ValidateIf((o: BranchOrderDto) => o.categoryId !== null) @IsUUID() categoryId!: string | null;
  /** Boş dizi işletmenin sırasına döndürür. */
  @IsArray() @ArrayMaxSize(2000) @ArrayUnique() @IsUUID('all', { each: true }) itemIds!: string[];
}

export class BranchFavoriteDto {
  @IsUUID() branchId!: string;
  @IsUUID() itemId!: string;
  @IsBoolean() favorite!: boolean;
}
