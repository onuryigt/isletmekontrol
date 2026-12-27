import { Transform } from 'class-transformer';
import { IsBoolean, IsEmail, IsString, MaxLength, MinLength } from 'class-validator';

const lower = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value);

export class PhoneLinkTokenDto {
  @IsString() @MaxLength(300) token: string;
}

export class PhoneLinkLoginDto extends PhoneLinkTokenDto {
  @IsString() @MaxLength(200) password: string;
}

export class PhoneLinkSetupDto extends PhoneLinkTokenDto {
  @Transform(lower) @IsEmail() @MaxLength(254) email: string;
  @IsString() @MinLength(8) @MaxLength(200) password: string;
  @IsBoolean() acceptTerms: boolean;
  @IsBoolean() acceptPrivacyNotice: boolean;
}
