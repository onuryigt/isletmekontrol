/**
 * rapor3: arka planda hazırlanan rapor dosyaları ve e-postayla rapor aboneliği.
 * Dosya kuyruğu hazır olur ve indirilir; abonelik kurulur, önizlenir, deneme
 * gönderimi sahte posta sağlayıcısıyla teslim kaydına düşer, zamanlayıcı aynı
 * dönemi iki kez göndermez. Başka hesap ve yetkisiz kişi göremez.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import type { MemoryMailSender as Memory } from '../src/mail/mail';
import { addTillPerson, as, createTestApp, pauseOtherReportSubscriptions, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const DAY = 86_400_000;
const istDay = (offset: number) => new Date(Date.now() + 3 * 3_600_000 - offset * DAY).toISOString().slice(0, 10);
const ist = (day: string, time: string) => `${day}T${time}:00+03:00`;

describe('rapor3: rapor dosyaları ve e-posta abonelikleri', () => {
  let app: INestApplication;
  let mail: Memory;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let kmgr: { token: string; email: string };

  const D1 = istDay(1);
  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);

  async function invite(roleName: string, units: object[], name: string) {
    const roles = await api(A).get('/roles').expect(200);
    const roleId = roles.body.find((r: { name: string }) => r.name === roleName).id;
    const email = uniqueEmail('rapor3');
    const inv = await api(A).post('/invitations').send({ email, roleId, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken as string, email };
  }

  async function waitFile(id: string, who: { token: string } = A) {
    for (let i = 0; i < 60; i += 1) {
      const r = await api(who).get(`/report-files/${id}`).expect(200);
      if (r.body.status === 'READY' || r.body.status === 'FAILED') return r.body;
      await new Promise((res) => setTimeout(res, 100));
    }
    throw new Error('Dosya hazırlanmadı.');
  }

  beforeAll(async () => {
    const { MemoryMailSender } = await import('../src/mail/mail');
    mail = new MemoryMailSender();
    app = await createTestApp({ mail });
    A = await signup(app, 'Rapor Kafe');
    B = await signup(app, 'Başka Kafe');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    kmgr = await invite('Şube Müdürü', [{ branchId: kadikoyId }], 'Müdür Kadıköy');
    const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: 'Kasa', kind: 'API' }).expect(201);
    const key = (await api(A).post(`/sales-sources/${src.body.id}/keys`).send({ branchId: A.branchId, name: 'Kasa' }).expect(201)).body.key as string;
    await request(app.getHttpServer())
      .post('/integrations/sales')
      .set('Authorization', `Bearer ${key}`)
      .send({
        sales: [
          { externalId: 'R1', receiptNo: '1', soldAt: ist(D1, '12:40'), total: 260, items: [{ name: 'Latte', quantity: 2, unitPrice: 80, category: 'Kahve' }, { name: 'Kek', quantity: 1, unitPrice: 100, category: 'Tatlı' }], payments: [{ method: 'Nakit', amount: 260 }] },
          { externalId: 'R2', receiptNo: '2', soldAt: ist(D1, '19:00'), total: 150, items: [{ name: 'Pizza', quantity: 1, unitPrice: 150, category: 'Yemek' }], payments: [{ method: 'Kredi Kartı', amount: 150 }] },
        ],
      })
      .expect(200);
  });

  afterAll(async () => {
    await app.close();
  });

  describe('rapor dosyaları', () => {
    let fileId: string;

    it('kuyruğa alınır, hazır olur ve indirilir', async () => {
      const created = await api(A).post('/report-files').send({ slug: 'sell-counts', format: 'xlsx', params: { from: D1, to: D1 } }).expect(201);
      expect(created.body).toMatchObject({ slug: 'sell-counts', format: 'xlsx', title: 'Satış sayıları' });
      expect(['PENDING', 'RUNNING', 'READY']).toContain(created.body.status);
      fileId = created.body.id;
      const ready = await waitFile(fileId);
      expect(ready.status).toBe('READY');
      expect(ready.sizeBytes).toBeGreaterThan(100);
      expect(ready.fileName).toMatch(/\.xlsx$/);
      const dl = await api(A)
        .get(`/report-files/${fileId}/download`)
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        })
        .expect(200);
      expect(dl.headers['content-type']).toContain('spreadsheetml');
      expect((dl.body as Buffer).subarray(0, 2).toString()).toBe('PK');
      expect((dl.body as Buffer).length).toBe(ready.sizeBytes);
    });

    it('CSV de hazırlanır; liste tür ve biçime göre süzülür', async () => {
      const csv = await api(A).post('/report-files').send({ slug: 'ledger', format: 'csv', params: { from: D1, to: D1 } }).expect(201);
      const done = await waitFile(csv.body.id);
      expect(done.status).toBe('READY');
      const text = await api(A).get(`/report-files/${csv.body.id}/download`).expect(200);
      expect(text.text).toContain('Toplam');
      const all = await api(A).get('/report-files').expect(200);
      expect(all.body.items.length).toBe(2);
      expect(all.body.counts.READY).toBe(2);
      expect(all.body.totalBytes).toBeGreaterThan(0);
      const onlyCsv = await api(A).get('/report-files').query({ format: 'csv' }).expect(200);
      expect(onlyCsv.body.items.map((f: { slug: string }) => f.slug)).toEqual(['ledger']);
      const bySlug = await api(A).get('/report-files').query({ slug: 'sell-counts' }).expect(200);
      expect(bySlug.body.items).toHaveLength(1);
      const cat = await api(A).get('/report-files/catalog').expect(200);
      expect(cat.body.some((c: { slug: string }) => c.slug === 'ledger-day')).toBe(false);
    });

    it('geçersiz süzgeç ve bilinmeyen rapor reddedilir', async () => {
      await api(A).post('/report-files').send({ slug: 'yok-boyle', format: 'csv' }).expect(404);
      await api(A).post('/report-files').send({ slug: 'ledger', format: 'docx' }).expect(400);
      await api(A).post('/report-files').send({ slug: 'ledger', format: 'csv', params: { from: '21-12-2026' } }).expect(400);
      await api(A).post('/report-files').send({ slug: 'ledger', format: 'csv', params: { hacker: '1' } }).expect(400);
    });

    it('yetkisi olmayan şube süzgeci dosyayı hata ile bitirir; başkasının dosyası görünmez', async () => {
      const own = await api(kmgr).post('/report-files').send({ slug: 'ledger', format: 'csv', params: { from: D1, to: D1, branchId: A.branchId } }).expect(201);
      const failed = await waitFile(own.body.id, kmgr);
      expect(failed.status).toBe('FAILED');
      expect(failed.error).toBeTruthy();
      await api(kmgr).get(`/report-files/${own.body.id}/download`).expect(409);
      // Şube müdürü sahibin dosyasını göremez; sahip herkesinkini görür.
      await api(kmgr).get(`/report-files/${fileId}`).expect(404);
      await api(kmgr).get(`/report-files/${fileId}/download`).expect(404);
      expect((await api(kmgr).get('/report-files').expect(200)).body.items).toHaveLength(1);
      expect((await api(A).get('/report-files').expect(200)).body.items.length).toBe(3);
    });

    it('başka hesap göremez, indiremez, silemez', async () => {
      await api(B, B).get(`/report-files/${fileId}`).expect(404);
      await api(B, B).get(`/report-files/${fileId}/download`).expect(404);
      await api(B, B).delete(`/report-files/${fileId}`).expect(404);
      expect((await api(B, B).get('/report-files').expect(200)).body.items).toEqual([]);
    });

    it('silinir ve işlem kaydına düşer', async () => {
      await api(A).delete(`/report-files/${fileId}`).expect(204);
      await api(A).get(`/report-files/${fileId}`).expect(404);
      const log = await api(A).get('/audit-trail').query({ action: 'report.' }).expect(200);
      const actions = (log.body.items ?? log.body).map((l: { action: string }) => l.action);
      expect(actions).toEqual(expect.arrayContaining(['report.file_requested', 'report.file_downloaded', 'report.file_deleted']));
    });

    it('zamanlayıcı süresi dolan dosyayı siler', async () => {
      const { ReportDeliveryScheduler } = await import('../src/report-delivery/report-delivery.scheduler');
      await app.get(ReportDeliveryScheduler).tick(new Date(Date.now() + 8 * DAY));
      expect((await api(A).get('/report-files').expect(200)).body.items).toEqual([]);
    });
  });

  describe('e-posta abonelikleri', () => {
    let subId: string;
    let ownerMemberId: string;
    let kmgrMemberId: string;
    const external = 'muhasebe@ornek.test';

    const body = (over: object = {}) => ({ name: 'Günlük ciro', sections: ['totals', 'branches', 'products', 'payments'], frequency: 'DAILY', sendHour: 8, memberIds: [ownerMemberId], emails: [external], ...over });

    beforeAll(async () => {
      const rec = await api(A).get('/report-subscriptions/recipients').expect(200);
      ownerMemberId = rec.body.find((r: { email: string }) => r.email === A.email).id;
      kmgrMemberId = rec.body.find((r: { email: string }) => r.email === kmgr.email).id;
      expect(rec.body.every((r: { canSeeSales: boolean }) => r.canSeeSales)).toBe(true);
    });

    it('katalog bölümleri ve günleri verir', async () => {
      const cat = await api(A).get('/report-subscriptions/catalog').expect(200);
      expect(cat.body.sections.map((s: { key: string }) => s.key)).toContain('totals');
      expect(cat.body.weekdays).toHaveLength(7);
    });

    it('doğrulama: alıcı, gün, bölüm ve kapsam', async () => {
      await api(A).post('/report-subscriptions').send(body({ memberIds: [], emails: [] })).expect(400);
      await api(A).post('/report-subscriptions').send(body({ frequency: 'WEEKLY' })).expect(400);
      await api(A).post('/report-subscriptions').send(body({ sections: [] })).expect(400);
      await api(A).post('/report-subscriptions').send(body({ emails: ['adres-degil'] })).expect(400);
      await api(A).post('/report-subscriptions').send(body({ sendHour: 24 })).expect(400);
      await api(A).post('/report-subscriptions').send(body({ timeZone: 'Olmayan/Yer' })).expect(400);
      // Kadıköy müdürü bütün hesabın özetine alıcı olamaz.
      const r = await api(A).post('/report-subscriptions').send(body({ memberIds: [kmgrMemberId] })).expect(400);
      expect(r.body.message).toContain('Müdür Kadıköy');
    });

    it('kurulur ve önizleme e-postayı göndermeden gösterir', async () => {
      const created = await api(A).post('/report-subscriptions').send(body()).expect(201);
      subId = created.body.id;
      expect(created.body).toMatchObject({ active: true, frequency: 'DAILY', sendHour: 8, timeZone: 'Europe/Istanbul', scheduleLabel: 'Her gün 08:00', editable: true });
      expect(new Date(created.body.nextRunAt).getTime()).toBeGreaterThan(Date.now());
      const before = mail.sent.length;
      const pv = await api(A).get(`/report-subscriptions/${subId}/preview`).expect(200);
      expect(pv.body.subject).toContain('Günlük ciro');
      expect(pv.body.text).toContain('Net ciro');
      expect(pv.body.html).toContain('<table');
      expect(pv.body.recipients).toHaveLength(2);
      const draft = await api(A).post('/report-subscriptions/preview').send(body({ name: 'Taslak', sections: ['products'] })).expect(200);
      expect(draft.body.subject).toContain('Taslak');
      expect(draft.body.text).toContain('EN ÇOK SATAN');
      expect(mail.sent.length).toBe(before);
    });

    it('şimdi gönder (deneme) sahte sağlayıcıyla gider ve teslim kaydına düşer', async () => {
      const before = mail.sent.length;
      const res = await api(A).post(`/report-subscriptions/${subId}/test`).expect(200);
      expect(res.body.results.map((r: { status: string }) => r.status)).toEqual(['SENT', 'SENT']);
      const out = mail.sent.slice(before);
      expect(out.map((m) => m.to).sort()).toEqual([A.email.toLowerCase(), external].sort());
      expect(out[0].subject.startsWith('[Deneme] ')).toBe(true);
      expect(out[0].text).toContain('Latte');
      // Dünkü satışlar özetlenir: 260 + 150 = 410 TL.
      expect(out[0].text).toContain('410,00 TL');
      // s-rapor: özet XLSX eki olarak da gider (ZIP imzası "PK").
      expect(out[0].attachments?.[0].filename).toMatch(/^Gunluk-ciro_\d{4}-\d{2}-\d{2}\.xlsx$/);
      expect(out[0].attachments?.[0].content.subarray(0, 2).toString()).toBe('PK');
      const del = await api(A).get(`/report-subscriptions/${subId}/deliveries`).expect(200);
      expect(del.body).toHaveLength(2);
      expect(del.body.every((d: { status: string; isTest: boolean }) => d.status === 'SENT' && d.isTest)).toBe(true);
      expect(del.body[0].periodFrom).toBe(D1);
      await api(A).post(`/report-subscriptions/${subId}/test`).expect(429);
    });

    it('zamanlayıcı zamanı gelince gönderir, aynı dönemi iki kez göndermez', async () => {
      const { ReportDeliveryScheduler } = await import('../src/report-delivery/report-delivery.scheduler');
      const sub = (await api(A).get('/report-subscriptions').expect(200)).body.find((s: { id: string }) => s.id === subId);
      const at = new Date(new Date(sub.nextRunAt).getTime() + 60_000);
      await pauseOtherReportSubscriptions(A.accountId);
      const before = mail.sent.length;
      await app.get(ReportDeliveryScheduler).tick(at);
      expect(mail.sent.length - before).toBe(2);
      await app.get(ReportDeliveryScheduler).tick(at);
      expect(mail.sent.length - before).toBe(2);
      const after = (await api(A).get('/report-subscriptions').expect(200)).body.find((s: { id: string }) => s.id === subId);
      expect(after.lastStatus).toBe('SENT');
      expect(new Date(after.nextRunAt).getTime()).toBeGreaterThan(at.getTime());
      const del = await api(A).get(`/report-subscriptions/${subId}/deliveries`).expect(200);
      expect(del.body.filter((d: { isTest: boolean }) => !d.isTest)).toHaveLength(2);
    });

    it('sağlayıcı hata verirse teslim kaydına hata yazılır', async () => {
      const send = mail.send.bind(mail);
      mail.send = async () => {
        throw new Error('Resend e-posta isteği başarısız: HTTP 500');
      };
      try {
        const { AccessService } = await import('../src/access/access.service');
        const { ReportSubscriptionsService } = await import('../src/report-delivery/report-subscriptions.service');
        const loaded = await app.get(AccessService).load(A.userId, A.accountId);
        if (!loaded.ok) throw new Error('Yetki yüklenemedi.');
        // Deneme bekleme süresini aşmak için "şimdi" beş dakika ileride.
        await app.get(ReportSubscriptionsService).sendTest(loaded.access, subId, new Date(Date.now() + 5 * 60_000));
      } finally {
        mail.send = send;
      }
      const del = await api(A).get(`/report-subscriptions/${subId}/deliveries`).expect(200);
      const failed = del.body.filter((d: { status: string }) => d.status === 'FAILED');
      expect(failed).toHaveLength(2);
      expect(failed[0].error).toContain('HTTP 500');
    });

    it('düzenlenir, kapatılır, açılır; işlem kaydına düşer', async () => {
      const upd = await api(A).put(`/report-subscriptions/${subId}`).send(body({ name: 'Haftalık ciro', frequency: 'WEEKLY', weekday: 1, sendHour: 9 })).expect(200);
      expect(upd.body.scheduleLabel).toBe('Her Pazartesi 09:00');
      const off = await api(A).patch(`/report-subscriptions/${subId}/active`).send({ active: false }).expect(200);
      expect(off.body.active).toBe(false);
      expect(off.body.nextRunAt).toBeNull();
      const on = await api(A).patch(`/report-subscriptions/${subId}/active`).send({ active: true }).expect(200);
      expect(on.body.active).toBe(true);
      const log = await api(A).get('/audit-trail').query({ action: 'report.' }).expect(200);
      const actions = (log.body.items ?? log.body).map((l: { action: string }) => l.action);
      expect(actions).toEqual(expect.arrayContaining(['report.subscription_created', 'report.subscription_updated', 'report.subscription_toggled', 'report.subscription_test_sent']));
    });

    it('şube müdürü dış adres ekleyemez, yalnız kendi aboneliğini görür', async () => {
      await api(kmgr).post('/report-subscriptions').send(body({ memberIds: [kmgrMemberId], emails: [external], branchId: kadikoyId })).expect(403);
      await api(kmgr).post('/report-subscriptions').send(body({ memberIds: [kmgrMemberId], emails: [], branchId: A.branchId })).expect(403);
      const own = await api(kmgr).post('/report-subscriptions').send(body({ memberIds: [kmgrMemberId], emails: [], branchId: kadikoyId })).expect(201);
      expect(own.body.branchId).toBe(kadikoyId);
      const list = await api(kmgr).get('/report-subscriptions').expect(200);
      expect(list.body.map((s: { id: string }) => s.id)).toEqual([own.body.id]);
      await api(kmgr).get(`/report-subscriptions/${subId}/preview`).expect(404);
      await api(kmgr).put(`/report-subscriptions/${subId}`).send(body()).expect(404);
      // Sahip hepsini görür.
      expect((await api(A).get('/report-subscriptions').expect(200)).body).toHaveLength(2);
    });

    it('e-postasız kasa personeli alıcı seçeneklerinde yoktur ve alıcı yapılamaz; kayıtta kalmışsa atlanır', async () => {
      // Satışları görebilen bir rolde bile rapor gönderilemez: adresi yoktur.
      const till = await addTillPerson(A, 'Kasım Kasa', { roleName: 'Şube Müdürü' });
      const rec = await api(A).get('/report-subscriptions/recipients').expect(200);
      expect(rec.body.map((r: { id: string }) => r.id)).toContain(ownerMemberId);
      expect(rec.body.map((r: { id: string }) => r.id)).not.toContain(till.membershipId);
      await api(A).post('/report-subscriptions').send(body({ memberIds: [till.membershipId], branchId: A.branchId })).expect(400);

      const created = await api(A).post('/report-subscriptions').send(body({ name: 'Kasa denemesi', emails: [] })).expect(201);
      const db = new Client({ connectionString: testEnv().ownerUrl });
      await db.connect();
      try {
        await db.query('UPDATE report_subscriptions SET member_ids = array_append(member_ids, $2) WHERE id = $1', [created.body.id, till.membershipId]);
      } finally {
        await db.end();
      }
      const before = mail.sent.length;
      const res = await api(A).post(`/report-subscriptions/${created.body.id}/test`).expect(200);
      expect(res.body.results).toEqual([
        expect.objectContaining({ recipient: A.email.toLowerCase(), status: 'SENT' }),
        expect.objectContaining({ status: 'SKIPPED', error: 'Kullanıcının e-posta adresi yok.' }),
      ]);
      expect(mail.sent.slice(before).map((m) => m.to)).toEqual([A.email.toLowerCase()]);
      await api(A).delete(`/report-subscriptions/${created.body.id}`).expect(204);
    });

    it('başka hesap göremez, değiştiremez, gönderemez', async () => {
      expect((await api(B, B).get('/report-subscriptions').expect(200)).body).toEqual([]);
      await api(B, B).get(`/report-subscriptions/${subId}/preview`).expect(404);
      await api(B, B).get(`/report-subscriptions/${subId}/deliveries`).expect(404);
      await api(B, B).post(`/report-subscriptions/${subId}/test`).expect(404);
      await api(B, B).delete(`/report-subscriptions/${subId}`).expect(404);
      // A'nın üyesini B'nin aboneliğine alıcı yapamaz.
      await api(B, B).post('/report-subscriptions').send(body({ emails: [] })).expect(400);
    });

    it('silinir; teslim kayıtları da gider', async () => {
      await api(A).delete(`/report-subscriptions/${subId}`).expect(204);
      await api(A).get(`/report-subscriptions/${subId}/deliveries`).expect(404);
      const log = await api(A).get('/audit-trail').query({ action: 'report.' }).expect(200);
      expect((log.body.items ?? log.body).map((l: { action: string }) => l.action)).toContain('report.subscription_deleted');
    });
  });
});
