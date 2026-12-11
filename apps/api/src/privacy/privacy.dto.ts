import { Transform } from 'class-transformer';
import { IsString, MaxLength, MinLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CloseAccountDto {
  @IsString() @MinLength(1) @MaxLength(200) password: string;
  /** Yanlışlıkla kapatmayı önlemek için hesabın adı aynen yazılır. */
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(200) confirmName: string;
}

export class DeleteMeDto {
  @IsString() @MinLength(1) @MaxLength(200) password: string;
}
