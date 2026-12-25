import { HttpException } from '@nestjs/common';

import { modelChain, tryInOrder } from './model-fallback';
import type { AiModel } from './provider';

const m = (key: string, creditMultiplier: number) => ({ key, creditMultiplier }) as AiModel;
const err = (code: string, status = 502) => new HttpException({ code }, status);

describe('sıradaki modele geçiş', () => {
  it('sıra yoksa pahalı modele geçmez, varsa yalnız sıradakiler denenir', () => {
    const all = [m('a', 1), m('b', 3), m('c', 0.5), m('d', 1), m('e', 1)];
    expect(modelChain(all, []).map((x) => x.key)).toEqual(['a', 'c', 'd']);
    expect(modelChain(all, ['a', 'b']).map((x) => x.key)).toEqual(['a', 'b']);
    expect(modelChain(all, ['a']).map((x) => x.key)).toEqual(['a']);
  });

  const run = async (steps: (string | Error)[], unreadable?: (e: unknown) => boolean) => {
    const tried: number[] = [];
    const out = await tryInOrder(steps.map((_, i) => i), async (i) => {
      tried.push(i);
      const s = steps[i];
      if (typeof s === 'string') return s;
      throw s;
    }, unreadable).catch((e) => e);
    return { tried, out };
  };

  it('geçici hatada sıradaki yanıtlar; anahtar reddi ve modelin reddi durdurur', async () => {
    expect(await run([err('AI_PROVIDER_RATE_LIMITED'), err('AI_OWN_KEY_EMPTY_RESPONSE'), 'tamam'])).toEqual({ tried: [0, 1, 2], out: 'tamam' });
    for (const code of ['AI_PROVIDER_INVALID_KEY', 'AI_PROVIDER_REFUSED', 'AI_OWN_KEY_UNSUPPORTED_DOCUMENT']) expect((await run([err(code), 'tamam'])).tried).toEqual([0]);
    expect((await run([new Error('iş başkasında'), 'tamam'])).tried).toEqual([0]);
  });

  it('sıradakine kredi yetmezse ilk hata söylenir', async () => {
    const first = err('AI_PROVIDER_PROVIDER_ERROR');
    expect(await run([first, err('AI_CREDITS_EXHAUSTED', 402), 'tamam'])).toEqual({ tried: [0, 1], out: first });
    const own = err('AI_CREDITS_EXHAUSTED', 402);
    expect(await run([own, 'tamam'])).toEqual({ tried: [0], out: own });
  });

  it('okunamayan yanıt için en çok bir kez daha denenir', async () => {
    const bad = new Error('okunamadı');
    expect((await run([bad, bad, 'tamam'], (e) => e === bad)).tried).toEqual([0, 1]);
    expect((await run([bad, 'tamam'], (e) => e === bad)).out).toBe('tamam');
  });
});
