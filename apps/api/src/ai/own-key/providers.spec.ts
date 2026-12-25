import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { platformError } from '../provider';
import { errorForStatus, fetchTransport, isContextLimit, HttpRequest, HttpResponse, OwnKeyClient, OwnKeyError, parseJsonObject, PROVIDER_INFO, statusForError } from './providers';

const KEYS = {
  claude: 'sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWX1234',
  openai: 'sk-proj-ABCDEFGHIJKLMNOPQRSTUVWX1234',
  xai: 'xai-ABCDEFGHIJKLMNOPQRSTUVWX1234',
  gemini: 'AIzaABCDEFGHIJKLMNOPQRSTUVWX1234',
} as const;

function fake(res: HttpResponse) {
  const calls: HttpRequest[] = [];
  return { calls, transport: async (r: HttpRequest) => (calls.push(r), res) };
}

const input = { model: 'x', system: 'Sistem', messages: [{ role: 'user' as const, content: 'Bugünkü ciro?' }], context: { ciro: 1 } };

describe('kendi anahtar istemcileri', () => {
  it('anahtar biçimleri sağlayıcıyı ayırır', () => {
    expect(PROVIDER_INFO.claude.keyPattern.test(KEYS.claude)).toBe(true);
    expect(PROVIDER_INFO.openai.keyPattern.test(KEYS.claude)).toBe(false);
    expect(PROVIDER_INFO.openai.keyPattern.test(KEYS.openai)).toBe(true);
    expect(PROVIDER_INFO.xai.keyPattern.test(KEYS.xai)).toBe(true);
    expect(PROVIDER_INFO.gemini.keyPattern.test(KEYS.gemini)).toBe(true);
    expect(PROVIDER_INFO.claude.defaultModel).toBe('claude-opus-5-5');
  });

  it('Claude: sabit adres, anahtar yalnız başlıkta, metin ve birimler okunur', async () => {
    const f = fake({ status: 200, json: { stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'Ciro 1 TL.' }], usage: { input_tokens: 12, output_tokens: 4 } } });
    const c = new OwnKeyClient('claude', KEYS.claude, 'claude-opus-5-5', f.transport);
    const out = await c.complete(input);
    expect(out).toEqual({ text: 'Ciro 1 TL.', model: 'claude-opus-5-5', inputUnits: 12, outputUnits: 4 });
    const req = f.calls[0]!;
    expect(req.url).toBe('https://api.anthropic.com/v1/messages');
    expect(req.headers['x-api-key']).toBe(KEYS.claude);
    expect(req.url).not.toContain(KEYS.claude);
    const body = req.body as any;
    expect(body.model).toBe('claude-opus-5-5');
    // Opus 5.5'te kapalı düşünme ve örnekleme parametreleri reddedilir: gönderilmez.
    expect(body.thinking).toBeUndefined();
    expect(body.temperature).toBeUndefined();
    expect(body.messages.at(-1).content).toContain('"ciro":1');
    expect(body.messages.at(-1).content).toContain('Soru: Bugünkü ciro?');
  });

  it('Claude reddi ayrı kodla döner', async () => {
    const f = fake({ status: 200, json: { stop_reason: 'refusal', content: [] } });
    await expect(new OwnKeyClient('claude', KEYS.claude, 'claude-opus-5-5', f.transport).complete(input)).rejects.toMatchObject({ code: 'REFUSED' });
  });

  it('OpenAI, xAI ve Gemini yanıtları okunur', async () => {
    const o = fake({ status: 200, json: { output: [{ type: 'message', content: [{ type: 'output_text', text: 'A' }] }], usage: { input_tokens: 3, output_tokens: 1 } } });
    expect((await new OwnKeyClient('openai', KEYS.openai, 'gpt-5', o.transport).complete(input)).text).toBe('A');
    expect(o.calls[0]!.headers.Authorization).toBe(`Bearer ${KEYS.openai}`);
    expect((o.calls[0]!.body as any).store).toBe(false);

    const x = fake({ status: 200, json: { choices: [{ message: { content: 'B' } }], usage: { prompt_tokens: 2, completion_tokens: 1 } } });
    const xo = await new OwnKeyClient('xai', KEYS.xai, 'grok-4', x.transport).complete(input);
    expect(xo).toMatchObject({ text: 'B', inputUnits: 2, outputUnits: 1 });
    expect(x.calls[0]!.url).toBe('https://api.x.ai/v1/chat/completions');

    const g = fake({ status: 200, json: { candidates: [{ content: { parts: [{ text: 'düşünce', thought: true }, { text: 'C' }] } }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 1 } } });
    expect((await new OwnKeyClient('gemini', KEYS.gemini, 'gemini-3.5-flash', g.transport).complete(input)).text).toBe('C');
    expect(g.calls[0]!.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent');
    expect(g.calls[0]!.url).not.toContain(KEYS.gemini);
    expect(g.calls[0]!.headers['x-goog-api-key']).toBe(KEYS.gemini);
  });

  it('durum kodları hata koduna, hata kodları kalıcı duruma çevrilir', async () => {
    expect(errorForStatus(401)).toBe('INVALID_KEY');
    expect(errorForStatus(403)).toBe('INVALID_KEY');
    expect(errorForStatus(404)).toBe('MODEL_NOT_FOUND');
    expect(errorForStatus(429)).toBe('RATE_LIMITED');
    expect(errorForStatus(503)).toBe('PROVIDER_ERROR');
    expect(statusForError('INVALID_KEY')).toBe('INVALID_KEY');
    expect(statusForError('REFUSED')).toBeNull();
    const f = fake({ status: 401, json: null });
    await expect(new OwnKeyClient('openai', KEYS.openai, 'gpt-5', f.transport).check()).rejects.toBeInstanceOf(OwnKeyError);
    expect(f.calls[0]!.method).toBe('GET');
    expect(f.calls[0]!.url).toBe('https://api.openai.com/v1/models/gpt-5');
  });

  it('bağlam sınırı: her sağlayıcının hatası tanınır, model hatası sayılmaz, anahtarın durumunu bozmaz', async () => {
    const said = [
      { error: { type: 'invalid_request_error', message: 'prompt is too long: 214305 tokens > 200000 maximum' } },
      { error: { type: 'invalid_request_error', message: 'input length and `max_tokens` exceed context limit: 199000 + 8192 > 200000' } },
      { error: { code: 'context_length_exceeded', message: 'Your input exceeds the context window of this model.' } },
      { error: "This model's maximum prompt length is 131072 but the request contains 180012 tokens." },
      { error: { status: 'INVALID_ARGUMENT', message: 'The input token count (1200000) exceeds the maximum number of tokens allowed (1048576).' } },
    ];
    for (const body of said) expect(isContextLimit(JSON.stringify(body))).toBe(true);
    expect(isContextLimit(JSON.stringify({ error: { message: 'model: gpt-9 does not exist' } }))).toBe(false);
    expect(isContextLimit(JSON.stringify({ error: { message: 'max_tokens: 999999 > 64000, which is the maximum allowed number of output tokens' } }))).toBe(false);

    const client = (res: HttpResponse) => new OwnKeyClient('claude', KEYS.claude, 'claude-opus-5-5', fake(res).transport).complete(input);
    await expect(client({ status: 400, json: null, contextLimit: true })).rejects.toMatchObject({ code: 'CONTEXT_LIMIT' });
    await expect(client({ status: 413, json: null })).rejects.toMatchObject({ code: 'CONTEXT_LIMIT' });
    await expect(client({ status: 400, json: null })).rejects.toMatchObject({ code: 'MODEL_NOT_FOUND' });
    // Yanıt daha başlamadan sınır doldu: başarılı durum koduyla gelir, metni yoktur.
    await expect(client({ status: 200, json: { stop_reason: 'model_context_window_exceeded', content: [] } })).rejects.toMatchObject({ code: 'CONTEXT_LIMIT' });
    expect(statusForError('CONTEXT_LIMIT')).toBeNull();
    expect(platformError('CONTEXT_LIMIT').getResponse()).toMatchObject({ code: 'AI_PROVIDER_CONTEXT_LIMIT', message: expect.stringContaining('Kredi düşülmedi') });
  });

  it('taşıyıcı hata gövdesini yalnız sınıflar, dışarı vermez', async () => {
    let body = '';
    const server = createServer((_req, res) => res.writeHead(400, { 'Content-Type': 'application/json' }).end(body));
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    const req: HttpRequest = { method: 'POST', url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, headers: {}, body: {}, timeoutMs: 5000 };
    try {
      body = JSON.stringify({ error: { message: 'prompt is too long: 3 tokens > 2 maximum' } });
      expect(await fetchTransport(req)).toEqual({ status: 400, json: null, contextLimit: true });
      body = JSON.stringify({ error: { message: 'iç ayrıntı' } });
      expect(await fetchTransport(req)).toEqual({ status: 400, json: null });
    } finally {
      await new Promise((ok) => server.close(ok));
    }
  });

  it('model listesi yalnız sohbet modellerini, sıralı ve tekil verir', async () => {
    const f = fake({ status: 200, json: { data: [{ id: 'gpt-5' }, { id: 'gpt-image-1' }, { id: 'text-embedding-3' }, { id: 'gpt-5-mini' }, { id: 'gpt-5' }, { id: 'kötü model' }] } });
    expect(await new OwnKeyClient('openai', KEYS.openai, 'gpt-5', f.transport).listModels()).toEqual(['gpt-5', 'gpt-5-mini']);
    const g = fake({ status: 200, json: { models: [{ name: 'models/gemini-3.5-flash', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-embedding-001', supportedGenerationMethods: ['embedContent'] }] } });
    expect(await new OwnKeyClient('gemini', KEYS.gemini, 'gemini-3.5-flash', g.transport).listModels()).toEqual(['gemini-3.5-flash']);
  });

  it('fatura: PDF ve fotoğraf blokları, JSON ayıklama; xAI PDF okumaz', async () => {
    const f = fake({ status: 200, json: { stop_reason: 'end_turn', content: [{ type: 'text', text: '```json\n{"documentNo":"A1","lines":[]}\n```' }], usage: { input_tokens: 900, output_tokens: 40 } } });
    const c = new OwnKeyClient('claude', KEYS.claude, 'claude-opus-5-5', f.transport);
    const out = await c.readDocument({ model: 'x', kind: 'INVOICE', fileName: 'f.pdf', mimeType: 'application/pdf', bytes: Buffer.from('%PDF-1.4') });
    expect(out.data).toEqual({ documentNo: 'A1', lines: [] });
    expect((f.calls[0]!.body as any).messages[0].content[0].type).toBe('document');
    const x = fake({ status: 200, json: {} });
    await expect(new OwnKeyClient('xai', KEYS.xai, 'grok-4', x.transport).readDocument({ model: 'x', kind: 'INVOICE', fileName: 'f.pdf', mimeType: 'application/pdf', bytes: Buffer.from('x') })).rejects.toMatchObject({ code: 'UNSUPPORTED_DOCUMENT' });
    expect(x.calls).toHaveLength(0);
    expect(() => parseJsonObject('yanıt yok')).toThrow(OwnKeyError);
  });

  it('model kartı kredi çarpanı 0 ve sağlayıcı etiketi taşır', () => {
    const m = new OwnKeyClient('claude', KEYS.claude, 'claude-haiku-5-5').models()[0]!;
    expect(m).toMatchObject({ key: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', creditMultiplier: 0, provider: 'claude' });
  });
});
