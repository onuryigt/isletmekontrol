import { configFromEnv, createReporter, envelopeTarget, initErrorReporting, parseStack, scrub } from '../src/lib/error-reporting';

function eventOf(fetchImpl: jest.Mock, i = 0) {
  const [, , event] = String(fetchImpl.mock.calls[i][1].body).trim().split('\n');
  return JSON.parse(event);
}

describe('uygulama hata takibi', () => {
  it('adres yoksa kapalı', () => {
    expect(configFromEnv(undefined, '1.0.0')).toBeNull();
    expect(configFromEnv(' ', '1.0.0')).toBeNull();
    expect(initErrorReporting(null, { getGlobalHandler: jest.fn(), setGlobalHandler: jest.fn() })).toBe(false);
    expect(envelopeTarget('https://ornek.com/1')).toBeNull();
  });

  it('yakalanmamış hata gönderilir ve React Native işleyicisine devredilir', () => {
    const previous = jest.fn();
    let handler: ((e: unknown, fatal?: boolean) => void) | undefined;
    const utils = { getGlobalHandler: () => previous, setGlobalHandler: (h: (e: unknown, fatal?: boolean) => void) => (handler = h) };
    const fetchImpl = jest.fn().mockResolvedValue({ ok: true });
    expect(initErrorReporting({ dsn: 'https://k@hata.ornek.com/9', release: '0.1.0', environment: 'production' }, utils, fetchImpl)).toBe(true);
    const err = new TypeError('ali@ornek.com bulunamadı');
    handler!(err, true);
    expect(previous).toHaveBeenCalledWith(err, true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][0]).toBe(
      'https://hata.ornek.com/api/9/envelope/?sentry_version=7&sentry_key=k&sentry_client=isletme-mobil%2F1.0',
    );
    const event = eventOf(fetchImpl);
    expect(event).toMatchObject({ level: 'fatal', release: '0.1.0', environment: 'production', platform: 'javascript' });
    expect(event.exception.values[0]).toMatchObject({ type: 'TypeError', value: '[e-posta] bulunamadı' });
  });

  it('aynı hata dakikada bir kez', () => {
    const fetchImpl = jest.fn().mockResolvedValue({ ok: true });
    const r = createReporter({ dsn: 'https://k@h.com/1' }, { fetchImpl, now: () => 10 })!;
    expect(r.capture(new Error('a'))).toBe(true);
    expect(r.capture(new Error('a'))).toBe(false);
    expect(r.capture('b')).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('yığın izi ve maskeleme', () => {
    expect(parseStack('Ekran@index.bundle:10:20\nat@node_modules/x.js:1:2')[1]).toMatchObject({ function: 'Ekran', lineno: 10, in_app: true });
    expect(scrub('ExponentPushToken[abc] Bearer xyz')).toBe('[gizli] Bearer [gizli]');
  });
});
