import { ProductionOrdersService } from './production-orders.service';
import { ProductionSetupService } from './production-setup.service';
import { ProductionController } from './production.controller';

/** Üretim (Kardo üstünlük turu, ikinci tur): app.module.ts bunları tek satırla ekler. Stok sağlayıcılarını (defter, maliyet) kullanır. */
export const PRODUCTION_CONTROLLERS = [ProductionController];
export const PRODUCTION_PROVIDERS = [ProductionSetupService, ProductionOrdersService];
