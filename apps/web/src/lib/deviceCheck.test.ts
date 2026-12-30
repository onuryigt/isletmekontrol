import { describe, expect, it, vi } from 'vitest';

import { browserCheck, hardwareChecks, type NetEnv, networkChecks, overall } from './deviceCheck';

const env = (over: Partial<NetEnv> & { step?: number; dates?: (string | null)[]; fail?: number[] } = {}): NetEnv => {
  let clock = 0;
  let calls = 0;
  const { step = 50, fail = [], dates = ['Wed, 30 Dec 2026 10:00:00 GMT'], ...rest } = over;
  return {
    fetch: vi.fn(async () => {
      clock += step;
      if (fail.includes(calls++)) throw new Error('koptu');
      return { ok: true, headers: { get: () => dates[0] }, arrayBuffer: async () => new ArrayBuffer(8) } as unknown as Response;
    }) as never,
    now: () => clock,
    clock: () => Date.parse('2026-12-30T10:00:00Z'),
    bytesOf: () => 1_000_000,
    asset: '/assets/uygulama.js',
    ...rest,
  };
};
const states = (r: { key: string; state: string }[]) => Object.fromEntries(r.map((x) => [x.key, x.state]));

describe('cihaz yeterlilik denemesi', () => {
  it('donanımı iki eşikle değerlendirir; tarayıcının söylemediğini uygun saymaz', async () => {
    const nav = (cores: number, deviceMemory?: number, quota?: number) => ({ hardwareConcurrency: cores, deviceMemory, storage: { estimate: async () => ({ quota, usage: 0 }) } }) as unknown as Navigator;
    expect(states(await hardwareChecks(nav(8, 8, 9e9), { width: 1280, height: 800 }))).toEqual({ cpu: 'OK', memory: 'OK', screen: 'OK', storage: 'OK' });
    expect(states(await hardwareChecks(nav(2, 2, 2e8), { width: 480, height: 800 }))).toEqual({ cpu: 'WEAK', memory: 'WEAK', screen: 'WEAK', storage: 'WEAK' });
    const poor = await hardwareChecks(nav(1, undefined, undefined), { width: 360, height: 640 });
    expect(states(poor)).toEqual({ cpu: 'BAD', memory: 'UNKNOWN', screen: 'BAD', storage: 'UNKNOWN' });
    expect(poor.find((r) => r.key === 'memory')!.value).toBe('–');
  });

  it('internetsiz satış için gereken özellik yoksa yetersizdir', () => {
    const all = { indexedDB: {}, EventSource: {}, localStorage: {} };
    expect(browserCheck(all, { serviceWorker: {} }).state).toBe('OK');
    expect(browserCheck({ ...all, EventSource: undefined }, { serviceWorker: {} })).toMatchObject({ state: 'WEAK', value: 'Eksik: anlık güncelleme' });
    expect(browserCheck({ ...all, indexedDB: undefined }, { serviceWorker: {} }).state).toBe('BAD');
  });

  it('gecikmeyi, hızı ve saati ölçer', async () => {
    // 1 MB 50 milisaniyede: 160 Mbit/sn.
    const good = await networkChecks(env());
    expect(states(good)).toEqual({ clock: 'OK', latency: 'OK', speed: 'OK' });
    expect(good.map((r) => r.value)).toEqual(['Doğru', '50 ms', '160 Mbit/sn']);
    expect(states(await networkChecks(env({ step: 5000, dates: ['Wed, 30 Dec 2026 09:50:00 GMT'] })))).toEqual({ clock: 'BAD', latency: 'BAD', speed: 'WEAK' });
  });

  it('arada kopan bağlantı hızlı olsa da uygun sayılmaz; hiç yanıt yoksa hız ölçülmez', async () => {
    const drops = await networkChecks(env({ fail: [2] }));
    expect(drops.find((r) => r.key === 'latency')).toMatchObject({ state: 'WEAK', value: '50 ms, 1 istek yanıtsız' });
    const dead = await networkChecks(env({ fail: [0, 1, 2, 3, 4, 5, 6, 7] }));
    expect(states(dead)).toEqual({ clock: 'UNKNOWN', latency: 'BAD', speed: 'UNKNOWN' });
    expect(overall(dead)).toBe('BAD');
    expect(overall([{ key: 'cpu', state: 'OK', value: '' }, { key: 'memory', state: 'UNKNOWN', value: '–' }])).toBe('OK');
  });
});
