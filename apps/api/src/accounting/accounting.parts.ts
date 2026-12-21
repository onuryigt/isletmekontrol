import { AccountingController } from './accounting.controller';
import { AccountingService } from './accounting.service';
import { FixedAssetsService } from './fixed-assets.service';

/** Muhasebe kapanışı (ikinci tur, kapanış ekibi): app.module.ts bunları tek satırla ekler. */
export const ACCOUNTING_CONTROLLERS = [AccountingController];
export const ACCOUNTING_PROVIDERS = [AccountingService, FixedAssetsService];
