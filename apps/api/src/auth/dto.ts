import { Transform } from 'class-transformer';
import { IsEmail, IsOptional, IsString, Length, Matches, MaxLength, MinLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const lower = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

export class SignupDto {
  @Transform(trim) @IsString() @Length(2, 120) fullName: string;
  @Transform(lower) @IsEmail() @MaxLength(254) email: string;
  @IsString() @MinLength(8) @MaxLength(200) password: string;
  @IsOptional() @Transform(trim) @Matches(/^\+?[0-9 ]{10,20}$/) phone?: string;
  @IsOptional() @Transform(trim) @IsString() @Length(2, 120) accountName?: string;
  @Transform(trim) @IsString() @Length(2, 120) businessName: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(60) sector?: string;
  @IsOptional() @Transform(trim) @IsString() @Length(2, 120) branchName?: string;
}

export class LoginDto {
  @Transform(lower) @IsEmail() email: string;
  @IsString() @MaxLength(200) password: string;
}

export class CreateAccountDto {
  @Transform(trim) @IsString() @Length(2, 120) accountName: string;
  @Transform(trim) @IsString() @Length(2, 120) businessName: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(60) sector?: string;
  @IsOptional() @Transform(trim) @IsString() @Length(2, 120) branchName?: string;
}

export class AcceptInvitationDto {
  @IsString() @MaxLength(300) token: string;
  @IsOptional() @Transform(trim) @IsString() @Length(2, 120) fullName?: string;
  @IsOptional() @IsString() @MinLength(8) @MaxLength(200) password?: string;
}

export class ForgotPasswordDto {
  @Transform(lower) @IsEmail() @MaxLength(254) email: string;
}

export class ResetPasswordDto {
  @IsString() @MaxLength(100) token: string;
  @IsString() @MinLength(8) @MaxLength(200) password: string;
}
