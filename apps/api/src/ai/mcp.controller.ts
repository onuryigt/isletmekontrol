/**
 * Dış asistan bağlantısı: MCP sunucusu (POST /mcp).
 *
 * Kimlik oturumla değil, kişiye özel bağlantı jetonuyla (Bearer ikm_...)
 * doğrulanır. Her çağrıda kişinin güncel yetkisi yüklenir; jeton kendi
 * başına yetki taşımaz. Yalnızca okuma araçları vardır, kredi harcanmaz.
 */
import { Body, Controller, Delete, Get, HttpStatus, Inject, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';

import { Access } from '../access/access';
import { AccessService } from '../access/access.service';
import { Public } from '../common/decorators';
import { RATE_LIMITER, RateLimiter } from '../common/rate-limit';
import { PrismaService } from '../db/prisma.service';
import { getModule } from '../modules/modules';
import { loadAiSettings } from './ai.service';
import { CATEGORY_LABEL } from './catalog';
import { AiConnectionsService } from './connections.service';
import { handleMcp, McpContext, McpToolOutput } from './mcp';
import { AiToolsService, ToolResult } from './tools';

export function mcpRatePerMinute(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.AI_MCP_RATE_PER_MINUTE);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 60;
}

export const MCP_INSTRUCTIONS =
  'İşletme Kontrol paneline bağlanan kişinin yetkisiyle işletme verisini okuyan araçlar. ' +
  'Bütün araçlar salt okunurdur; kayıt oluşturamaz, değiştiremez, silemez. ' +
  'Yanıtları Türkçe ver; veride olmayanı uydurma ve kişiler hakkında tahminde bulunma.';

function bearer(req: Request): string | null {
  const h = req.headers.authorization;
  if (typeof h !== 'string') return null;
  const m = /^Bearer\s+(\S+)$/i.exec(h.trim());
  return m ? m[1] : null;
}

/** Araç sonucunu düz metne çevirir (tablo satırları dahil). */
export function toolText(r: ToolResult): string {
  const lines = [r.text];
  if (r.table && r.table.rows.length) {
    lines.push('', r.table.columns.join(' | '), ...r.table.rows.map((row) => row.join(' | ')));
  }
  return lines.join('\n');
}

@Controller('mcp')
@Public()
export class McpController {
  constructor(
    private readonly db: PrismaService,
    private readonly accessService: AccessService,
    private readonly connections: AiConnectionsService,
    private readonly tools: AiToolsService,
    @Inject(RATE_LIMITER) private readonly limiter: RateLimiter,
  ) {}

  private deny(res: Response, status: number, code: string, message: string) {
    if (status === HttpStatus.UNAUTHORIZED) res.setHeader('WWW-Authenticate', 'Bearer realm="isletmekontrol", error="invalid_token"');
    res.status(status).json({ statusCode: status, code, message });
  }

  @Get()
  get(@Res() res: Response) {
    res.setHeader('Allow', 'POST');
    res.status(HttpStatus.METHOD_NOT_ALLOWED).json({ statusCode: 405, message: 'Bu sunucu yalnızca POST ile JSON-RPC kabul eder; olay akışı (SSE) sunmaz.' });
  }

  @Delete()
  remove(@Res() res: Response) {
    res.setHeader('Allow', 'POST');
    res.status(HttpStatus.METHOD_NOT_ALLOWED).json({ statusCode: 405, message: 'Oturum yoktur; bağlantıyı panelden iptal edin.' });
  }

  @Post()
  async post(@Req() req: Request, @Res() res: Response, @Body() body: unknown) {
    const started = Date.now();
    const conn = await this.connections.resolve(bearer(req));
    if (!conn) return this.deny(res, 401, 'AI_CONNECTION_INVALID', 'Geçersiz ya da iptal edilmiş bağlantı jetonu.');
    const now = this.connections.now();
    if (new Date(conn.expires_at) <= now) return this.deny(res, 401, 'AI_CONNECTION_EXPIRED', 'Bağlantı jetonunun süresi doldu. Panelden yeni bir bağlantı oluşturun.');
    const rate = mcpRatePerMinute();
    const hit = this.limiter.hit(`mcp:${conn.connection_id}`, rate, 60_000);
    if (!hit.allowed) {
      res.setHeader('Retry-After', String(hit.retryAfterSec));
      return this.deny(res, 429, 'RATE_LIMITED', `Dakikada en çok ${rate} istek gönderilebilir.`);
    }
    const loaded = await this.accessService.load(conn.user_id, conn.account_id);
    if (!loaded.ok || loaded.access.membershipId !== conn.membership_id) {
      return this.deny(res, 401, 'AI_CONNECTION_INVALID', 'Bu bağlantının sahibi artık hesapta değil.');
    }
    const access: Access = loaded.access;
    if (loaded.accountStatus === 'SUSPENDED') return this.deny(res, 403, 'ACCOUNT_SUSPENDED', 'Hesap askıya alınmış.');
    if (!access.moduleEnabled('AI')) {
      return this.deny(res, 403, 'MODULE_DISABLED', `${getModule('AI')?.label ?? 'Yapay zekâ'} modülü kapalı. Hesap sahibi Ayarlar > Modüller sayfasından açabilir.`);
    }
    if (!access.has('AI_USE')) return this.deny(res, 403, 'FORBIDDEN', 'Yapay zekâ asistanını kullanma yetkiniz yok.');
    const settings = await this.db.run(access, (tx) => loadAiSettings(tx, access.accountId));
    if (!settings.connectionsEnabled) return this.deny(res, 403, 'AI_FEATURE_OFF', 'Dış asistan bağlantıları yapay zekâ ayarlarında kapalı.');

    const categories = await this.connections.categoriesOf(conn.account_id, conn.connection_id);
    const available = this.tools.available(access, categories);
    const ctx: McpContext = {
      serverVersion: process.env.APP_RELEASE || '1.0.0',
      instructions: MCP_INSTRUCTIONS,
      listTools: () =>
        available.map((t) => ({
          name: t.key,
          title: t.question,
          description: `${t.description} (Grup: ${CATEGORY_LABEL[t.category]}. Salt okunur.)`,
        })),
      callTool: async (name): Promise<McpToolOutput> => {
        try {
          const r = await this.tools.run(name, access, this.connections.now());
          return {
            text: toolText(r),
            structured: { tool: r.tool, text: r.text, table: r.table ?? null, sources: r.sources, data: r.data ?? null },
            isError: !!r.denied,
          };
        } catch {
          return { text: 'Araç çalışırken bir hata oluştu. Biraz sonra yeniden deneyin.', structured: { tool: name, error: true }, isError: true };
        }
      },
    };
    const outcome = await handleMcp(body, ctx);
    if (outcome.kind === 'accepted') {
      await this.connections.record(conn.account_id, conn.connection_id, { method: outcome.method, tool: null, ok: true, error: null, durationMs: Date.now() - started });
      res.status(HttpStatus.ACCEPTED).end();
      return;
    }
    const result = outcome.body.result as { isError?: boolean } | undefined;
    const failed = !!outcome.body.error || !!result?.isError;
    await this.connections.record(conn.account_id, conn.connection_id, {
      method: outcome.method ?? 'geçersiz',
      tool: outcome.tool,
      ok: !failed,
      error: outcome.body.error?.message ?? (result?.isError ? 'Araç hata döndürdü' : null),
      durationMs: Date.now() - started,
    });
    res.status(HttpStatus.OK).json(outcome.body);
  }
}
