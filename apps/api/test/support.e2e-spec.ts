/**
 * 54. aşama: destek talebi. Hesap tarafı (talep, yazışma, ek, görünürlük),
 * platform destek kutusu (liste, yanıt, durum), yanıt bildirimi ve e-postası,
 * e-postayla yanıt ucu (varsayılan kapalı) ve hesaplar arası ayrım.
 */
import { INestApplication } from '@nestjs/common';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from 'pg';
import request from 'supertest';

import { MemoryMailSender } from '../src/mail/mail';
import { totpCode } from '../src/platform/totp';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const platformAdminCli = require('../scripts/platform-admin.js') as {
  run: (url: string, opts: { command: string; email?: string; role: string }, out?: (s: string) => void) => Promise<unknown>;
};

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 7)]);

describe('Destek talebi', () => {
  let app: INestApplication;
  const mail = new MemoryMailSender();
  let A: SignedUp;
  let B: SignedUp;
  let helper: SignedUp;
  let helperSession: string;
  let branchMgr: { token: string; membershipId: string };
  let branchMgr2: { token: string; membershipId: string };
  let staff: { token: string; membershipId: string };
  let uploadDir: string;
  const saved = { ...process.env };
  const api = (p: { token: string }, account: SignedUp = A) => as(app, p.token, account.accountId);

  const pf = (session?: string) => {
    const server = app.getHttpServer();
    const wrap = (r: request.Test) => {
      r.set('Authorization', `Bearer ${helper.token}`);
      if (session) r.set('X-Platform-Session', session);
      return r;
    };
    return { get: (u: string) => wrap(request(server).get(u)), post: (u: string) => wrap(request(server).post(u)) };
  };

  async function invite(roleName: string, units: object[], name: string) {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('destek'), roleId: role.id, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken as string, membershipId: acc.body.membershipId as string };
  }

  beforeAll(async () => {
    uploadDir = mkdtempSync(join(tmpdir(), 'destek-'));
    process.env.UPLOAD_DIR = uploadDir;
    process.env.SUPPORT_TEAM_EMAIL = 'ekip@destek.test';
    app = await createTestApp({ mail });
    A = await signup(app, 'Destek Kafe');
    B = await signup(app, 'Başka Kafe');
    helper = await signup(app, 'Platform Ofisi');
    await platformAdminCli.run(testEnv().ownerUrl, { command: 'ekle', email: helper.email, role: 'destek' }, () => undefined);
    const setup = await pf().post('/platform/2fa/setup').send({ password: 'parola-12345' }).expect(200);
    helperSession = (await pf().post('/platform/2fa/confirm').send({ code: totpCode(setup.body.secret, new Date()) }).expect(200)).body.platformSession;
    branchMgr = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Şube Müdürü Kişi');
    branchMgr2 = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'İkinci Müdür');
    staff = await invite('Personel', [{ branchId: A.branchId }], 'Personel Kişi');
  });
  afterAll(async () => {
    await app.close();
    process.env = saved;
    rmSync(uploadDir, { recursive: true, force: true });
  });

  let ticketId: string;

  it('şube müdürü dosyalı talep açar; bağlam kendiliğinden eklenir; ekibe e-posta gider', async () => {
    mail.sent.length = 0;
    const res = await api(branchMgr)
      .post('/support/tickets')
      .set('User-Agent', 'Mozilla/5.0 Test')
      .field('category', 'TECHNICAL')
      .field('subject', 'Kasa bağlantısı kopuyor')
      .field('body', 'Akşamları kasa verisi gelmiyor.')
      .field('phone', '+90 555 000 00 00')
      .field('context', JSON.stringify({ page: '/panel/kasa', appVersion: '1.2.3', screen: '1280x800' }))
      .attach('file', PNG, 'ekran.png')
      .expect(201);
    ticketId = res.body.id;
    expect(res.body).toMatchObject({ number: 1, status: 'OPEN', categoryLabel: 'Teknik destek', createdByName: 'Şube Müdürü Kişi' });
    expect(res.body.context).toMatchObject({ page: '/panel/kasa', appVersion: '1.2.3', userAgent: 'Mozilla/5.0 Test', accountName: 'Destek Kafe', role: 'Şube Müdürü' });
    expect(res.body.messages[0].attachments[0]).toMatchObject({ fileName: 'ekran.png', mime: 'image/png' });
    expect(JSON.stringify(res.body)).not.toMatch(/storageKey|replySecret/);
    await new Promise((r) => setTimeout(r, 50));
    expect(mail.sent.find((m) => m.to === 'ekip@destek.test')?.subject).toContain('Destek Kafe #1');

    const file = await api(branchMgr).get(`/support/attachments/${res.body.messages[0].attachments[0].id}`).expect(200);
    expect(file.headers['content-security-policy']).toContain('sandbox');
  });

  it('doğrulama: geçersiz tür, kısa açıklama, izin verilmeyen dosya', async () => {
    await api(branchMgr).post('/support/tickets').send({ category: 'BASKA', subject: 'Konu', body: 'Uzun açıklama' }).expect(400);
    await api(branchMgr).post('/support/tickets').send({ category: 'SETUP', subject: 'Konu', body: 'k' }).expect(400);
    await api(branchMgr)
      .post('/support/tickets')
      .field('category', 'SETUP')
      .field('subject', 'Kurulum')
      .field('body', 'Kurulum yardımı lazım.')
      .attach('file', Buffer.from('<svg/>'), 'x.svg')
      .expect(400);
  });

  it('görünürlük: kişi kendi talebini görür; sahip hepsini; personel açamaz', async () => {
    await api(staff).get('/support/tickets').expect(403);
    await api(staff).post('/support/tickets').send({ category: 'SETUP', subject: 'Konu', body: 'Açıklama metni' }).expect(403);
    const other = await api(branchMgr2).get('/support/tickets').expect(200);
    expect(other.body.items).toHaveLength(0);
    await api(branchMgr2).get(`/support/tickets/${ticketId}`).expect(404);
    await api(branchMgr2).post(`/support/tickets/${ticketId}/messages`).send({ body: 'araya girdim' }).expect(404);
    const owner = await api(A).get('/support/tickets').expect(200);
    expect(owner.body.seesAll).toBe(true);
    expect(owner.body.items.map((t: any) => t.id)).toContain(ticketId);
  });

  it('platform kutusu listeler, yanıtlar: bildirim ve e-posta gider, durum Yanıtlandı olur', async () => {
    await pf().get('/platform/support/tickets').expect(401); // 2FA oturumu yok
    const list = await pf(helperSession).get('/platform/support/tickets?status=open').expect(200);
    expect(list.body.items.map((t: any) => t.id)).toContain(ticketId);
    expect(list.body.openCount).toBeGreaterThan(0);
    const detail = await pf(helperSession).get(`/platform/support/tickets/${ticketId}`).expect(200);
    expect(detail.body.account.name).toBe('Destek Kafe');
    expect(detail.body.messages).toHaveLength(1);

    mail.sent.length = 0;
    const r = await pf(helperSession).post(`/platform/support/tickets/${ticketId}/reply`).send({ body: 'Kasa ajanını güncelleyin lütfen.' }).expect(200);
    expect(r.body.status).toBe('ANSWERED');
    // Yanıt süresi göstergesi: ilk yanıt zamanı yazılır, süre hesaplanır.
    expect(r.body.firstSupportReplyAt).toBeTruthy();
    expect(r.body.timing).toMatchObject({ targetMinutes: 240, waitingMinutes: null, overdue: false });
    expect(typeof r.body.timing.firstReplyMinutes).toBe('number');
    await new Promise((res) => setTimeout(res, 50));
    const sent = mail.sent.find((m) => /yanıtlandı/.test(m.subject))!;
    expect(sent.text).toContain('Kasa ajanını güncelleyin');
    // E-postayla yanıt kapalı: özel yanıt adresi yok.
    expect(sent.replyTo).toBeUndefined();

    const notes = await api(branchMgr).get('/notifications?limit=5').expect(200);
    const items = Array.isArray(notes.body) ? notes.body : notes.body.items;
    expect(items[0]).toMatchObject({ kind: 'SUPPORT_REPLY', entityType: 'SUPPORT_TICKET', entityId: ticketId });

    const mine = await api(branchMgr).get(`/support/tickets/${ticketId}`).expect(200);
    expect(mine.body.messages.map((m: any) => m.fromSupport)).toEqual([false, true]);
    expect(mine.body.messages[1].authorName).toBe('Destek ekibi');

    // Hesabın işlem kaydında "Destek ekibi" görünür.
    const log = await api(A).get('/audit-trail?action=support.').expect(200);
    const replied = log.body.items.find((i: any) => i.action === 'support.replied');
    expect(replied.actor.fullName).toBe('Destek ekibi');
  });

  it('müşteri yazınca talep yeniden açılır; kapatır, yeniden yazınca açılır', async () => {
    const m = await api(branchMgr).post(`/support/tickets/${ticketId}/messages`).field('body', 'Güncelledim, düzeldi.').attach('file', PNG, 'son.png').expect(200);
    expect(m.body.status).toBe('OPEN');
    expect(m.body.messages[2].attachments).toHaveLength(1);
    const closed = await api(branchMgr).post(`/support/tickets/${ticketId}/close`).expect(200);
    expect(closed.body.status).toBe('CLOSED');
    expect((await api(branchMgr).get('/support/tickets?status=closed').expect(200)).body.items.map((t: any) => t.id)).toEqual([ticketId]);
    expect((await api(branchMgr).get('/support/tickets?status=active').expect(200)).body.items).toHaveLength(0);
    const reopened = await api(branchMgr).post(`/support/tickets/${ticketId}/messages`).send({ body: 'Yine oldu.' }).expect(200);
    expect(reopened.body.status).toBe('OPEN');
    const st = await pf(helperSession).post(`/platform/support/tickets/${ticketId}/status`).send({ status: 'CLOSED' }).expect(200);
    expect(st.body).toMatchObject({ status: 'CLOSED', closedBySupport: true });
  });

  it('iptal: yalnız açan kişi, destek yanıt vermeden; sayaçlar listede gelir', async () => {
    const t = await api(branchMgr2).post('/support/tickets').send({ category: 'SETUP', subject: 'Yanlışlıkla açtım', body: 'Vazgeçtim, gerek kalmadı.' }).expect(201);
    expect(t.body.cancellable).toBe(true);
    // Sahip görür ama başkasının talebini iptal edemez.
    const ownerView = await api(A).get(`/support/tickets/${t.body.id}`).expect(200);
    expect(ownerView.body.cancellable).toBe(false);
    await api(A).post(`/support/tickets/${t.body.id}/cancel`).expect(403);
    // Başka müdür talebi göremez bile.
    await api(branchMgr).post(`/support/tickets/${t.body.id}/cancel`).expect(404);
    await api(B, B).post(`/support/tickets/${t.body.id}/cancel`).expect(404);

    const before = (await api(branchMgr2).get('/support/tickets').expect(200)).body.counts;
    expect(before).toMatchObject({ open: 1, closed: 0, total: 1 });

    const c = await api(branchMgr2).post(`/support/tickets/${t.body.id}/cancel`).expect(200);
    // Ayrı "İptal edildi" durumu.
    expect(c.body).toMatchObject({ status: 'CANCELLED', closedBySupport: false, cancellable: false });
    expect(c.body.cancelledAt).toBeTruthy();
    expect(c.body.timing).toMatchObject({ firstReplyMinutes: null, waitingMinutes: null, overdue: false });
    expect(c.body.messages.at(-1).body).toContain('iptal edildi');
    await api(branchMgr2).post(`/support/tickets/${t.body.id}/cancel`).expect(400);
    const after = (await api(branchMgr2).get('/support/tickets?status=open').expect(200)).body;
    expect(after.items).toHaveLength(0);
    expect(after.counts).toMatchObject({ open: 0, closed: 0, cancelled: 1, total: 1 });
    expect((await api(branchMgr2).get('/support/tickets?status=active').expect(200)).body.items).toHaveLength(0);
    expect((await api(branchMgr2).get('/support/tickets?status=cancelled').expect(200)).body.items[0].id).toBe(t.body.id);
    // Platform kutusunda iptal edilen "süren"e girmez, kendi süzgecinde görünür.
    const pActive = await pf(helperSession).get('/platform/support/tickets?status=active').expect(200);
    expect(pActive.body.items.some((i: any) => i.id === t.body.id)).toBe(false);
    const pCancelled = await pf(helperSession).get('/platform/support/tickets?status=cancelled').expect(200);
    expect(pCancelled.body.items.find((i: any) => i.id === t.body.id)).toMatchObject({ status: 'CANCELLED', timing: { overdue: false } });
    // İptalden sonra yazınca talep yeniden açılır.
    const again = await api(branchMgr2).post(`/support/tickets/${t.body.id}/messages`).send({ body: 'Yine de bakalım.' }).expect(200);
    expect(again.body).toMatchObject({ status: 'OPEN', cancelledAt: null });
    expect(typeof again.body.timing.waitingMinutes).toBe('number');
    await api(branchMgr2).post(`/support/tickets/${t.body.id}/cancel`).expect(200);

    const log = await api(A).get('/audit-trail?action=support.ticket_cancelled').expect(200);
    expect(log.body.items.some((i: any) => i.entityId === t.body.id)).toBe(true);

    // Destek yanıt verdiyse iptal yok (kapatma açık).
    const answered = await api(branchMgr).get(`/support/tickets/${ticketId}`).expect(200);
    expect(answered.body.lastSupportReplyAt).toBeTruthy();
    expect(answered.body.cancellable).toBe(false);
    await api(branchMgr).post(`/support/tickets/${ticketId}/cancel`).expect(400);
  });

  it('ortalama ilk yanıt süresi son 90 günde açılan taleplerden; hedefi aşan yanıt ve bekleyen talep gecikmiş sayılır', async () => {
    const C = await signup(app, 'Süre Kafe');
    const owner = api(C, C);
    const open = async (category: string, subject: string) =>
      (await owner.post('/support/tickets').send({ category, subject, body: 'Yanıt süresi ölçülecek.' }).expect(201)).body.id as string;
    expect((await owner.get('/support/tickets').expect(200)).body.avgFirstReplyMinutes).toBeNull();
    const [late, onTime, old, waiting, fresh] = [
      await open('TECHNICAL', 'Geç yanıt'), await open('TECHNICAL', 'Zamanında yanıt'), await open('TECHNICAL', 'Eski yanıt'),
      await open('URGENT', 'Bekleyen acil'), await open('URGENT', 'Yeni acil'),
    ];
    for (const id of [late, onTime, old]) await pf(helperSession).post(`/platform/support/tickets/${id}/reply`).send({ body: 'Bakıyoruz.' }).expect(200);
    const db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    try {
      const replied = (id: string, minutes: number) =>
        db.query("UPDATE support_tickets SET created_at = first_support_reply_at - $2 * interval '1 minute' WHERE id = $1", [id, minutes]);
      await replied(late, 300);
      await replied(onTime, 100);
      // 90 günden eski talep ortalamaya girmez.
      await replied(old, 91 * 1440);
      await db.query("UPDATE support_tickets SET created_at = now() - interval '61 minutes' WHERE id = $1", [waiting]);
    } finally {
      await db.end();
    }
    const list = (await owner.get('/support/tickets').expect(200)).body;
    expect(list.avgFirstReplyMinutes).toBe(200);
    const timing = (id: string) => list.items.find((t: any) => t.id === id).timing;
    expect(timing(late)).toEqual({ targetMinutes: 240, firstReplyMinutes: 300, waitingMinutes: null, overdue: true });
    expect(timing(onTime)).toMatchObject({ firstReplyMinutes: 100, overdue: false });
    expect(timing(waiting)).toEqual({ targetMinutes: 60, firstReplyMinutes: null, waitingMinutes: 61, overdue: true });
    expect(timing(fresh)).toMatchObject({ waitingMinutes: 0, overdue: false });
  });

  it('dosya sınırı varsayılan 10 MB: tam sınırdaki dosya alınır, aşan alınmaz', async () => {
    await api(branchMgr).get('/support/limits').expect(200, { supportFileMb: 10 });
    const file = (bytes: number) => Buffer.concat([PNG, Buffer.alloc(bytes - PNG.length)]);
    const send = (bytes: number) =>
      api(branchMgr).post('/support/tickets').field('category', 'TECHNICAL').field('subject', 'Büyük dosya').field('body', 'Sınır denemesi.').attach('file', file(bytes), 'ekran.png');
    const limit = 10 * 1024 ** 2;
    const ok = await send(limit).expect(201);
    expect(ok.body.messages[0].attachments[0].sizeBytes).toBe(limit);
    const over = await send(limit + 1);
    expect([400, 413]).toContain(over.status);
    // Talep başına tek dosya.
    const two = await api(branchMgr).post('/support/tickets').field('category', 'TECHNICAL').field('subject', 'Büyük dosya').field('body', 'İki dosya.').attach('file', PNG, 'a.png').attach('file', PNG, 'b.png');
    expect(two.status).toBe(400);
    expect((await api(branchMgr).get('/support/tickets').expect(200)).body.items.filter((t: any) => t.subject === 'Büyük dosya')).toHaveLength(1);
  });

  it('e-postayla yanıt ucu varsayılan kapalıdır', async () => {
    await request(app.getHttpServer()).post('/support/inbound-email').send({ to: 'x@y.z', from: 'a@b.c', text: 'merhaba' }).expect(404);
  });

  it('e-postayla yanıt (sahte sürücü): doğru adres, gizli anahtar ve gönderen gerekir', async () => {
    process.env.SUPPORT_INBOUND_DRIVER = 'fake';
    process.env.SUPPORT_INBOUND_SECRET = 'gelen-posta-test-anahtari';
    process.env.SUPPORT_REPLY_ADDRESS = 'destek@destek.test';
    try {
      mail.sent.length = 0;
      await pf(helperSession).post(`/platform/support/tickets/${ticketId}/reply`).send({ body: 'Tekrar bakalım.' }).expect(200);
      await new Promise((r) => setTimeout(r, 50));
      const sent = mail.sent.find((m) => /yanıtlandı/.test(m.subject))!;
      expect(sent.replyTo).toMatch(/^destek\+[0-9a-f]{52}@destek\.test$/);
      const me = await api(branchMgr).get('/me').expect(200);
      const from = `Şube Müdürü <${me.body.user.email}>`;
      const inbound = (secret: string, body: object) =>
        request(app.getHttpServer()).post('/support/inbound-email').set('X-Support-Inbound-Secret', secret).send(body);

      await inbound('yanlis', { to: sent.replyTo, from, text: 'Merhaba' }).expect(403);
      expect((await inbound('gelen-posta-test-anahtari', { to: sent.replyTo, from: 'baskasi@ornek.test', text: 'Merhaba' }).expect(200)).body.accepted).toBe(false);
      const forged = sent.replyTo!.replace(/([0-9a-f])@/, (_, c) => `${c === '0' ? '1' : '0'}@`);
      expect((await inbound('gelen-posta-test-anahtari', { to: forged, from, text: 'Merhaba' }).expect(200)).body.accepted).toBe(false);
      const ok = await inbound('gelen-posta-test-anahtari', { to: sent.replyTo, from, text: 'E-postadan yazıyorum.\n\n12 Ara 2026 tarihinde Destek yazdı:\n> Tekrar bakalım.' }).expect(200);
      expect(ok.body.accepted).toBe(true);
      const t = await api(branchMgr).get(`/support/tickets/${ticketId}`).expect(200);
      const last = t.body.messages[t.body.messages.length - 1];
      expect(last).toMatchObject({ channel: 'EMAIL', body: 'E-postadan yazıyorum.', fromSupport: false });
      expect(t.body.status).toBe('OPEN');
    } finally {
      delete process.env.SUPPORT_INBOUND_DRIVER;
      delete process.env.SUPPORT_INBOUND_SECRET;
      delete process.env.SUPPORT_REPLY_ADDRESS;
    }
  });

  it('hesaplar arası ayrım: B hesabı A talebini, ekini göremez; veritabanı da vermez; müşteri platform kutusuna giremez', async () => {
    await api(B, B).get(`/support/tickets/${ticketId}`).expect(404);
    await api(B, B).post(`/support/tickets/${ticketId}/messages`).send({ body: 'merhaba' }).expect(404);
    await api(B, B).post(`/support/tickets/${ticketId}/close`).expect(404);
    expect((await api(B, B).get('/support/tickets').expect(200)).body.items).toHaveLength(0);
    const a = await api(A).get(`/support/tickets/${ticketId}`).expect(200);
    await api(B, B).get(`/support/attachments/${a.body.messages[0].attachments[0].id}`).expect(404);
    await as(app, A.token).get('/platform/support/tickets').expect(403);

    const db = new Client({ connectionString: testEnv().appUrl });
    await db.connect();
    try {
      await db.query('BEGIN');
      await db.query(`SELECT set_config('app.account_id', $1, true)`, [B.accountId]);
      for (const t of ['support_tickets', 'support_messages', 'support_attachments']) {
        expect((await db.query(`SELECT id FROM ${t}`)).rows).toHaveLength(0);
      }
      await expect(db.query(`SELECT * FROM platform_support_tickets(NULL, 'all', 10, 0)`)).rejects.toThrow();
      await db.query('ROLLBACK');
      // Destek yazışması değiştirilemez.
      await db.query('BEGIN');
      await db.query(`SELECT set_config('app.account_id', $1, true)`, [A.accountId]);
      await expect(db.query(`UPDATE support_messages SET body = 'x'`)).rejects.toThrow();
      await db.query('ROLLBACK');
    } finally {
      await db.end();
    }
  });

  it('200 sınırından sonraki acil talepleri de sayar, filtre ve sayfa genel sayaçları değiştirmez', async () => {
    const list = async (query: string) => (await pf(helperSession).get('/platform/support/tickets?' + query).expect(200)).body;
    const before = await list('status=open&limit=1');
    const db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    try {
      await db.query(`
        INSERT INTO support_tickets (id, account_id, number, category, subject, status, created_by_name, reply_secret_hash, updated_at)
        SELECT gen_random_uuid(), $1, 5000 + n, CASE WHEN n <= 207 THEN 'URGENT' ELSE 'TECHNICAL' END,
               'QueueBoundary', CASE WHEN n = 207 THEN 'CLOSED' ELSE 'OPEN' END, 'Test', 'test', now()
        FROM generate_series(1, 317) AS n`, [B.accountId]);
      const middle = await list('q=QueueBoundary&status=open&limit=2&offset=205');
      expect(middle.items.map((t: { category: string }) => t.category)).toEqual(['URGENT', 'TECHNICAL']);
      expect(middle).toMatchObject({ total: 316, openCount: before.openCount + 316, urgentOpenCount: before.urgentOpenCount + 206 });
      const closed = await list('q=QueueBoundary&status=closed');
      expect(closed).toMatchObject({ total: 1, openCount: middle.openCount, urgentOpenCount: middle.urgentOpenCount });
      await db.query("UPDATE support_tickets SET category = 'TECHNICAL' WHERE account_id = $1 AND number > 5200", [B.accountId]);
      expect(await list('status=open&limit=1')).toMatchObject({ openCount: middle.openCount, urgentOpenCount: before.urgentOpenCount + 200 });
    } finally {
      await db.query("DELETE FROM support_tickets WHERE account_id = $1 AND subject = 'QueueBoundary'", [B.accountId]);
      await db.end();
    }
  });

  it('yalnız yönetici destek postasını değiştirir, gizli bilgiler korunur ve etkin ayarlar hemen uygulanır', async () => {
    const url = '/platform/support-mail-settings';
    const cfg = { revision: 0, teamEmail: 'teknik@ornek.test', replyAddress: 'yanit@ornek.test',
      driver: 'webhook', secret: 'abcDK_45'.repeat(5), reason: 'Ekip adresi değişti' };
    await pf(helperSession).get(url).expect(403);
    const admin = await signup(app, 'Posta Merkezi');
    await platformAdminCli.run(testEnv().ownerUrl, { command: 'ekle', email: admin.email, role: 'yonetici' }, () => undefined);
    const server = app.getHttpServer();
    const auth = (r: request.Test) => r.set('Authorization', 'Bearer ' + admin.token);
    const setup = await auth(request(server).post('/platform/2fa/setup')).send({ password: 'parola-12345' }).expect(200);
    const confirmed = await auth(request(server).post('/platform/2fa/confirm')).send({ code: totpCode(setup.body.secret, new Date()) }).expect(200);
    const session = (r: request.Test) => auth(r).set('X-Platform-Session', confirmed.body.platformSession);
    const save = (value: object) => session(request(server).put(url)).send(value);
    const db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    try {
      await save({ ...cfg, replyAddress: 'too-long-mailbox@ornek.test' }).expect(400);
      await save({ ...cfg, reason: cfg.secret }).expect(400);
      await save({ ...cfg, teamEmail: 'a@x.test,b@x.test' }).expect(400);
      const saved = await save(cfg).expect(200);
      expect(saved.body).toMatchObject({ revision: 1, managed: true, secretConfigured: true });
      expect(saved.text).not.toContain(cfg.secret);
      await save(cfg).expect(409);
      const settings = await session(request(server).get(url)).expect(200);
      expect(settings.body).toEqual(saved.body);
      const raw = await db.query('SELECT sealed FROM platform_support_mail');
      expect(raw.rows[0].sealed).toMatch(/^p1\./);
      expect(raw.rows[0].sealed).not.toContain(cfg.secret);
      const audit = await db.query("SELECT * FROM platform_audit_logs WHERE action = 'support.mail_saved'");
      expect(audit.rows.length).toBeGreaterThan(0);
      expect(JSON.stringify(audit.rows)).not.toContain(cfg.secret);
      const { secret, ...preserve } = cfg;
      await save({ ...preserve, revision: 1 }).expect(200);
      mail.sent.length = 0;
      const ticket = await api(branchMgr).post('/support/tickets').send({
        category: 'TECHNICAL', subject: 'Yazıcı', body: 'Yazıcıyı açamıyorum.',
      }).expect(201);
      await pf(helperSession).post('/platform/support/tickets/' + ticket.body.id + '/reply').send({ body: 'Kabloyu kontrol edin.' }).expect(200);
      await new Promise(r => setTimeout(r, 50));
      expect(mail.sent.some(m => m.to === cfg.teamEmail)).toBe(true);
      const to = mail.sent.find(m => m.replyTo)?.replyTo!;
      expect(to).toMatch(/^yanit\+.+@ornek\.test$/);
      const from = (await api(branchMgr).get('/me')).body.user.email;
      const inbound = (target: string) => request(server).post('/support/inbound-email')
        .set('X-Support-Inbound-Secret', secret).send({ to: target, from, text: 'Teşekkür ederim' });
      expect((await inbound(to.replace('@ornek.test', '@other.test')).expect(200)).body.accepted).toBe(false);
      expect((await inbound(to).expect(200)).body.accepted).toBe(true);
      await db.query("UPDATE platform_support_mail SET sealed = 'bozuk'");
      const recovery = await session(request(server).get(url)).expect(200);
      expect(recovery.body).toMatchObject({ unreadable: true, teamEmail: '', replyAddress: '', secretConfigured: false, driver: 'none' });
      await inbound(to).expect(404);
      await save({ ...preserve, revision: 2 }).expect(400);
      const replaced = await save({ ...cfg, secret: 'REPLACED_'.repeat(5), revision: 2 }).expect(200);
      expect(replaced.body).toMatchObject({ unreadable: false, secretConfigured: true });
      await inbound(to).expect(403);
      const off = await save({ ...preserve, revision: 3, driver: 'none', teamEmail: '' }).expect(200);
      expect(off.body.secretConfigured).toBe(false);
      await inbound(to).expect(404);
    } finally {
      await db.query('UPDATE platform_support_mail SET revision = 0, sealed = NULL');
      await db.end();
    }
  });
});
