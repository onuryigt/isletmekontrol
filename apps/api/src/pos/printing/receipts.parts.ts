/** POS-6 fiş: şablonlar, yazdırma ayarları, şube bilgisi, etiket, slayt, müşteri ekranı. */
import type { Type } from '@nestjs/common';
import { PosBranchInfoController, PosBranchInfoService } from './branch-info';
import { PosPrintSettingsController } from './print-settings.controller';
import { PosPrintSettingsService } from './print-settings.service';
import { PosReceiptsService } from './receipts.service';
import { PosTemplatesController } from './templates.controller';
import { PosTemplatesService } from './templates.service';

export const RECEIPTS_CONTROLLERS: Type<unknown>[] = [PosTemplatesController, PosPrintSettingsController, PosBranchInfoController];
export const RECEIPTS_PROVIDERS: Type<unknown>[] = [PosReceiptsService, PosTemplatesService, PosPrintSettingsService, PosBranchInfoService];
