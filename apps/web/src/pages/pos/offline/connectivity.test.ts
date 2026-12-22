import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Connectivity, type ConnSnapshot } from './connectivity';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function make(probe: () => Promise<unknown>, extra: { browserOnline?: boolean } = {}) {
  const c = new Connectivity({ probe, ...extra });
  const seen: ConnSnapshot['state'][] = [];
  c.subscribe((s) => seen.push(s.state));
  c.start();
  return { c, seen };
}

describe('bağlantı durumu (connectivity, §4)', () => {
  it('"Wi-Fi var internet yok": bir istek ağ hatası alınca hemen yoklanır, 1,5 sn sonra ikinci başarısız yoklamayla ≤ 5 sn içinde çevrimdışı', async () => {
    let up = true;
    const probe = vi.fn(async () => {
      if (!up) throw new TypeError('Failed to fetch');
    });
    const { c, seen } = make(probe);
    expect(c.state).toBe('online');
    up = false;
    c.reportFailure();
    await vi.advanceTimersByTimeAsync(0);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(c.state).toBe('weak'); // ilk hata doğrulanıyor
    await vi.advanceTimersByTimeAsync(1500);
    expect(probe).toHaveBeenCalledTimes(2);
    expect(c.state).toBe('offline');
    expect(seen).toEqual(['weak', 'offline']);
    expect(c.snapshot().reason).toMatch(/internet kesik/);

    // Çevrimdışıyken 3 sn'de bir yoklanır; dönünce durum değişir.
    up = true;
    await vi.advanceTimersByTimeAsync(3000);
    expect(c.state).not.toBe('offline');
    expect(c.snapshot().lastOnlineAt).not.toBeNull();
  });

  it('gerçek isteğin başarısı (sunucu yanıtı) bekleyen hatayı siler; son 30 sn karışık sonuç "zayıf", sonra çevrimiçi', async () => {
    const { c } = make(async () => undefined);
    c.reportFailure();
    await vi.advanceTimersByTimeAsync(0);
    c.reportSuccess(100);
    expect(c.state).toBe('weak');
    await vi.advanceTimersByTimeAsync(30_100);
    expect(c.state).toBe('online');
  });

  it('yavaş yoklama (> 2 sn) ve kopuk canlı akış "Bağlantı zayıf"; tarayıcı çevrimdışıysa hemen çevrimdışı', async () => {
    const { c } = make(async () => {
      await new Promise((r) => setTimeout(r, 2500));
    });
    void c.probeNow();
    await vi.advanceTimersByTimeAsync(2600);
    expect(c.state).toBe('weak');
    expect(c.snapshot().reason).toMatch(/yavaş/);

    const fast = make(async () => undefined).c;
    fast.setLive('live');
    expect(fast.state).toBe('online');
    fast.setLive('polling');
    expect(fast.state).toBe('weak');
    fast.setBrowserOnline(false);
    expect(fast.state).toBe('offline');
    fast.setBrowserOnline(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(fast.state).toBe('weak'); // akış hâlâ kopuk
  });

  it('deneme kipi: /api istekleri gerçek kesinti gibi TypeError ile düşer, durum çevrimdışı; bitince yoklanır', async () => {
    const probe = vi.fn(async () => undefined);
    const { c } = make(probe);
    const raw = vi.fn(async () => new Response('{}', { status: 200 }));
    const f = c.wrapFetch(raw as unknown as typeof fetch, '/api');
    c.setTestMode(true);
    expect(c.state).toBe('offline');
    expect(c.snapshot().testMode).toBe(true);
    await expect(f('/api/pos/terminal')).rejects.toBeInstanceOf(TypeError);
    expect(raw).not.toHaveBeenCalled();
    // API dışı istekler etkilenmez.
    await f('/assets/x.js');
    expect(raw).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(3000);
    expect(probe).not.toHaveBeenCalled();
    c.setTestMode(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(c.state).toBe('online');
    await f('/api/pos/terminal');
    expect(raw).toHaveBeenCalledTimes(2);
  });

  it('ağ gidip gelirken eski sağlık ve internet sonuçları yeni bağlantıyı etkilemez', async () => {
    let finishHealth!: (ok: boolean) => void;
    let finishInternet!: (ok: boolean) => void;
    const health = vi.fn<() => Promise<boolean>>()
      .mockImplementationOnce(() => new Promise((resolve) => { finishHealth = resolve; }))
      .mockResolvedValue(true);
    const internet = vi.fn<() => Promise<boolean>>()
      .mockImplementationOnce(() => new Promise((resolve) => { finishInternet = resolve; }))
      .mockResolvedValue(true);
    const c = new Connectivity({ probe: health, internetProbe: internet });
    c.start();
    void c.probeNow();
    await vi.advanceTimersByTimeAsync(0);
    c.setBrowserOnline(false);
    c.setBrowserOnline(true);
    c.setBrowserOnline(false);
    c.setBrowserOnline(true);
    finishHealth(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(health).toHaveBeenCalledTimes(2);
    expect(c.snapshot()).toMatchObject({ state: 'online', cloud: true, internet: true });
    finishInternet(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(c.snapshot().internet).toBe(true);
    c.stop();
  });

  it('sarılı fetch her yanıtı başarı, ağ hatasını başarısızlık sayar; asılı istek zaman aşımına uğrar', async () => {
    const c = new Connectivity({ probe: async () => Promise.reject(new TypeError('x')), requestTimeoutMs: 1000 });
    c.start();
    const failing = c.wrapFetch((async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof fetch, '/api');
    await expect(failing('/api/pos/menu/terminal')).rejects.toThrow('Failed to fetch');
    await vi.advanceTimersByTimeAsync(0);
    expect(c.state).toBe('weak');
    await vi.advanceTimersByTimeAsync(1500);
    expect(c.state).toBe('offline');

    const hanging = c.wrapFetch(((_: unknown, init?: RequestInit) =>
      new Promise((_r, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))) as typeof fetch, '/api');
    const p = hanging('/api/pos/floor');
    const check = expect(p).rejects.toThrow('Sunucu zamanında yanıt vermedi.');
    await vi.advanceTimersByTimeAsync(1000);
    await check;

    const ok = c.wrapFetch((async () => new Response(null, { status: 404 })) as typeof fetch, '/api');
    await ok('/api/health');
    expect(c.state).toBe('weak'); // sunucuya ulaşıldı; son 30 sn karışık
  });
});

describe('kapanış için bağlantı süresi', () => {
  it.each([
    ['POST', '/api/pos/day-end', 1000, 30000],
    ['POST', '/api/pos/day-end/finish?test=1', 1000, 30000],
    ['POST', '/api/pos/day-end', 45000, 45000],
    ['GET', '/api/pos/day-end', 1000, 1000],
    ['POST', '/api/pos/day-end/spot', 1000, 1000],
  ] as const)('%s %s, ayar %i ms', async (method, path, requestTimeoutMs, expected) => {
    const c = new Connectivity({ probe: async () => undefined, requestTimeoutMs });
    const aborted = vi.fn();
    const request = c.wrapFetch((_, init) => new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener('abort', () => {
        aborted();
        reject(new DOMException('aborted', 'AbortError'));
      });
    }), '/api');
    const result = expect(request(path, { method })).rejects.toThrow('Sunucu zamanında yanıt vermedi.');
    await vi.advanceTimersByTimeAsync(expected - 1);
    expect(aborted).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await result;
    expect(aborted).toHaveBeenCalledOnce();
    c.stop();
  });
});
