/**
 * İki adres aynı sunucudan yayınlanırken bağlantılar: roofpos.com üzerinden
 * gelen kişinin QR'ı ve e-postası app.roofpos.com'u, eski adresten gelenin
 * bağlantısı `APP_URL`'i açar. Benzer ya da sahte ad bağlantıya giremez.
 */
import { INestApplication } from '@nestjs/common';
import * as QRCode from 'qrcode';
import request from 'supertest';

import { MemoryMailSender } from '../src/mail/mail';
import { createTestApp, signup, SignedUp, uniqueEmail } from './helpers';
import { posKit } from './pos-helpers';

const OLD = 'https://kasa.example.com';
const NEW = 'https://app.roofpos.com';

describe('Roof POS bağlantı adresleri', () => {
  const mail = new MemoryMailSender();
  const saved = process.env.APP_URL;
  let app: INestApplication;
  let A: SignedUp;
  let deviceToken: string;
  const kit = posKit(() => app, () => A);
  const post = (host: string, path: string, token: string) =>
    request(app.getHttpServer()).post(path).set('Host', host).set('Authorization', `Bearer ${token}`).set('X-Account-Id', A.accountId);

  beforeAll(async () => {
    process.env.APP_URL = OLD;
    app = await createTestApp({ mail });
    A = await signup(app, 'Bağlantı Kafe');
    await kit.api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    deviceToken = (await kit.pairedTerminal(A, A.branchId)).deviceToken;
  });
  afterAll(async () => {
    if (saved === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = saved;
    await app.close();
  });

  /** Gönderim isteği bekletmez; gelen son e-posta kısa süre beklenir. */
  async function lastMail(to: string, before: number) {
    for (let i = 0; i < 100; i++) {
      const found = mail.sent.slice(before).find((m) => m.to === to);
      if (found) return found.text;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error('E-posta gelmedi: ' + to);
  }

  it.each([
    ['pos.roofpos.com', NEW], ['app.roofpos.com', NEW], ['APP.roofpos.com:443', NEW],
    ['kasa.example.com', OLD], ['app.roofpos.com.example.com', OLD], ['benimroofpos.com', OLD],
  ])('%s: telefonda açılacak kodlar %s adresini taşır', async (host, base) => {
    const login = (await post(host, '/pos/terminal/qr', deviceToken).expect(201)).body;
    expect(login.svg).toBe(await QRCode.toString(`${base}/m/pos-giris#${login.token}`, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' }));

    const made = (await kit.api(A).post('/kiosks').send({ branchId: A.branchId, name: host.slice(0, 20) }).expect(201)).body;
    const kiosk = (await request(app.getHttpServer()).post('/kiosk/pair').send({ code: made.pairingCode }).expect(200)).body;
    const qr = (await request(app.getHttpServer()).get('/kiosk/qr').set('Host', host).set('Authorization', `Bearer ${kiosk.deviceToken}`).expect(200)).body;
    expect(qr.url).toBe(`${base}/m/qr#${qr.token}`);
  });

  it('istemcinin yazdığı X-Forwarded-Host adresi değiştirmez', async () => {
    const login = (await post('kasa.example.com', '/pos/terminal/qr', deviceToken).set('X-Forwarded-Host', 'app.roofpos.com').expect(201)).body;
    expect(login.svg).toBe(await QRCode.toString(`${OLD}/m/pos-giris#${login.token}`, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' }));
  });

  it.each([['app.roofpos.com', NEW], ['kasa.example.com', OLD]])('%s: doğrulama, parola, e-posta değişikliği ve davet bağlantıları %s adresini açar', async (host, base) => {
    const at = () => mail.sent.length;
    let before = at();
    const email = uniqueEmail('yeni');
    await request(app.getHttpServer()).post('/auth/signup').set('Host', host)
      .send({ fullName: 'Yeni Sahip', email, phone: '+90555' + String(Math.floor(Math.random() * 1e7)).padStart(7, '0'), password: 'parola-12345', businessName: 'Yeni Kafe', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(201);
    expect(await lastMail(email, before)).toContain(`${base}/eposta-dogrula#`);

    before = at();
    await request(app.getHttpServer()).post('/auth/password/forgot').set('Host', host).send({ email: A.email }).expect(200);
    expect(await lastMail(A.email, before)).toContain(`${base}/sifre-yenile#`);

    before = at();
    const next = uniqueEmail('degisen');
    await post(host, '/me/email-change', A.token).send({ newEmail: next, currentPassword: 'parola-12345' }).expect(200);
    expect(await lastMail(next, before)).toContain(`${base}/eposta-degistir#`);

    before = at();
    const role = (await kit.api(A).get('/roles').expect(200)).body.find((r: { name: string }) => r.name === 'Personel');
    const guest = uniqueEmail('davetli');
    await post(host, '/invitations', A.token).send({ email: guest, roleId: role.id, units: [{ branchId: A.branchId }] }).expect(201);
    expect(await lastMail(guest, before)).toContain(`${base}/davet#`);
  });
});
