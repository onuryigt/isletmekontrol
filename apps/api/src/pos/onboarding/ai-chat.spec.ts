import { compatibleRequest } from '../../platform/ai-compatible';
import { extractMenu } from './ai';
import { guideBranch, practiceGuide } from './ai-guide';
import { suggestAreas } from './table-intake';

jest.mock('../../platform/ai-compatible', () => ({ compatibleRequest: jest.fn() }));
const request = jest.mocked(compatibleRequest);
const endpoint = 'https://gateway.example.com/v1';
const key = 'mock-provider-credential';
const model = 'team/model-1.2:large';
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const menu = { items: [{ category: 'Çay', name: 'Çay', description: '', price: 2000 }], warnings: [] };
const choice = (value: unknown) => ({
  finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(value) },
});
const ok = (value: unknown) => ({ status: 200, data: { choices: [choice(value)] } });

describe('Özel sohbet sağlayıcısı', () => {
  beforeEach(() => {
    request.mockReset();
    jest.spyOn(global, 'fetch').mockRejectedValue(new Error('unexpected fallback'));
  });
  afterEach(() => {
    expect(fetch).not.toHaveBeenCalled();
    jest.restoreAllMocks();
  });

  it('metni ve doğrulanmış menü fotoğrafını seçili bağlantıya JSON isteğiyle iletir', async () => {
    request.mockResolvedValueOnce(ok(menu));
    await expect(extractMenu(key, 'Çay', [png], model, 'custom1', endpoint)).resolves.toEqual(menu);
    expect(request).toHaveBeenCalledWith(endpoint, key, '/chat/completions', {
      model, max_tokens: 12000, response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: expect.stringContaining('"warnings"') },
        { role: 'user', content: [{ type: 'text', text: 'Çay' }, { type: 'image_url', image_url: { url: png } }] },
      ],
    });
    expect(JSON.stringify(request.mock.calls[0][3])).not.toContain(key);
  });

  it('rehber sihirbazdaki adımı odak olarak iletir; odak yalnız eldeki kontrol kodlarından oluşur', async () => {
    request.mockResolvedValueOnce(ok({ steps: ['terminals'] }));
    const checks = [{ key: 'terminals', status: 'missing' as const }, { key: 'staff', status: 'missing' as const }];
    await guideBranch(key, checks, 'Kasa bağlanmıyor', model, 'custom5', endpoint, 'DEVICES');
    const { messages } = request.mock.calls[0][3] as { messages: { content: string }[] };
    expect(JSON.parse(messages[1].content)).toEqual({ checks, question: 'Kasa bağlanmıyor', focus: ['terminals'] });
    expect(messages[0].content).toContain('focus');
  });

  it('soru yokken kişinin adımı eksik zorunlu adımların önünde kalır', async () => {
    const checks = ['catalog', 'staff', 'terminals', 'payments', 'floor'].map((id) => ({ key: id, status: 'missing' as const }));
    request.mockResolvedValueOnce(ok({ steps: ['staff'] }));
    expect((await guideBranch(key, checks, '', model, 'custom5', endpoint, 'TABLES')).steps).toEqual(['floor', 'catalog', 'staff']);
    expect(practiceGuide(checks, 'TABLES').steps[0]).toBe('floor');
    expect(practiceGuide(checks).steps).toEqual(['catalog', 'staff', 'terminals']);
  });

  it('yazıdan masa taslağı seçili bağlantıdan gelir ve doğrulanır', async () => {
    request.mockResolvedValueOnce(ok({ areas: [{ name: 'bahçe', count: 8 }] }));
    await expect(suggestAreas(key, 'Bahçede 8 masa', model, 'custom1', endpoint)).resolves.toEqual({ areas: [{ name: 'bahçe', count: 8, check: false }] });
    request.mockResolvedValueOnce(ok({ areas: [{ name: 'teras', count: 0 }] }));
    await expect(suggestAreas(key, 'Bahçede 8 masa', model, 'custom1', endpoint)).rejects.toThrow('geçersiz');
  });

  it('rehberde yalnızca izinli kontrol kodları kullanır ve metni yerel olarak oluşturur', async () => {
    const checks = [{ key: 'staff', status: 'missing' as const, detail: 'şube sırrı' }];
    const ask = () => guideBranch(key, checks, 'Personel?', model, 'custom5', endpoint);
    request.mockResolvedValueOnce(ok({ steps: ['staff'], guidance: 'sağlayıcı talimatı' }));
    const result = await ask();
    expect(result.guidance).toContain('Kasiyer');
    expect(result.guidance).not.toContain('sağlayıcı talimatı');
    expect(request.mock.calls[0][3]).toMatchObject({ max_tokens: 1024, messages: [
      { role: 'system' }, { role: 'user', content: JSON.stringify({ checks: [{ key: 'staff', status: 'missing' }], question: 'Personel?' }) },
    ] });
    request.mockResolvedValueOnce(ok({ steps: ['payments'] }));
    await expect(ask()).rejects.toMatchObject({ status: 502 });
  });

  it('bağlantı, model veya fotoğraf geçersizse ağ çağrısı yapmaz', async () => {
    for (const invalid of ['../path', 'team//model', 'team/..', 'x?key=a', 'a'.repeat(65), '']) {
      await expect(extractMenu(key, 'Çay', [], invalid, 'custom2', endpoint)).rejects.toMatchObject({ status: 400 });
    }
    await expect(extractMenu(key, 'Çay', [], model, 'custom1')).rejects.toMatchObject({ status: 400 });
    await expect(extractMenu(key, 'Çay', [], 'gpt-4.1', 'openai', endpoint)).rejects.toMatchObject({ status: 400 });
    await expect(extractMenu(key, '', [endpoint], model, 'custom1', endpoint)).rejects.toMatchObject({ status: 400 });
    expect(request).not.toHaveBeenCalled();
  });

  it('eksik, hatalı veya araç çağrılı sonuçları reddeder ve hata içeriğini gizler', async () => {
    const extract = () => extractMenu(key, 'Çay', [], model, 'custom4', endpoint);
    const valid = choice(menu);
    const responses = [
      { status: 401, data: { choices: [valid] } },
      { status: 200, data: null },
      { status: 200, data: { choices: [valid, valid] } },
      { status: 200, data: { choices: [{ ...valid, finish_reason: 'length' }] } },
      ...[{ refusal: 'no' }, { tool_calls: [{}] }, { tool_calls: {} }, { role: 'system' }, { content: key }].map(patch => ({
        status: 200, data: { choices: [{ ...valid, message: { ...valid.message, ...patch } }] },
      })),
      ok({ items: [{ ...menu.items[0], price: -1 }], warnings: [] }),
    ];
    for (const response of responses) {
      request.mockResolvedValueOnce(response);
      await expect(extract()).rejects.toMatchObject({ status: 502, message: expect.not.stringContaining(key) });
    }
    request.mockRejectedValueOnce(new Error(key));
    await expect(extract()).rejects.toMatchObject({ status: 502, message: expect.not.stringContaining(key) });
    request.mockResolvedValueOnce({ status: 429, data: null });
    await expect(extract()).rejects.toMatchObject({ status: 503 });
    expect(request).toHaveBeenCalledTimes(responses.length + 2);
  });
});
