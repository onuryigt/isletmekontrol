/**
 * İndirme merkezi: sürüm yükleme yalnız platform yöneticisine; firma
 * kullanıcısı yalnız yayındaki ve modülü açık sürümü, kısa ömürlü imzalı
 * bağlantıyla indirir. SHA-256'yı sunucu hesaplar; indirme işlem kaydına geçer.
 */
import type { INestApplication } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from 'pg';
import request from 'supertest';

import { linkKeyFromEnv, signDownloadLink } from '../src/downloads/downloads';
import { totpCode } from '../src/platform/totp';
import { as, createTestApp, signup, testEnv, type SignedUp } from './helpers';

const cli = require('../scripts/platform-admin.js');

const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

describe('İndirme merkezi', () => {
  let app: INestApplication;
  let owner: Client;
  let admin: Record<string, string>;
  let dir: string;
  const zip = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), randomBytes(64 * 1024)]);
  const sha = createHash('sha256').update(zip).digest('hex');

  async function enroll(role: string) {
    const user = await signup(app);
    await cli.run(testEnv().ownerUrl, { command: 'ekle', email: user.email, role }, () => undefined);
    const login = as(app, user.token);
    const setup = await login.post('/platform/2fa/setup').send({ password: 'parola-12345' }).expect(200);
    const confirm = await login.post('/platform/2fa/confirm').send({ code: totpCode(setup.body.secret, new Date()) }).expect(200);
    return { Authorization: 'Bearer ' + user.token, 'X-Platform-Session': confirm.body.platformSession };
  }

  const server = () => app.getHttpServer();
  const tenant = (u: SignedUp) => as(app, u.token, u.accountId);
  const draft = (over: Record<string, unknown> = {}) => ({
    productKey: 'windows-kasa-' + randomBytes(3).toString('hex'), platform: 'windows', name: 'Windows kasa kurulumu',
    summary: 'Kasa bilgisayarına kurulur.', version: '1.0.0', notes: 'Zip dosyasını açın\nKurulum.bat çalıştırın', ...over,
  });
  const upload = (id: string, body: Buffer, name = 'Kasa-Kurulum-Windows-x64.zip', headers = admin) =>
    request(server()).put(`/platform/downloads/${id}/file`).query({ ad: name }).set(headers).set('Content-Type', 'application/octet-stream').send(body);

  async function published(over: Record<string, unknown> = {}) {
    const created = await request(server()).post('/platform/downloads').set(admin).send(draft(over)).expect(201);
    const up = await upload(created.body.id, zip).expect(200);
    expect(up.body.sha256).toBe(sha);
    await request(server()).post(`/platform/downloads/${created.body.id}/publish`).set(admin).send({}).expect(200);
    return created.body as { id: string; productKey: string };
  }

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'indirme-'));
    process.env.UPLOAD_DIR = dir;
    owner = new Client({ connectionString: testEnv().ownerUrl });
    await owner.connect();
    app = await createTestApp();
    admin = await enroll('yonetici');
  });
  afterAll(async () => {
    await app?.close();
    await owner?.end();
    rmSync(dir, { recursive: true, force: true });
  });

  it('yalnız yönetici sürüm açar ve dosya yükler; firma kullanıcısı ve destek ekibi yükleyemez', async () => {
    const user = await signup(app);
    await tenant(user).post('/platform/downloads').send(draft()).expect(403);
    const support = await enroll('destek');
    await request(server()).post('/platform/downloads').set(support).send(draft()).expect(403);
    const created = await request(server()).post('/platform/downloads').set(admin).send(draft()).expect(201);
    await upload(created.body.id, zip, 'a.zip', support).expect(403);
    await upload(created.body.id, zip, 'a.zip', { Authorization: 'Bearer ' + user.token, 'X-Account-Id': user.accountId }).expect(403);
    // Doğrudan veritabanı yazımı da RLS'e takılır (uygulama rolü, yönetici olmayan kişi).
    const appDb = new Client({ connectionString: testEnv().appUrl });
    await appDb.connect();
    try {
      await appDb.query('BEGIN');
      await appDb.query(`SELECT set_config('app.user_id', $1, true)`, [user.userId]);
      await expect(appDb.query(`UPDATE download_releases SET name='x' WHERE id=$1`, [created.body.id]).then(r => r.rowCount)).resolves.toBe(0);
      await appDb.query('ROLLBACK');
    } finally {
      await appDb.end();
    }
  });

  it('dosya adını, türünü denetler ve SHA-256yı sunucu hesaplar', async () => {
    const created = await request(server()).post('/platform/downloads').set(admin).send(draft({ requiredSku: 'YOK_BOYLE' })).expect(400);
    expect(created.body.message).toBeDefined();
    const { body } = await request(server()).post('/platform/downloads').set(admin).send(draft()).expect(201);
    await upload(body.id, zip, '../../etc/passwd').expect(400);
    await upload(body.id, zip, 'kurulum.sh').expect(400);
    await upload(body.id, Buffer.from('MZ-bu-zip-degil'), 'Kurulum.zip').expect(400);
    await request(server()).post(`/platform/downloads/${body.id}/publish`).set(admin).send({}).expect(409);
    const ok = await upload(body.id, zip, 'Kasa Kurulum ü.zip').expect(200);
    expect(ok.body).toMatchObject({ sha256: sha, sizeBytes: zip.length, fileName: 'Kasa-Kurulum-ü.zip', status: 'DRAFT' });
    const disk = await owner.query('SELECT sha256 FROM download_releases WHERE id=$1', [body.id]);
    expect(disk.rows[0].sha256).toBe(sha);
  });

  it('taslak görünmez; modülsüz hesapta kilitli ve 403; modül açılınca indirilir ve kayda geçer', async () => {
    const user = await signup(app);
    const hidden = (await request(server()).post('/platform/downloads').set(admin).send(draft()).expect(201)).body;
    await upload(hidden.id, zip).expect(200);
    expect((await tenant(user).get('/downloads').expect(200)).body.items.find((i: { id: string }) => i.id === hidden.id)).toBeUndefined();
    await tenant(user).post(`/downloads/${hidden.id}/link`).expect(404);

    const rel = await published({ requiredSku: 'BONUS' });
    const item = (await tenant(user).get('/downloads').expect(200)).body.items.find((i: { id: string }) => i.id === rel.id);
    expect(item).toMatchObject({ locked: true, requiredLabel: 'Prim ve hedef', sha256: sha, sizeBytes: zip.length, isCurrent: true });
    const denied = await tenant(user).post(`/downloads/${rel.id}/link`).expect(403);
    expect(denied.body.code).toBe('MODULE_DISABLED');
    await tenant(user).get(`/downloads/${rel.id}/qr`).expect(403);

    await tenant(user).put('/modules/BONUS').send({ enabled: true }).expect(200);
    expect((await tenant(user).get('/downloads').expect(200)).body.items.find((i: { id: string }) => i.id === rel.id).locked).toBe(false);
    const qr = await tenant(user).get(`/downloads/${rel.id}/qr`).expect(200);
    expect(qr.body.url).toContain('/panel/indirme?urun=' + rel.productKey);
    expect(qr.body.svg).toContain('<svg');
    // QR'ı açan telefon, paneli açan kişiyle aynı adreste oturum bulmalı; benzer ad bağlantıya giremez.
    const qrAt = async (host: string) => (await tenant(user).get(`/downloads/${rel.id}/qr`).set('Host', host).expect(200)).body.url as string;
    expect(await qrAt('app.roofpos.com')).toBe(`https://app.roofpos.com/panel/indirme?urun=${rel.productKey}`);
    expect(await qrAt('app.roofpos.com.example.com')).toBe(qr.body.url);
    expect(new URL(qr.body.url).host).not.toBe('app.roofpos.com');
    const link = await tenant(user).post(`/downloads/${rel.id}/link`).expect(200);
    expect(link.body.url).toMatch(/^\/downloads\/file\//);
    const file = await request(server()).get(link.body.url).buffer(true).parse(binary).expect(200);
    expect(file.headers['x-checksum-sha256']).toBe(sha);
    expect(file.headers['content-disposition']).toContain('attachment');
    expect(file.headers['content-type']).toBe('application/zip');
    expect(createHash('sha256').update(file.body as Buffer).digest('hex')).toBe(sha);
    const logs = await owner.query(`SELECT actor_user_id, entity_id, meta FROM audit_logs WHERE account_id=$1 AND action='download.downloaded'`, [user.accountId]);
    expect(logs.rows).toEqual([{ actor_user_id: user.userId, entity_id: rel.id, meta: expect.objectContaining({ version: '1.0.0', sha256: sha }) }]);

    // Modül kapatılınca daha önce verilmiş bağlantı da işe yaramaz.
    const again = await tenant(user).post(`/downloads/${rel.id}/link`).expect(200);
    await tenant(user).put('/modules/BONUS').send({ enabled: false }).expect(200);
    await request(server()).get(again.body.url).expect(403);
  });

  it('başka hesabın kullanıcısı hesap başlığıyla giremez; bağlantı değiştirilemez ve süresi dolar', async () => {
    const a = await signup(app);
    const b = await signup(app);
    const rel = await published();
    await as(app, b.token, a.accountId).post(`/downloads/${rel.id}/link`).expect(403);
    const link = (await tenant(a).post(`/downloads/${rel.id}/link`).expect(200)).body.url as string;
    // Başka hesaba ya da kişiye çevrilmiş jeton imzayı bozar.
    const forged = link.replace(a.accountId, b.accountId);
    await request(server()).get(forged).expect(404);
    await request(server()).get('/downloads/file/bozuk').expect(404);
    // Hesaptan çıkarılmış kişinin bağlantısı: b, a hesabının üyesi değil.
    const notMember = signDownloadLink(linkKeyFromEnv(), { releaseId: rel.id, accountId: a.accountId, userId: b.userId, exp: Math.floor(Date.now() / 1000) + 60 });
    await request(server()).get('/downloads/file/' + notMember).expect(403);
    const expired = signDownloadLink(linkKeyFromEnv(), { releaseId: rel.id, accountId: a.accountId, userId: a.userId, exp: Math.floor(Date.now() / 1000) - 1 });
    await request(server()).get('/downloads/file/' + expired).expect(410);
  });

  it('geri çekilen sürüm listeden düşer ve indirilemez; önceki sürüm güncel olur', async () => {
    const user = await signup(app);
    const first = await published();
    const second = (await request(server()).post('/platform/downloads').set(admin).send(draft({ productKey: first.productKey, version: '1.1.0' })).expect(201)).body;
    await upload(second.id, zip).expect(200);
    await request(server()).post(`/platform/downloads/${second.id}/publish`).set(admin).send({}).expect(200);
    let item = (await tenant(user).get('/downloads').expect(200)).body.items.find((i: { productKey: string }) => i.productKey === first.productKey);
    expect(item).toMatchObject({ id: second.id, version: '1.1.0', isCurrent: true });
    expect(item.older.map((o: { version: string }) => o.version)).toEqual(['1.0.0']);

    const link = (await tenant(user).post(`/downloads/${second.id}/link`).expect(200)).body.url;
    await request(server()).post(`/platform/downloads/${second.id}/withdraw`).set(admin).send({ reason: 'Hatalı paket' }).expect(200);
    await request(server()).get(link).expect(404);
    await tenant(user).post(`/downloads/${second.id}/link`).expect(404);
    item = (await tenant(user).get('/downloads').expect(200)).body.items.find((i: { productKey: string }) => i.productKey === first.productKey);
    expect(item).toMatchObject({ id: first.id, version: '1.0.0', isCurrent: true, older: [] });
    await request(server()).post(`/platform/downloads/${second.id}/publish`).set(admin).send({}).expect(409);
    await request(server()).delete(`/platform/downloads/${first.id}`).set(admin).expect(409);
  });
});
