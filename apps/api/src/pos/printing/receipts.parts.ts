/** POS-6 fiş: şablonlar, yazdırma ayarları, şube bilgisi, etiket, slayt, müşteri ekranı. */
import type { Type } from '@nestjs/common';
import { PosBranchInfoController, PosBranchInfoService } from './branch-info';
import { PosCustomerDisplayController, PosCustomerDisplaysAdminController } from './customer-display.controller';
import { PosCustomerDisplayEvents } from './customer-display-events';
import { PosCustomerDisplayService } from './customer-display.service';
import { PosLabelsController } from './labels.controller';
import { PosLabelsService } from './labels.service';
import { PosPrintSettingsController } from './print-settings.controller';
import { PosPrintSettingsService } from './print-settings.service';
import { PosReceiptsService } from './receipts.service';
import { PosSlideFilesController, PosSlidesController } from './slides.controller';
import { PosSlidesService } from './slides.service';
import { PosTemplatesController } from './templates.controller';
import { PosTemplatesService } from './templates.service';

export const RECEIPTS_CONTROLLERS: Type<unknown>[] = [
  PosTemplatesController,
  PosPrintSettingsController,
  PosBranchInfoController,
  PosLabelsController,
  PosSlideFilesController,
  PosSlidesController,
  PosCustomerDisplayController,
  PosCustomerDisplaysAdminController,
];
export const RECEIPTS_PROVIDERS: Type<unknown>[] = [
  PosReceiptsService,
  PosTemplatesService,
  PosPrintSettingsService,
  PosBranchInfoService,
  PosLabelsService,
  PosSlidesService,
  PosCustomerDisplayEvents,
  PosCustomerDisplayService,
];
