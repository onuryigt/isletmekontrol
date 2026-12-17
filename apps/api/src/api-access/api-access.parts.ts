import { PosAgentsController } from '../pos-hub/agents.controller';
import { PosAgentsService } from '../pos-hub/agents.service';
import { ApiAccessController } from './api-access.controller';
import { ApiAccessScheduler } from './api-access.scheduler';
import { ApiAccessService } from './api-access.service';
import { API_RATE_LIMITER, apiRateLimiterFromEnv, ApiKeyGuard, ApiReasonInterceptor, ApiUsageRecorder } from './api-key.guard';
import { PosReadController } from './pos-read.controller';
import { DataApiController } from './v1.controller';
import { DataApiService } from './v1.service';

/** Yerel kasa ajanı, bağlantı günlüğü ve veri API'si (52. aşama): app.module.ts bunları tek satırla ekler. */
export const API_ACCESS_CONTROLLERS = [PosAgentsController, ApiAccessController, DataApiController, PosReadController];
export const API_ACCESS_PROVIDERS = [
  PosAgentsService,
  ApiAccessService,
  ApiAccessScheduler,
  DataApiService,
  ApiUsageRecorder,
  ApiKeyGuard,
  ApiReasonInterceptor,
  { provide: API_RATE_LIMITER, useFactory: () => apiRateLimiterFromEnv() },
];
