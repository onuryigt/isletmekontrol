import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import type { Access } from '../../access/access';
import { MemoryRateLimiter } from '../../common/rate-limit';
import { type PrismaService } from '../../db/prisma.service';
import { OnboardingAiController } from './ai.controller';
import { parseMenu, readPhoto } from './ai';
import { readiness } from './readiness.controller';

jest.mock('../../platform/ai-settings.controller', () => ({
  platformAiKey: async (_db: unknown, branch: string) => jest.requireActual('./ai').keyForBranch(branch),
}), { virtual: true });
jest.mock('./readiness.controller', () => ({ readiness: jest.fn() }));

const id = '4c66b96b-2c86-434a-9040-34ea108c080a';
const access = { accountId: 'tenant', coversBranch: () => true } as unknown as Access;
const db = {
  run: (_: unknown, fn: Function) => fn({ branch: { findFirst: async () => ({ id, businessId: 'b', business: {} }) } }),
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
  const input = { consent: true, text: 'Kuşbaşılı 125,50₺', images: [png] };
  let api: OnboardingAiController;
  beforeEach(() => {
    process.env = { ...env, POS_ONBOARDING_OPENAI_KEY: 'mock-secret', POS_ONBOARDING_AI_BRANCHES: id };
    jest.spyOn(global, 'fetch').mockImplementation(mock);
    api = new OnboardingAiController(db, new MemoryRateLimiter());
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
    const advice = await api.guide(access, id, await validate({ consent: true, question }, 'guide'));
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

  it('soru yoksa eksik temel adımı öne alır, geçersiz adım veya çoğaltma kabul etmez', async () => {
    jest.mocked(readiness).mockResolvedValue(snapshot);
    mock.mockResolvedValueOnce(choose(['caller']));
    const result = await api.guide(access, id, { consent: true });
    expect(result.steps).toEqual(['catalog', 'caller']);
    for (const steps of [[], ['fiscal'], ['unknown'], ['staff', 'staff'], ['__proto__'], ['staff', 'catalog', 'caller', 'staff']]) {
      mock.mockResolvedValueOnce(choose(steps));
      await expect(api.guide(access, id, { consent: true })).rejects.toMatchObject({ status: 502 });
    }
  });

  it('onaysız, kişisel veri içeren veya istemciden durum alan soruları sağlayıcıya göndermez', async () => {
    for (const invalid of [{}, { consent: false }, { consent: true, question: 'x'.repeat(401) }, { consent: true, checks: [] }]) {
      await expect(validate(invalid, 'guide')).rejects.toMatchObject({ status: 400 });
    }
    for (const question of ['PIN: 1234', 'a@b.invalid', 'https://example.org', '+90 500 123 12 34', 'token=secret']) {
      await expect(api.guide(access, id, { consent: true, question })).rejects.toMatchObject({ status: 400 });
    }
    await expect(api.guide({ ...access, coversBranch: () => false } as unknown as Access, id, { consent: true })).rejects.toMatchObject({ status: 403 });
    process.env.POS_ONBOARDING_AI_BRANCHES = 'other-branch';
    await expect(api.guide(access, id, { consent: true })).rejects.toMatchObject({ status: 503 });
    expect(mock).not.toHaveBeenCalled();
  });

  it('rehberin şube kotası menü okuma şube kotasından ayrıdır', async () => {
    jest.mocked(readiness).mockResolvedValue(snapshot);
    mock.mockImplementation(() => choose(['catalog']));
    for (let i = 0; i < 20; i++) await api.guide(access, id, { consent: true });
    await expect(api.guide(access, id, { consent: true })).rejects.toMatchObject({ status: 429 });
    mock.mockResolvedValueOnce(Response.json(output([product])));
    await expect(api.extract(access, id, input)).resolves.toMatchObject({ items: [product] });
  });

  it('anahtar, izinli şube ve yönetim yetkisi olmadan dış istek yapmaz', async () => {
    await expect(api.status(access, id)).resolves.toEqual({ enabled: true });
    await expect(api.extract({ ...access, coversBranch: () => false } as unknown as Access, id, input)).rejects.toMatchObject({ status: 403 });
    process.env.POS_ONBOARDING_AI_BRANCHES = 'other-branch';
    await expect(api.extract(access, id, input)).rejects.toMatchObject({ status: 503 });
    process.env.POS_ONBOARDING_AI_BRANCHES = id;
    delete process.env.POS_ONBOARDING_OPENAI_KEY;
    await expect(api.status(access, id)).resolves.toEqual({ enabled: false });
    await expect(api.extract(access, id, input)).rejects.toMatchObject({ status: 503 });
    expect(mock).not.toHaveBeenCalled();
  });

  it('açık onay, biçim, kota ve boyut uygulanır', async () => {
    for (const invalid of [{}, { consent: false }, { consent: 'true' }, { consent: true, key: 'external' },
      { consent: true, images: Array(5).fill(png) }, { consent: true, text: ' '.repeat(30001) }]) {
      await expect(validate(invalid)).rejects.toMatchObject({ status: 400 });
    }
    await expect(validate({ consent: true, name: 'Çay', image: png, style: '__proto__' }, 'style')).rejects.toMatchObject({ status: 400 });
    await expect(api.extract(access, id, { consent: true })).rejects.toMatchObject({ status: 400 });
    for (const url of ['https://example.invalid', 'data:image/png;base64,AAAA', png + '!!!!', png.replace('png', 'jpeg'),
      'data:image/png;base64,' + 'A'.repeat(3000000)]) expect(() => readPhoto(url)).toThrow();
    expect(mock).not.toHaveBeenCalled();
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

  it('fiyatı tahmin etmez, eksik veya bozuk model yanıtlarını reddeder', () => {
    expect(parseMenu(output([{ ...product, price: null }])).items[0].price).toBeNull();
    for (const price of [-1, 2.5, '120', undefined, 99999999999]) expect(() => parseMenu(output([{ ...product, price }]))).toThrow();
    expect(() => parseMenu({ ...output([]), status: 'incomplete' })).toThrow();
    expect(() => parseMenu(output([{ ...product, name: '<img>' }]))).toThrow();
  });

  it('fotoğraf düzenlemesi yalnızca doğrulanmış JPEG döndürür', async () => {
    const jpeg = Buffer.from('ffd8ffe000104a4649460001ffd9', 'hex').toString('base64');
    const photo = { consent: true, name: 'Pide', image: png, style: 'dark' as const };
    mock.mockResolvedValueOnce(Response.json({ data: [{ b64_json: jpeg }] }));
    await expect(api.style(access, id, await validate(photo, 'style'))).resolves.toEqual({ image: 'data:image/jpeg;base64,' + jpeg });
    const [url, options] = mock.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/images/edits');
    expect(options.body.get('image').type).toBe('image/png');
    expect(options.body.get('output_format')).toBe('jpeg');
    mock.mockResolvedValueOnce(Response.json({ data: [{ b64_json: 'invalid' }] }));
    await expect(api.style(access, id, photo)).rejects.toMatchObject({ status: 502 });
  });

  it('hata ayrıntılarını sızdırmaz ve şube sınırını kullanıcılar arasında paylaşır', async () => {
    mock.mockRejectedValueOnce(new Error('mock-secret'));
    await expect(api.extract(access, id, input)).rejects.not.toThrow('mock-secret');
    mock.mockImplementation(() => Response.json(output([])));
    for (let i = 0; i < 11; i++) await api.extract(access, id, input);
    await expect(api.extract({ ...access, userId: 'other' } as Access, id, input)).rejects.toMatchObject({ status: 429 });
    expect(mock).toHaveBeenCalledTimes(12);
  });
});
