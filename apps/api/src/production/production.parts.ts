import { CuttingController } from './cutting.controller';
import { CuttingService } from './cutting.service';
import { ProductionOrdersService } from './production-orders.service';
import { ProductionSetupService } from './production-setup.service';
import { ProductionController } from './production.controller';

/** Üretim (Kardo üstünlük turu, ikinci tur): app.module.ts bunları tek satırla ekler. Stok sağlayıcılarını (defter, maliyet) kullanır. */
export const PRODUCTION_CONTROLLERS = [CuttingController, ProductionController];
export const PRODUCTION_PROVIDERS = [ProductionSetupService, ProductionOrdersService, CuttingService];
