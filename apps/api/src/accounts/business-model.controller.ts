import { Body, Controller, Header, HttpCode, Put } from '@nestjs/common';
import { IsIn, IsOptional } from 'class-validator';

import type { Access } from '../access/access';
import { audit } from '../audit/audit';
import { CurrentAccess, OwnerOnly } from '../common/decorators';
import { PrismaService } from '../db/prisma.service';
import { BUSINESS_MODELS, CUSTOMER_MODELS, setBusinessModel, type BusinessModel } from './business-model';

export class ChangeBusinessModelDto {
  @IsIn(CUSTOMER_MODELS, { message: 'İşletme türü "tek işletme" ya da "çok şubeli" olmalı.' })
  businessModel!: 'SINGLE' | 'MULTI_BRANCH';
  /** Ekranda görülen tür; arada değiştiyse 409 döner. */
  @IsOptional() @IsIn(BUSINESS_MODELS) expected?: BusinessModel;
}

/**
 * Hesap sahibi tek işletme ile çok şubeli arasında geçer. Franchise'a geçiş
 * ve franchise'tan çıkış yalnız destek ekibiyledir.
 */
@Controller('account/business-model')
@OwnerOnly()
export class AccountBusinessModelController {
  constructor(private readonly db: PrismaService) {}

  @Put()
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  change(@CurrentAccess() access: Access, @Body() dto: ChangeBusinessModelDto) {
    return this.db.run(access, async tx => {
      const change = await setBusinessModel(tx, access.accountId, dto.businessModel, { expected: dto.expected, by: 'customer' });
      if (change.changed) {
        await audit(tx, access, {
          action: 'account.business_model_changed', entityType: 'Account', entityId: access.accountId,
          meta: { from: change.from, to: change.to },
        });
      }
      return { businessModel: change.to, changed: change.changed };
    });
  }
}
