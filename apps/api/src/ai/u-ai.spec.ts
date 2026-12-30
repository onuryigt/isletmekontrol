/**
 * u-ai: platform yapay zekâ sağlayıcısı (gerçek istemci, sahte taşıyıcı),
 * kendi anahtarda harcama hesabı ve yanıtta kaynak gösterimi.
 * Gerçek sağlayıcıya gidilmez.
 */
import { HttpException } from '@nestjs/common';

import { applyCitations, groundingOf, numberSources } from './citations';
import { creditPeriod } from './credits';
import { estimateUnits } from './ai-ledger';
import { priceOf, spendMicros, spendThisMonth } from './own-key/own-keys.service';
import type { HttpRequest, HttpResponse } from './own-key/providers';
import { aiProviderFromEnv, platformConfigFromEnv, PlatformAiProvider } from './provider';

const CLAUDE_KEY = 'sk-ant-api03-PLATFORMDENEMEANAHTARI1234';
const env = (o: Record<string, string>) => ({ NODE_ENV: 'test', ...o }) as NodeJS.ProcessEnv;
const input = { model: 'claude-haiku-5-5', system: 'Sistem', messages: [{ role: 'user' as const, content: 'Ciro?' }] };

function platform(extra: Record<string, string>, reply: (r: HttpRequest) => HttpResponse | Promise<HttpResponse>) {
  const p = aiProviderFromEnv(env({ AI_DRIVER: 'claude', AI_API_KEY: CLAUDE_KEY, ...extra })) as PlatformAiProvider;
  const calls: HttpRequest[] = [];
  p.transport = async (r) => (calls.push(r), reply(r));
  return { p, calls };
}

describe('platform yapay zekâ sağlayıcısı', () => {
  it('AI_DRIVER gerçek sağlayıcıyı seçer; anahtar yoksa ya da biçimi yanlışsa sunucu başlamaz', () => {
    expect(aiProviderFromEnv(env({ AI_DRIVER: 'claude', AI_API_KEY: CLAUDE_KEY }))).toBeInstanceOf(PlatformAiProvider);
    expect(() => aiProviderFromEnv(env({ AI_DRIVER: 'claude' }))).toThrow(/AI_API_KEY/);
    expect(() => aiProviderFromEnv(env({ AI_DRIVER: 'openai', AI_API_KEY: CLAUDE_KEY }))).toThrow(/benzemiyor/);
    expect(() => aiProviderFromEnv(env({ AI_DRIVER: 'claude', AI_API_KEY: CLAUDE_KEY, AI_MODELS: 'https://kotu' }))).toThrow(/geçersiz model/);
    expect(() => aiProviderFromEnv(env({ AI_DRIVER: 'claude', AI_API_KEY: CLAUDE_KEY, AI_TASK_MODELS: 'INVOICE_READ=yok' }))).toThrow(/AI_MODELS/);
    expect(() => aiProviderFromEnv(env({ AI_DRIVER: 'claude', AI_API_KEY: CLAUDE_KEY, AI_TASK_MODELS: 'SOHBET=claude-opus-5-5' }))).toThrow(/bilinmeyen görev/);
    expect(() => aiProviderFromEnv(env({ AI_DRIVER: 'claude', AI_API_KEY: CLAUDE_KEY, AI_TIMEOUT_MS: '5' }))).toThrow(/AI_TIMEOUT_MS/);
  });

  it('modeller: liste, görev varsayılanı ve kredi çarpanı ortamdan; hata metninde anahtar yok', () => {
    const c = platformConfigFromEnv('claude', env({ AI_API_KEY: CLAUDE_KEY, AI_MODELS: 'claude-sonnet-5-5,claude-haiku-5-5,claude-fable-5-2', AI_TASK_MODELS: 'INVOICE_READ=claude-fable-5-2', AI_MODEL_CREDITS: 'claude-haiku-5-5=0.25' }));
    const p = new PlatformAiProvider(c);
    expect(p.driver).toBe('claude');
    const models = p.models();
    expect(models.map((m) => [m.key, m.creditMultiplier, m.recommended])).toEqual([
      ['claude-sonnet-5-5', 1, true],
      ['claude-haiku-5-5', 0.25, false],
      ['claude-fable-5-2', 3, false],
    ]);
    expect(p.taskModel('INVOICE_READ')).toBe('claude-fable-5-2');
    expect(p.taskModel('ASSISTANT')).toBeNull();
    // Varsayılan liste sağlayıcının önerileridir.
    expect(platformConfigFromEnv('claude', env({ AI_API_KEY: CLAUDE_KEY })).models[0]).toBe('claude-opus-5-6');
    try {
      platformConfigFromEnv('openai', env({ AI_API_KEY: CLAUDE_KEY }));
    } catch (e) {
      expect(String(e)).not.toContain(CLAUDE_KEY);
    }
  });

  it('gerçek istemciyle konuşur: anahtar başlıkta, gerçek birimler döner, süre sınırı ortamdan', async () => {
    const { p, calls } = platform({ AI_TIMEOUT_MS: '15000' }, () => ({ status: 200, json: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Ciro 10 TL.' }], usage: { input_tokens: 1200, output_tokens: 80 } } }));
    const out = await p.complete(input);
    expect(out).toEqual({ text: 'Ciro 10 TL.', model: 'claude-haiku-5-5', inputUnits: 1200, outputUnits: 80 });
    expect(calls[0]!.url).toBe('https://api.anthropic.com/v1/messages');
    expect(calls[0]!.headers['x-api-key']).toBe(CLAUDE_KEY);
    expect(calls[0]!.timeoutMs).toBe(15000);
    expect((calls[0]!.body as any).model).toBe('claude-haiku-5-5');
  });

  it('listede olmayan model sağlayıcıya gitmez', async () => {
    const { p, calls } = platform({ AI_MODELS: 'claude-haiku-5-5' }, () => ({ status: 200, json: {} }));
    await expect(p.complete({ ...input, model: 'claude-opus-5-5' })).rejects.toMatchObject({ response: { code: 'AI_PROVIDER_MODEL_NOT_FOUND' } });
    expect(calls).toHaveLength(0);
  });

  it('hata ve zaman aşımı 502 ve platform metniyle döner; anahtar ve sağlayıcı gövdesi görünmez', async () => {
    for (const [status, code] of [
      [401, 'AI_PROVIDER_INVALID_KEY'],
      [429, 'AI_PROVIDER_RATE_LIMITED'],
      [500, 'AI_PROVIDER_PROVIDER_ERROR'],
    ] as const) {
      const { p } = platform({}, () => ({ status, json: { error: 'gizli ayrıntı' } }));
      const err = (await p.complete(input).catch((e) => e)) as HttpException;
      expect(err).toBeInstanceOf(HttpException);
      expect(err.getStatus()).toBe(502);
      expect(err.getResponse()).toMatchObject({ code });
      expect(JSON.stringify(err.getResponse())).not.toContain(CLAUDE_KEY);
      expect(JSON.stringify(err.getResponse())).not.toContain('gizli ayrıntı');
    }
    // Zaman aşımı: gerçek taşıyıcı UNREACHABLE atar.
    const { OwnKeyError } = await import('./own-key/providers');
    const { p } = platform({}, () => {
      throw new OwnKeyError('UNREACHABLE');
    });
    await expect(p.complete(input)).rejects.toMatchObject({ response: { code: 'AI_PROVIDER_UNREACHABLE', message: expect.stringContaining('Kredi düşülmedi') } });
  });

  it('belge okuma aynı istemciden gider', async () => {
    const { p, calls } = platform({}, () => ({ status: 200, json: { content: [{ type: 'text', text: '{"documentNo":"A1","lines":[]}' }], usage: { input_tokens: 900, output_tokens: 30 } } }));
    const out = await p.readDocument({ model: 'claude-opus-5-6', kind: 'INVOICE', fileName: 'f.png', mimeType: 'image/png', bytes: Buffer.from('x') });
    expect(out).toMatchObject({ data: { documentNo: 'A1' }, inputUnits: 900, outputUnits: 30 });
    expect((calls[0]!.body as any).messages[0].content[0].type).toBe('image');
  });

  it('ayırma tahmini: dört karakter bir birim, çıktı sınırı tam', () => {
    expect(estimateUnits(4001, 600)).toEqual({ input: 1001, output: 600 });
    expect(estimateUnits(-5, -1)).toEqual({ input: 0, output: 0 });
  });
});

describe('kendi anahtarda aylık harcama', () => {
  it('mikro dolar: birim × sent / 100', () => {
    // 1M girdi × 3 $ + 1M çıktı × 15 $ = 18 $
    expect(spendMicros(1_000_000, 1_000_000, 300, 1500)).toBe(18_000_000);
    expect(spendMicros(1000, 100, 300, 1500)).toBe(4500);
    const key = { provider: 'claude', model: 'claude-haiku-5-5', inputPriceCents: 10, outputPriceCents: 50 };
    expect(priceOf(key, 'claude-haiku-5-5', 1000)).toEqual({ input: 10, output: 50 });
    // Uzun istek kademesi: ana modelde yazılan fiyat aynı oranda artar.
    expect(priceOf(key, 'claude-haiku-5-5', 100_001)).toEqual({ input: 50, output: 250 });
    expect(priceOf({ ...key, model: 'claude-opus-5-6' }, 'claude-haiku-5-5', 100_001)).toEqual({ input: 50, output: 250 });
    expect(priceOf(key, 'claude-fable-5-2', 100)).toEqual({ input: 800, output: 4000 });
    // Fiyatı bilinmeyen model en pahalı bilinen fiyattan sayılır.
    expect(priceOf(key, 'claude-bilinmeyen', 100)).toEqual({ input: 1000, output: 5000 });
  });

  it('ay değişince harcama sıfırdan başlar', () => {
    const now = new Date('2027-03-15T10:00:00Z');
    expect(spendThisMonth({ spendPeriod: creditPeriod(now), spendMicros: 5n }, now)).toBe(5);
    expect(spendThisMonth({ spendPeriod: '2027-02', spendMicros: 5n }, now)).toBe(0);
    expect(spendThisMonth({ spendPeriod: null, spendMicros: 0n }, now)).toBe(0);
  });
});

describe('yanıtta kaynak gösterimi', () => {
  const sources = numberSources([
    { label: 'Satış raporları', path: '/panel/satis-raporlari' },
    { label: 'Eklenen belge: f.csv', path: '' },
  ]);

  it('kaynaklar numaralanır, modele kısa liste gider', () => {
    expect(sources.list).toEqual([
      { id: 'K1', ad: 'Satış raporları' },
      { id: 'K2', ad: 'Eklenen belge: f.csv' },
    ]);
  });

  it('geçerli imler korunur ve kaynak işaretlenir; uydurulan im silinir', () => {
    const r = applyCitations('Dün ciro arttı [K1]. Belgede 3 kalem var [k2, K9]. Uydurma bilgi [K7].', sources.sources);
    expect(r.text).toBe('Dün ciro arttı [K1]. Belgede 3 kalem var [K2]. Uydurma bilgi.');
    expect(r.sources.map((s) => [s.ref, s.cited])).toEqual([
      ['K1', true],
      ['K2', true],
    ]);
  });

  it('im yoksa metin aynen kalır, kaynak atıfsız görünür', () => {
    const r = applyCitations('Genel bir öneri.', sources.sources);
    expect(r.text).toBe('Genel bir öneri.');
    expect(r.sources.every((s) => s.cited === false)).toBe(true);
  });

  it('dayanak türü', () => {
    expect(groundingOf(true, false)).toBe('data');
    expect(groundingOf(false, true)).toBe('document');
    expect(groundingOf(true, true)).toBe('mixed');
    expect(groundingOf(false, false)).toBe('none');
  });
});
