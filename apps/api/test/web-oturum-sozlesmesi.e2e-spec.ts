/**
 * Web ile sunucunun oturum sözleşmesi. Web'in yenileme yarısı sunucu yarısı
 * olmadan yayına girmişti: web testleri kendi sahte sunucusuyla geçiyordu.
 * Bu dosya yolları, alanları ve kodları web kaynağından okur ve gerçek API'ye
 * sorar; iki taraftan biri tek başına değişirse burada kırılır.
 */
import { INestApplication } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import request from 'supertest';
import * as ts from 'typescript';

import { SessionsService } from '../src/account/sessions.service';
import { MemoryRateLimiter } from '../src/common/rate-limit';
import { TokenVerifier } from '../src/common/token-verifier';
import { createTestApp, signup, testEnv } from './helpers';

const web = (file: string) => readFileSync(join(__dirname, '..', '..', 'web', 'src', file), 'utf8');
const session = web('lib/session.tsx');
const fakeServer = web('test/oturumSunucusu.ts');

/** Web kaynağından tek parça okur; bulunamazsa sözleşme gözden geçirilmelidir. */
function fromWeb(source: string, pattern: RegExp): string[] {
  const found = pattern.exec(source);
  if (!found) throw new Error(`Web kaynağında bulunamadı: ${pattern}. Oturum sözleşmesi değiştiyse bu testi de güncelleyin.`);
  return found.slice(1);
}

type Clock = {
  sameSession(a: string, b: string): boolean;
  samePerson(a: string, b: string): boolean;
  sessionClock(token: string, interval?: number, start?: number): { due: number; end?: number };
};
/** Web'in kendi saat kodu (tarayıcı ister, ama bu işlevleri istemez). */
const clock = (() => {
  const { outputText } = ts.transpileModule(web('lib/sessionClock.ts'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exports = {};
  new Function('exports', outputText)(exports);
  return exports as Clock;
})();

const [renewFields, renewPath] = fromWeb(session, /post<\{([^}]*)\}>\('([^']*renew[^']*)', \{\}, \{ account: false \}\)/);
const [logoutPath] = fromWeb(session, /fetch\)\(`\$\{API_BASE\}([^`]+)`, \{ method: 'POST'/);
const [lockCode] = fromWeb(session, /err\.code === '([A-Z_]+)' && !view/);
const [stopStatuses] = fromWeb(session, /renew\(\);\s*\} catch \(err\) \{\s*if \(err instanceof ApiError\) \{\s*if \(\[([\d, ]+)\]\.includes\(err\.status\)\) return null;/);
const [waitField] = fromWeb(session, /err\.details as \{ (\w+)\?: number \}/);
/** Web testlerinin sahte sunucusunun 401 yanıtı. */
const fakeBody = (name: string) => new Function(`return ${fromWeb(fakeServer, new RegExp(`const ${name} = reply\\(401, (\\{.*\\})\\)`))[0]}`)() as Record<string, unknown>;

describe('web ile oturum sözleşmesi', () => {
  let app: INestApplication;
  let db: Client;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
  });
  afterEach(() => setClock(null));
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  function setClock(at: number | null) {
    const now = () => (at === null ? new Date() : new Date(at));
    app.get(SessionsService, { strict: false }).now = now;
    app.get(TokenVerifier, { strict: false }).now = now;
  }
  /** Web istemcisi (api/client.ts) gibi: jeton, dil ve JSON gövde; hesap başlığı yok. */
  const call = (path: string, token: string, method: 'get' | 'post' = 'post', target = app) => {
    const req = request(target.getHttpServer())[method](path).set('Accept', 'application/json').set('Accept-Language', 'tr').set('Authorization', `Bearer ${token}`);
    return method === 'post' ? req.send({}) : req;
  };
  const issuedAt = (token: string) => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).iat * 1000;

  it("web'in oturum katmanında çağırdığı her yol sunucuda vardır", async () => {
    const calls = new Map<string, [string, 'get' | 'post']>();
    for (const [, method, path] of session.matchAll(/\.(get|post)(?:<[^()]*>)?\(\s*'(\/[^']+)'/g)) calls.set(`${method} ${path}`, [path, method as 'get' | 'post']);
    calls.set(`post ${logoutPath}`, [logoutPath, 'post']);
    expect(calls.size).toBeGreaterThanOrEqual(8);
    const missing: string[] = [];
    for (const [name, [path, method]] of calls) {
      if ((await call(path, 'gecersiz', method)).status === 404) missing.push(name);
    }
    expect(missing).toEqual([]);
  });

  it('yenileme yanıtı web’in beklediği alanları taşır; web jetonu aynı oturum sayar ve süreyi doğru kurar', async () => {
    const owner = await signup(app);
    const res = await call(renewPath, owner.token).expect(200);
    const fields = Object.fromEntries(renewFields.split(';').filter((f) => f.trim()).map((f) => f.split(':').map((p) => p.trim())));
    expect(Object.fromEntries(Object.keys(fields).map((k) => [k, typeof res.body[k]]))).toEqual(fields);

    const { accessToken, renewAfterSeconds } = res.body;
    expect(clock.sameSession(owner.token, accessToken)).toBe(true);
    expect(clock.samePerson(owner.token, accessToken)).toBe(true);
    const other = await signup(app);
    expect(clock.sameSession(owner.token, other.token)).toBe(false);
    // Girişten sonraki ilk yenileme zamanını web kendi hesaplar; sunucunun söylediğiyle aynıdır.
    const first = clock.sessionClock(owner.token, undefined, 0);
    expect(first).toEqual({ due: renewAfterSeconds * 1000, end: 3600_000 });
    expect(clock.sessionClock(accessToken, renewAfterSeconds, 0).due).toBe(first.due);
    await call('/me', accessToken, 'get').expect(200);
  });

  it('süre dolduğu anda okuma, kayıt ve yenileme web’in form koruyan kodunu alır; hiçbir şey yazılmaz', async () => {
    const owner = await signup(app);
    const end = clock.sessionClock(owner.token, undefined, issuedAt(owner.token)).end!;
    setClock(end - 1);
    await call('/me', owner.token, 'get').expect(200);
    // Web'in saatiyle bitişin ilk anı: sunucu da aynı anda, kodlu 401 verir.
    setClock(end);
    const saved = await request(app.getHttpServer()).post('/businesses').set('Authorization', `Bearer ${owner.token}`).set('X-Account-Id', owner.accountId).send({ name: 'Yazılmamalı' });
    for (const res of [saved, await call('/me', owner.token, 'get'), await call(renewPath, owner.token)]) {
      expect(res.status).toBe(401);
      expect(res.body.code).toBe(lockCode);
      expect(res.body).toEqual(fakeBody('SURESI_DOLDU'));
    }
    expect((await db.query('SELECT name FROM businesses WHERE account_id = $1', [owner.accountId])).rows).toEqual([{ name: 'Deneme Kafe' }]);
    // Kilit ekranından "Çıkış yap" süresi dolmuş jetonla gelir.
    await call(logoutPath, owner.token).expect(200);
  });

  it('kapatılan oturum süre dolması sayılmaz: web sayfayı temizler, yenilemeyi bırakır', async () => {
    const owner = await signup(app);
    await call(logoutPath, owner.token).expect(200);
    for (const res of [await call('/me', owner.token, 'get'), await call(renewPath, owner.token)]) {
      expect(res.status).toBe(401);
      expect(res.body).toEqual(fakeBody('KAPATILDI'));
      expect(res.body.code).not.toBe(lockCode);
    }
  });

  it('kesin sınırda web’in saati ile sunucu birlikte biter', async () => {
    const owner = await signup(app);
    const start = issuedAt(owner.token);
    let token = owner.token;
    for (let minutes = 50; minutes < 720; minutes += 50) {
      setClock(start + minutes * 60_000);
      token = (await call(renewPath, token).expect(200)).body.accessToken;
    }
    const end = clock.sessionClock(token, undefined, issuedAt(token)).end!;
    expect(end - start).toBeLessThanOrEqual(12 * 3600_000 + 1000);
    expect(end - start).toBeGreaterThan(12 * 3600_000 - 2000);
    setClock(end);
    expect((await call('/me', token, 'get').expect(401)).body.code).toBe(lockCode);
    expect((await call(renewPath, token).expect(401)).body.code).toBe(lockCode);
  });

  it('yenileme reddi ve istek sınırı web’in tanıdığı yanıtlardır', async () => {
    const stops = stopStatuses.split(',').map(Number);
    const owner = await signup(app);
    await db.query(`UPDATE accounts SET status = 'SUSPENDED' WHERE id = $1`, [owner.accountId]);
    const denied = await call(renewPath, owner.token);
    expect(denied.body.code).toBe('SESSION_RENEWAL_DENIED');
    expect(stops).toContain(denied.status);

    const limited = await createTestApp({ rateLimiter: new MemoryRateLimiter() });
    try {
      const one = await signup(limited);
      let res = await call(renewPath, one.token, 'post', limited);
      for (let i = 0; i < 200 && res.status === 200; i++) res = await call(renewPath, one.token, 'post', limited);
      expect(res.status).toBe(429);
      expect(stops).not.toContain(429);
      expect(res.body[waitField]).toBeGreaterThan(0);
    } finally {
      await limited.close();
    }
  });
});
