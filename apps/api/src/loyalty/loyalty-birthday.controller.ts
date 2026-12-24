import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Max, Min, ValidateIf } from 'class-validator';

import { Access } from '../access/access';
import { CurrentAccess } from '../common/decorators';
import { LoyaltyBirthdayService } from './loyalty-birthday.service';

const nullable = (_: unknown, v: unknown) => v !== null;
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class BirthdaySettingsQueryDto {
  @IsUUID() businessId!: string;
}

export class BirthdayTodayQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
}

export class SaveBirthdaySettingsDto {
  @IsUUID() businessId!: string;
  @IsBoolean() enabled!: boolean;
  /** Damga ya da puan (para puanda kuruş). 0: puan verilmez. */
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000) bonus?: number;
  @IsOptional() @ValidateIf(nullable) @IsUUID() giftProductId?: string | null;
  /** {ad} ve {isletme} yer tutucuları; SMS'te Türkçe karakterler sadeleşir. */
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 120) message?: string | null;
}

export class SaveMemberBirthdayDto {
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(12) birthMonth?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(31) birthDay?: number | null;
  /** İsteğe bağlı; gönderilmeyen alan değişmez, null siler. Kimlik numarası istenmez. */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1900) @Max(2100) birthYear?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsIn(['FEMALE', 'MALE', 'OTHER']) gender?: 'FEMALE' | 'MALE' | 'OTHER' | null;
  /** Üye kutlama ve kampanya mesajı almaya izin verdi. */
  @IsOptional() @IsBoolean() contactConsent?: boolean;
}

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

/**
 * k4-sadakat: sadakat üyesine doğum günü kutlaması. Hepsi LOYALTY_MANAGE ister;
 * modül kapalıysa 403 MODULE_DISABLED (denetim serviste).
 */
@Controller('loyalty')
export class LoyaltyBirthdayController {
  constructor(private readonly birthday: LoyaltyBirthdayService) {}

  @Get('birthday/settings')
  settings(@CurrentAccess() access: Access, @Query() q: BirthdaySettingsQueryDto) {
    return this.birthday.settings(access, q.businessId);
  }

  @Put('birthday/settings')
  saveSettings(@CurrentAccess() access: Access, @Body() dto: SaveBirthdaySettingsDto) {
    return this.birthday.saveSettings(access, dto);
  }

  @Get('birthdays/today')
  today(@CurrentAccess() access: Access, @Query() q: BirthdayTodayQueryDto) {
    return this.birthday.todayList(access, q);
  }

  @Post('birthdays/:id/send')
  @HttpCode(200)
  send(@CurrentAccess() access: Access, @Id() id: string) {
    return this.birthday.sendManual(access, id);
  }

  @Get('members/:id/birthday')
  memberBirthday(@CurrentAccess() access: Access, @Id() id: string) {
    return this.birthday.memberBirthday(access, id);
  }

  @Put('members/:id/birthday')
  saveMemberBirthday(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: SaveMemberBirthdayDto) {
    return this.birthday.saveMemberBirthday(access, id, dto);
  }
}
