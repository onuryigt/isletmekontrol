/**
 * Model Context Protocol (MCP) sunucusunun saf JSON-RPC işleyicisi.
 *
 * Elle yazıldı (SDK yok): yalnızca "Streamable HTTP" taşımasının durumsuz
 * kullanımı. Her istek tek bir JSON-RPC mesajıdır; yanıt düz JSON'dur
 * (SSE akışı açılmaz). Desteklenen yöntemler: initialize, ping, tools/list,
 * tools/call ve bildirimler. Okuma araçları argümansızdır; yazma araçları
 * (bağlantıda yazma açıksa) girdi şeması taşır ve yalnız taslak/öneri yazar.
 */

export const MCP_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'] as const;
export const MCP_SERVER_NAME = 'isletmekontrol';

export const RPC = {
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
} as const;

export interface McpTool {
  name: string;
  title: string;
  description: string;
  /** JSON şeması; yoksa argümansız araç. */
  inputSchema?: Record<string, unknown>;
  /** false: kayıt yazar (taslak ya da öneri). Varsayılan true. */
  readOnly?: boolean;
}

export interface McpToolOutput {
  text: string;
  structured: Record<string, unknown>;
  isError: boolean;
}

export interface McpContext {
  serverVersion: string;
  instructions: string;
  listTools(): McpTool[];
  callTool(name: string, args: Record<string, unknown>): Promise<McpToolOutput>;
}

type Id = string | number | null;

export interface RpcResponse {
  jsonrpc: '2.0';
  id: Id;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

/** Bildirime (id'siz mesaja) yanıt gönderilmez: HTTP 202. */
export type McpOutcome = { kind: 'response'; body: RpcResponse; method: string | null; tool: string | null } | { kind: 'accepted'; method: string };

const err = (id: Id, code: number, message: string, method: string | null = null, tool: string | null = null): McpOutcome => ({
  kind: 'response',
  body: { jsonrpc: '2.0', id, error: { code, message } },
  method,
  tool,
});

const ok = (id: Id, result: unknown, method: string, tool: string | null = null): McpOutcome => ({ kind: 'response', body: { jsonrpc: '2.0', id, result }, method, tool });

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const validId = (v: unknown): v is string | number => typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v));

export function toolDefinition(t: McpTool) {
  return {
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: t.inputSchema ?? { type: 'object', properties: {}, additionalProperties: false },
    annotations: { title: t.title, readOnlyHint: t.readOnly !== false, destructiveHint: false, idempotentHint: t.readOnly !== false, openWorldHint: false },
  };
}

/** Tek bir JSON-RPC mesajını işler. `body` ham JSON gövdesidir (ayrıştırılmış). */
export async function handleMcp(body: unknown, ctx: McpContext): Promise<McpOutcome> {
  if (Array.isArray(body)) return err(null, RPC.INVALID_REQUEST, 'Toplu (batch) istekler desteklenmiyor.');
  if (!isObj(body) || body.jsonrpc !== '2.0' || typeof body.method !== 'string') {
    return err(isObj(body) && validId(body.id) ? body.id : null, RPC.INVALID_REQUEST, 'Geçersiz JSON-RPC isteği.');
  }
  const method = body.method;
  const hasId = 'id' in body && body.id !== undefined;
  if (!hasId) {
    // Bildirim: notifications/initialized, notifications/cancelled vb.
    return { kind: 'accepted', method };
  }
  if (!validId(body.id)) return err(null, RPC.INVALID_REQUEST, 'Geçersiz istek kimliği.', method);
  const id = body.id;
  const params = body.params === undefined ? {} : body.params;
  if (!isObj(params)) return err(id, RPC.INVALID_PARAMS, 'Parametreler bir nesne olmalı.', method);

  switch (method) {
    case 'initialize': {
      const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
      const version = (MCP_PROTOCOL_VERSIONS as readonly string[]).includes(requested) ? requested : MCP_PROTOCOL_VERSIONS[0];
      return ok(
        id,
        {
          protocolVersion: version,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: MCP_SERVER_NAME, title: 'İşletme Kontrol', version: ctx.serverVersion },
          instructions: ctx.instructions,
        },
        method,
      );
    }
    case 'ping':
      return ok(id, {}, method);
    case 'tools/list':
      return ok(id, { tools: ctx.listTools().map(toolDefinition) }, method);
    case 'tools/call': {
      const name = params.name;
      if (typeof name !== 'string' || !name) return err(id, RPC.INVALID_PARAMS, 'Araç adı (name) gerekli.', method);
      const args = params.arguments;
      if (args !== undefined && !isObj(args)) return err(id, RPC.INVALID_PARAMS, 'Araç argümanları bir nesne olmalı.', method, name);
      if (!ctx.listTools().some((t) => t.name === name)) return err(id, RPC.INVALID_PARAMS, `Bilinmeyen ya da yetkinizin dışındaki araç: ${name}`, method, name);
      const out = await ctx.callTool(name, (args ?? {}) as Record<string, unknown>);
      return ok(
        id,
        {
          content: [{ type: 'text', text: out.text }],
          structuredContent: out.structured,
          isError: out.isError,
        },
        method,
        name,
      );
    }
    default:
      return err(id, RPC.METHOD_NOT_FOUND, `Desteklenmeyen yöntem: ${method}`, method);
  }
}
