/**
 * Uygulama içi bildirimler: hangi olayda kime gider, okundu işaretleme,
 * hesaplar arası ayrım ve dış kanallara (e-posta, SMS…) teslim.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { MemoryChannel } from '../src/notifications/channels';
import { as, backgroundDone, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const DAY = 86_400_000;
const at = (days: number, hour: number) => {
  const d = new Date(Date.now() + days * DAY);
  d.setUTCHours(hour, 0, 0, 0);
  return d.toISOString();
};
const dayOf = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
/** Teslim işlem kaydedildikten sonra yapılır: bir sonraki döngüyü bekle. */

interface Person {
  token: string;
  email: string;
  membershipId: string;
}

describe('bildirimler', () => {
  let app: INestApplication;
  const channel = new MemoryChannel();
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let s1: Person;
  let s2: Person;
  let mgr: Person;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const kinds = async (p: { token: string }, account = A) =>
    (await api(p, account).get('/notifications').expect(200)).body.items.map((n: any) => n.kind);

  async function invite(roleName: string, units: object[]): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const email = uniqueEmail('bildirim');
    const inv = await api(A).post('/invitations').send({ email, roleId: role.id, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: `${roleName} Kişi`, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, email, membershipId: acc.body.membershipId };
  }

  beforeAll(async () => {
    app = await createTestApp({ notificationChannels: [channel] });
    A = await signup(app, 'Bildirim Kafe');
    B = await signup(app, 'Başka Hesap');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    s1 = await invite('Personel', [{ branchId: A.branchId }]);
    s2 = await invite('Personel', [{ branchId: kadikoyId }]);
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }]);
  });
  afterAll(() => app.close());

  it('davet kabul edilince daveti gönderen bildirim alır', async () => {
    const list = await api(A).get('/notifications').expect(200);
    const accepted = list.body.items.filter((n: any) => n.kind === 'INVITATION_ACCEPTED');
    expect(accepted).toHaveLength(3);
    expect(accepted[0]).toMatchObject({ entityType: 'MEMBER', read: false });
    expect(list.body.unread).toBeGreaterThanOrEqual(3);
  });

  it('vardiya yazılınca, değişince ve silinince personel bildirim alır', async () => {
    const shift = await api(mgr)
      .post('/shifts')
      .send({ branchId: A.branchId, membershipId: s1.membershipId, startsAt: at(3, 9), endsAt: at(3, 17) })
      .expect(201);
    await api(mgr).patch(`/shifts/${shift.body.id}`).send({ startsAt: at(3, 10), endsAt: at(3, 18) }).expect(200);
    await api(mgr).delete(`/shifts/${shift.body.id}`).expect(200);
    expect(await kinds(s1)).toEqual(expect.arrayContaining(['SHIFT_ASSIGNED', 'SHIFT_CHANGED', 'SHIFT_CANCELLED']));
    // Vardiyayı yazan kendine bildirim almaz; başka şubedeki personel hiç almaz.
    expect(await kinds(mgr)).not.toContain('SHIFT_ASSIGNED');
    expect(await kinds(s2)).toEqual([]);
  });

  it('izin talebi onaylayabilecek kişilere, karar talep sahibine gider', async () => {
    const leave = await api(s1).post('/leaves').send({ type: 'ANNUAL', startDate: dayOf(10), endDate: dayOf(11) }).expect(201);
    // Merkez müdürü ve hesap sahibi s1'i kapsar.
    expect(await kinds(mgr)).toContain('LEAVE_REQUESTED');
    expect(await kinds(A)).toContain('LEAVE_REQUESTED');
    // s2'nin talebi Merkez müdürüne gitmez.
    await api(s2).post('/leaves').send({ type: 'SICK', startDate: dayOf(12), endDate: dayOf(12) }).expect(201);
    const mgrLeave = (await api(mgr).get('/notifications').expect(200)).body.items.filter((n: any) => n.kind === 'LEAVE_REQUESTED');
    expect(mgrLeave).toHaveLength(1);
    expect(mgrLeave[0]).toMatchObject({ entityType: 'LEAVE', entityId: leave.body.id });

    await api(mgr).post(`/leaves/${leave.body.id}/decide`).send({ decision: 'APPROVED' }).expect(201);
    const s1List = (await api(s1).get('/notifications').expect(200)).body.items;
    expect(s1List.find((n: any) => n.kind === 'LEAVE_APPROVED')).toMatchObject({ entityId: leave.body.id, title: 'İzin talebiniz onaylandı' });
  });

  it('görev atanınca kişiye, tamamlanınca görevi açana gider', async () => {
    const task = await api(mgr).post('/tasks').send({ branchId: A.branchId, title: 'Kasa sayımı', assigneeId: s1.membershipId }).expect(201);
    expect(await kinds(s1)).toContain('TASK_ASSIGNED');
    await api(s1).post(`/tasks/${task.body.id}/complete`).send({ done: true }).expect(201);
    const mgrList = (await api(mgr).get('/notifications').expect(200)).body.items;
    expect(mgrList.find((n: any) => n.kind === 'TASK_COMPLETED')).toMatchObject({ entityId: task.body.id });
  });

  it('okundu işaretleme ve okunmamış sayısı', async () => {
    const before = await api(s1).get('/notifications/unread-count').expect(200);
    expect(before.body.unread).toBeGreaterThan(1);
    const list = await api(s1).get('/notifications?unread=true').expect(200);
    const first = list.body.items[0];
    await api(s1).post(`/notifications/${first.id}/read`).expect(200);
    const after = await api(s1).get('/notifications/unread-count').expect(200);
    expect(after.body.unread).toBe(before.body.unread - 1);
    // Başkasının bildirimi işaretlenemez.
    await api(s2).post(`/notifications/${first.id}/read`).expect(404);
    await api(s1).post('/notifications/read-all').expect(200);
    expect((await api(s1).get('/notifications/unread-count').expect(200)).body.unread).toBe(0);
    expect((await api(s1).get('/notifications?unread=true').expect(200)).body.items).toEqual([]);
  });

  it('seçilenleri okundu yapma ve silme: yalnız kendi bildirimleri', async () => {
    // s1'e üç yeni bildirim düşsün.
    for (const title of ['Silme 1', 'Silme 2', 'Silme 3']) {
      await api(mgr).post('/tasks').send({ branchId: A.branchId, title, assigneeId: s1.membershipId }).expect(201);
    }
    const list = await api(s1).get('/notifications?unread=true').expect(200);
    expect(list.body.total).toBeGreaterThanOrEqual(3);
    const [a, b, c] = list.body.items;

    // Başkasının bildirimi okunmaz, silinmez (bulunamadı).
    expect((await api(s2).post('/notifications/read-selected').send({ ids: [a.id] }).expect(200)).body.updated).toBe(0);
    await api(s2).delete(`/notifications/${a.id}`).expect(404);
    expect((await api(s2).post('/notifications/delete').send({ ids: [a.id, b.id] }).expect(200)).body.deleted).toBe(0);
    await api(B, B).delete(`/notifications/${a.id}`).expect(404);

    // Seçilenleri okundu yap.
    expect((await api(s1).post('/notifications/read-selected').send({ ids: [a.id, b.id] }).expect(200)).body.updated).toBe(2);
    await api(s1).post('/notifications/read-selected').send({ ids: [] }).expect(400);
    await api(s1).post('/notifications/read-selected').send({ ids: ['x'] }).expect(400);

    // Tekil silme.
    await api(s1).delete(`/notifications/${a.id}`).expect(200);
    await api(s1).delete(`/notifications/${a.id}`).expect(404);

    // Seçilenleri sil.
    const sel = await api(s1).post('/notifications/delete').send({ ids: [c.id] }).expect(200);
    expect(sel.body.deleted).toBe(1);
    const ids = (await api(s1).get('/notifications?limit=100').expect(200)).body.items.map((n: any) => n.id);
    expect(ids).not.toEqual(expect.arrayContaining([a.id]));
    expect(ids).not.toContain(c.id);
    expect(ids).toContain(b.id);

    // Ya seçim ya da "okunmuşların tümü": ikisi birden ya da hiçbiri olmaz.
    await api(s1).post('/notifications/delete').send({}).expect(400);
    await api(s1).post('/notifications/delete').send({ ids: [b.id], scope: 'READ' }).expect(400);

    // Okunmuşların tümü: okunmamışlar kalır, başkasınınkine dokunulmaz.
    const s2Before = (await api(s2).get('/notifications?limit=100').expect(200)).body.total;
    const unreadBefore = (await api(s1).get('/notifications/unread-count').expect(200)).body.unread;
    const all = await api(s1).post('/notifications/delete').send({ scope: 'READ' }).expect(200);
    expect(all.body.deleted).toBeGreaterThanOrEqual(1);
    expect(all.body.unread).toBe(unreadBefore);
    const rest = (await api(s1).get('/notifications?limit=100').expect(200)).body;
    expect(rest.items.every((n: any) => !n.read)).toBe(true);
    expect(rest.total).toBe(unreadBefore);
    expect((await api(s2).get('/notifications?limit=100').expect(200)).body.total).toBe(s2Before);
  });

  it('başka hesabın bildirimi görünmez ve işaretlenemez', async () => {
    const mine = (await api(A).get('/notifications').expect(200)).body.items;
    expect((await api(B, B).get('/notifications').expect(200)).body.items).toEqual([]);
    await api(B, B).post(`/notifications/${mine[0].id}/read`).expect(404);
  });

  it('dış kanal bağlıysa bildirim işlem kaydedildikten sonra oraya da gider', async () => {
    channel.sent.length = 0;
    await api(mgr).post('/tasks').send({ branchId: A.branchId, title: 'Vitrin', assigneeId: s1.membershipId }).expect(201);
    await backgroundDone(app);
    expect(channel.sent).toHaveLength(1);
    expect(channel.sent[0]).toMatchObject({ kind: 'TASK_ASSIGNED', membershipId: s1.membershipId, recipient: { email: s1.email } });
  });

  it('işlem geri alınırsa dış kanala bir şey gitmez', async () => {
    channel.sent.length = 0;
    // Geçersiz atanan: görev açılmaz, bildirim de gitmez.
    await api(mgr).post('/tasks').send({ branchId: A.branchId, title: 'Hatalı', assigneeId: s2.membershipId }).expect(400);
    await backgroundDone(app);
    expect(channel.sent).toEqual([]);
  });

  it('tür bazında sessize alma: sessizdeki tür oluşmaz, diğer türler gelir; hesap bildirimi sessize alınamaz', async () => {
    const muted = await api(s1).post('/notifications/mute-kind').send({ kind: 'TASK_ASSIGNED', days: 7 }).expect(200);
    expect(muted.body.mutedKinds).toEqual([expect.objectContaining({ kind: 'TASK_ASSIGNED', sample: expect.any(String) })]);
    expect(Date.parse(muted.body.mutedKinds[0].until)).toBeGreaterThan(Date.now() + 6 * DAY);
    const before = (await api(s1).get('/notifications').expect(200)).body.items.filter((n: any) => n.kind === 'TASK_ASSIGNED').length;
    channel.sent.length = 0;
    const task = await api(mgr).post('/tasks').send({ branchId: A.branchId, title: 'Sessiz görev', assigneeId: s1.membershipId }).expect(201);
    await backgroundDone(app);
    const items = (await api(s1).get('/notifications').expect(200)).body.items;
    expect(items.filter((n: any) => n.kind === 'TASK_ASSIGNED')).toHaveLength(before);
    expect(channel.sent.filter((n: any) => n.kind === 'TASK_ASSIGNED')).toEqual([]);
    expect(items.find((n: any) => n.kind === 'TASK_ASSIGNED')?.mutable).toBe(true);
    // Görevi açan yönetici kendi bildirimini almaya devam eder.
    await api(s1).post(`/tasks/${task.body.id}/complete`).send({ done: true }).expect(201);
    expect(await kinds(mgr)).toContain('TASK_COMPLETED');
    // Hesap bildirimi sessize alınamaz; geçersiz tür ve süre reddedilir.
    await api(A).post('/notifications/mute-kind').send({ kind: 'INVITATION_ACCEPTED' }).expect(400);
    await api(s1).post('/notifications/mute-kind').send({ kind: 'görev' }).expect(400);
    await api(s1).post('/notifications/mute-kind').send({ kind: 'TASK_ASSIGNED', days: 3 }).expect(400);
    const accountItem = (await api(A).get('/notifications').expect(200)).body.items.find((n: any) => n.kind === 'INVITATION_ACCEPTED');
    expect(accountItem.mutable).toBe(false);
    // Sessiz kaldırılınca yine gelir; ayarlarda listelenmez.
    const un = await api(s1).post('/notifications/unmute-kind').send({ kind: 'TASK_ASSIGNED' }).expect(200);
    expect(un.body.mutedKinds).toEqual([]);
    await api(mgr).post('/tasks').send({ branchId: A.branchId, title: 'Açık görev', assigneeId: s1.membershipId }).expect(201);
    expect((await api(s1).get('/notifications').expect(200)).body.items.filter((n: any) => n.kind === 'TASK_ASSIGNED')).toHaveLength(before + 1);
    // Başka kişinin tercihi etkilenmez.
    expect((await api(s2).get('/notifications/preferences').expect(200)).body.mutedKinds).toEqual([]);
  });

  it('açamadığı sayfa için neden ve hesap sahibine erişim isteği; boş ya da tekrar istek gitmez', async () => {
    const need = { permissions: ['ROLE_MANAGE'] };
    const why = await api(s1).post('/notifications/access-explain').send(need).expect(200);
    expect(why.body).toMatchObject({ roleName: 'Personel', canRequest: true });
    expect(why.body.reasons[0]).toMatchObject({ code: 'PERMISSION' });
    expect(why.body.reasons[0].text).toContain('Personel');
    await api(s1).post('/notifications/access-explain').send({ permissions: ['YOK_BOYLE'] }).expect(400);
    const owner = await api(A).post('/notifications/access-explain').send(need).expect(200);
    expect(owner.body).toMatchObject({ canRequest: false, blockedBy: 'IS_OWNER' });
    const ownerOnly = await api(s1).post('/notifications/access-explain').send({ permissions: [], ownerOnly: true }).expect(200);
    expect(ownerOnly.body).toMatchObject({ canRequest: false, blockedBy: 'OWNER_ONLY' });

    const body = { ...need, path: '/panel/roller', label: 'Roller', note: 'Yeni personel rolü açacağım' };
    const sent = await api(s1).post('/notifications/access-request').send(body).expect(200);
    expect(sent.body.sent).toBe(true);
    const ownerItems = (await api(A).get('/notifications').expect(200)).body.items.filter((n: any) => n.kind === 'ACCESS_REQUEST');
    expect(ownerItems).toHaveLength(1);
    expect(ownerItems[0]).toMatchObject({ entityType: 'MEMBER', entityId: s1.membershipId, link: `/panel/kisiler/${s1.membershipId}`, mutable: false });
    expect(ownerItems[0].title).toContain('Roller');
    expect(ownerItems[0].body).toContain('Yeni personel rolü');
    // Aynı sayfa için 24 saat içinde ikinci istek gitmez; başka hesap görmez.
    expect((await api(s1).post('/notifications/access-request').send(body).expect(200)).body).toMatchObject({ sent: false, reason: 'RECENT' });
    expect((await api(A).get('/notifications').expect(200)).body.items.filter((n: any) => n.kind === 'ACCESS_REQUEST')).toHaveLength(1);
    expect(await kinds(B, B)).not.toContain('ACCESS_REQUEST');
    // Eksiği olmayan (yönetici görev sayfası için) ve sahip istek gönderemez; geçersiz adres reddedilir.
    await api(mgr).post('/notifications/access-request').send({ permissions: ['TASK_MANAGE'], path: '/panel/gorevler', label: 'Görevler' }).expect(400);
    await api(A).post('/notifications/access-request').send({ ...body, path: '/panel/abonelik' }).expect(400);
    await api(s1).post('/notifications/access-request').send({ ...body, path: 'https://kotu.example/panel' }).expect(400);
  });

  it('kapalı modülün sayfası için istek hesap sahibine modül adıyla gider; modül açılınca istenmez', async () => {
    const need = { permissions: ['SALES_VIEW'], module: 'SALES' };
    await api(A).put('/modules/SALES').send({ enabled: false }).expect(200);
    const why = (await api(mgr).post('/notifications/access-explain').send(need).expect(200)).body;
    expect(why).toMatchObject({ canRequest: true });
    // İzin müdürün rolünde var: eksik olan yalnız modüldür. Rolünde de olmayana ikisi birden söylenir.
    expect(why.reasons.map((r: any) => r.text)).toEqual(['"Satış ve kasa" modülü bu hesapta kapalı. Açmak hesap sahibinin işidir.']);
    const staff = (await api(s1).post('/notifications/access-explain').send(need).expect(200)).body;
    expect(staff.reasons.map((r: any) => r.code)).toEqual(['MODULE', 'PERMISSION']);
    const ask = (path: string) => api(mgr).post('/notifications/access-request').send({ ...need, path, label: 'Satış raporları' });
    expect((await ask('/panel/satis').expect(200)).body).toMatchObject({ sent: true });
    const got = (await api(A).get('/notifications').expect(200)).body.items.filter((n: any) => n.kind === 'ACCESS_REQUEST' && n.entityId === mgr.membershipId);
    expect(got).toHaveLength(1);
    expect(got[0].title).toContain('Satış raporları');
    expect(got[0].body).toContain('"Satış ve kasa" modülü bu hesapta kapalı');
    expect(got[0].body).not.toContain('iznini içermiyor');
    await api(A).put('/modules/SALES').send({ enabled: true }).expect(200);
    await ask('/panel/satis-raporlari').expect(400);
  });

  it('tümünü okundu sayma yüklenmemiş sayfaları da kapsar; başkasının bildirimine dokunmaz', async () => {
    const db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    try {
      for (const p of [s1, s2]) {
        await db.query(`INSERT INTO notifications (id, account_id, membership_id, kind, title)
          SELECT gen_random_uuid(), $1, $2, 'TASK_ASSIGNED', 'Toplu ' || n FROM generate_series(1, 60) n`, [A.accountId, p.membershipId]);
      }
    } finally {
      await db.end();
    }
    const page = (await api(s1).get('/notifications?limit=50').expect(200)).body;
    expect(page.items).toHaveLength(50);
    expect(page.unread).toBeGreaterThanOrEqual(60);
    const others = (await api(s2).get('/notifications/unread-count').expect(200)).body.unread;
    await api(s1).post('/notifications/read-all').expect(200);
    expect((await api(s1).get('/notifications?unread=true').expect(200)).body).toMatchObject({ unread: 0, items: [] });
    expect((await api(s2).get('/notifications/unread-count').expect(200)).body.unread).toBe(others);
  });

  describe('telefon kaydı (push)', () => {
    const tokenA = 'ExponentPushToken[telefonA000000000]';
    const tokenB = 'ExponentPushToken[telefonB000000000]';

    it('personel telefonunu kaydeder; bildirim o telefona da gider', async () => {
      await api(s1).post('/notifications/devices').send({ token: tokenA, platform: 'ANDROID' }).expect(200);
      await api(s1).post('/notifications/devices').send({ token: tokenA, platform: 'ANDROID' }).expect(200);
      channel.sent.length = 0;
      await api(mgr).post('/tasks').send({ branchId: A.branchId, title: 'Kasa sayımı', assigneeId: s1.membershipId }).expect(201);
      await backgroundDone(app);
      expect(channel.sent[0].devices).toEqual([{ token: tokenA, platform: 'ANDROID' }]);
    });

    it('geçersiz adres ve platform reddedilir', async () => {
      await api(s1).post('/notifications/devices').send({ token: 'http://kotu.example', platform: 'ANDROID' }).expect(400);
      await api(s1).post('/notifications/devices').send({ token: tokenB, platform: 'WINDOWS' }).expect(400);
    });

    it('aynı telefona başka biri giriş yaparsa kayıt ona geçer', async () => {
      await api(s2).post('/notifications/devices').send({ token: tokenA, platform: 'IOS' }).expect(200);
      channel.sent.length = 0;
      await api(mgr).post('/tasks').send({ branchId: A.branchId, title: 'Vitrin silme', assigneeId: s1.membershipId }).expect(201);
      await backgroundDone(app);
      expect(channel.sent[0].devices).toEqual([]);
    });

    it('başka hesap aynı adresi kendi hesabında ayrı tutar; çıkışta yalnızca kendi kaydı silinir', async () => {
      await api(B, B).post('/notifications/devices').send({ token: tokenA, platform: 'IOS' }).expect(200);
      // s1 artık bu cihazın sahibi değil: silemez.
      expect((await api(s1).post('/notifications/devices/unregister').send({ token: tokenA }).expect(200)).body.removed).toBe(0);
      expect((await api(s2).post('/notifications/devices/unregister').send({ token: tokenA }).expect(200)).body.removed).toBe(1);
      // B hesabındaki kayıt duruyor.
      expect((await api(B, B).post('/notifications/devices/unregister').send({ token: tokenA }).expect(200)).body.removed).toBe(1);
    });
  });
});
