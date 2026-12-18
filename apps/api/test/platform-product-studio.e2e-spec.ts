import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { totpCode } from '../src/platform/totp';
import { as, createTestApp, signup, testEnv } from './helpers';

const cli = require('../scripts/platform-admin.js');
const reason = 'Şube eşleştirme belgesinin gözden geçirilmesi';

describe('Market ürün çalışma alanı', () => {
  let app: INestApplication;
  let admin: Awaited<ReturnType<typeof enroll>>;
  let owner: Client;

  async function enroll(role: string) {
    const u = await signup(app);
    await cli.run(testEnv().ownerUrl, { command: 'ekle', email: u.email, role }, () => undefined);
    const login = as(app, u.token);
    const setup = await login.post('/platform/2fa/setup').send({ password: 'parola-12345' }).expect(200);
    const confirm = await login.post('/platform/2fa/confirm').send({ code: totpCode(setup.body.secret, new Date()) }).expect(200);
    return { Authorization: 'Bearer ' + u.token, 'X-Platform-Session': confirm.body.platformSession };
  }

  beforeAll(async () => {
    owner = new Client({ connectionString: testEnv().ownerUrl });
    await owner.connect();
    app = await createTestApp();
    admin = await enroll('yonetici');
  });
  afterAll(async () => {
    await app?.close();
    await owner.end();
  });

  const studio = '/platform/product-studio';
  const read = (key: string) => request(app.getHttpServer()).get(studio + '/' + key).set(admin);
  const save = (key: string, revision: number, files: {name: string; content: string}[]) =>
    request(app.getHttpServer()).put(studio + '/' + key).set(admin).send({ revision, files, reason });
  const check = (key: string, revision: number) =>
    request(app.getHttpServer()).post(studio + '/' + key + '/test').set(admin).send({ revision });
  const publish = (key: string, revision: number) =>
    request(app.getHttpServer()).post(studio + '/' + key + '/publish').set(admin).send({ revision, reason });

  it('oturumsuz, müşteri, operasyon ve destek erişimini kapsamın tamamında reddeder', async () => {
    const server = app.getHttpServer();
    const path = studio + '/TRENDYOL';
    const user = await signup(app);
    await as(app, user.token, user.accountId).get(path).expect(403);
    await request(server).get(path).set('Authorization', admin.Authorization).expect(401);
    for (const role of ['operasyon', 'destek']) {
      const headers = await enroll(role);
      await request(server).get(studio).set(headers).expect(403);
      await request(server).get(path).set(headers).expect(403);
      await request(server).put(path).set(headers).send({}).expect(403);
      for (const action of ['test', 'publish', 'restore']) {
        await request(server).post(path + '/' + action).set(headers).send({ revision: 0 }).expect(403);
      }
    }
    await read('BILINMEYEN_URUN').expect(404);
    const list = await request(server).get(studio).set(admin).expect(200).expect('Cache-Control', /no-store/);
    const market = await request(server).get('/platform/market').set(admin).expect(200);
    const keys = (items: {key: string}[]) => items.map(i => i.key).sort();
    expect(keys(list.body.items)).toEqual(keys(market.body.items));
    expect(list.body.items.every((i: object) => !('files' in i) && !('publishedFiles' in i))).toBe(true);
  });

  it('geçersiz kayıtlar taslağı değiştirmez, terminal komut veya doğrulama sonucu kabul etmez', async () => {
    const key = 'POS';
    const path = studio + '/' + key;
    const before = (await read(key).expect(200).expect('Cache-Control', /no-store/)).body;
    const { revision, files } = before;
    const server = app.getHttpServer();
    for (const file of [
      files[0], { name: '../notlar.md', content: 'Örnek' }, { name: 'deneme.js', content: 'Örnek' },
      { name: 'notlar.md', content: '-----BEGIN PRIVATE KEY-----' },
    ]) {
      await save(key, revision, [...files, file]).expect(400);
    }
    await request(server).put(path).set(admin).send({ revision, files, reason: '              ' }).expect(400);
    await request(server).post(path + '/test').set(admin).send({ revision, command: 'echo test' }).expect(400);
    await request(server).post(path + '/publish').set(admin).send({ revision, reason, ok: true }).expect(400);
    expect((await read(key).expect(200)).body).toMatchObject({ revision, files, history: before.history });
  });

  it('taslaklar ürün bazında ayrılır, çakışan kayıtlar ve başarısız veya eski teste dayalı yayın engellenir', async () => {
    const server = app.getHttpServer();
    const key = 'QR_MENU';
    const other = (await read('GETIR').expect(200)).body;
    const initial = (await read(key).expect(200)).body;
    const note = { name: 'kurulum.md', content: 'Şube 72 için özel deneme açıklaması' };
    const files = [...initial.files, note];
    const saveDraft = () => save(key, initial.revision, files);
    const race = await Promise.all([saveDraft(), saveDraft()]);
    expect(race.map(r => r.status).sort()).toEqual([200, 409]);
    const draft = race.find(r => r.status === 200)!.body;
    expect(draft.revision).toBe(initial.revision + 1);
    expect(draft.files).toContainEqual(note);
    await check(key, initial.revision).expect(409);
    await publish(key, draft.revision).expect(409);
    const tested = (await check(key, draft.revision).expect(200)).body;
    expect(tested.lastRun).toMatchObject({ revision: draft.revision, ok: true, stale: false });
    expect(tested.lastRun.lines.length).toBeGreaterThan(0);
    const published = (await publish(key, draft.revision).expect(200)).body;
    expect(published.publishedFiles).toContainEqual(note);
    await publish(key, published.revision).expect(409);

    const invalid = [...files, { name: 'kampanya.test.json', content: '{"branches":0,"period":"MONTHLY"}' }];
    const broken = (await save(key, published.revision, invalid).expect(200)).body;
    await publish(key, broken.revision).expect(409);
    const failed = (await check(key, broken.revision).expect(200)).body;
    expect(failed.lastRun).toMatchObject({ revision: broken.revision, ok: false });
    expect(failed.lastRun.lines).toContainEqual(expect.objectContaining({ level: 'error', file: 'kampanya.test.json' }));
    await publish(key, broken.revision).expect(409);
    const restore = (revision: number) => request(server).post(studio + '/' + key + '/restore')
      .set(admin).send({ revision, sourceRevision: draft.revision, reason });
    await restore(draft.revision).expect(409);
    const restored = (await restore(broken.revision).expect(200)).body;
    expect(restored.revision).toBe(broken.revision + 1);
    expect(restored.files).toEqual(draft.files);
    expect(restored.publishedRevision).toEqual(published.publishedRevision);
    expect(restored.publishedFiles).toEqual(published.publishedFiles);
    await publish(key, restored.revision).expect(409);
    const fresh = (await read(key).expect(200)).body;
    expect(fresh.runs).toHaveLength(2);
    expect(fresh.history).toEqual(restored.history);
    expect((await read('GETIR').expect(200)).body).toMatchObject({ revision: other.revision, files: other.files, history: other.history });
    const logs = await owner.query("SELECT action,meta FROM platform_audit_logs WHERE action LIKE 'market.studio.%'");
    expect(logs.rows.map(r => r.action)).toEqual(expect.arrayContaining([
      'market.studio.view', 'market.studio.save', 'market.studio.test', 'market.studio.publish', 'market.studio.restore',
    ]));
    expect(JSON.stringify(logs.rows)).not.toContain(note.content);

    const restricted = new Client({ connectionString: testEnv().appUrl });
    await restricted.connect();
    try {
      for (const table of ['platform_product_snapshots', 'platform_product_runs']) {
        expect((await owner.query('SELECT count(*)::int AS n FROM ' + table)).rows[0].n).toBeGreaterThan(0);
        expect((await restricted.query('SELECT * FROM ' + table)).rowCount).toBe(0);
        await expect(restricted.query('DELETE FROM ' + table + ' WHERE false')).rejects.toMatchObject({ code: '42501' });
      }
    } finally {
      await restricted.end();
    }
  });

  it('tarife revizyonu değişince kayıtlı sonuç tekrar test edilene kadar kullanılamaz', async () => {
    const key = 'SALES';
    const initial = (await read(key).expect(200)).body;
    const files = [...initial.files, { name: 'fiyat.test.json', content: '{"branches":30,"period":"MONTHLY"}' }];
    const { revision } = (await save(key, initial.revision, files).expect(200)).body;
    expect((await check(key, revision).expect(200)).body.lastRun.ok).toBe(true);
    await owner.query('UPDATE platform_market_tariff SET revision=revision+1 WHERE singleton');
    try {
      expect((await read(key).expect(200)).body.lastRun.stale).toBe(true);
      await publish(key, revision).expect(409);
      expect((await check(key, revision).expect(200)).body.lastRun.stale).toBe(false);
      await publish(key, revision).expect(200);
    } finally {
      await owner.query('UPDATE platform_market_tariff SET revision=revision-1 WHERE singleton');
    }
  });
});
