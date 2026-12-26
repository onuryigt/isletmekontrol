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
import { PrismaService } from '../src/db/prisma.service';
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

  // ---- sorumlu, hedef, dosyalar, şubeler arası ----

  const notes = async (p: { token: string }) => {
    const r = await api(p).get('/notifications?limit=20').expect(200);
    return (Array.isArray(r.body) ? r.body : r.body.items) as any[];
  };
  async function grant(p: { membershipId: string }, permission: string, scope: string) {
    await api(A).put(`/members/${p.membershipId}/permission-overrides/${permission}`).send({ effect: 'GRANT', scope }).expect(200);
  }

  it('sorumlu atanır; bildirim ona gider, sonraki mesaj yalnız ona haber verir', async () => {
    const lead = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'İkinci Müdür');
    const c = (await api(A).post('/hq-messages').send({ branchIds: [A.branchId], subject: 'Sayım farkı', body: 'Bakar mısınız?' }).expect(201)).body.items[0];
    const who = await api(mgr).get(`/hq-messages/${c.id}/assignees`).expect(200);
    expect(who.body.items.map((i: any) => i.name)).toEqual(['İkinci Müdür', 'Merkez Şube Müdürü']);
    // Karşı yanın kişisi ve başka şubenin müdürü seçilemez.
    await api(mgr).post(`/hq-messages/${c.id}/assignee`).send({ membershipId: mgrKadikoy.membershipId }).expect(400);
    await api(mgr).post(`/hq-messages/${c.id}/assignee`).send({}).expect(400);
    await api(A).post(`/hq-messages/${c.id}/assignee`).send({ membershipId: lead.membershipId }).expect(400);

    const set = await api(mgr).post(`/hq-messages/${c.id}/assignee`).send({ membershipId: lead.membershipId }).expect(200);
    expect(set.body.assignee).toEqual({ membershipId: lead.membershipId, name: 'İkinci Müdür' });
    expect((await notes(lead)).filter((n) => /sorumlusu oldunuz: Sayım farkı/.test(n.title))).toHaveLength(1);
    expect((await api(A).get(`/hq-messages/${c.id}`).expect(200)).body).toMatchObject({ assignee: null, otherAssignee: { name: 'İkinci Müdür' } });

    const ids = async (p: { token: string }, q: string) => (await api(p).get(`/hq-messages?${q}`).expect(200)).body.items.map((i: any) => i.id);
    expect(await ids(lead, 'assignee=me')).toEqual([c.id]);
    expect(await ids(mgr, 'assignee=me')).toEqual([]);
    expect(await ids(mgr, `assignee=${lead.membershipId}`)).toEqual([c.id]);
    expect(await ids(mgr, 'assignee=none')).not.toContain(c.id);
    // Genel merkezin kendi sorumlusu yok: onun süzgecinde "sorumlusuz" görünür.
    expect(await ids(A, 'assignee=none')).toContain(c.id);

    const count = async (p: { token: string }) => (await notes(p)).filter((n) => /yanıt yazdı: Sayım farkı/.test(n.title)).length;
    await api(A).post(`/hq-messages/${c.id}/messages`).send({ body: 'Bekliyorum.' }).expect(200);
    expect([await count(lead), await count(mgr)]).toEqual([1, 0]);
    // Sorumlunun yetkisi kalkınca haber yine bütün yetkililere gider.
    for (const p of ['ANNOUNCEMENT_MANAGE', 'TASK_MANAGE']) await api(A).put(`/members/${lead.membershipId}/permission-overrides/${p}`).send({ effect: 'REVOKE' }).expect(200);
    await api(A).post(`/hq-messages/${c.id}/messages`).send({ body: 'Hâlâ bekliyorum.' }).expect(200);
    expect([await count(lead), await count(mgr)]).toEqual([1, 1]);
    await api(lead).get(`/hq-messages/${c.id}`).expect(404);
    expect((await api(mgr).post(`/hq-messages/${c.id}/assignee`).send({ membershipId: null }).expect(200)).body.assignee).toBeNull();
  });

  it('çözüm hedefi, geciken süzgeci, ilk yanıt süresi ve sayfalama', async () => {
    const soon = new Date(Date.now() + 3600_000).toISOString();
    const c = (await api(mgr).post('/hq-messages').send({ branchIds: [A.branchId], subject: 'Klima arızası', body: 'Servis lazım.', urgent: true, resolveDueAt: soon }).expect(201)).body.items[0];
    expect(c).toMatchObject({ resolveDueAt: soon, resolveOverdue: false, firstReply: { targetMinutes: 60, replyMinutes: null, waitingMinutes: 0, late: false } });
    await api(A).post(`/hq-messages/${c.id}/target`).send({ resolveDueAt: new Date(Date.now() - 1000).toISOString() }).expect(400);
    await api(mgrKadikoy).post(`/hq-messages/${c.id}/target`).send({ resolveDueAt: null }).expect(404);

    const db = app.get(PrismaService);
    await db.run({ accountId: A.accountId } as never, (tx) =>
      tx.hqConversation.update({ where: { id: c.id }, data: { createdAt: new Date(Date.now() - 90 * 60_000), resolveDueAt: new Date(Date.now() - 60_000) } }),
    );
    const late = await api(A).get('/hq-messages?status=overdue').expect(200);
    expect(late.body.items.map((i: any) => i.id)).toEqual([c.id]);
    expect(late.body.items[0]).toMatchObject({ resolveOverdue: true, preview: 'Servis lazım.', firstReply: { waitingMinutes: 90, late: true } });
    expect(late.body.counts).toMatchObject({ resolveOverdue: 1, overdueAll: 1 });

    // Kendi yanının ikinci mesajı ilk yanıt sayılmaz; karşı yanınki sayılır ve sonra değişmez.
    expect((await api(mgr).post(`/hq-messages/${c.id}/messages`).send({ body: 'Acele edin.' }).expect(200)).body.firstReplyAt).toBeNull();
    const first = (await api(A).post(`/hq-messages/${c.id}/messages`).send({ body: 'Yolda.' }).expect(200)).body;
    expect(first.firstReply).toMatchObject({ replyMinutes: 90, waitingMinutes: null, late: true });
    // Yanıt çözüm hedefini silmez.
    expect(first.resolveOverdue).toBe(true);
    expect((await api(A).post(`/hq-messages/${c.id}/messages`).send({ body: 'Geldi mi?' }).expect(200)).body.firstReplyAt).toBe(first.firstReplyAt);
    await api(A).post(`/hq-messages/${c.id}/target`).send({ resolveDueAt: null }).expect(200);
    expect((await api(A).get('/hq-messages?status=overdue').expect(200)).body.items).toHaveLength(0);
    // Genel merkezin açtığında hedefi şube değiştiremez.
    const hq = (await api(A).post('/hq-messages').send({ branchIds: [A.branchId], subject: 'Vitrin düzeni', body: 'Cumaya kadar.', resolveDueAt: soon }).expect(201)).body.items[0];
    await api(mgr).post(`/hq-messages/${hq.id}/target`).send({ resolveDueAt: null }).expect(403);

    const all = (await api(A).get('/hq-messages?status=all').expect(200)).body;
    expect(all).not.toHaveProperty('total');
    const page = (await api(A).get('/hq-messages?status=all&page=1&pageSize=20').expect(200)).body;
    expect(page).toMatchObject({ page: 1, pageSize: 20, total: all.items.length });
    expect((await api(A).get('/hq-messages?status=all&page=2&pageSize=20').expect(200)).body.items).toHaveLength(0);
    await api(A).get('/hq-messages?page=1&pageSize=30').expect(400);
  });

  it('mesaja beş dosya eklenir; altıncı reddedilir', async () => {
    const send = (n: number) => {
      const r = api(A).post('/hq-messages').field('branchIds', A.branchId).field('subject', 'Fotoğraflar').field('body', 'Ekte.');
      for (let i = 1; i <= n; i++) r.attach('files', PDF, `belge-${i}.pdf`);
      return r;
    };
    expect((await send(6).expect(400)).body.message).toBe('En fazla 5 dosya eklenir.');
    const c = (await send(5).expect(201)).body.items[0];
    const m = (await api(mgr).get(`/hq-messages/${c.id}`).expect(200)).body.messages[0];
    expect(m.files.map((f: any) => f.name)).toEqual([1, 2, 3, 4, 5].map((i) => `belge-${i}.pdf`));
    expect(m.file.name).toBe('belge-1.pdf');
    for (const f of m.files) {
      const got = await api(mgr).get(`/hq-messages/attachments/${f.id}`).expect(200);
      expect(got.headers['content-disposition']).toContain(f.name);
      await api(mgrKadikoy).get(`/hq-messages/attachments/${f.id}`).expect(404);
      await api(B, B).get(`/hq-messages/attachments/${f.id}`).expect(404);
    }
    await api(A).post(`/hq-messages/${c.id}/messages`).field('body', 'Boş').attach('files', Buffer.alloc(0), 'bos.pdf').expect(400);
    // Biri geçersizse hiçbiri kalmaz.
    await api(A).post(`/hq-messages/${c.id}/messages`).field('body', 'Bozuk').attach('files', PDF, 'a.pdf').attach('files', Buffer.from('metin'), 'b.txt').expect(400);
    expect((await api(A).get(`/hq-messages/${c.id}`).expect(200)).body.messages).toHaveLength(1);
  });

  it('şubeler arası yazışma izinle açılır; genel merkez izler, üçüncü şube göremez', async () => {
    const besiktasId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Beşiktaş' }).expect(201)).body.id;
    const third = await invite('Şube Müdürü', [{ branchId: besiktasId }], 'Beşiktaş Müdürü');
    const emptyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Yeni Şube' }).expect(201)).body.id;
    const body = { fromBranchId: A.branchId, toBranchId: kadikoyId, subject: 'Fazla bardak var mı', body: 'Yüz adet lazım.' };

    expect((await api(mgr).get('/hq-messages/peers').expect(200)).body).toEqual({ from: [], to: [] });
    await api(mgr).post('/hq-messages/peer').send(body).expect(403);
    await grant(mgr, 'BRANCH_MESSAGE', 'BRANCH');
    const peers = (await api(mgr).get('/hq-messages/peers').expect(200)).body;
    expect(peers.from.map((b: any) => b.id)).toEqual([A.branchId]);
    expect(peers.to.find((b: any) => b.id === emptyId).reachable).toBe(false);
    expect((await api(mgr).post('/hq-messages/peer').send({ ...body, toBranchId: emptyId }).expect(409)).body.code).toBe('HQ_PEER_UNREACHABLE');
    await api(mgr).post('/hq-messages/peer').send({ ...body, fromBranchId: kadikoyId, toBranchId: A.branchId }).expect(403);
    await api(mgr).post('/hq-messages/peer').send({ ...body, toBranchId: A.branchId }).expect(400);

    const c = (await api(mgr).post('/hq-messages/peer').send(body).expect(201)).body;
    expect(c).toMatchObject({ peerBranchId: kadikoyId, peerBranchName: 'Kadıköy', mySide: 'BRANCH', waitingOnName: 'Kadıköy', readOnly: false });

    // Karşı şube bildirim alır, okur, yanıtlar.
    expect((await notes(mgrKadikoy)).some((n) => /şubesinden yeni yazışma: Fazla bardak/.test(n.title))).toBe(true);
    const inbox = (await api(mgrKadikoy).get('/hq-messages?kind=branch&status=waiting').expect(200)).body;
    expect(inbox.items).toHaveLength(1);
    expect(inbox.items[0]).toMatchObject({ id: c.id, unread: true, waitingOnMe: true, mySide: 'HQ' });
    expect(inbox.counts).toMatchObject({ unread: 1, waitingOnMe: 1 });
    await api(mgrKadikoy).post(`/hq-messages/${c.id}/read`).expect(200);
    const r = (await api(mgrKadikoy).post(`/hq-messages/${c.id}/messages`).send({ body: 'Var, gönderiyoruz.' }).expect(200)).body;
    expect(r.firstReplyAt).toBeTruthy();
    const d = (await api(mgr).get(`/hq-messages/${c.id}`).expect(200)).body;
    expect(d.messages.map((m: any) => m.sideLabel)).toEqual([expect.any(String), 'Kadıköy']);
    expect(d).toMatchObject({ canConvertToTask: false, unread: true, waitingOnMe: true });

    // Genel merkez izler; yazamaz, "görüldü" yazmaz, bekleyenlerinde saymaz.
    const seen = (await api(A).get(`/hq-messages/${c.id}`).expect(200)).body;
    expect(seen).toMatchObject({ mySide: null, readOnly: true, unread: false, waitingOnMe: false });
    expect((await api(A).post(`/hq-messages/${c.id}/read`).expect(200)).body.readAt).toBeNull();
    for (const [path, send] of [['messages', { body: 'x' }], ['close', {}], ['due', {}], ['target', { resolveDueAt: null }], ['assignee', { membershipId: null }], ['task', {}], ['support-ticket', { category: 'TECHNICAL' }]] as const) {
      await api(A).post(`/hq-messages/${c.id}/${path}`).send(send).expect(403);
    }
    expect((await api(A).get('/hq-messages?kind=branch').expect(200)).body).toMatchObject({ items: [{ id: c.id }], counts: { open: 1, waitingOnMe: 0, unread: 0 } });
    // Eski ekranın listesine karışmaz.
    expect((await api(A).get('/hq-messages?status=all').expect(200)).body.items.map((i: any) => i.id)).not.toContain(c.id);
    expect((await api(A).get('/hq-messages?status=all&kind=all').expect(200)).body.items.map((i: any) => i.id)).toContain(c.id);

    // Üçüncü şube, personel ve başka hesap göremez.
    for (const p of [third, staff]) {
      await api(p).get(`/hq-messages/${c.id}`).expect(404);
      expect((await api(p).get('/hq-messages?kind=all&status=all').expect(200)).body.items).toHaveLength(0);
    }
    await api(B, B).get(`/hq-messages/${c.id}`).expect(404);
  });

  it('iki şubeyi de yöneten yazınca ya da kendi mesajını açınca karşı şubede okunmamış kalır', async () => {
    const both = await invite('Şube Müdürü', [{ branchId: A.branchId }, { branchId: kadikoyId }], 'Okunmamış Deneme');
    const c = (await api(mgr).post('/hq-messages/peer').send({ fromBranchId: A.branchId, toBranchId: kadikoyId, subject: 'Okunmamış', body: 'Var mı?' }).expect(201)).body;
    const unread = async (p: typeof mgr) => (await api(p).get(`/hq-messages/${c.id}`).expect(200)).body.unread;
    await api(both).post(`/hq-messages/${c.id}/messages`).send({ body: 'Var.' }).expect(200);
    await api(both).post(`/hq-messages/${c.id}/read`).expect(200);
    expect([await unread(mgr), await unread(mgrKadikoy), await unread(both)]).toEqual([true, false, false]);
    await api(mgr).post(`/hq-messages/${c.id}/read`).expect(200);
    expect(await unread(mgr)).toBe(false);
  });

  it('aynı anda üç kez basılınca tek görev ve tek destek talebi açılır', async () => {
    const c = (await api(A).post('/hq-messages').send({ branchIds: [A.branchId], subject: 'Üç kez', body: 'Deneme.' }).expect(201)).body.items[0];
    for (const [path, send, table] of [['task', {}, 'task'], ['support-ticket', { category: 'TECHNICAL' }, 'support-ticket']] as const) {
      const rs = await Promise.all([1, 2, 3].map(() => api(A).post(`/hq-messages/${c.id}/${path}`).send(send)));
      expect([table, ...rs.map((r) => r.status).sort()]).toEqual([table, 200, 400, 400]);
    }
    const d = (await api(A).get(`/hq-messages/${c.id}`).expect(200)).body;
    expect(d.messages.filter((m: any) => /görev açıldı|talep olarak iletildi/.test(m.body))).toHaveLength(2);
  });

  it('iki şubeyi de yöneten kişi sırası gelen yandan yazar', async () => {
    const both = await invite('Şube Müdürü', [{ branchId: A.branchId }, { branchId: kadikoyId }], 'İki Şube Müdürü');
    const c = (await api(mgr).post('/hq-messages/peer').send({ fromBranchId: A.branchId, toBranchId: kadikoyId, subject: 'Ortak sipariş', body: 'Birleştirelim mi?' }).expect(201)).body;
    expect((await api(both).get(`/hq-messages/${c.id}`).expect(200)).body).toMatchObject({ mySide: 'HQ', unread: true, waitingOnMe: true });
    await api(both).post(`/hq-messages/${c.id}/read`).expect(200);
    const list = (await api(both).get('/hq-messages?kind=branch&status=unread').expect(200)).body;
    expect(list.items.map((i: any) => i.id)).not.toContain(c.id);
    const r = (await api(both).post(`/hq-messages/${c.id}/messages`).send({ body: 'Olur.' }).expect(200)).body;
    expect(r).toMatchObject({ lastMessageSide: 'HQ', waitingOn: 'BRANCH', waitingOnMe: false });
    // Üst üste yazınca yan değişmez.
    await api(both).post(`/hq-messages/${c.id}/messages`).send({ body: 'Listeyi atın.' }).expect(200);
    const names = (await api(mgr).get(`/hq-messages/${c.id}`).expect(200)).body.messages.map((m: any) => m.sideLabel);
    expect(names.slice(1)).toEqual(['Kadıköy', 'Kadıköy']);

    await grant(both, 'BRANCH_MESSAGE', 'BRANCH');
    const own = (await api(both).post('/hq-messages/peer').send({ fromBranchId: A.branchId, toBranchId: kadikoyId, subject: 'Kendi açtığı', body: 'Bir.' }).expect(201)).body;
    const again = (await api(both).post(`/hq-messages/${own.id}/messages`).send({ body: 'Ek bilgi.' }).expect(200)).body;
    expect(again).toMatchObject({ mySide: 'BRANCH', lastMessageSide: 'BRANCH', firstReplyAt: null, waitingOnMe: false, unread: false });
    const ids = async (q: string) => (await api(both).get(`/hq-messages?kind=branch&${q}`).expect(200)).body.items.map((i: any) => i.id);
    expect(await ids('status=waiting')).not.toContain(own.id);
    expect(await ids('status=unread')).not.toContain(own.id);
    // Sorumlu süzgeci satırla aynı şeyi söyler.
    expect(await ids('assignee=none')).toContain(own.id);
    await api(both).post(`/hq-messages/${own.id}/assignee`).send({ membershipId: both.membershipId }).expect(200);
    expect([(await ids('assignee=me')).includes(own.id), (await ids('assignee=none')).includes(own.id)]).toEqual([true, false]);
    // Üyelik bitince yazışma sorumlusuz sayılır.
    await api(A).delete(`/members/${both.membershipId}`).expect(200);
    const free = (await api(mgr).get('/hq-messages?kind=branch&assignee=none').expect(200)).body.items.map((i: any) => i.id);
    expect(free).toContain(own.id);
  });

  it('arşivdeki şubeye yanıt yazılmaz; yetkilisi yazışmayı yalnız okur', async () => {
    const oldId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kapanan Şube' }).expect(201)).body.id;
    const oldMgr = await invite('Şube Müdürü', [{ branchId: oldId }], 'Kapanan Müdür');
    const c = (await api(mgr).post('/hq-messages/peer').send({ fromBranchId: A.branchId, toBranchId: oldId, subject: 'Kalan mal', body: 'Ne var?' }).expect(201)).body;
    await app.get(PrismaService).run({ accountId: A.accountId } as never, (tx) => tx.branch.update({ where: { id: oldId }, data: { archivedAt: new Date() } }));
    expect((await api(mgr).post(`/hq-messages/${c.id}/messages`).send({ body: 'Orada mısınız?' }).expect(409)).body).toMatchObject({ code: 'HQ_PEER_ARCHIVED', message: 'Kapanan Şube şubesi arşivde; yazışmaya yanıt yazılamaz.' });
    expect((await api(oldMgr).get(`/hq-messages/${c.id}`).expect(200)).body).toMatchObject({ readOnly: true, waitingOnMe: false });
    await api(mgr).post(`/hq-messages/${c.id}/close`).expect(200);
  });

  it('yalnız okuma izni yazışmayı gösterir, yazdırmaz', async () => {
    const reader = await invite('Personel', [{ branchId: A.branchId }], 'Okuyan Kişi');
    await grant(reader, 'HQ_MESSAGE_VIEW', 'BRANCH');
    const list = (await api(reader).get('/hq-messages?status=all').expect(200)).body;
    expect(list.items.length).toBeGreaterThan(0);
    expect(list.items.every((i: any) => i.readOnly && i.branchId === A.branchId && !i.unread)).toBe(true);
    expect(list.counts).toMatchObject({ unread: 0, waitingOnMe: 0 });
    await api(reader).post(`/hq-messages/${convId}/messages`).send({ body: 'x' }).expect(403);
    await api(reader).post('/hq-messages').send({ branchIds: [A.branchId], subject: 'Deneme', body: 'x' }).expect(403);
    expect((await api(reader).get('/hq-messages/branches').expect(200)).body.items).toHaveLength(0);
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
