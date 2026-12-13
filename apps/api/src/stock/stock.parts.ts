import { StockEntriesService } from './stock-entries.service';
import { StockLedger } from './stock-ledger';
import { StockLevelsService } from './stock-levels.service';
import { StockPhotoStorage } from './stock-photo-storage';
import { StockProductsService } from './stock-products.service';
import { StockSetupService } from './stock-setup.service';
import { StockWastesService } from './stock-wastes.service';
import { StockController } from './stock.controller';

/** Stok (49. aşama): app.module.ts bunları tek satırla ekler. */
export const STOCK_CONTROLLERS = [StockController];
export const STOCK_PROVIDERS = [StockLedger, StockPhotoStorage, StockSetupService, StockProductsService, StockLevelsService, StockEntriesService, StockWastesService];
