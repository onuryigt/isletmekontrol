import { AiController } from './ai.controller';
import { AiService } from './ai.service';
import { AiConnectionsService } from './connections.service';
import { AiCreditPurchaseController } from './credit-purchase.controller';
import { McpController } from './mcp.controller';
import { AiOAuthConsentController, OAuthController, OAuthMetadataController } from './oauth.controller';
import { AiOAuthService } from './oauth.service';
import { OwnKeysController } from './own-key/own-keys.controller';
import { OwnKeysService } from './own-key/own-keys.service';
import { PrismaService } from '../db/prisma.service';
import { panelProvider } from './panel-provider';
import { PlatformKeyStore } from './platform-key-store';
import { AI_PROVIDER, aiProviderFromEnv } from './provider';
import { AiReportAnswers } from './report-answers';
import { AiRunsScheduler } from './runs.scheduler';
import { AiRunsService } from './runs.service';
import { AiToolsService } from './tools';
import { AiWriteActionsController } from './write-actions.controller';
import { AiWriteActionsService } from './write-actions.service';
import { AiFileQuestionService } from './file-question.service';
import { MonthlyAdviceService } from './monthly-advice.service';
import { ReportCommentService } from './report-comment.service';
import { AiInvoiceDraftService } from './invoice-draft.service';

/** 56. aşama: yapay zekâ asistanı, kredi ve dış asistan bağlantısı (MCP). */
export const AI_CONTROLLERS = [AiController, McpController, OwnKeysController, AiWriteActionsController, OAuthMetadataController, OAuthController, AiOAuthConsentController, AiCreditPurchaseController];

export const AI_PROVIDERS = [
  // k4-sadakat (5): platform anahtarı panelde mühürlüyse sürücü onu, değilse AI_API_KEY'i kullanır.
  { provide: AI_PROVIDER, useFactory: async (db: PrismaService) => (await panelProvider(db)) ?? aiProviderFromEnv(process.env, new PlatformKeyStore(db).read), inject: [PrismaService] },
  AiReportAnswers,
  AiToolsService,
  AiService,
  AiConnectionsService,
  OwnKeysService,
  AiWriteActionsService,
  AiInvoiceDraftService,
  AiFileQuestionService,
  ReportCommentService,
  MonthlyAdviceService,
  AiOAuthService,
  AiRunsService,
  AiRunsScheduler,
];
