import 'reflect-metadata';
import { draftToInvoiceBody, placeholderDocNo } from './invoice-draft';
import { cleanModelRows, rowFor } from './ai.service';
import { effortChoices, thinkingFor, thinkingLevels } from './own-key/effort';
import { modelsOfRow, taskModelsOf } from './own-key/own-keys.service';
import { HttpRequest, HttpResponse, OwnKeyClient } from './own-key/providers';
import { topicOf } from './topics';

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

const input = { model: 'x', system: 'S', messages: [{ role: 'user' as const, content: 'Soru' }], maxOutputTokens: 600 };

describe('konuşma konusu', () => {
  it('hazır sorunun kategorisi önce gelir, yoksa anahtar sözcük, yoksa Genel', () => {
    expect(topicOf('Bu ayki fatura ve gider toplamı')).toBe('FINANCE');
    expect(topicOf('Yarınki vardiya planı')).toBe('STAFF');
    expect(topicOf('Depodaki stok sayımı')).toBe('OPERATIONS');
    expect(topicOf('Merhaba')).toBe('GENERAL');
  });
});

describe('yüklenen faturadan taslak gövdesi', () => {
  const base = {
    documentNo: null,
    documentDate: null,
    dueDate: null,
    supplierName: 'ABC Gıda',
    supplierTaxId: null,
    isReturn: false,
    expectedTotal: null,
    rounding: 0,
    discount: 0,
    warnings: [],
    lines: [{ productName: ' Un ', quantity: 2.33333, unit: 'Kg', unitPrice: 10.555, vatRate: 9.6, vatIncluded: false, discount: 0 }],
  } as any;
  const now = new Date('2026-12-21T03:04:05Z');

  it('okunamayan numara ve tarih yer tutucuyla dolar, not düşülür', () => {
    const out = draftToInvoiceBody({ draft: base, branchId: 'b', kind: 'PURCHASE', partyId: null, fileName: 'f.jpg', today: '2026-12-21', now });
    expect(out.payload.documentNo).toBe(placeholderDocNo(now));
    expect(placeholderDocNo(now)).toBe('OKUNAN-20261221-030405');
    expect(out.payload.documentDate).toBe('2026-12-21');
    expect(out.notes.join(' ')).toMatch(/numara/);
    expect(out.notes.join(' ')).toMatch(/ABC Gıda/);
    const line = (out.payload.lines as any[])[0];
    expect(line).toMatchObject({ productName: 'Un', quantity: 2.333, unitPrice: 10.56, vatRate: 10 });
  });

  it('kalemsiz belge reddedilir', () => {
    expect(() => draftToInvoiceBody({ draft: { ...base, lines: [] }, branchId: 'b', kind: 'SALES', partyId: null, fileName: 'f', today: '2026-12-21', now })).toThrow();
  });
});

describe('çaba seçimi → düşünme çabası', () => {
  it('belgelenen modellerde ayar gider, diğerlerinde gitmez', () => {
    expect(thinkingFor('claude', 'claude-opus-5-5', 'high')?.body).toEqual({ output_config: { effort: 'high' } });
    expect(thinkingFor('claude', 'claude-sonnet-4-6', 'low')?.body).toEqual({ output_config: { effort: 'low' } });
    expect(thinkingFor('claude', 'claude-3-5-haiku-latest', 'low')).toBeNull();
    expect(thinkingLevels('claude', 'claude-opus-5-5')).toEqual(['low', 'medium', 'high', 'xhigh', 'max']);
    expect(thinkingLevels('claude', 'claude-3-5-haiku-latest')).toEqual([]);
    expect(thinkingLevels('xai', 'grok-4.3')).toEqual(['off', 'low', 'medium']);
    expect(thinkingLevels('gemini', 'gemini-3-pro-preview')).toEqual(['low', 'high']);
    expect(thinkingFor('openai', 'gpt-5-mini', 'low')?.body).toEqual({ reasoning: { effort: 'low' } });
    expect(thinkingFor('openai', 'gpt-4.1', 'low')).toBeNull();
    expect(thinkingFor('xai', 'grok-4.7', 'high')?.body).toEqual({ reasoning_effort: 'high' });
    expect(thinkingFor('xai', 'grok-4.3', 'high')?.body).toEqual({ reasoning_effort: 'medium' });
    expect(thinkingFor('xai', 'grok-4', 'high')).toBeNull();
    expect(thinkingFor('gemini', 'gemini-3.5-flash', 'high')).toBeNull();
    expect(thinkingFor('gemini', 'gemini-3-flash-preview', 'low')?.body).toEqual({ generationConfig: { thinkingConfig: { thinkingLevel: 'LOW' } } });
    expect(thinkingFor('gemini', 'models/gemini-4-neon', 'high')?.body).toEqual({ generationConfig: { thinkingConfig: { thinkingLevel: 'HIGH' } } });
    // gemini-3-pro-preview yalnız low/high destekler: medium bir aşağı iner.
    expect(thinkingFor('gemini', 'gemini-3-pro-preview', 'medium')?.body).toEqual({ generationConfig: { thinkingConfig: { thinkingLevel: 'LOW' } } });
    expect(thinkingFor('gemini', 'gemini-2.5-flash-lite', 'low')).toBeNull();
    expect(thinkingFor('claude', 'claude-opus-5-5', undefined)).toBeNull();
  });

  it('ek düzeyler yalnız sağlayıcının belgelediği modellerde vardır; kapatma doğru alanla gider', () => {
    const cases: [Parameters<typeof thinkingLevels>[0], string, string][] = [
      ['claude', 'claude-opus-5', 'off low medium high xhigh max'], ['claude', 'claude-opus-5-6', 'low medium high xhigh max'],
      ['claude', 'claude-haiku-5-5', 'off low medium high xhigh max'], ['claude', 'claude-sonnet-5-5', 'off low medium high xhigh max'],
      ['claude', 'claude-opus-4-6', 'low medium high max'], ['claude', 'claude-opus-4-5', 'low medium high'],
      ['openai', 'gpt-5', 'low medium high'], ['openai', 'gpt-5.1', 'off low medium high'], ['openai', 'gpt-5.4-2026-03-05', 'off low medium high xhigh'],
      ['openai', 'gpt-6-luna', 'off low medium high xhigh max'], ['openai', 'gpt-6.1-sol', 'low medium high xhigh max'], ['openai', 'gpt-6.2-sol', 'low medium high'],
      ['xai', 'grok-4.5', 'low medium high'], ['xai', 'grok-4.7', 'low medium high xhigh'],
    ];
    for (const [provider, model, levels] of cases) expect([model, thinkingLevels(provider, model).join(' ')]).toEqual([model, levels]);
    expect(thinkingFor('claude', 'claude-haiku-5-5', 'off')?.body).toEqual({ thinking: { type: 'disabled' } });
    expect(thinkingFor('claude', 'claude-sonnet-5-5', 'off')?.body).toEqual({ thinking: { type: 'between_tools' } });
    expect(thinkingFor('openai', 'gpt-5.5', 'off')?.body).toEqual({ reasoning: { effort: 'none' } });
    expect(thinkingFor('xai', 'grok-4.3', 'off')?.body).toEqual({ reasoning_effort: 'none' });
    // Kapatılamayan modelde en düşük düzey, max olmayanda bir aşağısı gider.
    expect(thinkingFor('claude', 'claude-opus-5-6', 'off')?.body).toEqual({ output_config: { effort: 'low' } });
    expect(thinkingFor('xai', 'grok-4.7', 'max')).toMatchObject({ body: { reasoning_effort: 'xhigh' }, maxOutputTokens: 32000 });
  });

  it('en derin iki düzey yalnız kendi anahtarda seçilir', () => {
    const levels = thinkingLevels('claude', 'claude-haiku-5-5');
    expect(effortChoices(levels, false)).toEqual(['off', 'low', 'medium', 'high']);
    expect(effortChoices(levels, true)).toEqual(['off', 'low', 'medium', 'high', 'xhigh', 'max']);
    expect(effortChoices([], true)).toEqual(['low', 'medium', 'high']);
  });

  it('satır bilgisinden yalnız tanınan alanlar okunur; görevin kendi sırası yoksa genel sıranın satırı geçerlidir', () => {
    const modelRows = cleanModelRows({ GENERAL: { a: { name: ' Günlük ', effort: 'low', x: 1 }, b: { effort: 'uydurma' } }, INVOICE_READ: { a: { effort: 'high' } }, BASKA: { a: { effort: 'low' } } });
    expect(modelRows).toEqual({ GENERAL: { a: { name: 'Günlük', effort: 'low' } }, INVOICE_READ: { a: { effort: 'high' } } });
    expect(rowFor({ taskModelOrder: {}, modelRows }, 'INVOICE_READ', 'a').effort).toBe('low');
    expect(rowFor({ taskModelOrder: { INVOICE_READ: ['a'] }, modelRows }, 'INVOICE_READ', 'a').effort).toBe('high');
    expect(rowFor({ taskModelOrder: {}, modelRows }, 'ASSISTANT', 'b')).toEqual({});
    for (const bad of [null, [], 'x', { GENERAL: [1] }]) expect(cleanModelRows(bad)).toEqual({});
  });

  it('istek gövdesine yazılır, çıktı sınırı düşünme payı kadar büyür', async () => {
    const c = fake({ status: 200, json: { content: [{ type: 'text', text: 'A' }], usage: {} } });
    await new OwnKeyClient('claude', KEYS.claude, 'claude-opus-5-5', c.transport).complete({ ...input, effort: 'low' });
    expect(c.calls[0]!.body).toMatchObject({ output_config: { effort: 'low' }, max_tokens: 2048 });

    const o = fake({ status: 200, json: { output: [{ type: 'message', content: [{ type: 'output_text', text: 'A' }] }], usage: {} } });
    await new OwnKeyClient('openai', KEYS.openai, 'gpt-5', o.transport).complete({ ...input, effort: 'high' });
    expect(o.calls[0]!.body).toMatchObject({ reasoning: { effort: 'high' }, max_output_tokens: 16000 });

    const x = fake({ status: 200, json: { choices: [{ message: { content: 'A' } }], usage: {} } });
    await new OwnKeyClient('xai', KEYS.xai, 'grok-4.6', x.transport).complete({ ...input, effort: 'medium' });
    expect(x.calls[0]!.body).toMatchObject({ reasoning_effort: 'medium' });

    const g = fake({ status: 200, json: { candidates: [{ content: { parts: [{ text: 'A' }] } }], usageMetadata: {} } });
    await new OwnKeyClient('gemini', KEYS.gemini, 'gemini-3.1-pro-preview', g.transport).complete({ ...input, effort: 'medium' });
    expect((g.calls[0]!.body as any).generationConfig).toEqual({ maxOutputTokens: 8192, thinkingConfig: { thinkingLevel: 'MEDIUM' } });
  });

  it('desteklemeyen modelde eski gövde: yalnız yanıt uzunluğu', async () => {
    const o = fake({ status: 200, json: { output: [{ type: 'message', content: [{ type: 'output_text', text: 'A' }] }], usage: {} } });
    await new OwnKeyClient('openai', KEYS.openai, 'gpt-4.1', o.transport).complete({ ...input, effort: 'high' });
    expect(o.calls[0]!.body).not.toHaveProperty('reasoning');
    expect((o.calls[0]!.body as any).max_output_tokens).toBe(600);

    const g = fake({ status: 200, json: { candidates: [{ content: { parts: [{ text: 'A' }] } }], usageMetadata: {} } });
    await new OwnKeyClient('gemini', KEYS.gemini, 'gemini-3.5-flash', g.transport).complete({ ...input, effort: 'high' });
    expect((g.calls[0]!.body as any).generationConfig).toEqual({ maxOutputTokens: 600 });
  });
});

describe('kendi anahtarda görev başına model', () => {
  it('kayıttan yalnız bilinen görev ve geçerli model adı okunur', () => {
    expect(taskModelsOf({ INVOICE_READ: 'gpt-5-mini', BAD: 'x', ASSISTANT: 'kötü ad!' })).toEqual({ INVOICE_READ: 'gpt-5-mini' });
    expect(taskModelsOf(null)).toEqual({});
    expect(modelsOfRow('gpt-5', { INVOICE_READ: 'gpt-5-mini', SHIFT_EXPLAIN: 'gpt-5' })).toEqual(['gpt-5', 'gpt-5-mini']);
  });
});
