import { StockDifferenceInvoiceService } from './stock-difference-invoice.service';
import { LotExpiryScheduler } from './stock-lot-expiry.scheduler';
import { StockCostsService } from './stock-costs.service';
import { StockCountsService } from './stock-counts.service';
import { StockEntriesService } from './stock-entries.service';
import { StockInvoiceEffect } from './stock-invoices';
import { StockLedger } from './stock-ledger';
import { StockLevelsService } from './stock-levels.service';
import { StockLotsController } from './stock-lots.controller';
import { StockLotsService } from './stock-lots.service';
import { StockPhotoStorage } from './stock-photo-storage';
import { StockProductListsController } from './stock-product-lists.controller';
import { StockProductListsService } from './stock-product-lists.service';
import { StockProductsService } from './stock-products.service';
import { StockRecipesService } from './stock-recipes.service';
import { StockReportsService } from './stock-reports.service';
import { StockSalesService } from './stock-sales.service';
import { StockSetupService } from './stock-setup.service';
import { StockTransferPriceRulesService } from './stock-transfer-price-rules.service';
import { StockTransfersService } from './stock-transfers.service';
import { StockWastesService } from './stock-wastes.service';
import { WasteLimitsService } from './waste-limits.service';
import { StockRequestRulesService } from './stock-request-rules.service';
import { StockRequestsService } from './stock-requests.service';
import { StockShippingController } from './stock-shipping.controller';
import { StockShippingService } from './stock-shipping.service';
import { StockController } from './stock.controller';
import { Stock2Controller } from './stock2.controller';
import { StockBranchLevelsController } from './stock-branch-levels.controller';
import { StockBranchLevelsService } from './stock-branch-levels.service';
import { StockTimelineController } from './stock-timeline.controller';
import { StockTodayController } from './stock-today.controller';
import { StockTodayService } from './stock-today.service';
import { StockTimelineService } from './stock-timeline.service';
import { StockRecallDocsStorage } from './stock-recall-docs-storage';

// Satın alma (ikinci tur): stok girişi servisini kullandığı için stokla birlikte kaydedilir.
import { PurchasingInsightsService } from '../purchasing/purchasing-insights.service';
import { PurchasingController } from '../purchasing/purchasing.controller';
import { OrderMailService } from '../purchasing/order-mail.service';
import { InvoiceLinksService } from '../purchasing/invoice-links.service';
import { PurchasingService } from '../purchasing/purchasing.service';
import { SupplierPricesService } from '../purchasing/supplier-prices.service';
import { YearlyPurchasesService } from '../purchasing/yearly-purchases.service';

/** Stok (49. aşama; 50. aşamada reçete, maliyet, satıştan düşüm, sayım, transfer): app.module.ts bunları tek satırla ekler. */
export const STOCK_CONTROLLERS = [StockController, Stock2Controller, StockLotsController, StockShippingController, StockBranchLevelsController, StockTimelineController, StockTodayController, StockProductListsController, PurchasingController];

export const STOCK_PROVIDERS = [
  StockLedger,
  StockPhotoStorage,
  StockSetupService,
  StockProductsService,
  StockProductListsService,
  StockLevelsService,
  StockCostsService,
  StockEntriesService,
  StockWastesService,
  WasteLimitsService,
  StockRecipesService,
  StockSalesService,
  StockCountsService,
  StockTransfersService,
  StockTransferPriceRulesService,
  StockReportsService,
  StockInvoiceEffect,
  StockLotsService,
  StockShippingService,
  StockDifferenceInvoiceService,
  LotExpiryScheduler,
  StockRequestsService,
  StockRequestRulesService,
  StockBranchLevelsService,
  StockTimelineService,
  StockTodayService,
  StockRecallDocsStorage,
  PurchasingService,
  PurchasingInsightsService,
  InvoiceLinksService,
  OrderMailService,
  SupplierPricesService,
  YearlyPurchasesService,
];
