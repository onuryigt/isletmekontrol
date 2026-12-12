import { BadRequestException, Body, Controller, Get, HttpCode, Param, Post, Put } from '@nestjs/common';

import { Access } from '../access/access';
import { AllowWhenReadOnly, CurrentAccess, OwnerOnly } from '../common/decorators';
import { OnboardingBranchDto, OnboardingBusinessDto, OnboardingSalesDto } from './dto';
import { OnboardingService } from './onboarding.service';
import { isSavedStep } from './steps';

/** İlk kurulum sihirbazı: yalnızca hesap sahibi. */
@Controller('onboarding')
@OwnerOnly()
export class OnboardingController {
  constructor(private readonly onboarding: OnboardingService) {}

  @Get()
  @AllowWhenReadOnly()
  get(@CurrentAccess() access: Access) {
    return this.onboarding.get(access);
  }

  @Put('business')
  business(@CurrentAccess() access: Access, @Body() dto: OnboardingBusinessDto) {
    return this.onboarding.saveBusiness(access, dto);
  }

  @Put('branch')
  branch(@CurrentAccess() access: Access, @Body() dto: OnboardingBranchDto) {
    return this.onboarding.saveBranch(access, dto);
  }

  @Post('team/complete')
  @HttpCode(200)
  team(@CurrentAccess() access: Access) {
    return this.onboarding.completeTeam(access);
  }

  @Put('sales')
  sales(@CurrentAccess() access: Access, @Body() dto: OnboardingSalesDto) {
    return this.onboarding.saveSales(access, dto);
  }

  @Post('steps/:step/skip')
  @HttpCode(200)
  skip(@CurrentAccess() access: Access, @Param('step') step: string) {
    if (!isSavedStep(step)) throw new BadRequestException('Bilinmeyen kurulum adımı.');
    return this.onboarding.skip(access, step);
  }

  @Post('dismiss')
  @HttpCode(200)
  dismiss(@CurrentAccess() access: Access) {
    return this.onboarding.setDismissed(access, true);
  }

  @Post('resume')
  @HttpCode(200)
  resume(@CurrentAccess() access: Access) {
    return this.onboarding.setDismissed(access, false);
  }
}
