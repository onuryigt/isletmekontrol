import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import type { AddressInfo } from 'node:net';

import { ErrorReporter, normalizeForFingerprint, parseDsn, parseStack, scrub } from './error-reporter';

/** Sentry/GlitchTip/Bugsink yerine gelen istekleri kaydeden küçük sunucu. */
async function fakeIngest() {
  const requests: { url: string; headers: http.IncomingHttpHeaders; body: string }[] = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      requests.push({ url: req.url ?? '', headers: req.headers, body });
      res.writeHead(200, { 'Content-Type': 'application/json' }).end('{}');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  return { requests, dsn: `http://acik-anahtar@127.0.0.1:${port}/42`, close: () => new Promise((r) => server.close(r)) };
}

function eventOf(body: string) {
  const [header, item, event] = body.trim().split('\n');
  return { header: JSON.parse(header), item: JSON.parse(item), event: JSON.parse(event) };
}

describe('hata takibi (Sentry protokolü)', () => {
  it('DSN çözümlenir; geçersiz DSN takibi kapatır', () => {
    expect(parseDsn('https://abc@o1.ingest.sentry.io/123')).toEqual({
      dsn: 'https://abc@o1.ingest.sentry.io/123',
      publicKey: 'abc',
      envelopeUrl: 'https://o1.ingest.sentry.io/api/123/envelope/',
    });
    expect(parseDsn('https://k@hata.ornek.com/alt/7')?.envelopeUrl).toBe('https://hata.ornek.com/alt/api/7/envelope/');
    expect(parseDsn('')).toBeNull();
    expect(parseDsn('anahtarsiz.com/1')).toBeNull();
    expect(parseDsn('https://hata.ornek.com/1')).toBeNull();
    expect(ErrorReporter.fromEnv({})).toBeNull();
    const write = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    expect(ErrorReporter.fromEnv({ SENTRY_DSN: 'bozuk' })).toBeNull();
    write.mockRestore();
    expect(ErrorReporter.fromEnv({ SENTRY_DSN: 'https://k@h.com/1' })).toBeInstanceOf(ErrorReporter);
  });

  it('yığın izi en eski çağrı başta olacak şekilde çerçevelere çevrilir', () => {
    const frames = parseStack(
      'Error: patladı\n    at Servis.calis (/app/dist/servis.js:10:5)\n    at /app/node_modules/x/index.js:3:1\n    at node:internal/timers:1:2',
    );
    expect(frames.map((f) => [f.function, f.filename, f.lineno, f.in_app])).toEqual([
      ['<anonymous>', 'node:internal/timers', 1, false],
      ['<anonymous>', '/app/node_modules/x/index.js', 3, false],
      ['Servis.calis', '/app/dist/servis.js', 10, true],
    ]);
  });

  it('kişisel ve gizli değerler maskelenir, değişken kısımlar gruplamadan atılır', () => {
    expect(scrub('ali@ornek.com adresine gidemedi')).toBe('[e-posta] adresine gidemedi');
    expect(scrub('Authorization: Bearer abc.def-123')).toBe('Authorization: Bearer [gizli]');
    expect(scrub('postgresql://kisi:parola@db:5432/x')).toBe('postgresql://[gizli]@db:5432/x');
    expect(scrub('anahtar eyJhbGciOi.eyJzdWIi.c2lnbmF0dXJl')).toBe('anahtar [gizli]');
    expect(normalizeForFingerprint('Hesap silinemedi (3f0c1a2b-1111-4222-8333-444455556666): 12 kayıt')).toBe(
      'Hesap silinemedi ({id}): {n} kayıt',
    );
  });

  it('günlükteki hata olay olarak gönderilir; istek, kişi no ve sürüm bilgisi eklenir', async () => {
    const ingest = await fakeIngest();
    try {
      const r = new ErrorReporter({ dsn: ingest.dsn, release: 'abc123', environment: 'production', serverName: 'sunucu-1' });
      const err = new TypeError('tanımsız alan: ali@ornek.com');
      expect(
        r.capture({
          error: err,
          logger: 'ExceptionsHandler',
          request: { method: 'POST', path: '/auth/login', requestId: 'istek-12345678' },
          user: { id: 'kisi-1', accountId: 'hesap-1' },
        }),
      ).toBe(true);
      await r.flush();
      expect(ingest.requests).toHaveLength(1);
      const req = ingest.requests[0];
      expect(req.url).toBe('/api/42/envelope/');
      expect(req.headers['content-type']).toBe('application/x-sentry-envelope');
      expect(req.headers['x-sentry-auth']).toContain('sentry_key=acik-anahtar');
      const { header, item, event } = eventOf(req.body);
      expect(header.event_id).toBe(event.event_id);
      expect(item).toEqual({ type: 'event' });
      expect(event).toMatchObject({
        level: 'error',
        platform: 'node',
        logger: 'ExceptionsHandler',
        release: 'abc123',
        environment: 'production',
        server_name: 'sunucu-1',
        request: { method: 'POST', url: '/auth/login' },
        tags: { request_id: 'istek-12345678', account_id: 'hesap-1' },
        user: { id: 'kisi-1' },
      });
      expect(event.exception.values[0].type).toBe('TypeError');
      expect(event.exception.values[0].value).toBe('tanımsız alan: [e-posta]');
      expect(event.exception.values[0].stacktrace.frames.length).toBeGreaterThan(0);
      expect(req.body).not.toContain('ali@ornek.com');
    } finally {
      await ingest.close();
    }
  });

  it('yığın izi olmayan günlük kaydı mesaj olarak gider', async () => {
    const ingest = await fakeIngest();
    try {
      const r = new ErrorReporter({ dsn: ingest.dsn });
      r.capture({ message: 'Silme çalışmadı: zaman aşımı', logger: 'PurgeScheduler' });
      await r.flush();
      const { event } = eventOf(ingest.requests[0].body);
      expect(event.exception).toBeUndefined();
      expect(event.message).toEqual({ formatted: 'Silme çalışmadı: zaman aşımı' });
      expect(event.fingerprint).toEqual(['PurgeScheduler', 'Silme çalışmadı: zaman aşımı']);
    } finally {
      await ingest.close();
    }
  });

  it('aynı hata dakikada bir kez, toplam dakikada en çok sınır kadar gönderilir', () => {
    let now = 1_000_000;
    const fetchImpl = jest.fn().mockResolvedValue({ ok: true, status: 200 });
    const r = new ErrorReporter({ dsn: 'https://k@h.com/1', fetchImpl: fetchImpl as unknown as typeof fetch, now: () => now, maxPerMinute: 3 });
    expect(r.capture({ message: 'A hatası (1)' })).toBe(true);
    expect(r.capture({ message: 'A hatası (2)' })).toBe(false); // aynı gruba düşer
    expect(r.capture({ message: 'B' })).toBe(true);
    expect(r.capture({ message: 'C' })).toBe(true);
    expect(r.capture({ message: 'D' })).toBe(false); // dakika sınırı
    now += 61_000;
    expect(r.capture({ message: 'A hatası (3)' })).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it('gönderim hatası uygulamayı etkilemez', async () => {
    const write = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const fetchImpl = jest.fn().mockRejectedValue(new Error('ağ yok'));
    const r = new ErrorReporter({ dsn: 'https://k@h.com/1', fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(r.capture({ error: new Error('x') })).toBe(true);
    await expect(r.flush()).resolves.toBeUndefined();
    expect(write).toHaveBeenCalledWith(expect.stringContaining('Hata takibine gönderilemedi'));
    write.mockRestore();
  });

  it('çökme anında olay diske yazılır, açılışta gönderilip silinir', async () => {
    const ingest = await fakeIngest();
    const spoolDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hata-spool-'));
    try {
      const r = new ErrorReporter({ dsn: ingest.dsn, spoolDir });
      r.captureCrashSync(new RangeError('çöktü'), 'unhandledRejection');
      expect(fs.readdirSync(spoolDir)).toHaveLength(1);
      expect(ingest.requests).toHaveLength(0);
      const next = new ErrorReporter({ dsn: ingest.dsn, spoolDir });
      expect(await next.sendSpooled()).toBe(1);
      expect(fs.readdirSync(spoolDir)).toHaveLength(0);
      const { event } = eventOf(ingest.requests[0].body);
      expect(event.level).toBe('fatal');
      expect(event.tags).toEqual({ origin: 'unhandledRejection' });
      expect(event.exception.values[0]).toMatchObject({ type: 'RangeError', value: 'çöktü' });
    } finally {
      fs.rmSync(spoolDir, { recursive: true, force: true });
      await ingest.close();
    }
  });
});
