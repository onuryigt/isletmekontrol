import { marketTariff } from '../billing/market-tariff';
import { BILLING_PRICING } from '../billing/branch-limit';
import type { PricingConfig } from '../billing/pricing';
import { marketCatalog } from './market';
import { marketRecommendations } from './market-recommend';
import { loadModuleState } from './module-state';
import { ApplyBranchBatch, branchBatch, PreviewBranchBatch } from './branch-batches';
import { branchPolicy, branchRuntime, SetBranchPolicy } from './branch-policy';
import { PrismaService } from '../db/prisma.service';
import { requireBranches } from '../accounts/business-model';
import { Body, Inject, Controller, Get, Header, HttpCode, Post, ParseUUIDPipe, NotFoundException, Param, Put } from '@nestjs/common';
import { IsBoolean } from 'class-validator';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { isModuleKey } from './modules';
import { ModulesService } from './modules.service';

export class SetModuleDto {
  @IsBoolean({ message: 'enabled true ya da false olmalı.' })
  enabled!: boolean;
}

/**
 * Ayarlar > Modüller. Listeyi hesabın her üyesi görür (menüler buna göre
 * çizilir); açıp kapatmak hesap ayarlarını yönetme iznini ister.
 */
@Controller('modules')
export class ModulesController {
  constructor(
    private readonly modules: ModulesService,
    private readonly db: PrismaService,
    @Inject(BILLING_PRICING) private readonly pricing: PricingConfig,
  ) {}

  @Get('market')
  @Header('Cache-Control', 'no-store')
  @RequirePermission('ACCOUNT_MANAGE')
  market(@CurrentAccess() access: Access) {
    return this.db.run(access, async tx => {
      const { pricing, closed } = await marketTariff(tx, this.pricing);
      return marketCatalog(await loadModuleState(tx, access.accountId), pricing, access.isOwner, closed);
    });
  }

  /** Kullanım verisine göre önerilen ek paketler (son 30 gün, gerekçesiyle). */
  @Get('market/recommendations')
  @Header('Cache-Control', 'no-store')
  @RequirePermission('ACCOUNT_MANAGE')
  marketRecommendations(@CurrentAccess() access: Access) {
    return this.db.run(access, async tx => {
      const { closed } = await marketTariff(tx, this.pricing);
      return marketRecommendations(tx, access, key => !closed.includes(key));
    });
  }

  @Post('branch-batches/preview')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RequirePermission('ACCOUNT_MANAGE')
  previewBatch(@CurrentAccess() access: Access, @Body() dto: PreviewBranchBatch) {
    return this.db.run(access, tx => branchBatch(tx, access, dto), { timeoutMs: 15_000 });
  }

  @Post('branch-batches/apply')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RequirePermission('ACCOUNT_MANAGE')
  applyBatch(@CurrentAccess() access: Access, @Body() dto: ApplyBranchBatch) {
    return this.db.run(access, tx => branchBatch(tx, access, dto), { timeoutMs: 15_000 });
  }

  @Get('branches/:branchId/runtime')
  @Header('Cache-Control','no-store')
  runtime(@CurrentAccess() access:Access,@Param('branchId',ParseUUIDPipe) id:string){
    return this.db.run(access,tx=>branchRuntime(tx,access,id.toLowerCase()));
  }

  @Get('branches/:branchId/policy')
  @RequirePermission('ACCOUNT_MANAGE')
  @Header('Cache-Control','no-store')
  policy(@CurrentAccess() access:Access,@Param('branchId',ParseUUIDPipe) id:string){
    // Okuma tek işletmede de açık: Market şubenin etkin modüllerini buradan görür.
    return this.db.run(access,tx=>branchPolicy(tx,access,id.toLowerCase()));
  }

  @Put('branches/:branchId/policy')
  @RequirePermission('ACCOUNT_MANAGE')
  @Header('Cache-Control','no-store')
  updatePolicy(@CurrentAccess() access:Access,@Param('branchId',ParseUUIDPipe) id:string,@Body() dto:SetBranchPolicy){
    return this.db.run(access,async tx=>{
      await requireBranches(tx,access.accountId);
      return branchPolicy(tx,access,id.toLowerCase(),dto);
    });
  }

  @Get()
  list(@CurrentAccess() access: Access) {
    return this.modules.list(access);
  }

  @Put(':key')
  @RequirePermission('ACCOUNT_MANAGE')
  set(@CurrentAccess() access: Access, @Param('key') key: string, @Body() dto: SetModuleDto) {
    if (!isModuleKey(key)) throw new NotFoundException('Böyle bir modül yok.');
    return this.modules.set(access, key, dto.enabled);
  }
}
