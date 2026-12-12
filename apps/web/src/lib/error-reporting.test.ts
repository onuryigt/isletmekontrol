import { createReporter, envelopeTarget, initErrorReporting, parseBrowserStack, readRuntimeConfig, reportError, scrub } from './error-reporting';

function body(call: unknown[]) {
  const [header, item, event] = String((call[1] as RequestInit).body).trim().split('\n');
  return { header: JSON.parse(header), item: JSON.parse(item), event: JSON.parse(event) };
}

describe('tarayıcı hata takibi', () => {
  afterEach(() => {
    delete window.__APP_ERROR_DSN__;
    delete window.__APP_RELEASE__;
    delete window.__APP_ENV__;
  });

  it('adres boşsa kapalı', () => {
    expect(readRuntimeConfig()).toBeNull();
    expect(initErrorReporting()).toBe(false);
    expect(reportError(new Error('x'))).toBe(false);
    window.__APP_ERROR_DSN__ = '  ';
    expect(readRuntimeConfig()).toBeNull();
  });

  it('sunucunun verdiği ayar okunur', () => {
    window.__APP_ERROR_DSN__ = 'https://k@hata.ornek.com/3';
    window.__APP_RELEASE__ = 'abc123';
    expect(readRuntimeConfig()).toEqual({ dsn: 'https://k@hata.ornek.com/3', release: 'abc123', environment: 'production' });
  });

  it('DSN envelope adresine çevrilir (anahtar sorguda)', () => {
    expect(envelopeTarget('https://k1@o1.ingest.sentry.io/55')?.url).toBe(
      'https://o1.ingest.sentry.io/api/55/envelope/?sentry_version=7&sentry_key=k1&sentry_client=isletme-web%2F1.0',
    );
    expect(envelopeTarget('bozuk')).toBeNull();
    expect(createReporter({ dsn: 'https://ornek.com/1' })).toBeNull();
  });

  it('Chrome ve Firefox yığın izleri', () => {
    const chrome = parseBrowserStack('TypeError: x\n    at Panel (https://app.ornek.com/assets/index-1.js:10:20)\n    at https://cdn.x.com/a.js:1:2', 'https://app.ornek.com');
    expect(chrome.map((f) => [f.function, f.lineno, f.in_app])).toEqual([
      ['<anonymous>', 1, false],
      ['Panel', 10, true],
    ]);
    const gecko = parseBrowserStack('Panel@https://app.ornek.com/assets/index-1.js:3:4', 'https://app.ornek.com');
    expect(gecko[0]).toMatchObject({ function: 'Panel', lineno: 3, colno: 4, in_app: true });
  });

  it('olay gönderilir: sorgusuz adres, sürüm, maskeli metin; aynı hata tekrar gitmez', () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('{}'));
    const r = createReporter(
      { dsn: 'https://k@hata.ornek.com/3', release: 'abc123', environment: 'production' },
      { fetchImpl, now: () => 1_700_000_000_000, pageUrl: () => 'https://app.ornek.com/panel', userAgent: 'deneme' },
    )!;
    expect(r.capture(new TypeError('ali@ornek.com için okunamadı'), { componentStack: '\n    at Panel' })).toBe(true);
    expect(r.capture(new TypeError('ali@ornek.com için okunamadı'))).toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const call = fetchImpl.mock.calls[0];
    expect(call[0]).toContain('https://hata.ornek.com/api/3/envelope/');
    expect((call[1] as RequestInit).keepalive).toBe(true);
    const { header, item, event } = body(call);
    expect(header.event_id).toBe(event.event_id);
    expect(item).toEqual({ type: 'event' });
    expect(event).toMatchObject({
      platform: 'javascript',
      release: 'abc123',
      environment: 'production',
      request: { url: 'https://app.ornek.com/panel', headers: { 'User-Agent': 'deneme' } },
      contexts: { react: { componentStack: '\n    at Panel' } },
    });
    expect(event.exception.values[0]).toMatchObject({ type: 'TypeError', value: '[e-posta] için okunamadı' });
    expect(String((call[1] as RequestInit).body)).not.toContain('ali@ornek.com');
  });

  it('dakikada en çok 10 olay', () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('{}'));
    const r = createReporter({ dsn: 'https://k@h.com/1' }, { fetchImpl, now: () => 5 })!;
    for (let i = 0; i < 15; i++) r.capture(new Error(`hata ${String.fromCharCode(97 + i)}`));
    expect(fetchImpl).toHaveBeenCalledTimes(10);
  });

  it('metin maskeleme', () => {
    expect(scrub('Bearer abc.def eyJa.eyJb.c3ln x@y.co')).toBe('Bearer [gizli] [gizli] [e-posta]');
  });
});
