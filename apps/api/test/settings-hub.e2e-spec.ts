import { AccountFileStorage } from '../src/account/account-files';
import { posKit } from './pos-helpers';
/**
 * 54. aşama: ayarlar merkezi ve işletme bilgileri (logo, adres, şirket türü,
 * şube çalışma saatleri). Hesaplar arası ayrım ve yetki denetimi.
 */
import { INestApplication } from '@nestjs/common';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, uniqueEmail } from './helpers';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

describe('Ayarlar merkezi ve işletme bilgileri', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let staff: { token: string };
  let uploadDir: string;
  const prevUpload = process.env.UPLOAD_DIR;
  const api = (p: { token: string }, account: SignedUp = A) => as(app, p.token, account.accountId);

  async function invite(roleName: string, units: object[], name: string) {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('ayar'), roleId: role.id, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken as string };
  }

  beforeAll(async () => {
    uploadDir = mkdtempSync(join(tmpdir(), 'ayar-'));
    process.env.UPLOAD_DIR = uploadDir;
    app = await createTestApp();
    A = await signup(app, 'Ayar Kafe');
    B = await signup(app, 'Başka Kafe');
    staff = await invite('Personel', [{ branchId: A.branchId }], 'Personel Kişi');
  });
  afterAll(async () => {
    await app.close();
    process.env.UPLOAD_DIR = prevUpload;
    rmSync(uploadDir, { recursive: true, force: true });
  });

  it('işletme adres, şirket türü ve iletişim bilgileri kaydedilir; geçersiz değer reddedilir', async () => {
    const res = await api(A)
      .patch(`/businesses/${A.businessId}`)
      .send({ companyType: 'LIMITED', address: ' Moda Cad. 1 ', city: 'İstanbul', district: 'Kadıköy', phone: '+90 216 000 00 00', contactEmail: 'Bilgi@Ornek.Test' })
      .expect(200);
    expect(res.body).toMatchObject({ companyType: 'LIMITED', address: 'Moda Cad. 1', city: 'İstanbul', district: 'Kadıköy', contactEmail: 'bilgi@ornek.test' });
    await api(A).patch(`/businesses/${A.businessId}`).send({ companyType: 'BASKA' }).expect(400);
    await api(A).patch(`/businesses/${A.businessId}`).send({ contactEmail: 'olmaz' }).expect(400);
    // Boş gönderilen alan temizlenir.
    const cleared = await api(A).patch(`/businesses/${A.businessId}`).send({ district: '' }).expect(200);
    expect(cleared.body.district).toBeNull();
    // Başka hesabın işletmesi görünmez.
    await api(B, B).patch(`/businesses/${A.businessId}`).send({ city: 'Ankara' }).expect(404);
  });

  it('PIN öncesi yalnız eşlenmiş işletmenin logosu okunur, iptal edilen cihaz erişemez', async () => {
    const { pairedTerminal, terminal } = posKit(() => app, () => A);
    const path = '/pos/terminal/logo';
    await request(app.getHttpServer()).get(path).expect(401);
    for (const owner of [A, B]) await api(owner, owner).put('/modules/POS').send({ enabled: true }).expect(200);
    const first = await pairedTerminal(A, A.branchId);
    const other = await pairedTerminal(B, B.branchId);
    await api(A).post(`/businesses/${A.businessId}/logo`).attach('file', PNG, 'logo.png').expect(200);
    const read = jest.spyOn(app.get(AccountFileStorage), 'read').mockRejectedValueOnce(new Error('temporary'));
    try {
      await terminal(first.deviceToken).get(path).expect(503);
    } finally {
      read.mockRestore();
    }
    const image = await terminal(first.deviceToken).get(path).expect(200);
    expect(image.headers['cache-control']).toContain('no-store');
    expect(image.body).toEqual(PNG);
    await terminal(other.deviceToken).get(path + '?businessId=' + A.businessId).expect(204);
    await api(A).delete(`/businesses/${A.businessId}/logo`).expect(200);
    await terminal(first.deviceToken).get(path).expect(204);
    await api(A).delete('/pos/terminals/' + first.id).expect(200);
    await terminal(first.deviceToken).get(path).expect(401);
  });

  it('logo yüklenir, okunur, değiştirilir ve kaldırılır; SVG ve büyük dosya reddedilir', async () => {
    await api(A).post(`/businesses/${A.businessId}/logo`).attach('file', SVG, 'logo.svg').expect(400);
    const big = await api(A).post(`/businesses/${A.businessId}/logo`).attach('file', Buffer.concat([PNG, Buffer.alloc(1024 * 1024)]), 'buyuk.png');
    expect(big.status).toBe(413);
    expect(big.body.code).toBe('FILE_TOO_LARGE');

    const up = await api(A).post(`/businesses/${A.businessId}/logo`).attach('file', PNG, 'logo.png').expect(200);
    expect(up.body.logoMime).toBe('image/png');
    const got = await api(A).get(`/businesses/${A.businessId}/logo`).expect(200);
    expect(got.headers['content-type']).toBe('image/png');
    expect(got.headers['content-security-policy']).toContain('sandbox');
    expect(Buffer.compare(got.body as Buffer, PNG)).toBe(0);

    // Personel işletme bilgisini düzenleyemez; başka hesap logoyu göremez.
    await api(staff).post(`/businesses/${A.businessId}/logo`).attach('file', PNG, 'logo.png').expect(403);
    await api(B, B).get(`/businesses/${A.businessId}/logo`).expect(404);
    await api(B, B).delete(`/businesses/${A.businessId}/logo`).expect(404);

    await api(A).delete(`/businesses/${A.businessId}/logo`).expect(200);
    await api(A).get(`/businesses/${A.businessId}/logo`).expect(404);

    const log = await api(A).get('/account/audit-logs?limit=20').expect(200);
    const actions = log.body.items.map((i: any) => i.action);
    expect(actions).toEqual(expect.arrayContaining(['business.logo_updated', 'business.logo_removed']));
  });

  it('şube çalışma saatleri: varsayılan, doğrulama, kayıt ve ciro hedefine aktarım', async () => {
    const empty = await api(A).get(`/branches/${A.branchId}/working-hours`).expect(200);
    expect(empty.body.configured).toBe(false);
    expect(empty.body.days).toHaveLength(7);
    expect(empty.body.days[0]).toMatchObject({ openMinute: 540, closeMinute: 1380, closed: false });

    const week = Array.from({ length: 7 }, (_, weekday) => ({ weekday, closed: weekday === 6, openMinute: 600, closeMinute: weekday === 4 ? 120 : 1380 }));
    await api(A).put(`/branches/${A.branchId}/working-hours`).send({ days: week.slice(0, 6) }).expect(400);
    await api(A).put(`/branches/${A.branchId}/working-hours`).send({ days: [...week.slice(0, 6), { ...week[0], weekday: 0 }] }).expect(400);
    await api(A).put(`/branches/${A.branchId}/working-hours`).send({ days: week.map((d) => (d.weekday === 1 ? { ...d, closeMinute: 600 } : d)) }).expect(400);
    await api(A).put(`/branches/${A.branchId}/working-hours`).send({ days: week.map((d) => (d.weekday === 1 ? { ...d, closeMinute: 1440 } : d)) }).expect(400);

    // Ciro hedefi önce 9-23 olarak kurulur; saatler kaydedilince 10-23 olur.
    await api(A).put(`/sales-targets/${A.branchId}`).send({ dailyAmounts: [1000, 1000, 1000, 1000, 1000, 1000, 0] }).expect(200);

    const saved = await api(A).put(`/branches/${A.branchId}/working-hours`).send({ days: week }).expect(200);
    expect(saved.body.configured).toBe(true);
    expect(saved.body.days[6].closed).toBe(true);
    // Cuma 02:00'de kapanıyor: kesim saati önerisi 2, kendisi değişmez.
    expect(saved.body.suggestedCutoffHour).toBe(2);
    expect(saved.body.dayCutoffHour).toBeNull();
    expect(saved.body.salesTargetSynced).toBe(true);
    expect(saved.body.salesTarget).toEqual({ openHour: 10, closeHour: 23 });

    // Personel görür ama değiştiremez; başka hesap göremez.
    const seen = await api(staff).get(`/branches/${A.branchId}/working-hours`).expect(200);
    expect(seen.body.canEdit).toBe(false);
    await api(staff).put(`/branches/${A.branchId}/working-hours`).send({ days: week }).expect(403);
    await api(B, B).get(`/branches/${A.branchId}/working-hours`).expect(404);
    await api(B, B).put(`/branches/${A.branchId}/working-hours`).send({ days: week }).expect(404);
  });

  it('ayar özeti: sayılar izne göre, son değişiklikler yalnız işlem geçmişini görene', async () => {
    const owner = await api(A).get('/settings/overview').expect(200);
    expect(owner.body.counts).toMatchObject({ businesses: 1, branches: 1, branchWorkingHours: 1 });
    expect(owner.body.counts.roles).toBeGreaterThan(0);
    expect(owner.body.modules.length).toBeGreaterThan(0);
    expect(owner.body.recentChanges.map((c: any) => c.action)).toContain('branch.working_hours_updated');
    expect(owner.body.branches[0]).toMatchObject({ id: A.branchId, workingHoursConfigured: true });

    const s = await api(staff).get('/settings/overview').expect(200);
    expect(s.body.counts.roles).toBeUndefined();
    expect(s.body.recentChanges).toBeNull();
    expect(s.body.modules).toBeNull();

    // Başka hesabın özeti kendi verisini sayar.
    const other = await api(B, B).get('/settings/overview').expect(200);
    expect(other.body.counts.branchWorkingHours).toBe(0);
    expect(other.body.recentChanges.map((c: any) => c.action)).not.toContain('branch.working_hours_updated');
  });
});
