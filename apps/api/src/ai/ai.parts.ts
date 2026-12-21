import { AiController } from './ai.controller';
import { AiService } from './ai.service';
import { AiConnectionsService } from './connections.service';
import { McpController } from './mcp.controller';
import { OwnKeysController } from './own-key/own-keys.controller';
import { OwnKeysService } from './own-key/own-keys.service';
import { AI_PROVIDER, aiProviderFromEnv } from './provider';
import { AiToolsService } from './tools';

/** 56. aşama: yapay zekâ asistanı, kredi ve dış asistan bağlantısı (MCP). */
export const AI_CONTROLLERS = [AiController, McpController, OwnKeysController];

export const AI_PROVIDERS = [
  { provide: AI_PROVIDER, useFactory: () => aiProviderFromEnv() },
  AiToolsService,
  AiService,
  AiConnectionsService,
  OwnKeysService,
];
