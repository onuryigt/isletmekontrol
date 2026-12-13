/** POS-6 fiş: şablonlar, yazdırma ayarları, şube bilgisi, etiket, slayt, müşteri ekranı. */
import type { Type } from '@nestjs/common';
import { PosReceiptsService } from './receipts.service';

export const RECEIPTS_CONTROLLERS: Type<unknown>[] = [];
export const RECEIPTS_PROVIDERS: Type<unknown>[] = [PosReceiptsService];
