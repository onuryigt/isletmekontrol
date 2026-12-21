import { AiController } from './ai.controller';
import { AiService } from './ai.service';
import { AiConnectionsService } from './connections.service';
import { AiCreditPurchaseController } from './credit-purchase.controller';
import { McpController } from './mcp.controller';
import { AiOAuthConsentController, OAuthController, OAuthMetadataController } from './oauth.controller';
import { AiOAuthService } from './oauth.service';
import { OwnKeysController } from './own-key/own-keys.controller';
import { OwnKeysService } from './own-key/own-keys.service';
import { AI_PROVIDER, aiProviderFromEnv } from './provider';
import { AiToolsService } from './tools';
import { AiWriteActionsController } from './write-actions.controller';
import { AiWriteActionsService } from './write-actions.service';
import { AiInvoiceDraftService } from './invoice-draft.service';

/** 56. aşama: yapay zekâ asistanı, kredi ve dış asistan bağlantısı (MCP). */
export const AI_CONTROLLERS = [AiController, McpController, OwnKeysController, AiWriteActionsController, OAuthMetadataController, OAuthController, AiOAuthConsentController, AiCreditPurchaseController];

export const AI_PROVIDERS = [
  { provide: AI_PROVIDER, useFactory: () => aiProviderFromEnv() },
  AiToolsService,
  AiService,
  AiConnectionsService,
  OwnKeysService,
  AiWriteActionsService,
  AiInvoiceDraftService,
  AiOAuthService,
];
