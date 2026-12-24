import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsObject, IsOptional, IsString, IsUUID, Length, ValidateIf } from 'class-validator';

const clean = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : value);
const sent = (_: object, v: unknown) => v !== undefined;

class TagFieldsDto {
  /** { "en": "...", ... }; tam liste, boş metin o dili siler. */
  @IsOptional() @IsObject() nameI18n?: Record<string, string> | null;
  /** Etiketin grubu (Beslenme, Lezzet…); boş metin ya da null kaldırır. */
  @IsOptional() @Transform(clean) @IsString() @Length(0, 40) group?: string | null;
  @IsOptional() @IsObject() groupI18n?: Record<string, string> | null;
  /** Misafir menüsünde hızlı süzgeç düğmesi; işletmede en çok 3. */
  @ValidateIf(sent) @IsBoolean() quick?: boolean;
}
export class CreateItemTagDto extends TagFieldsDto {
  @IsUUID() businessId!: string;
  @Transform(clean) @IsString() @Length(1, 40) name!: string;
}
export class UpdateItemTagDto extends TagFieldsDto {
  @ValidateIf(sent) @Transform(clean) @IsString() @Length(1, 40) name?: string;
  @ValidateIf(sent) @IsBoolean() archived?: boolean;
}
/** Etiketi birçok ürüne birden ekler ya da kaldırır. */
export class TagItemsDto {
  @ValidateIf(sent) @IsArray() @ArrayMaxSize(1000) @ArrayUnique() @IsUUID('all', { each: true }) add?: string[];
  @ValidateIf(sent) @IsArray() @ArrayMaxSize(1000) @ArrayUnique() @IsUUID('all', { each: true }) remove?: string[];
}
