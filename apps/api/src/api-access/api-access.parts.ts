import { MemoryRateLimiter } from '../common/rate-limit';
import { PosAgentsController } from '../pos-hub/agents.controller';
import { PosAgentsService } from '../pos-hub/agents.service';
import { ApiAccessController } from './api-access.controller';
import { ApiAccessScheduler } from './api-access.scheduler';
import { ApiAccessService } from './api-access.service';
import { API_RATE_LIMITER, ApiKeyGuard, ApiReasonInterceptor, ApiUsageRecorder } from './api-key.guard';
import { CatalogWriteController } from './catalog-write.controller';
import { CatalogWriteService } from './catalog-write.service';
import { OrderWriteController } from './order-write.controller';
import { OrderWriteService } from './order-write.service';
import { PosReadController } from './pos-read.controller';
import { PurchaseApiController } from './purchase-api.controller';
import { PurchaseApiService } from './purchase-api.service';
import { StaffWriteController } from './staff-write.controller';
import { StaffWriteService } from './staff-write.service';
import { ActivityApiService } from './activity-api.service';
import { DataApiController } from './v1.controller';
import { DataApiService } from './v1.service';
import { TransferApiController } from './transfer-api.controller';
import { TransferApiService } from './transfer-api.service';
import { WebhookDispatcher } from './webhook-dispatcher';
import { WebhookTransport } from './webhook-transport';
import { WebhooksController } from './webhooks.controller';
import { WebhooksService } from './webhooks.service';

/** Yerel kasa ajanı, bağlantı günlüğü ve veri API'si (52. aşama): app.module.ts bunları tek satırla ekler. */
export const API_ACCESS_CONTROLLERS = [PosAgentsController, ApiAccessController, WebhooksController, DataApiController, CatalogWriteController, OrderWriteController, PurchaseApiController, TransferApiController, StaffWriteController, PosReadController];
export const API_ACCESS_PROVIDERS = [
  PosAgentsService,
  ApiAccessService,
  ApiAccessScheduler,
  WebhookTransport,
  WebhookDispatcher,
  WebhooksService,
  DataApiService,
  CatalogWriteService,
  OrderWriteService,
  PurchaseApiService,
  TransferApiService,
  StaffWriteService,
  ActivityApiService,
  ApiUsageRecorder,
  ApiKeyGuard,
  ApiReasonInterceptor,
  // The guard skips zero limits at request time. Keep a real counter ready
  // so an operator can enable limits without restarting the application.
  { provide: API_RATE_LIMITER, useFactory: () => new MemoryRateLimiter() },
];
