import { INestApplication } from '@nestjs/common';
import { mkdtempSync, rmSync } from 'node:fs';
import { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { verifyPassword } from '../src/auth/password';
import { PrismaService } from '../src/db/prisma.service';
import { DEMO_OWNER_EMAIL, DEMO_OWNER_PHONE, DEMO_PASSWORD } from '../src/demo/demo-data';
import { demoInternals, demoState, removeDemo, runDemoSeed } from '../src/demo/demo-seed';
import { as, createTestApp } from './helpers';

/** Demo kurulumunun parola, yarıda kalma ve gece yarısı durumları; her biri örnek işletmeyi baştan kurar. */
describe('Demo verisi: yarıda kalan ve yeniden kurulan', () => {
  let app: INestApplication;
  let baseUrl: string;
  let db: PrismaService;
  // Uçlar gerçek saati kullanır (ör. sayım yalnızca bugün/dün): demo da gerçek saatle kurulur.
  const now = new Date();
  const today = demoInternals.localDay(now);

  const uploadDir = mkdtempSync(join(tmpdir(), 'demo-gorsel-'));
  const previousUploadDir = process.env.UPLOAD_DIR;

  beforeAll(async () => {
    process.env.UPLOAD_DIR = uploadDir;
    app = await createTestApp();
    await app.listen(0, '127.0.0.1');
    baseUrl = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
    db = app.get(PrismaService);
  }, 120_000);

  afterAll(async () => {
    await app.close();
    if (previousUploadDir === undefined) delete process.env.UPLOAD_DIR;
    else process.env.UPLOAD_DIR = previousUploadDir;
    rmSync(uploadDir, { recursive: true, force: true });
  });

  it('verilen parolalarla kurulunca belgelerdeki örnek parola hiçbir hesapta çalışmaz', async () => {
    const passwords = { owner: 'mavi kapı 4412', staff: 'sarı pencere 87' };
    const res = await runDemoSeed({ baseUrl, db, now, days: 3, scale: 0.05, reset: true, passwords });
    expect(res).toMatchObject({ created: true, password: passwords.owner });
    const rows = await db.run({}, (tx) => tx.$queryRaw<{ email: string; hash: string }[]>`SELECT email, password_hash AS hash FROM users WHERE email LIKE '%@kiyikahve.test'`);
    expect(rows).toHaveLength(20);
    for (const { email, hash } of rows) {
      expect(await verifyPassword(DEMO_PASSWORD, hash)).toBe(false);
      expect(await verifyPassword(email === DEMO_OWNER_EMAIL ? passwords.owner : passwords.staff, hash)).toBe(true);
    }
  }, 600_000);

  it('yarıda kalan kurulumu algılar, silip baştan kurar', async () => {
    await removeDemo(db);
    expect((await demoState(db)).kind).toBe('none');
    // Önceki kurulum hesabı açıp durmuş gibi: yalnızca kayıt var, bitti kaydı yok.
    await as(app, '')
      .post('/auth/signup')
      .send({ fullName: 'Yarım Demo', email: DEMO_OWNER_EMAIL, phone: DEMO_OWNER_PHONE, password: DEMO_PASSWORD, businessName: 'Yarım', branchName: 'Merkez', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(201);
    expect((await demoState(db)).kind).toBe('partial');
    const lines: string[] = [];
    const res = await runDemoSeed({ baseUrl, db, now, days: 3, scale: 0.05, log: (l) => lines.push(l) });
    expect(res.created).toBe(true);
    expect(lines.join('\n')).toMatch(/yarıda kalmış/);
    expect(await demoState(db)).toEqual({ kind: 'complete', accountId: res.accountId });
  }, 600_000);

  it('gece yarısını aşan kurulum tamamlanır; sahip e-postasını değiştirse de hesaba dokunulmaz', async () => {
    await removeDemo(db);
    // Kurulum dün başlamış, saat bugünü gösteriyor: gece yarısını aşan kurulumun aynısı.
    const res = await runDemoSeed({ baseUrl, db, now: new Date(now.getTime() - 86_400_000), days: 3, scale: 0.05 });
    expect(res.created).toBe(true);

    // Demo sahibi gerçek bir hesaba da davet edilmiş: sıfırlama hiçbir şey silmez.
    const other = (await as(app, '').post('/auth/signup')
      .send({ fullName: 'Başka Sahip', email: 'baska.sahip@ornek.test', phone: '05000000199', password: DEMO_PASSWORD, businessName: 'Başka İşletme', branchName: 'Merkez', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(201)).body;
    const demoOwner = (await db.run({}, (tx) => tx.user.findUniqueOrThrow({ where: { email: DEMO_OWNER_EMAIL }, select: { id: true } }))).id;
    const guest = await db.run({ accountId: other.account.id }, async (tx) => {
      const role = await tx.role.findFirstOrThrow({ where: { accountId: other.account.id, templateKey: 'STAFF' }, select: { id: true } });
      return tx.membership.create({ data: { accountId: other.account.id, userId: demoOwner, roleId: role.id }, select: { id: true } });
    });
    await expect(runDemoSeed({ baseUrl, db, now, days: 3, scale: 0.05, reset: true })).rejects.toThrow(/başka bir hesapta da üye/);
    expect(await db.run({ accountId: other.account.id }, (tx) => tx.account.count({ where: { id: other.account.id } }))).toBe(1);
    expect(await demoState(db)).toEqual({ kind: 'complete', accountId: res.accountId });
    await db.run({ accountId: other.account.id }, (tx) => tx.membership.delete({ where: { id: guest.id } }));

    // Sahip giriş e-postasını değiştirir (paneldeki olağan işlem). Komut yeniden çalışınca kişiler silinmemeli.
    await db.run({ userId: demoOwner }, (tx) => tx.user.update({ where: { id: demoOwner }, data: { email: 'yeni.sahip@ornek.test' } }));
    const people = () => db.run({ accountId: res.accountId }, (tx) => tx.membership.count({ where: { accountId: res.accountId } }));
    const before = await people();
    expect(before).toBe(20);
    expect((await runDemoSeed({ baseUrl, db, now, days: 3, scale: 0.05 })).created).toBe(false);
    expect(await people()).toBe(before);

    // Açıkça istenen silme değişen e-postayla da hesabı bulur, demo telefonunu bırakır, öteki hesaba dokunmaz.
    await removeDemo(db);
    expect((await demoState(db)).kind).toBe('none');
    expect(await db.run({}, (tx) => tx.user.count({ where: { phone: DEMO_OWNER_PHONE } }))).toBe(0);
    expect(await db.run({ accountId: other.account.id }, (tx) => tx.account.count({ where: { id: other.account.id } }))).toBe(1);
  }, 900_000);
});
