/** 55. aşama: sadakat (LOYALTY modülü). */
import { LoyaltySalesService } from './loyalty-sales.service';
import { LoyaltyController } from './loyalty.controller';
import { LoyaltyService } from './loyalty.service';

export const LOYALTY_CONTROLLERS = [LoyaltyController];
export const LOYALTY_PROVIDERS = [LoyaltyService, LoyaltySalesService];
