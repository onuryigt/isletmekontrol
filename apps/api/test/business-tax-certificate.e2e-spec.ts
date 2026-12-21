/**
 * İşletme bilgileri: vergi levhası dosyası (PDF ya da görsel). Yetki, hesaplar
 * arası yalıtım, dosya türü/boyutu denetimi, güvenli başlıklar ve denetim kaydı.
 */
import { INestApplication } from '@nestjs/common';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, uniqueEmail } from './helpers';

const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(64, 0x20)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const HTML = Buffer.from('<html><script>alert(1)</script></html>');

describe('İşletme vergi levhası', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let staff: { token: string };
  let uploadDir: string;
  const prevUpload = process.env.UPLOAD_DIR;
  const api = (p: { token: string }, account: SignedUp = A) => as(app, p.token, account.accountId);
  const path = () => `/businesses/${A.businessId}/tax-certificate`;

  beforeAll(async () => {
    uploadDir = mkdtempSync(join(tmpdir(), 'levha-'));
    process.env.UPLOAD_DIR = uploadDir;
    app = await createTestApp();
    A = await signup(app, 'Levha Kafe');
    B = await signup(app, 'Öbür Kafe');
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === 'Personel');
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('levha'), roleId: role.id, units: [{ branchId: A.branchId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: 'Personel Kişi', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    staff = { token: acc.body.accessToken };
  });
  afterAll(async () => {
    await app.close();
    process.env.UPLOAD_DIR = prevUpload;
    rmSync(uploadDir, { recursive: true, force: true });
  });

  it('yüklenir, okunur, değiştirilir ve kaldırılır; yanlış tür ve büyük dosya reddedilir', async () => {
    await api(A).get(path()).expect(404);
    await api(A).post(path()).attach('file', HTML, 'levha.pdf').expect(400);
    const big = await api(A).post(path()).attach('file', Buffer.concat([PDF, Buffer.alloc(5 * 1024 * 1024)]), 'buyuk.pdf');
    expect(big.status).toBe(413);
    expect(big.body.code).toBe('FILE_TOO_LARGE');

    const up = await api(A).post(path()).attach('file', PDF, 'levha.pdf').expect(200);
    expect(up.body.taxCertificateMime).toBe('application/pdf');
    const got = await api(A).get(path()).expect(200);
    expect(got.headers['content-type']).toBe('application/pdf');
    expect(got.headers['content-security-policy']).toContain('sandbox');
    expect(got.headers['cache-control']).toContain('no-store');

    // Görselle değiştirilince eski dosya diskten silinir.
    const again = await api(A).post(path()).attach('file', PNG, 'levha.png').expect(200);
    expect(again.body.taxCertificateMime).toBe('image/png');
    const dir = join(uploadDir, A.accountId, 'settings', 'tax-certificate', A.businessId);
    expect(readdirSync(dir)).toHaveLength(1);

    // Personel değiştiremez; başka hesap göremez ve silemez.
    await api(staff).post(path()).attach('file', PDF, 'levha.pdf').expect(403);
    await api(B, B).get(path()).expect(404);
    await api(B, B).delete(path()).expect(404);

    await api(A).delete(path()).expect(200);
    await api(A).get(path()).expect(404);
    expect(readdirSync(dir)).toHaveLength(0);

    const log = await api(A).get('/account/audit-logs?limit=20').expect(200);
    const actions = log.body.items.map((i: any) => i.action);
    expect(actions).toEqual(expect.arrayContaining(['business.tax_certificate_updated', 'business.tax_certificate_removed']));
  });
});
