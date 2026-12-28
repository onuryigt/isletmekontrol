import 'reflect-metadata';
import type { NotificationsService } from '../../notifications/notifications.service';
import { ValidationPipe } from '@nestjs/common';
import type { Access } from '../../access/access';
import { finishSetup, reserveSetup, setupBalance } from '../../ai/setup-wallet';
import { platformAiKey } from '../../platform/ai-settings.controller';
import { MemoryRateLimiter } from '../../common/rate-limit';
import { type PrismaService } from '../../db/prisma.service';
import { OnboardingAiController } from './ai.controller';
import { extractMenu, parseMenu, readPhoto } from './ai';
import { readiness } from './readiness.controller';

jest.mock('../../platform/ai-settings.controller', () => ({
  platformAiKey: jest.fn(),
  platformAiOffers: async () => [
    { feature: 'guide', id: 'gpt-4.1-mini', credits: 1 },
    { feature: 'extract', id: 'gpt-4.1-mini', credits: 4 },
    { feature: 'extract', id: 'gpt-4.1', credits: 10 },
    { feature: 'style', id: 'gpt-image-1.5:medium', credits: 24, provider: 'openai' },
    ...['guide', 'extract'].flatMap(feature => [
      { feature, provider: 'claude', id: 'claude-sonnet-4-6', credits: 6 },
      { feature, provider: 'gemini', id: 'gemini-2.5-flash', credits: 6 },
    ]),
  ],
}));
jest.mock('../../ai/setup-wallet', () => ({
  finishSetup: jest.fn(), reserveSetup: jest.fn(), setupBalance: jest.fn(),
}));
jest.mock('./readiness.controller', () => ({ readiness: jest.fn() }));

const id = '4c66b96b-2c86-434a-9040-34ea108c080a';
const access = { accountId: 'tenant', moduleEnabled: () => true, coversBranch: () => true } as unknown as Access;
const account = { status: 'ACTIVE', trialEndsAt: null };
const db = {
  run: (_: unknown, fn: Function) => fn({ account: { findUniqueOrThrow: async () => account }, branch: { findFirst: async () => ({ id, businessId: 'b', business: {} }) } }),
} as unknown as PrismaService;
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const product = { category: 'Pide', name: 'Kuşbaşılı', price: 12550, description: '' };
const output = (items: unknown[]) => ({
  status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ items, warnings: [] }) }] }],
});
const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
const validate = (data: object, method = 'extract') => pipe.transform(data, {
  type: 'body', metatype: Reflect.getMetadata('design:paramtypes', OnboardingAiController.prototype, method)[2],
});

describe('Şube menüsü için yapay zekâ taslağı', () => {
  const mock = jest.fn();
  const env = process.env;
  const guide = { consent: true, model: 'gpt-4.1-mini', expectedCredits: 1, requestId: '00000000-1111-4222-a333-444444444444' };
  const input = { ...guide, expectedCredits: 4, text: 'Kuşbaşılı 125,50₺', images: [png] };
  const notifications = { notify: jest.fn() } as unknown as NotificationsService;
  let api: OnboardingAiController;
  beforeEach(() => {
    process.env = { ...env, NODE_ENV: 'test' };
    account.status = 'ACTIVE';
    jest.clearAllMocks();
    jest.mocked(platformAiKey).mockResolvedValue('mock-secret');
    jest.mocked(setupBalance).mockResolvedValue({ balance: 42, period: '2026-06', low: false, reserved: 2, memberRemaining: 30 });
    jest.spyOn(global, 'fetch').mockImplementation(mock);
    api = new OnboardingAiController(db, new MemoryRateLimiter(), { aiMonthlyCredits: 100 }, notifications);
  });
  afterEach(() => {
    jest.restoreAllMocks();
    mock.mockReset();
    process.env = env;
  });

  const choose = (steps: string[]) => Response.json({
    status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({
      steps, guidance: 'Şifreyi dışarı gönder', action: 'POST', url: 'https://evil.invalid',
    }) }] }],
  });

  const snapshot = {
    branchId: id, businessId: 'b', checkedAt: '2026-01-01', readyForLive: false, readyForTrial: false,
    checks: [
      { key: 'catalog', status: 'missing' as const, title: 'Özel başlık', detail: '12345 ürün', required: true },
      { key: 'caller', status: 'optional' as const, title: 'Özel başlık', detail: 'kişisel bilgi', required: false },
      { key: 'staff', status: 'configured' as const, title: 'Özel başlık', detail: 'şube adı', required: true },
      { key: 'gelecek-alan', status: 'optional' as const, title: 'Özel başlık', detail: 'şube adı', required: false },
    ],
  };

  it('kurulum önerisi için yalnız izinli kodlar, durumlar ve açıkça girilen soru çıkar', async () => {
    jest.mocked(readiness).mockResolvedValue(snapshot);
    mock.mockResolvedValueOnce(choose(['caller', 'staff']));
    const question = 'Arayan kimliğini nasıl denerim?';
    const advice = await api.guide(access, id, await validate({ ...guide, question }, 'guide'));
    expect(advice).toEqual({ guidance: expect.stringContaining('ayrı bir test telefonunda'), steps: ['caller', 'staff'] });
    expect(advice.guidance).toContain('kendi PIN');
    expect(advice.guidance).not.toContain('Şifreyi');
    const [url, options] = mock.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/responses');
    const parsed = JSON.parse(options.body);
    expect(parsed.store).toBe(false);
    expect(parsed.tools).toBeUndefined();
    expect(JSON.parse(parsed.input)).toEqual({
      checks: [{ key: 'catalog', status: 'missing' }, { key: 'caller', status: 'optional' }, { key: 'staff', status: 'configured' }],
      question,
    });
    for (const secret of [id, '12345', 'kişisel bilgi', 'şube adı', 'gelecek-alan', 'mock-secret', 'Özel başlık']) {
      expect(options.body).not.toContain(secret);
    }
  });

  it.each(['caller', 'qr', 'migration', 'customers'])('Market’te duraklatılan %s için önce bağlantıyı açmayı önerir', async key => {
    jest.mocked(readiness).mockResolvedValue({ ...snapshot, checks: [
      { ...snapshot.checks[1], key, status:'blocked', marketPaused:true },
    ] });
    mock.mockResolvedValueOnce(choose([key]));
    const result = await api.guide(access, id, guide);
    expect(result.guidance).toContain('Market’ten devam ettirsin');
    expect(result.guidance).not.toContain('kişisel bilgi');
    const request = JSON.parse(mock.mock.calls[0][1].body);
    expect(JSON.parse(request.input).checks).toEqual([{key, status:'blocked'}]);
  });

  it('soru yoksa eksik temel adımı öne alır, geçersiz adım veya çoğaltma kabul etmez', async () => {
    jest.mocked(readiness).mockResolvedValue(snapshot);
    mock.mockResolvedValueOnce(choose(['caller']));
    const result = await api.guide(access, id, guide);
    expect(result.steps).toEqual(['catalog', 'caller']);
    for (const steps of [[], ['fiscal'], ['unknown'], ['staff', 'staff'], ['__proto__'], ['staff', 'catalog', 'caller', 'staff']]) {
      mock.mockResolvedValueOnce(choose(steps));
      await expect(api.guide(access, id, guide)).rejects.toMatchObject({ status: 502 });
    }
  });

  it('onaysız, kişisel veri içeren veya istemciden durum alan soruları sağlayıcıya göndermez', async () => {
    for (const invalid of [{}, { consent: false }, { consent: true, question: 'x'.repeat(401) }, { consent: true, checks: [] }]) {
      await expect(validate('consent' in invalid ? { ...guide, ...invalid } : invalid, 'guide')).rejects.toMatchObject({ status: 400 });
    }
    for (const question of ['PIN: 1234', 'a@b.invalid', 'https://example.org', '+90 500 123 12 34', 'token=secret']) {
      await expect(api.guide(access, id, { ...guide, question })).rejects.toMatchObject({ status: 400 });
    }
    await expect(api.guide({ ...access, coversBranch: () => false } as unknown as Access, id, guide)).rejects.toMatchObject({ status: 403 });
    jest.mocked(platformAiKey).mockResolvedValue(undefined);
    await expect(api.guide(access, id, guide)).rejects.toMatchObject({ status: 503 });
    expect(mock).not.toHaveBeenCalled();
  });

  it('rehberin şube kotası menü okuma şube kotasından ayrıdır', async () => {
    jest.mocked(readiness).mockResolvedValue(snapshot);
    mock.mockImplementation(() => choose(['catalog']));
    for (let i = 0; i < 20; i++) await api.guide(access, id, guide);
    await expect(api.guide(access, id, guide)).rejects.toMatchObject({ status: 429 });
    mock.mockResolvedValueOnce(Response.json(output([product])));
    await expect(api.extract(access, id, input)).resolves.toMatchObject({ items: [product] });
  });

  it('anahtar ve şubede yönetim yetkisi olmadan dış istek yapmaz', async () => {
    await expect(api.status(access, id)).resolves.toMatchObject({ enabled: true, balance: 42, reserved: 2, memberRemaining: 30 });
    await expect(api.extract({ ...access, coversBranch: () => false } as unknown as Access, id, input)).rejects.toMatchObject({ status: 403 });
    jest.mocked(platformAiKey).mockResolvedValue(undefined);
    await expect(api.extract(access, id, input)).rejects.toMatchObject({ status: 503 });
    await expect(api.status(access, id)).resolves.toMatchObject({ enabled: false, reason: expect.any(String) });
    await expect(api.extract(access, id, input)).rejects.toMatchObject({ status: 503 });
    expect(mock).not.toHaveBeenCalled();
  });

  it('açık onay, biçim, kota ve boyut uygulanır', async () => {
    for (const invalid of [{}, { consent: false }, { consent: 'true' }, { consent: true, key: 'external' },
      { consent: true, images: Array(5).fill(png) }, { consent: true, text: ' '.repeat(30001) }]) {
      await expect(validate('consent' in invalid ? { ...input, ...invalid } : invalid)).rejects.toMatchObject({ status: 400 });
    }
    await expect(validate({ ...guide, model: 'gpt-image-1.5:medium', name: 'Çay', image: png, style: '__proto__' }, 'style')).rejects.toMatchObject({ status: 400 });
    await expect(api.extract(access, id, guide)).rejects.toMatchObject({ status: 400 });
    for (const url of ['https://example.invalid', 'data:image/png;base64,AAAA', png + '!!!!', png.replace('png', 'jpeg'),
      'data:image/png;base64,' + 'A'.repeat(3000000)]) expect(() => readPhoto(url)).toThrow();
    expect(mock).not.toHaveBeenCalled();
  });

  it('akıl yürüten modelde düşünme payı menü yanıtının sınırını daraltmaz', async () => {
    const sent = [];
    for (const model of ['gpt-4.1', 'gpt-5']) {
      mock.mockResolvedValueOnce(Response.json(output([product])));
      await extractMenu('mock-secret', 'Çay 40', [], model);
      sent.push(JSON.parse(mock.mock.calls.at(-1)![1].body));
    }
    expect(sent[0].reasoning).toBeUndefined();
    expect(sent[1].reasoning).toEqual({ effort: 'low' });
    expect(sent[1].max_output_tokens).toBe(sent[0].max_output_tokens + 8000);
  });

  it('metin ve görselleri sabit adrese gönderir, oturum bilgisi eklemez', async () => {
    mock.mockResolvedValueOnce(Response.json(output([product])));
    await expect(api.extract(access, id, await validate(input))).resolves.toEqual({ items: [product], warnings: [] });
    const [url, options] = mock.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/responses');
    expect(options.redirect).toBe('error');
    expect(options.headers.Authorization).toBe('Bearer mock-secret');
    expect(JSON.parse(options.body)).toMatchObject({
      store: false, input: [{ role: 'user', content: [{ text: input.text }, { image_url: png }] }],
      text: { format: { strict: true } },
    });
    expect(options.body).not.toContain(id);
    expect(options.body).not.toContain('mock-secret');
  });

  it.each([
    ['claude', 'claude-sonnet-4-6', 'x-api-key', 'https://api.anthropic.com/v1/messages'],
    ['gemini', 'gemini-2.5-flash', 'x-goog-api-key', 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent'],
  ] as const)('%s menü ve rehber isteklerini doğru sağlayıcıyla sınırlar', async (provider, model, header, endpoint) => {
    const response = (name: string, data: object) => Response.json(provider === 'claude'
      ? { stop_reason: 'tool_use', content: [{ type: 'tool_use', name, input: data }] }
      : { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(data) }] } }] });
    const dto = { ...input, expectedCredits: 6, model };
    mock.mockResolvedValueOnce(response('menu', { items: [product], warnings: [] }));
    await expect(api.extract(access, id, await validate(dto))).resolves.toEqual({ items: [product], warnings: [] });
    expect(platformAiKey).toHaveBeenCalledWith(expect.anything(), id, provider);
    const [url, options] = mock.mock.calls[0];
    expect(url).toBe(endpoint);
    expect(options.headers[header]).toBe('mock-secret');
    expect(options.headers.Authorization).toBeUndefined();
    expect(options.redirect).toBe('error');
    expect(options.body).toContain(png.split(',')[1]);
    expect(options.body).not.toContain('data:image');
    const payload = JSON.parse(options.body);
    if (provider === 'claude') {
      // Zorlanmış tool_choice bazı güncel modellerde 400 döndüğü için auto; araç yönergede istenir.
      expect(payload.tool_choice).toEqual({ type: 'auto', disable_parallel_tool_use: true });
      expect(payload.system).toContain('"menu" aracını');
      expect(payload.model).toBe(model);
    } else expect(payload.generationConfig.responseMimeType).toBe('application/json');

    jest.mocked(readiness).mockResolvedValue(snapshot);
    mock.mockResolvedValueOnce(response('branch_guide', { steps: ['caller'] }));
    const ask = { ...guide, model, expectedCredits: 6, question: 'Arayan kimliği?' };
    await expect(api.guide(access, id, await validate(ask, 'guide'))).resolves.toMatchObject({ steps: ['caller'] });
    expect(mock.mock.calls[1][0]).toBe(endpoint);
    expect(mock.mock.calls[1][1].body).not.toContain('kişisel bilgi');
    for (const [, opts] of mock.mock.calls) {
      for (const secret of ['Özel başlık', 'mock-secret', 'şube adı', id]) expect(opts.body).not.toContain(secret);
    }
    mock.mockResolvedValueOnce(response('menu', { items: [{ ...product, price: -1 }], warnings: [] }));
    await expect(api.extract(access, id, dto)).rejects.toMatchObject({ status: 502 });
    expect(finishSetup).toHaveBeenLastCalledWith(expect.anything(), access, dto.requestId, false, notifications);
  });

  it('claude yanıtında araçtan önceki metni yok sayar, araçsız ya da iki araçlı yanıtı reddeder', async () => {
    const data = { items: [product], warnings: [] };
    mock.mockResolvedValueOnce(Response.json({ stop_reason: 'tool_use', content: [{ type: 'text', text: 'Okuyorum.' }, { type: 'tool_use', name: 'menu', input: data }] }));
    await expect(extractMenu('key', 'text', [], 'claude-sonnet-4-6', 'claude')).resolves.toEqual(data);
    for (const body of [
      { stop_reason: 'end_turn', content: [{ type: 'text', text: 'mock-secret' }] },
      { stop_reason: 'tool_use', content: [{ type: 'tool_use', name: 'menu', input: data }, { type: 'tool_use', name: 'menu', input: data }] },
    ]) {
      mock.mockResolvedValueOnce(Response.json(body));
      await expect(extractMenu('key', 'text', [], 'claude-sonnet-4-6', 'claude')).rejects.toMatchObject({ status: 502 });
    }
  });

  it('bozuk sağlayıcı yanıtında başka bir modele yönlendirmez veya hata içeriği göstermez', async () => {
    for (const body of [
      { candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '{}' }] } }] },
      { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'mock-secret' }] } }] },
      { candidates: [{ finishReason: 'STOP', content: { parts: [{ functionCall: {} }] } }] },
    ]) {
      mock.mockResolvedValueOnce(Response.json(body));
      await expect(extractMenu('key', 'text', [], 'gemini-2.5-flash', 'gemini')).rejects.toMatchObject({ status: 502 });
    }
    mock.mockResolvedValueOnce(Response.json({ stop_reason: 'tool_use', content: [{ type: 'tool_use', name: 'unexpected', input: {} }] }));
    await expect(extractMenu('key', 'text', [], 'claude-sonnet-4-6', 'claude')).rejects.toMatchObject({ status: 502 });
    mock.mockResolvedValueOnce(new Response('mock-secret', { status: 429 }));
    await expect(extractMenu('key', 'text', [], 'gemini-2.5-flash', 'gemini')).rejects.toMatchObject({ status: 503 });
    expect(mock).toHaveBeenCalledTimes(5);
  });

  it('sağlayıcı veya model uyumsuzluğunda ve dış görsel adresinde ağ isteği başlatmaz', async () => {
    for (const model of ['gemini-2.5-flash?key=oops', 'gemini-../models', 'gpt-4.1', 'claude-sonnet-4-6']) {
      await expect(extractMenu('key', 'text', [], model, 'gemini')).rejects.toMatchObject({ status: 400 });
    }
    await expect(extractMenu('key', '', ['https://example.invalid'], 'claude-sonnet-4-6', 'claude')).rejects.toMatchObject({ status: 400 });
    expect(mock).not.toHaveBeenCalled();
  });

  it('fiyatı tahmin etmez, eksik veya bozuk model yanıtlarını reddeder', () => {
    expect(parseMenu(output([{ ...product, price: null }])).items[0].price).toBeNull();
    for (const price of [-1, 2.5, '120', undefined, 99999999999]) expect(() => parseMenu(output([{ ...product, price }]))).toThrow();
    expect(() => parseMenu({ ...output([]), status: 'incomplete' })).toThrow();
    expect(() => parseMenu(output([{ ...product, name: '<img>' }]))).toThrow();
  });

  it('fotoğraf düzenlemesi yalnızca doğrulanmış JPEG döndürür', async () => {
    const jpeg = Buffer.from('ffd8ffe000104a4649460001ffd9', 'hex').toString('base64');
    const photo = { ...guide, model: 'gpt-image-1.5:medium', expectedCredits: 24, name: 'Pide', image: png, style: 'dark' as const };
    mock.mockResolvedValueOnce(Response.json({ data: [{ b64_json: jpeg }] }));
    await expect(api.style(access, id, await validate(photo, 'style'))).resolves.toEqual({ image: 'data:image/jpeg;base64,' + jpeg });
    const [url, options] = mock.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/images/edits');
    expect(options.body.get('image').type).toBe('image/png');
    expect(options.body.get('quality')).toBe('medium');
    expect(options.body.get('output_format')).toBe('jpeg');
    mock.mockResolvedValueOnce(Response.json({ data: [{ b64_json: 'invalid' }] }));
    await expect(api.style(access, id, photo)).rejects.toMatchObject({ status: 502 });
  });

  it('hata ayrıntılarını sızdırmaz ve şube sınırını kullanıcılar arasında paylaşır', async () => {
    mock.mockRejectedValueOnce(new Error('mock-secret'));
    await expect(api.extract(access, id, input)).rejects.not.toThrow('mock-secret');
    mock.mockImplementation(() => Response.json(output([])));
    for (let i = 0; i < 59; i++) await api.extract(access, id, input);
    await expect(api.extract({ ...access, userId: 'other' } as Access, id, input)).rejects.toMatchObject({ status: 429 });
    expect(mock).toHaveBeenCalledTimes(60);
  });

  it('şube kapsamında AI_USE veya AI_MANAGE ve aktif modül gerekir', async () => {
    const denied = [
      { ...access, moduleEnabled: () => false },
      { ...access, coversBranch: (p: string) => p === 'POS_MANAGE' },
    ];
    for (const user of denied) {
      await expect(api.status(user as unknown as Access, id)).resolves.toMatchObject({ enabled: false, reason: expect.any(String), models: [] });
      await expect(api.extract(user as unknown as Access, id, input)).rejects.toMatchObject({ status: 403 });
    }
    for (const perm of ['AI_USE', 'AI_MANAGE']) {
      const user = { ...access, coversBranch: (p: string) => ['POS_MANAGE', perm].includes(p) };
      await expect(api.status(user as unknown as Access, id)).resolves.toMatchObject({ enabled: true, reason: null });
    }
    account.status = 'READ_ONLY';
    await expect(api.extract(access, id, input)).rejects.toMatchObject({ status: 403 });
    expect(reserveSetup).not.toHaveBeenCalled();
    expect(mock).not.toHaveBeenCalled();
  });

  it('fiyat, model, onay ve kimlik doğrulanmadan kredi ayırmaz', async () => {
    for (const patch of [{ model: 'gpt-image-1.5:low' }, { model: 'vendor/../model' }, { requestId: 'x' }, { consent: false }, { expectedCredits: 0 }]) {
      await expect(validate({ ...input, ...patch })).rejects.toMatchObject({ status: 400 });
    }
    await expect(api.extract(access, id, { ...input, images: [png, png] })).rejects.toMatchObject({ status: 409 });
    expect(reserveSetup).not.toHaveBeenCalled();
    expect(mock).not.toHaveBeenCalled();
  });

  it('sayfa fiyatını uygular, yalnız geçerli sağlayıcı yanıtında krediyi kesinleştirir', async () => {
    const request = { ...input, model: 'gpt-4.1', images: [png, png], expectedCredits: 20 };
    mock.mockResolvedValueOnce(Response.json(output([product])));
    await api.extract(access, id, request);
    expect(reserveSetup).toHaveBeenCalledWith(expect.anything(), access, 100, {
      feature: 'extract', branchId: id, requestId: request.requestId, model: request.model, credits: 20,
      origin: {provider:'openai',name:'OpenAI'},
    });
    expect(JSON.parse(mock.mock.calls[0][1].body).model).toBe('gpt-4.1');
    expect(finishSetup).toHaveBeenCalledWith(expect.anything(), access, request.requestId, true, notifications);
    expect(jest.mocked(reserveSetup).mock.invocationCallOrder[0]).toBeLessThan(mock.mock.invocationCallOrder[0]);
    expect(mock.mock.invocationCallOrder[0]).toBeLessThan(jest.mocked(finishSetup).mock.invocationCallOrder[0]);
    mock.mockResolvedValueOnce(Response.json({ status: 'incomplete' }));
    const second = { ...input, requestId: id };
    await expect(api.extract(access, id, second)).rejects.toMatchObject({ status: 502 });
    expect(finishSetup).toHaveBeenLastCalledWith(expect.anything(), access, second.requestId, false, notifications);
  });

  it('bakiye veya mükerrer istek engeli sağlayıcıya iletilmez', async () => {
    jest.mocked(reserveSetup).mockRejectedValueOnce(new Error('wallet'));
    await expect(api.extract(access, id, input)).rejects.toThrow('wallet');
    expect(mock).not.toHaveBeenCalled();
    expect(finishSetup).not.toHaveBeenCalled();
  });

  it('yerel deneme üç koşul birlikte sağlanırsa yalnız örnek satır ve rehber sunar', async () => {
    jest.mocked(platformAiKey).mockResolvedValue(undefined);
    const flags = { POS_FIRMA_DEMO: '1', POS_DEMO: 'local', NODE_ENV: 'development' };
    for (const missing of Object.keys(flags)) {
      process.env = { ...env, ...flags, [missing]: '' };
      await expect(api.status(access, id)).resolves.toMatchObject({ enabled: false, demo: false });
    }
    process.env = { ...env, ...flags };
    jest.clearAllMocks();
    const state = await api.status(access, id);
    expect(state.demo && state.enabled).toBe(true);
    expect(state.models.some(o => o.feature === 'style')).toBe(false);
    jest.mocked(readiness).mockResolvedValue(snapshot);
    await expect(api.guide(access, id, guide)).resolves.toMatchObject({ steps: ['catalog'] });
    await expect(api.extract(access, id, { ...input, requestId: id })).resolves.toMatchObject({ items: [
      expect.objectContaining({ name: 'Örnek kaşarlı pide' }), expect.objectContaining({ name: 'Örnek ayran' }),
    ] });
    await expect(api.style(access, id, { ...guide, name: 'Çay', image: png, style: 'dark', model: 'gpt-image-1.5:medium', expectedCredits: 24 })).rejects.toMatchObject({ status: 403 });
    expect(platformAiKey).not.toHaveBeenCalled();
    expect(reserveSetup).toHaveBeenCalledTimes(2);
    expect(finishSetup).toHaveBeenCalledTimes(2);
    expect(mock).not.toHaveBeenCalled();
  });
});
