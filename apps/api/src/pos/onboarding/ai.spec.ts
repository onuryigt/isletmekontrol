import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import type { Access } from '../../access/access';
import { MemoryRateLimiter } from '../../common/rate-limit';
import { type PrismaService } from '../../db/prisma.service';
import { OnboardingAiController } from './ai.controller';
import { parseMenu, readPhoto } from './ai';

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
