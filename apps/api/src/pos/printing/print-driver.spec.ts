import { DisabledPrintDriver, FakePrintDriver, printDriverFromEnv } from './print-driver';

const job = (attempt = 1) => ({
  id: 'j1',
  attempt,
  kind: 'TEST',
  content: 'x',
  document: {},
  copies: 1,
});
const printer = (settings: unknown) => ({
  id: 'p1',
  name: 'Mutfak',
  connection: 'CLOUD',
  deviceType: 'THERMAL',
  columns: 48,
  settings,
});

describe('yazdırma sürücüsü', () => {
  it('ortamdan seçilir; üretimde fake reddedilir, varsayılan none', () => {
    expect(printDriverFromEnv({}).name).toBe('fake');
    expect(printDriverFromEnv({ NODE_ENV: 'production' }).name).toBe('none');
    expect(() => printDriverFromEnv({ NODE_ENV: 'production', PRINT_DRIVER: 'fake' })).toThrow(/üretimde/);
    expect(() => printDriverFromEnv({ PRINT_DRIVER: 'lazer' })).toThrow(/Bilinmeyen/);
  });

  it('sahte sürücü kipleri', async () => {
    const d = new FakePrintDriver();
    expect(await d.print(job(), printer(null))).toEqual({ ok: true });
    expect(await d.print(job(), printer({ fakeMode: 'paper_out' }))).toMatchObject({ ok: false, code: 'PAPER_OUT' });
    expect(await d.print(job(), printer({ fakeMode: 'offline' }))).toMatchObject({ ok: false, code: 'OFFLINE' });
    expect(await d.print(job(), printer({ fakeMode: 'timeout' }))).toMatchObject({ ok: false, code: 'TIMEOUT' });
    expect(await d.print(job(1), printer({ fakeMode: 'flaky', fakeFailFirst: 1 }))).toMatchObject({ ok: false, code: 'OFFLINE' });
    expect(await d.print(job(2), printer({ fakeMode: 'flaky', fakeFailFirst: 1 }))).toEqual({ ok: true });
    expect(await new DisabledPrintDriver().print()).toMatchObject({
      ok: false,
      code: 'NO_PRINTER',
    });
  });
});
