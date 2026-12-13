import { greetingFor, matchTool, normalizeTr, TOOL_CATALOG } from './catalog';
import { balanceView, completionCredits, creditPeriod, expiringFree, previousPeriod, shouldWarn } from './credits';
import { handleMcp, McpContext, RPC } from './mcp';
import { aiProviderFromEnv, FakeAiProvider, NoAiProvider } from './provider';

describe('yapay zekâ kredisi', () => {
  it('dönem Türkiye saatiyle hesaplanır', () => {
    expect(creditPeriod(new Date('2027-01-31T20:59:00Z'))).toBe('2027-01');
    expect(creditPeriod(new Date('2027-01-31T21:00:00Z'))).toBe('2027-02');
    expect(previousPeriod('2027-01')).toBe('2026-12');
    expect(previousPeriod('2027-10')).toBe('2027-09');
  });

  it('yanıt kredisi: 400 birimde bir, çarpanla, en az 1', () => {
    expect(completionCredits(0, 0, 1)).toBe(1);
    expect(completionCredits(100, 100, 1)).toBe(1);
    expect(completionCredits(400, 1, 1)).toBe(2);
    expect(completionCredits(1200, 0, 3)).toBe(9);
    expect(completionCredits(10, 10, 0.5)).toBe(1);
  });

  it('bakiye görünümü ücretsiz krediyi önce gösterir; eşik ve bitme', () => {
    const v = balanceView(420, { granted: 500, used: 80, adjusted: 0 }, 20);
    expect(v).toEqual({ balance: 420, monthly: { granted: 500, used: 80, remaining: 420 }, extra: 0, low: false, exhausted: false });
    const low = balanceView(90, { granted: 500, used: 410, adjusted: 0 }, 20);
    expect(low.low).toBe(true);
    const done = balanceView(-3, { granted: 500, used: 500, adjusted: 0 }, 20);
    expect(done).toMatchObject({ balance: 0, exhausted: true, low: false });
    const extra = balanceView(600, { granted: 500, used: 0, adjusted: 100 }, 20);
    expect(extra.extra).toBe(100);
    expect(expiringFree({ granted: 500, used: 120, adjusted: 0 })).toBe(380);
    expect(expiringFree({ granted: 500, used: 700, adjusted: 0 })).toBe(0);
  });

  it('uyarı ayda bir kez gider', () => {
    const v = balanceView(90, { granted: 500, used: 410, adjusted: 0 }, 20);
    expect(shouldWarn(v, 500, 20, null, '2027-01')).toBe(true);
    expect(shouldWarn(v, 500, 20, '2027-01', '2027-01')).toBe(false);
    expect(shouldWarn(v, 500, 20, '2026-12', '2027-01')).toBe(true);
    expect(shouldWarn(v, 500, 0, null, '2027-01')).toBe(false);
    expect(shouldWarn(balanceView(300, { granted: 500, used: 200, adjusted: 0 }, 20), 500, 20, null, '2027-01')).toBe(false);
  });
});

describe('hazır sorular', () => {
  it('her hazır soru kendi aracına eşleşir', () => {
    for (const t of TOOL_CATALOG) expect(matchTool(t.question)).toBe(t.key);
  });

  it('serbest metin anahtar sözcüklerle eşleşir; Türkçe harfler sadeleşir', () => {
    expect(normalizeTr('  BUGÜN Kim GEÇ kaldı?? ')).toBe('bugun kim gec kaldi');
    expect(matchTool('bugün geç kalan var mı')).toBe('late_today');
    expect(matchTool('dünkü satışlar')).toBe('revenue_yesterday');
    expect(matchTool('fazla mesai onayı bekleyenler')).toBe('overtime_pending');
    expect(matchTool('kritik stoklar')).toBe('critical_stock');
    expect(matchTool('hava nasıl')).toBeNull();
    expect(matchTool('')).toBeNull();
  });

  it('öne çıkan dört soru var ve dört kategori dolu', () => {
    expect(TOOL_CATALOG.filter((t) => t.featured)).toHaveLength(4);
    expect(new Set(TOOL_CATALOG.map((t) => t.category))).toEqual(new Set(['SALES', 'FINANCE', 'STAFF', 'OPERATIONS']));
  });

  it('selamlama günün saatine göre', () => {
    expect(greetingFor(new Date('2027-01-10T06:00:00Z'))).toBe('Günaydın');
    expect(greetingFor(new Date('2027-01-10T11:00:00Z'))).toBe('İyi günler');
    expect(greetingFor(new Date('2027-01-10T17:00:00Z'))).toBe('İyi akşamlar');
    expect(greetingFor(new Date('2027-01-10T22:00:00Z'))).toBe('İyi geceler');
  });
});

describe('sağlayıcı', () => {
  it('varsayılan none: sağlayıcı yok', () => {
    const p = aiProviderFromEnv({} as NodeJS.ProcessEnv);
    expect(p).toBeInstanceOf(NoAiProvider);
    expect(p.available).toBe(false);
    expect(p.models()).toEqual([]);
  });

  it('fake yalnızca üretim dışında; bilinmeyen değer hata', () => {
    expect(aiProviderFromEnv({ AI_DRIVER: 'fake', NODE_ENV: 'test' } as NodeJS.ProcessEnv)).toBeInstanceOf(FakeAiProvider);
    expect(() => aiProviderFromEnv({ AI_DRIVER: 'fake', NODE_ENV: 'production' } as NodeJS.ProcessEnv)).toThrow();
    expect(() => aiProviderFromEnv({ AI_DRIVER: 'bilinmeyen' } as NodeJS.ProcessEnv)).toThrow();
  });

  it('deneme sağlayıcısı belirlenimci yanıt verir ve çağrıları saklar', async () => {
    const p = new FakeAiProvider();
    const a = await p.complete({ model: 'fake-dengeli', system: 's', messages: [{ role: 'user', content: 'merhaba dünya' }] });
    const b = await p.complete({ model: 'fake-dengeli', system: 's', messages: [{ role: 'user', content: 'merhaba dünya' }] });
    expect(a).toEqual(b);
    expect(a.text).toContain('Deneme yanıtı');
    expect(p.calls).toHaveLength(2);
    expect(p.models().filter((m) => m.recommended)).toHaveLength(1);
  });
});

describe('MCP işleyicisi', () => {
  const calls: string[] = [];
  const ctx: McpContext = {
    serverVersion: 'test',
    instructions: 'yönerge',
    listTools: () => [{ name: 'late_today', title: 'Bugün kim geç kaldı?', description: 'açıklama' }],
    callTool: async (name) => {
      calls.push(name);
      return { text: 'Kimse geç kalmadı.', structured: { tool: name }, isError: false };
    },
  };

  it('initialize: istenen sürüm destekleniyorsa o, değilse en yenisi', async () => {
    const a = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }, ctx);
    expect(a.kind === 'response' && (a.body.result as { protocolVersion: string }).protocolVersion).toBe('2025-03-26');
    const b = await handleMcp({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } }, ctx);
    expect(b.kind === 'response' && b.body.result).toMatchObject({ protocolVersion: '2025-06-18', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'isletmekontrol' } });
  });

  it('bildirim yanıtsız kabul edilir', async () => {
    expect(await handleMcp({ jsonrpc: '2.0', method: 'notifications/initialized' }, ctx)).toEqual({ kind: 'accepted', method: 'notifications/initialized' });
  });

  it('tools/list salt okunur araçları şemasıyla verir', async () => {
    const r = await handleMcp({ jsonrpc: '2.0', id: 'x', method: 'tools/list' }, ctx);
    expect(r.kind).toBe('response');
    const tools = (r.kind === 'response' ? r.body.result : null) as { tools: { name: string; inputSchema: unknown; annotations: { readOnlyHint: boolean } }[] };
    expect(tools.tools).toHaveLength(1);
    expect(tools.tools[0]).toMatchObject({ name: 'late_today', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true, destructiveHint: false } });
  });

  it('tools/call aracı çalıştırır; bilinmeyen araç parametre hatası', async () => {
    const ok = await handleMcp({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'late_today', arguments: {} } }, ctx);
    expect(ok.kind === 'response' && ok.body.result).toEqual({ content: [{ type: 'text', text: 'Kimse geç kalmadı.' }], structuredContent: { tool: 'late_today' }, isError: false });
    expect(ok.kind === 'response' && ok.tool).toBe('late_today');
    const bad = await handleMcp({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'create_shift' } }, ctx);
    expect(bad.kind === 'response' && bad.body.error?.code).toBe(RPC.INVALID_PARAMS);
    const noName = await handleMcp({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: {} }, ctx);
    expect(noName.kind === 'response' && noName.body.error?.code).toBe(RPC.INVALID_PARAMS);
    expect(calls).toEqual(['late_today']);
  });

  it('geçersiz istekler ve bilinmeyen yöntem', async () => {
    const batch = await handleMcp([{ jsonrpc: '2.0', id: 1, method: 'ping' }], ctx);
    expect(batch.kind === 'response' && batch.body.error?.code).toBe(RPC.INVALID_REQUEST);
    const noVersion = await handleMcp({ id: 1, method: 'ping' }, ctx);
    expect(noVersion.kind === 'response' && noVersion.body).toMatchObject({ id: 1, error: { code: RPC.INVALID_REQUEST } });
    const unknown = await handleMcp({ jsonrpc: '2.0', id: 9, method: 'resources/list' }, ctx);
    expect(unknown.kind === 'response' && unknown.body.error?.code).toBe(RPC.METHOD_NOT_FOUND);
    const ping = await handleMcp({ jsonrpc: '2.0', id: 10, method: 'ping' }, ctx);
    expect(ping.kind === 'response' && ping.body).toEqual({ jsonrpc: '2.0', id: 10, result: {} });
    const badParams = await handleMcp({ jsonrpc: '2.0', id: 11, method: 'tools/list', params: [1] }, ctx);
    expect(badParams.kind === 'response' && badParams.body.error?.code).toBe(RPC.INVALID_PARAMS);
  });
});
