/**
 * Genel merkez ↔ şube yazışması ve ürün önerisi: iki yönlü yazışma, okundu
 * bilgisi, ek, birden çok şubeye açma, göreve ve destek talebine çevirme,
 * görünürlük ve hesaplar arası ayrım; öneri gönderme ve platform kutusu.
 */
import { INestApplication } from '@nestjs/common';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';

import { MemoryMailSender } from '../src/mail/mail';
import { totpCode } from '../src/platform/totp';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const platformAdminCli = require('../scripts/platform-admin.js') as {
  run: (url: string, opts: { command: string; email?: string; role: string }, out?: (s: string) => void) => Promise<unknown>;
};

const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(32, 7)]);

describe('Genel merkez ↔ şube yazışması ve öneriler', () => {
  let app: INestApplication;
  const mail = new MemoryMailSender();
  let A: SignedUp;
  let B: SignedUp;
  let helper: SignedUp;
  let helperSession: string;
  let kadikoyId: string;
  let mgr: { token: string; membershipId: string };
  let mgrKadikoy: { token: string; membershipId: string };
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
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('hq'), roleId: role.id, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken as string, membershipId: acc.body.membershipId as string };
  }

  beforeAll(async () => {
    uploadDir = mkdtempSync(join(tmpdir(), 'hq-'));
    process.env.UPLOAD_DIR = uploadDir;
    app = await createTestApp({ mail });
    A = await signup(app, 'Merkez Kafe');
    B = await signup(app, 'Öbür Kafe');
    helper = await signup(app, 'Platform Ofisi');
    await platformAdminCli.run(testEnv().ownerUrl, { command: 'ekle', email: helper.email, role: 'destek' }, () => undefined);
    const setup = await pf().post('/platform/2fa/setup').send({ password: 'parola-12345' }).expect(200);
    helperSession = (await pf().post('/platform/2fa/confirm').send({ code: totpCode(setup.body.secret, new Date()) }).expect(200)).body.platformSession;
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Merkez Şube Müdürü');
    mgrKadikoy = await invite('Şube Müdürü', [{ branchId: kadikoyId }], 'Kadıköy Müdürü');
    staff = await invite('Personel', [{ branchId: A.branchId }], 'Personel Kişi');
  });
  afterAll(async () => {
    await app.close();
    process.env = saved;
    rmSync(uploadDir, { recursive: true, force: true });
  });

  let convId: string;

  it('yan belirleme: sahip genel merkez, müdür kendi şubesinde şube; personel yazışmaz', async () => {
    const own = await api(A).get('/hq-messages/branches').expect(200);
    expect(own.body.items.map((b: any) => b.side)).toEqual(['HQ', 'HQ']);
    const m = await api(mgr).get('/hq-messages/branches').expect(200);
    expect(m.body.items).toEqual([expect.objectContaining({ id: A.branchId, side: 'BRANCH' })]);
    expect((await api(staff).get('/hq-messages/branches').expect(200)).body.items).toHaveLength(0);
    await api(staff).post('/hq-messages').send({ branchIds: [A.branchId], subject: 'Merhaba', body: 'Deneme' }).expect(403);
  });

  it('genel merkez aynı konuyu iki şubeye tek seferde açar; her şubeye ayrı dizi ve bildirim', async () => {
    const res = await api(A)
      .post('/hq-messages')
      .field('branchIds', JSON.stringify([A.branchId, kadikoyId]))
      .field('subject', 'Hafta sonu kampanyası')
      .field('body', 'Afişleri cuma akşamına kadar asın.')
      .field('category', 'OPERATIONS')
      .field('urgent', 'true')
      .field('replyDueAt', new Date(Date.now() + 86_400_000).toISOString())
      .attach('file', PDF, 'afis.pdf')
      .expect(201);
    expect(res.body.count).toBe(2);
    expect(res.body.items[0].groupId).toBeTruthy();
    expect(res.body.items[0].groupId).toBe(res.body.items[1].groupId);
    convId = res.body.items.find((i: any) => i.branchId === A.branchId).id;

    // Şube müdürü yalnız kendi şubesinin dizisini görür; okunmamış ve onu bekliyor.
    const list = await api(mgr).get('/hq-messages').expect(200);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0]).toMatchObject({ id: convId, urgent: true, unread: true, waitingOnMe: true, mySide: 'BRANCH', categoryLabel: 'Operasyon' });
    expect(list.body.counts).toMatchObject({ open: 1, unread: 1, waitingOnMe: 1 });
    expect((await api(mgrKadikoy).get('/hq-messages').expect(200)).body.items[0].branchName).toBe('Kadıköy');

    const notes = await api(mgr).get('/notifications?limit=5').expect(200);
    const items = Array.isArray(notes.body) ? notes.body : notes.body.items;
    expect(items[0]).toMatchObject({ kind: 'HQ_MESSAGE', link: `/panel/sube-yazismalari/${convId}` });
    // Personel bildirim almaz, diziyi göremez.
    await api(staff).get(`/hq-messages/${convId}`).expect(404);
    await api(mgrKadikoy).get(`/hq-messages/${convId}`).expect(404);
  });

  it('okundu bilgisi, şubenin yanıtı ve ek', async () => {
    let d = await api(A).get(`/hq-messages/${convId}`).expect(200);
    expect(d.body.messages[0]).toMatchObject({ mine: true, seenAt: null, file: { name: 'afis.pdf', mime: 'application/pdf' } });
    expect(JSON.stringify(d.body)).not.toMatch(/fileKey|support\//);

    await api(mgr).post(`/hq-messages/${convId}/read`).expect(200);
    d = await api(A).get(`/hq-messages/${convId}`).expect(200);
    expect(d.body.messages[0].seenBy).toBe('Merkez Şube Müdürü');
    expect(d.body.messages[0].seenAt).toBeTruthy();

    const file = await api(mgr).get(`/hq-messages/attachments/${d.body.messages[0].id}`).expect(200);
    expect(file.headers['content-type']).toContain('application/pdf');
    await api(mgrKadikoy).get(`/hq-messages/attachments/${d.body.messages[0].id}`).expect(404);

    const r = await api(mgr).post(`/hq-messages/${convId}/messages`).send({ body: 'Astık, fotoğraf ekte değil ama tamam.' }).expect(200);
    // Yanıt gelince bekleme genel merkeze döner, beklenen zaman temizlenir.
    expect(r.body).toMatchObject({ lastMessageSide: 'BRANCH', waitingOnMe: false, waitingOn: 'HQ', replyDueAt: null });
    const hq = await api(A).get('/hq-messages?status=waiting').expect(200);
    expect(hq.body.items.map((i: any) => i.id)).toEqual([convId]);
    expect(hq.body.items[0].unread).toBe(true);
  });

  it('genel merkez yazışmayı şubeye göreve çevirir; şube çeviremez', async () => {
    await api(mgr).post(`/hq-messages/${convId}/task`).send({}).expect(403);
    const t = await api(A).post(`/hq-messages/${convId}/task`).send({ title: 'Afiş kontrolü' }).expect(200);
    expect(t.body.taskId).toBeTruthy();
    const task = await api(A).get(`/tasks/${t.body.taskId}`).expect(200);
    expect(task.body).toMatchObject({ title: 'Afiş kontrolü', branchId: A.branchId });
    expect(task.body.description).toContain('Hafta sonu kampanyası');
    await api(A).post(`/hq-messages/${convId}/task`).send({}).expect(400);
    const d = await api(A).get(`/hq-messages/${convId}`).expect(200);
    expect(d.body).toMatchObject({ taskId: t.body.taskId, canConvertToTask: false });
    expect(d.body.messages.at(-1).body).toContain('görev açıldı');
  });

  it('şube yazışmayı destek talebine çevirir; talep panelde görünür', async () => {
    const r = await api(mgr).post(`/hq-messages/${convId}/support-ticket`).send({ category: 'TECHNICAL' }).expect(200);
    expect(r.body.ticketNumber).toBeGreaterThan(0);
    const ticket = await api(mgr).get(`/support/tickets/${r.body.ticketId}`).expect(200);
    expect(ticket.body.subject).toBe('Hafta sonu kampanyası');
    expect(ticket.body.messages[0].body).toContain('Şube: Merkez');
    await api(mgr).post(`/hq-messages/${convId}/support-ticket`).send({ category: 'TECHNICAL' }).expect(400);
  });

  it('kapatma, yeniden açma; şube kendi adına tek şubeye açar', async () => {
    const c = await api(mgr).post(`/hq-messages/${convId}/close`).expect(200);
    expect(c.body.status).toBe('CLOSED');
    expect((await api(mgr).get('/hq-messages').expect(200)).body.items).toHaveLength(0);
    expect((await api(mgr).get('/hq-messages?status=closed').expect(200)).body.items).toHaveLength(1);
    const again = await api(A).post(`/hq-messages/${convId}/messages`).send({ body: 'Bir şey daha var.' }).expect(200);
    expect(again.body.status).toBe('OPEN');

    await api(mgr).post('/hq-messages').send({ branchIds: [A.branchId, kadikoyId], subject: 'Toplu', body: 'Olmaz' }).expect(403);
    const own = await api(mgr).post('/hq-messages').send({ branchIds: [A.branchId], subject: 'Dondurucu arızası', body: 'Servis çağırdık, bilginize.' }).expect(201);
    expect(own.body.items[0]).toMatchObject({ startedBy: 'BRANCH', mySide: 'BRANCH', waitingOn: 'HQ' });
    const hqNotes = await api(A).get('/notifications?limit=5').expect(200);
    const items = Array.isArray(hqNotes.body) ? hqNotes.body : hqNotes.body.items;
    expect(items.some((n: any) => n.kind === 'HQ_MESSAGE' && /Dondurucu/.test(n.title))).toBe(true);
  });

  it('hesaplar arası ayrım', async () => {
    await api(B, B).get(`/hq-messages/${convId}`).expect(404);
    expect((await api(B, B).get('/hq-messages').expect(200)).body.items).toHaveLength(0);
    await api(B, B).post('/hq-messages').send({ branchIds: [A.branchId], subject: 'Sızma', body: 'Deneme' }).expect(403);
  });

  // ---- öneri ve geri bildirim ----

  let feedbackId: string;

  it('her üye öneri gönderir; kişi kendininkini, sahip hepsini görür', async () => {
    const f = await api(staff).post('/feedback').send({ kind: 'IDEA', title: 'Karanlık tema', body: 'Gece vardiyasında göz yoruyor.', page: '/panel/vardiya', rating: 4 }).expect(201);
    feedbackId = f.body.id;
    expect(f.body).toMatchObject({ status: 'NEW', statusLabel: 'Yeni', kindLabel: 'Öneri', rating: 4 });
    await api(staff).post('/feedback').send({ kind: 'NOPE', title: 'x', body: 'y' }).expect(400);
    await api(mgr).post('/feedback').send({ kind: 'BUG', title: 'Rapor yavaş', body: 'Aylık rapor geç açılıyor.' }).expect(201);
    expect((await api(staff).get('/feedback').expect(200)).body.items).toHaveLength(1);
    const own = await api(A).get('/feedback').expect(200);
    expect(own.body).toMatchObject({ seesAll: true });
    expect(own.body.items).toHaveLength(2);
    expect((await api(B, B).get('/feedback').expect(200)).body.items).toHaveLength(0);
  });

  it('platform kutusu listeler, durum ve not verir; gönderen bildirim alır', async () => {
    await pf().get('/platform/feedback').expect(401);
    await api(A).get('/platform/feedback').expect(403);
    const list = await pf(helperSession).get('/platform/feedback?status=new').expect(200);
    const row = list.body.items.find((i: any) => i.id === feedbackId);
    expect(row).toMatchObject({ account_name: 'Merkez Kafe', kindLabel: 'Öneri', status: 'NEW' });
    expect(list.body.newCount).toBeGreaterThanOrEqual(2);
    const kinds = await pf(helperSession).get('/platform/feedback?status=all&kind=bug').expect(200);
    expect(kinds.body.items.every((i: any) => i.kind === 'BUG')).toBe(true);

    const u = await pf(helperSession).post(`/platform/feedback/${feedbackId}`).send({ status: 'PLANNED', teamNote: 'Sonraki sürümde.' }).expect(200);
    expect(u.body).toMatchObject({ status: 'PLANNED', statusLabel: 'Planlandı', teamNote: 'Sonraki sürümde.' });
    const mine = await api(staff).get('/feedback').expect(200);
    expect(mine.body.items[0]).toMatchObject({ status: 'PLANNED', teamNote: 'Sonraki sürümde.' });
    const notes = await api(staff).get('/notifications?limit=5').expect(200);
    const items = Array.isArray(notes.body) ? notes.body : notes.body.items;
    expect(items[0]).toMatchObject({ kind: 'FEEDBACK_UPDATE', link: '/panel/oneriler' });
  });
});
