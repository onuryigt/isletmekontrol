/**
 * Kapanış turu (k-kredi): yapay zekâ kredisi satın alma, davet yenileme,
 * ciro hedefi içe/dışa aktarma, onay taleplerinde sunucu süzgeci.
 * Ödeme sahte sağlayıcıyla alınır; para çekilmez.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { OwnKeysService } from '../src/ai/own-key/own-keys.service';
import { FakePaymentProvider } from '../src/billing/payment-provider';
import { MemoryMailSender } from '../src/mail/mail';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail, uniqueVkn } from './helpers';

const PROFILE = {
  partyType: 'CORPORATE',
  name: 'Kredi Gıda Ltd. Şti.',
  taxOffice: 'Kadıköy',
  address: 'Örnek Mah. Deneme Sok. No: 1',
  city: 'İstanbul',
  email: 'fatura@ornek.test',
};

describe('k-kredi', () => {
  let app: INestApplication;
  let db: Client;
  let payments: FakePaymentProvider;
  let mail: MemoryMailSender;
  let A: SignedUp;
  let B: SignedUp;
  const api = (who: { token: string; accountId: string }) => as(app, who.token, who.accountId);

  beforeAll(async () => {
    payments = new FakePaymentProvider('succeed', 'k-kredi-sir');
    mail = new MemoryMailSender();
    app = await createTestApp({ payments, mail });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Kredi Kafe');
    B = await signup(app, 'Başka Kafe');
    for (const who of [A, B]) await api(who).put('/modules/AI').send({ enabled: true }).expect(200);
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  describe('yapay zekâ kredisi satın alma', () => {
    it('paketler fiyat, tahmini süre ve öneriyle gelir; fatura bilgisi yoksa satın alma durur', async () => {
      const r = await api(A).get('/ai/credit-packs').expect(200);
      expect(r.body.hidden).toBe(false);
      expect(r.body.canBuy).toBe(true);
      expect(r.body.packs.map((p: any) => p.key)).toEqual(['S', 'M', 'L']);
      const m = r.body.packs.find((p: any) => p.key === 'M');
      expect(m.totalKurus).toBe(m.netKurus + m.taxKurus);
      expect(m.credits + m.bonus).toBe(2200);
      // Kullanım yok: ücretsiz kredi yetiyor, öneri yok.
      expect(m.daysCovered).toBeNull();
      expect(r.body.recommended).toBeNull();
      const res = await api(A).post('/ai/credit-packs/purchase').send({ pack: 'S' });
      expect(res.status).toBe(400);
    });

    it('ödeme alınınca kredi bakiyeye yazılır, ödeme ve fatura kaydı açılır; tutar değiştiyse durur', async () => {
      await api(A).put('/billing/profile').send({ ...PROFILE, taxId: uniqueVkn() }).expect(200);
      const packs = (await api(A).get('/ai/credit-packs').expect(200)).body.packs;
      const s = packs.find((p: any) => p.key === 'S');
      await api(A).post('/ai/credit-packs/purchase').send({ pack: 'S', expectedTotalKurus: s.totalKurus + 1 }).expect(409);
      const before = (await api(A).get('/ai').expect(200)).body.balance.balance;
      const done = await api(A).post('/ai/credit-packs/purchase').send({ pack: 'S', expectedTotalKurus: s.totalKurus }).expect(201);
      expect(done.body).toMatchObject({ status: 'DONE', credits: 500 });
      const after = (await api(A).get('/ai').expect(200)).body.balance;
      expect(after.balance).toBe(before + 500);
      expect(after.extra).toBeGreaterThanOrEqual(500);
      const usage = (await api(A).get('/ai/usage?kind=PURCHASE').expect(200)).body;
      expect(usage.items).toHaveLength(1);
      expect(usage.items[0]).toMatchObject({ kind: 'PURCHASE', amount: 500, kindLabel: 'Satın alınan paket' });
      const hist = (await api(A).get('/ai/credit-packs/purchases').expect(200)).body;
      expect(hist[0]).toMatchObject({ status: 'SUCCEEDED', credits: 500, pack: 'S', totalKurus: s.totalKurus });
      expect(hist[0].invoice).not.toBeNull();
      // Abonelik ekranındaki ödeme geçmişinde de görünür.
      const billing = (await api(A).get('/billing').expect(200)).body;
      expect(billing.payments.find((p: any) => p.kind === 'AI_CREDITS')).toMatchObject({ aiCredits: 500, status: 'SUCCEEDED' });
      // Sağlayıcıya giden açıklama ve tutar.
      expect(payments.charges.at(-1)!.req).toMatchObject({ totalKurus: s.totalKurus, description: 'Yapay zekâ kredisi: 500 kredi' });
      // Başka hesap bu satın almayı görmez.
      expect((await api(B).get('/ai/credit-packs/purchases').expect(200)).body).toEqual([]);
    });

    it('yalnız hesap sahibi alır: yönetici paketleri görür, satın alamaz', async () => {
      const role = (await api(A).post('/roles').send({ name: 'Kredi yöneticisi', permissions: [{ permission: 'AI_USE', scope: 'ACCOUNT' }, { permission: 'AI_MANAGE', scope: 'ACCOUNT' }] }).expect(201)).body;
      const inv = await api(A).post('/invitations').send({ email: uniqueEmail('kredi'), roleId: role.id, units: [{ businessId: A.businessId }] }).expect(201);
      const acc = await request(app.getHttpServer()).post('/invitations/accept').send({ token: inv.body.token, fullName: 'Kredi Yöneticisi', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200);
      const admin = api({ token: acc.body.accessToken, accountId: A.accountId });
      const packs = (await admin.get('/ai/credit-packs').expect(200)).body;
      expect(packs).toMatchObject({ hidden: false, canBuy: false, owner: false });
      const charges = payments.charges.length;
      const res = await admin.post('/ai/credit-packs/purchase').send({ pack: 'S' }).expect(403);
      expect(res.body.message).toContain('yalnız hesap sahibi');
      expect(payments.charges).toHaveLength(charges);
    });

    it('reddedilen ödemede kredi yazılmaz', async () => {
      const before = (await api(A).get('/ai').expect(200)).body.balance.balance;
      payments.nextOutcomes.push('fail');
      const r = await api(A).post('/ai/credit-packs/purchase').send({ pack: 'M' });
      expect(r.status).toBe(402);
      expect((await api(A).get('/ai').expect(200)).body.balance.balance).toBe(before);
      expect((await api(A).get('/ai/credit-packs/purchases').expect(200)).body[0]).toMatchObject({ status: 'FAILED', pack: 'M' });
    });

    it('ödeme sayfasına giden satın alma dönüşte sonuçlanır ve abonelik yenilemesini bekletmez', async () => {
      payments.nextOutcomes.push('redirect');
      const r = await api(A).post('/ai/credit-packs/purchase').send({ pack: 'L' }).expect(201);
      expect(r.body.status).toBe('REDIRECT');
      expect(r.body.redirectUrl).toContain('/panel/yapay-zeka?sekme=kredi');
      // Yarım kalan sayfa varken ikinci kredi ödemesi açılmaz.
      await api(A).post('/ai/credit-packs/purchase').send({ pack: 'S' }).expect(409);
      const pay = await db.query(`SELECT provider_ref FROM payments WHERE id = $1`, [r.body.paymentId]);
      const back = await request(app.getHttpServer())
        .post('/billing/return/fake')
        .send({ accountId: A.accountId, providerRef: pay.rows[0].provider_ref, ok: true, signature: 'k-kredi-sir' });
      expect(back.headers.location).toContain('/panel/yapay-zeka?sekme=kredi&odeme=basarili');
      // roofpos.com'dan başlayan ödemenin dönüş yolu aynı sonucu orada gösterir.
      const roof = await request(app.getHttpServer())
        .post('/billing/return/fake/roof')
        .send({ accountId: A.accountId, providerRef: pay.rows[0].provider_ref, ok: true, signature: 'k-kredi-sir' });
      expect(roof.headers.location).toBe('https://app.roofpos.com/panel/yapay-zeka?sekme=kredi&odeme=basarili');
      const hist = (await api(A).get('/ai/credit-packs/purchases').expect(200)).body;
      expect(hist[0]).toMatchObject({ status: 'SUCCEEDED', credits: 5750 });
    });

    it('kendi anahtarıyla çalışan hesapta gizlenir ve satın alma kapalıdır', async () => {
      const keys = app.get(OwnKeysService);
      const spy = jest.spyOn(keys, 'activeInfo').mockResolvedValue({ provider: 'anthropic', label: 'Claude', model: 'x', status: 'OK', statusLabel: 'Çalışıyor' } as any);
      try {
        expect((await api(A).get('/ai/credit-packs').expect(200)).body).toMatchObject({ hidden: true, canBuy: false });
        await api(A).post('/ai/credit-packs/purchase').send({ pack: 'S' }).expect(403);
      } finally {
        spy.mockRestore();
      }
    });
  });

  describe('davet yenileme', () => {
    it('süresi dolan daveti yeni bağlantıyla gönderir; eski bağlantı çalışmaz; sık gönderim engellenir', async () => {
      const roles = (await api(A).get('/roles').expect(200)).body;
      const role = roles.find((r: any) => r.name === 'Personel');
      const email = uniqueEmail('davet');
      const inv = (await api(A).post('/invitations').send({ email, roleId: role.id, units: [{ branchId: A.branchId }] }).expect(201)).body;
      // Az önce gönderildi: hemen yeniden gönderilemez.
      const soon = await api(A).post(`/invitations/${inv.id}/resend`).expect(409);
      expect(soon.body.code).toBe('INVITATION_RESEND_TOO_SOON');
      // Süresi dolmuş ve 10 dakika önce gönderilmiş gibi.
      await db.query(`UPDATE invitations SET expires_at = now() - interval '1 day', created_at = now() - interval '8 days' WHERE id = $1`, [inv.id]);
      const list = (await api(A).get('/invitations').expect(200)).body.find((i: any) => i.id === inv.id);
      expect(list).toMatchObject({ expired: true, sendCount: 1 });
      const sentBefore = mail.sent.length;
      const re = (await api(A).post(`/invitations/${inv.id}/resend`).expect(201)).body;
      expect(re).toMatchObject({ id: inv.id, sendCount: 2, wasExpired: true });
      expect(re.token).not.toBe(inv.token);
      expect(new Date(re.expiresAt).getTime()).toBeGreaterThan(Date.now() + 6 * 86_400_000);
      await new Promise((r) => setTimeout(r, 50));
      expect(mail.sent.length).toBe(sentBefore + 1);
      expect(mail.sent.at(-1)!.to).toBe(email);
      const after = (await api(A).get('/invitations').expect(200)).body.find((i: any) => i.id === inv.id);
      expect(after).toMatchObject({ expired: false, sendCount: 2 });
      const accept = (token: string) =>
        request(app.getHttpServer()).post('/invitations/accept').send({ token, fullName: 'Yeni Kişi', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true });
      expect((await accept(inv.token)).status).toBeGreaterThanOrEqual(400);
      await accept(re.token).expect(200);
      // Kabul edilen davet yeniden gönderilemez; başka hesap göremez.
      await api(A).post(`/invitations/${inv.id}/resend`).expect(404);
      await api(B).post(`/invitations/${inv.id}/resend`).expect(404);
    });
  });

  describe('ciro hedefi içe ve dışa aktarma', () => {
    it('dışa aktarma Excel dosyası verir', async () => {
      const r = await api(A).get('/sales-targets/export').buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      }).expect(200);
      expect(r.headers['content-type']).toContain('spreadsheetml');
      expect((r.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    });

    it('önizleme değişiklikleri ve hataları gösterir; hatalı dosya uygulanmaz; doğru dosya uygulanır', async () => {
      const header = ['İşletme', 'Şube', 'Şube kimliği', 'Pazartesi (TL)', 'Salı (TL)', 'Çarşamba (TL)', 'Perşembe (TL)', 'Cuma (TL)', 'Cumartesi (TL)', 'Pazar (TL)', 'Bildirim eşiği (%)'];
      const good = ['', 'Merkez', '', '10.000', 10000, '10000,50', 0, '', 20000, 25000, 90];
      const bad = ['', 'Olmayan Şube', '', 1, 1, 1, 1, 1, 1, 1, 100];
      const preview = (await api(A).post('/sales-targets/import').send({ rows: [header, good, bad], dryRun: true }).expect(200)).body;
      expect(preview.summary).toEqual({ created: 1, changed: 0, same: 0, errors: 1 });
      expect(preview.rows[0]).toMatchObject({ branchId: A.branchId, status: 'NEW', dailyAmounts: [1_000_000, 1_000_000, 1_000_050, 0, 0, 2_000_000, 2_500_000], alertThresholdPct: 90 });
      expect(preview.rows[1]).toMatchObject({ status: 'ERROR', error: 'Şube bulunamadı.' });
      await api(A).post('/sales-targets/import').send({ rows: [header, good, bad] }).expect(400);
      expect((await api(A).get('/sales-targets').expect(200)).body[0].target).toBeNull();
      const applied = (await api(A).post('/sales-targets/import').send({ rows: [header, good], fileName: 'hedef.xlsx' }).expect(200)).body;
      expect(applied).toMatchObject({ applied: true, summary: { created: 1, errors: 0 } });
      const t = (await api(A).get('/sales-targets').expect(200)).body[0].target;
      expect(t.dailyAmounts).toEqual([1_000_000, 1_000_000, 1_000_050, 0, 0, 2_000_000, 2_500_000]);
      expect(t.alertThresholdPct).toBe(90);
      // Aynı dosya ikinci kez: değişiklik yok.
      const again = (await api(A).post('/sales-targets/import').send({ rows: [header, good], dryRun: true }).expect(200)).body;
      expect(again.summary).toMatchObject({ same: 1, created: 0, changed: 0 });
      // Başka hesabın şubesi kimlikle de eşleşmez.
      const foreign = (await api(B).post('/sales-targets/import').send({ rows: [header, ['', '', A.branchId, 1, 1, 1, 1, 1, 1, 1, 100]], dryRun: true }).expect(200)).body;
      expect(foreign.rows[0].status).toBe('ERROR');
      // Gün sütunu eksikse sütun hatası.
      const cols = await api(A).post('/sales-targets/import').send({ rows: [['Şube', 'Pazartesi'], ['Merkez', 1]], dryRun: true }).expect(400);
      expect(cols.body.code).toBe('TARGET_IMPORT_COLUMNS');
    });
  });

  describe('onay talepleri süzgeci', () => {
    it('geçmiş tarih aralığı ve talep edenle süzülür, bekleyen her zaman gelir; talep eden özeti döner', async () => {
      await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
      const ali = randomUUID();
      const veli = randomUUID();
      const add = (requesterId: string, name: string, decision: string, createdAt: string) =>
        db.query(
          `INSERT INTO pos_approval_requests (id, account_id, branch_id, terminal_id, ticket_id, client_op_id, requester_id, requester_name, action, amount, summary, command, snapshot, recipients, decision, created_at, sms_at, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'DISCOUNT', 1000, 'İndirim', '{}', '{}', '{}', $9, $10, $10, $10::timestamp + interval '10 minutes')`,
          [randomUUID(), A.accountId, A.branchId, randomUUID(), randomUUID(), randomUUID(), requesterId, name, decision, createdAt],
        );
      await add(ali, 'Ali', 'APPROVED', '2027-01-05T10:00:00Z');
      await add(ali, 'Ali', 'REJECTED', '2027-01-06T10:00:00Z');
      await add(veli, 'Veli', 'APPROVED', '2026-11-01T10:00:00Z');
      await add(veli, 'Veli', 'PENDING', '2026-10-01T10:00:00Z');
      const all = (await api(A).get('/pos/approvals').expect(200)).body;
      expect(all.rows).toHaveLength(4);
      const jan = (await api(A).get('/pos/approvals?from=2027-01-01T00:00:00%2B03:00&to=2027-01-31T23:59:59%2B03:00').expect(200)).body;
      // Ocak'taki iki talep + tarihten bağımsız bekleyen talep.
      expect(jan.rows).toHaveLength(3);
      expect(jan.requesters.find((r: any) => r.requesterId === ali)).toMatchObject({ total: 2, approved: 1, rejected: 1, approvalRate: 50 });
      const onlyAli = (await api(A).get(`/pos/approvals?requester=${ali}`).expect(200)).body;
      expect(onlyAli.rows.map((r: any) => r.requesterName)).toEqual(['Ali', 'Ali']);
      await api(A).get('/pos/approvals?from=2027-02-01T00:00:00Z&to=2027-01-01T00:00:00Z').expect(400);
    });
  });
});
