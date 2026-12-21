import { Body, Controller, Delete, Get, Param, Put } from '@nestjs/common';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';

import { Access } from '../access/access';
import { AllowWhenReadOnly, CurrentAccess, OwnerOnly } from '../common/decorators';
import { GUIDE_STATUSES, GuideStatusCode, MAX_REMIND_DAYS, MAX_STEP } from './guides';
import { GuidesService } from './guides.service';

export class GuideProgressDto {
  @IsIn(GUIDE_STATUSES, { message: 'Rehber durumu geçersiz.' }) status!: GuideStatusCode;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_STEP) step?: number;
  @IsOptional() @IsInt() @Min(1) @Max(MAX_REMIND_DAYS) remindDays?: number;
}

/**
 * Rehber turu ilerlemesi (51. aşama): kişinin kendisine aittir, her üye
 * kendi kaydını okur ve yazar. Salt okunur hesapta da yazılır (yalnızca
 * arayüz tercihi, işletme verisi değil).
 */
@Controller('guides')
export class GuidesController {
  constructor(private readonly guides: GuidesService) {}

  @Get('progress')
  list(@CurrentAccess() access: Access) {
    return this.guides.list(access);
  }

  /** Ekibin rehber tamamlanması: yalnız hesap sahibi, salt okunur. */
  @OwnerOnly()
  @Get('team')
  team(@CurrentAccess() access: Access) {
    return this.guides.team(access);
  }

  @AllowWhenReadOnly()
  @Put('progress/:key')
  set(@CurrentAccess() access: Access, @Param('key') key: string, @Body() dto: GuideProgressDto) {
    return this.guides.set(access, key, dto);
  }

  @AllowWhenReadOnly()
  @Delete('progress/:key')
  resetOne(@CurrentAccess() access: Access, @Param('key') key: string) {
    return this.guides.reset(access, key);
  }

  @AllowWhenReadOnly()
  @Delete('progress')
  resetAll(@CurrentAccess() access: Access) {
    return this.guides.reset(access);
  }
}
