/**
 * u-merkez G10: iki adımlı doğrulama uçları. Kişinin kendi ayarları hesaptan
 * bağımsızdır (UserOnly); rol bazında zorunluluğu yalnız hesap sahibi açar.
 */
import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { IsBoolean, IsString, MaxLength } from 'class-validator';

import { Access } from '../access/access';
import { CurrentAccess, CurrentSessionId, CurrentUserId, OwnerOnly, UserOnly } from '../common/decorators';
import { LIMITS, RateLimit } from '../common/rate-limit';
import { TwoFactorService } from './two-factor.service';

class PasswordDto {
  @IsString() @MaxLength(200) password: string;
}
class CodeDto {
  @IsString() @MaxLength(20) code: string;
}
class PasswordCodeDto {
  @IsString() @MaxLength(200) password: string;
  @IsString() @MaxLength(20) code: string;
}
class RoleRequirementDto {
  @IsBoolean() required: boolean;
}

@Controller()
export class TwoFactorController {
  constructor(private readonly twoFactor: TwoFactorService) {}

  @UserOnly()
  @Get('me/two-factor')
  status(@CurrentUserId() userId: string) {
    return this.twoFactor.status(userId);
  }

  @UserOnly()
  @HttpCode(200)
  @RateLimit(...LIMITS.passwordConfirm)
  @Post('me/two-factor/setup')
  setup(@CurrentUserId() userId: string, @Body() dto: PasswordDto) {
    return this.twoFactor.setup(userId, dto.password);
  }

  @UserOnly()
  @HttpCode(200)
  @RateLimit(...LIMITS.loginTwoFactor)
  @Post('me/two-factor/confirm')
  confirm(@CurrentUserId() userId: string, @Body() dto: CodeDto, @CurrentSessionId() sessionId?: string) {
    return this.twoFactor.confirm(userId, sessionId, dto.code);
  }

  @UserOnly()
  @HttpCode(200)
  @RateLimit(...LIMITS.passwordConfirm)
  @Post('me/two-factor/backup-codes')
  renewBackupCodes(@CurrentUserId() userId: string, @Body() dto: PasswordCodeDto) {
    return this.twoFactor.renewBackupCodes(userId, dto.password, dto.code);
  }

  @UserOnly()
  @HttpCode(200)
  @RateLimit(...LIMITS.passwordConfirm)
  @Post('me/two-factor/disable')
  disable(@CurrentUserId() userId: string, @Body() dto: PasswordCodeDto) {
    return this.twoFactor.disable(userId, dto.password, dto.code);
  }

  @UserOnly()
  @Delete('me/two-factor/devices/:id')
  revokeDevice(@CurrentUserId() userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.twoFactor.revokeDevice(userId, id);
  }

  @OwnerOnly()
  @Get('roles/two-factor')
  roles(@CurrentAccess() access: Access) {
    return this.twoFactor.roleOverview(access);
  }

  @OwnerOnly()
  @Put('roles/:id/two-factor')
  setRole(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RoleRequirementDto) {
    return this.twoFactor.setRoleRequirement(access, id, dto.required);
  }
}
