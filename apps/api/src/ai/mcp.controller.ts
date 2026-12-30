/**
 * Dış asistan bağlantısı: MCP sunucusu (POST /mcp).
 *
 * Kimlik oturumla değil, kişiye özel bağlantı jetonuyla (Bearer ikm_...)
 * doğrulanır. Her çağrıda kişinin güncel yetkisi yüklenir; jeton kendi
 * başına yetki taşımaz. Okuma araçları her zaman; yazma araçları yalnız
 * bağlantıda yazma açıksa ve kişinin izni yetiyorsa görünür. Kredi harcanmaz.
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
import { CATEGORY_LABEL, TOOL_CATALOG } from './catalog';
import { CONNECT_DENIED } from './connection-scope';
import { AiConnectionsService } from './connections.service';
import { handleMcp, McpContext, McpToolOutput } from './mcp';
import { resourceMetadataUrl } from './oauth.controller';
import { AiToolsService, ToolResult } from './tools';
import { AiWriteActionsService } from './write-actions.service';
import { WRITE_TOOL_NAMES } from './write-tools';

export function mcpRatePerMinute(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.AI_MCP_RATE_PER_MINUTE);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 60;
}

export const MCP_INSTRUCTIONS =
  'İşletme Kontrol paneline bağlanan kişinin yetkisiyle işletme verisini okuyan araçlar. ' +
  'Bütün araçlar salt okunurdur; kayıt oluşturamaz, değiştiremez, silemez. ' +
  'Yanıtları Türkçe ver; veride olmayanı uydurma ve kişiler hakkında tahminde bulunma.';

export const MCP_WRITE_INSTRUCTIONS =
  'İşletme Kontrol paneline bağlanan kişinin yetkisiyle çalışan araçlar. Okuma araçlarına ek olarak bu bağlantıda yazma açık: ' +
  'fatura ve tahsilatı yalnız TASLAK olarak, vardiyayı taslak plana yazabilirsin; cari kart açma ve güncelleme, fatura satırını stok kartına bağlama ve yeni stok kartı ise panelde onaylanana kadar öneri olarak bekler. Yalnız listede gördüğün araçlara izin verildi. ' +
  'Hiçbir şeyi silemez, onaylayamaz ya da kesinleştiremezsin. Yazmadan önce kişiye ne yazacağını özetle ve onayını al; kimlikleri kayit_ara ile bul, tahmin etme. ' +
  'Yanıtları Türkçe ver; veride olmayanı uydurma ve kişiler hakkında tahminde bulunma.';

/** Rapor araçlarının isteğe bağlı dönem metni; asistandaki yazılı soruyla aynı biçimde okunur. */
const PERIOD_HINT = 'Dönem (isteğe bağlı): bugün, dün, bu hafta, geçen hafta, bu ay, geçen ay, son 7 gün, bu yıl ya da ay adı (ör. mart 2026). Verilmezse aracın varsayılan dönemi kullanılır.';

/** Bağlantı başına yazma araçları sınırı (dakikada). */
export function mcpWritePerMinute(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.AI_MCP_WRITE_PER_MINUTE);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 10;
}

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
    private readonly writes: AiWriteActionsService,
    @Inject(RATE_LIMITER) private readonly limiter: RateLimiter,
  ) {}

  private deny(res: Response, status: number, code: string, message: string, req?: Request) {
    if (status === HttpStatus.UNAUTHORIZED) {
      // Bağlayıcılar onay ekranını bu üst veriden bulur (RFC 9728).
      const meta = req ? `, resource_metadata="${resourceMetadataUrl(req)}"` : '';
      res.setHeader('WWW-Authenticate', `Bearer realm="isletmekontrol", error="invalid_token"${meta}`);
    }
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
    if (!conn) return this.deny(res, 401, 'AI_CONNECTION_INVALID', 'Geçersiz ya da iptal edilmiş bağlantı jetonu.', req);
    const now = this.connections.now();
    if (new Date(conn.expires_at) <= now) return this.deny(res, 401, 'AI_CONNECTION_EXPIRED', 'Bağlantı jetonunun süresi doldu. Panelden yeni bir bağlantı oluşturun.', req);
    const rate = mcpRatePerMinute();
    const hit = this.limiter.hit(`mcp:${conn.connection_id}`, rate, 60_000);
    if (!hit.allowed) {
      res.setHeader('Retry-After', String(hit.retryAfterSec));
      return this.deny(res, 429, 'RATE_LIMITED', `Dakikada en çok ${rate} istek gönderilebilir.`);
    }
    const loaded = await this.accessService.load(conn.user_id, conn.account_id);
    if (!loaded.ok || loaded.access.membershipId !== conn.membership_id) {
      return this.deny(res, 401, 'AI_CONNECTION_INVALID', 'Bu bağlantının sahibi artık hesapta değil.', req);
    }
    const access: Access = loaded.access;
    if (loaded.accountStatus === 'SUSPENDED') return this.deny(res, 403, 'ACCOUNT_SUSPENDED', 'Hesap askıya alınmış.');
    if (!access.moduleEnabled('AI')) {
      return this.deny(res, 403, 'MODULE_DISABLED', `${getModule('AI')?.label ?? 'Yapay zekâ'} modülü kapalı. Hesap sahibi Ayarlar > Modüller sayfasından açabilir.`);
    }
    if (!access.has('AI_USE')) return this.deny(res, 403, 'FORBIDDEN', 'Yapay zekâ asistanını kullanma yetkiniz yok.');
    if (!access.has('AI_CONNECT')) return this.deny(res, 403, 'AI_CONNECT_DENIED', CONNECT_DENIED);
    const settings = await this.db.run(access, (tx) => loadAiSettings(tx, access.accountId));
    if (!settings.connectionsEnabled) return this.deny(res, 403, 'AI_FEATURE_OFF', 'Dış asistan bağlantıları yapay zekâ ayarlarında kapalı.');

    const info = await this.connections.infoOf(conn.account_id, conn.connection_id);
    // Asistanı kullanma ya da bağlama izni bir şubeyle sınırlıysa dış asistan da o şubede kalır: okurken, ararken ve yazarken.
    const scoped = access.withScopeCeiling('AI_USE').withScopeCeiling('AI_CONNECT');
    // Kişi bazında rapor yalnız panelde yanıtlanır; adlar dış modele gitmez.
    const allowed = (key: string) => !info.readTools.length || info.readTools.includes(key);
    const available = info.categories?.length === 0 ? [] : this.tools.available(access, info.categories ?? []).filter((t) => !t.personal && allowed(t.key));
    const writeTools = info.writeEnabled ? this.writes.toolsFor(scoped, info.writeTools) : [];
    const ctx: McpContext = {
      serverVersion: process.env.APP_RELEASE || '1.0.0',
      instructions: writeTools.length ? MCP_WRITE_INSTRUCTIONS : MCP_INSTRUCTIONS,
      listTools: () => [
        ...available.map((t) => ({
          name: t.key,
          title: t.question,
          description: `${t.description} (Grup: ${CATEGORY_LABEL[t.category]}. Salt okunur.)`,
          // k5-kapanis (78): tek kayıt araçları arama metni ister.
          ...(t.input
            ? { inputSchema: { type: 'object', properties: { q: { type: 'string', minLength: 1, maxLength: 80, description: t.input.description } }, required: ['q'], additionalProperties: false } }
            : t.period
              ? { inputSchema: { type: 'object', properties: { period: { type: 'string', maxLength: 60, description: PERIOD_HINT } }, additionalProperties: false } }
              : {}),
        })),
        ...writeTools.map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema, readOnly: t.kind === null })),
      ],
      callTool: async (name, args): Promise<McpToolOutput> => {
        if (WRITE_TOOL_NAMES.has(name)) {
          const wl = this.limiter.hit(`mcp-write:${conn.connection_id}`, mcpWritePerMinute(), 60_000);
          if (!wl.allowed) return { text: `Bu bağlantıyla dakikada en çok ${mcpWritePerMinute()} yazma yapılabilir. ${wl.retryAfterSec} saniye sonra yeniden deneyin.`, structured: { tool: name, error: 'RATE_LIMITED' }, isError: true };
          try {
            return await this.writes.runTool(scoped, { id: conn.connection_id, name: info.name, writeTools: info.writeTools }, name, args);
          } catch {
            return { text: 'Yazma sırasında beklenmeyen bir hata oluştu; hiçbir şey kesinleşmedi.', structured: { tool: name, error: true }, isError: true };
          }
        }
        try {
          if (!allowed(name)) return { text: 'Bu rapor bağlantıda seçilmemiş. Kullanıcı panelden izinleri genişletip yeniden bağlanabilir.', structured: { tool: name, error: 'TOOL_NOT_ALLOWED' }, isError: true };
          const r = await this.tools.run(name, scoped, this.connections.now(), {
            q: typeof args.q === 'string' ? args.q : undefined,
            period: typeof args.period === 'string' && args.period.trim() ? args.period.slice(0, 60) : undefined,
            // Tek rapor seçildiyse yanıta öteki seçili grupların bölümü de eklenmez.
            categories: info.readTools.length ? [TOOL_CATALOG.find((t) => t.key === name)?.category ?? ''] : (info.categories ?? []),
          });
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
