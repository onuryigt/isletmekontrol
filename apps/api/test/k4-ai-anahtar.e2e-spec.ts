/**
 * k4-sadakat (5): platform yapay zekâ anahtarında tek kaynak.
 * Platform panelinde mühürlenen anahtarı hem kurulum asistanı hem asistan
 * sürücüsü okur; panel kullanılmamışken sürücü ortam anahtarıyla çalışır.
 * Anahtarlar sahtedir; sağlayıcıya istek gitmez (sahte taşıyıcı).
 */
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

import type { HttpRequest } from '../src/ai/own-key/providers';
import { PlatformKeyStore } from '../src/ai/platform-key-store';
import { aiProviderFromEnv, PlatformAiProvider } from '../src/ai/provider';
import { PrismaService } from '../src/db/prisma.service';
import { platformAiKey } from '../src/platform/ai-settings.controller';
import { totpCode } from '../src/platform/totp';
import { createTestApp, signup, type SignedUp, testEnv } from './helpers';

const cli = require('../scripts/platform-admin.js');
const url = '/platform/ai-settings';

describe('k4-sadakat 5: yapay zekâ anahtarı tek kaynaktan', () => {
  let app: INestApplication;
  let shop: SignedUp;
  const pf = (who: SignedUp, session = '') => {
    const server = app.getHttpServer();
    const wrap = (r: request.Test) => r.set('Authorization', 'Bearer ' + who.token).set('X-Platform-Session', session);
    return { get: () => wrap(request(server).get(url)), put: () => wrap(request(server).put(url)), post: (p: string) => wrap(request(server).post(p)) };
  };

  beforeAll(async () => {
    app = await createTestApp();
    shop = await signup(app, 'Anahtar işletmesi');
  });
  afterAll(async () => app?.close());

  it('panel anahtarını sürücü ve kurulum asistanı aynı yerden okur', async () => {
    const db = app.get(PrismaService);
    const envKey = 'sk-' + 'ortam'.repeat(6);
    const panelKey = 'sk-' + 'panel'.repeat(6);
    const calls: HttpRequest[] = [];
    const driverWith = (store: PlatformKeyStore) => {
      const p = aiProviderFromEnv({ NODE_ENV: 'test', AI_DRIVER: 'openai', AI_API_KEY: envKey, AI_MODELS: 'gpt-4.1-mini' } as NodeJS.ProcessEnv, store.read) as PlatformAiProvider;
      p.transport = async (r) => (calls.push(r), { status: 401, json: {} });
      return p;
    };
    const ask = (p: PlatformAiProvider) => p.complete({ model: 'gpt-4.1-mini', system: 's', messages: [{ role: 'user', content: 'soru' }] }).catch(() => undefined);
    const sentWith = (i: number, key: string) => calls[i]!.headers.Authorization === 'Bearer ' + key;

    // Fonksiyon uygulama rolüyle çalışır. Panel bu veritabanında henüz
    // kullanılmadıysa (dosya tek başına koşarken) sürücü ortam anahtarını
    // kullanır; aynı kümede önce koşan bir dosya paneli yönettiyse bu adım
    // atlanır (veritabanı dosyalar arasında sıfırlanmıyor).
    const before = await new PlatformKeyStore(db, 0).read();
    if (!before?.managed) {
      expect(before).toEqual({ managed: false, keys: {} });
      await ask(driverWith(new PlatformKeyStore(db, 0)));
      expect(sentWith(0, envKey)).toBe(true);
    }

    // Platform yöneticisi panelde anahtar mühürler.
    const who = await signup(app, 'Platform');
    await cli.run(testEnv().ownerUrl, { command: 'ekle', email: who.email, role: 'yonetici' }, () => undefined);
    const setup = await pf(who).post('/platform/2fa/setup').send({ password: 'parola-12345' }).expect(200);
    const auth = await pf(who).post('/platform/2fa/confirm').send({ code: totpCode(setup.body.secret, new Date()) }).expect(200);
    const admin = pf(who, auth.body.platformSession);
    const initial = (await admin.get().expect(200)).body;
    const models = initial.models.map(({ id, feature, credits, enabled }: Record<string, unknown>) => ({ id, feature, credits, enabled }));
    const saved = (await admin.put().send({ enabled: true, apiKey: panelKey, models, revision: initial.revision }).expect(200)).body;
    expect(saved).toMatchObject({ source: 'panel', configured: true });
    expect(JSON.stringify(saved)).not.toContain(panelKey);

    const store = new PlatformKeyStore(db, 0);
    const read = await store.read();
    expect(read?.managed).toBe(true);
    expect(read?.keys.openai?.enabled).toBe(true);
    // Sürücü panel anahtarıyla gider; kurulum asistanı da aynı anahtarı görür.
    await ask(driverWith(store));
    expect(sentWith(calls.length - 1, panelKey)).toBe(true);
    const onboarding = await db.run({ accountId: shop.accountId, userId: shop.userId }, (tx) => platformAiKey(tx, shop.branchId, 'openai'));
    expect(onboarding === panelKey).toBe(true);
    expect(calls.every((c) => !JSON.stringify(c.body ?? '').includes(panelKey))).toBe(true);
  });
});
