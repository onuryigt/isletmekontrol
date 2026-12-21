/**
 * k4-sadakat (5): platform yapay zekâ anahtarında tek kaynak.
 * Sürücü ve kurulum asistanı anahtarı aynı kuraldan seçer: panelde mühürlü
 * açık anahtar önce, sonra ortam. Değerler sahtedir; gerçek sağlayıcıya
 * gidilmez, hiçbir hata metninde anahtar görünmez.
 */
import type { HttpRequest } from './own-key/providers';
import { driverPlatformKey, envPlatformKey, onboardingPlatformKeys, PanelKeys } from './platform-key';
import { PlatformKeyStore } from './platform-key-store';
import { aiProviderFromEnv, PlatformAiProvider } from './provider';

const ENV_KEY = 'sk-ant-api03-ORTAMSAHTEANAHTARI0000001';
const PANEL_KEY = 'sk-ant-api03-PANELSAHTEANAHTARI000002';
const LEGACY = 'sk-proj-ESKIKURULUMSAHTEANAHTARI0003';
const env = (o: Record<string, string>) => ({ NODE_ENV: 'test', ...o }) as NodeJS.ProcessEnv;
const panel = (keys: PanelKeys['keys'], managed = true): PanelKeys => ({ managed, keys });

describe('k4-sadakat 5: ortam anahtarı tek yerden okunur', () => {
  it('AI_API_KEY yalnız AI_DRIVER sağlayıcısına; eski değişken yalnız OpenAI için', () => {
    const e = env({ AI_DRIVER: 'claude', AI_API_KEY: ENV_KEY, POS_ONBOARDING_OPENAI_KEY: LEGACY });
    expect(envPlatformKey('claude', e)).toBe(ENV_KEY);
    expect(envPlatformKey('gemini', e)).toBeUndefined();
    expect(envPlatformKey('openai', e)).toBe(LEGACY);
    expect(envPlatformKey('openai', env({ AI_DRIVER: 'openai', AI_API_KEY: 'sk-proj-SURUCU', POS_ONBOARDING_OPENAI_KEY: LEGACY }))).toBe('sk-proj-SURUCU');
  });

  it('sürücü: paneldeki açık anahtar önce, kapalıysa ya da yoksa ortam', () => {
    const e = env({ AI_DRIVER: 'claude', AI_API_KEY: ENV_KEY });
    expect(driverPlatformKey('claude', panel({ claude: { key: PANEL_KEY, enabled: true } }), e)).toEqual({ key: PANEL_KEY, source: 'panel' });
    expect(driverPlatformKey('claude', panel({ claude: { key: PANEL_KEY, enabled: false } }), e)).toEqual({ key: ENV_KEY, source: 'environment' });
    expect(driverPlatformKey('claude', panel({ openai: { key: LEGACY, enabled: true } }), e)).toEqual({ key: ENV_KEY, source: 'environment' });
    expect(driverPlatformKey('claude', panel({ claude: { key: PANEL_KEY, enabled: true } }, false), e)).toEqual({ key: ENV_KEY, source: 'environment' });
    expect(driverPlatformKey('claude', null, env({}))).toBeUndefined();
  });

  it('kurulum asistanı: panel yönetiliyorsa yalnız panel, değilse sürücüyle aynı ortam anahtarı', () => {
    const e = env({ AI_DRIVER: 'claude', AI_API_KEY: ENV_KEY });
    expect(onboardingPlatformKeys(['openai', 'claude', 'gemini'], panel({}), e)).toEqual({});
    expect(onboardingPlatformKeys(['openai', 'claude', 'gemini'], panel({}, false), e)).toEqual({ claude: { key: ENV_KEY, enabled: true } });
    // İki taraf aynı değeri görür: ayrı kaynak yok.
    expect(onboardingPlatformKeys(['claude'], panel({}, false), e).claude?.key).toBe(driverPlatformKey('claude', null, e)?.key);
  });
});

describe('k4-sadakat 5: sürücü panel anahtarını kullanır', () => {
  const input = { model: 'claude-haiku-5-5', system: 'Sistem', messages: [{ role: 'user' as const, content: 'Ciro?' }] };
  const ok = { status: 200, json: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Tamam' }], usage: { input_tokens: 10, output_tokens: 2 } } };

  function driver(e: NodeJS.ProcessEnv, read?: () => Promise<PanelKeys | null>) {
    const p = aiProviderFromEnv(e, read) as PlatformAiProvider;
    const calls: HttpRequest[] = [];
    p.transport = async (r) => (calls.push(r), ok);
    return { p, calls };
  }

  it('panelde anahtar varsa istek onunla gider; panelden kaldırılınca ortam anahtarına döner', async () => {
    let state: PanelKeys | null = panel({ claude: { key: PANEL_KEY, enabled: true } });
    const { p, calls } = driver(env({ AI_DRIVER: 'claude', AI_API_KEY: ENV_KEY, AI_MODELS: 'claude-haiku-5-5' }), async () => state);
    await p.complete(input);
    expect(calls[0]!.headers['x-api-key'] === PANEL_KEY).toBe(true);
    state = panel({});
    await p.complete(input);
    expect(calls[1]!.headers['x-api-key'] === ENV_KEY).toBe(true);
  });

  it('sunucuda AI_API_KEY zorunlu değil; ikisi de yoksa istek gitmez, platform hatası döner, anahtar görünmez', async () => {
    const { p, calls } = driver(env({ AI_DRIVER: 'claude', AI_MODELS: 'claude-haiku-5-5' }), async () => panel({}));
    const err = await p.complete(input).catch((e: unknown) => e);
    expect(err).toMatchObject({ response: { code: 'AI_PROVIDER_INVALID_KEY' } });
    expect(calls).toHaveLength(0);
    // Panel okuyucusu yoksa (eski kullanım) eksik anahtar sunucuyu başlatmaz.
    expect(() => aiProviderFromEnv(env({ AI_DRIVER: 'claude' }))).toThrow(/AI_API_KEY/);
  });

  it('panel okunamazsa ortam anahtarına düşer; biçimi tutmayan panel anahtarı kullanılmaz', async () => {
    const broken = driver(env({ AI_DRIVER: 'claude', AI_API_KEY: ENV_KEY, AI_MODELS: 'claude-haiku-5-5' }), async () => {
      throw new Error('bağlantı yok');
    });
    await broken.p.complete(input);
    expect(broken.calls[0]!.headers['x-api-key'] === ENV_KEY).toBe(true);
    const wrong = driver(env({ AI_DRIVER: 'claude', AI_MODELS: 'claude-haiku-5-5' }), async () => panel({ claude: { key: 'sk-proj-YANLISSAGLAYICI000000', enabled: true } }));
    await expect(wrong.p.complete(input)).rejects.toMatchObject({ response: { code: 'AI_PROVIDER_INVALID_KEY' } });
    expect(wrong.calls).toHaveLength(0);
  });
});

describe('k4-sadakat 5: panel okuyucusu kısa süre önbellekte tutar', () => {
  it('süre dolmadan veritabanına bir kez gider; dolunca yeniden okur; hata metninde anahtar yok', async () => {
    let now = 0;
    let reads = 0;
    const db = { run: async () => (reads++, panel({ claude: { key: PANEL_KEY, enabled: true } })) };
    const store = new PlatformKeyStore(db as never, 30_000, () => now);
    await Promise.all([store.read(), store.read()]);
    await store.read();
    expect(reads).toBe(1);
    now = 31_000;
    expect((await store.read())?.keys.claude?.enabled).toBe(true);
    expect(reads).toBe(2);
    const failing = new PlatformKeyStore({ run: async () => { throw new Error('x'); } } as never);
    expect(await failing.read()).toBeNull();
  });
});
