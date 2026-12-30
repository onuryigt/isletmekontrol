import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { MemoryMailSender } from '../src/mail/mail';
import { BRIEF_KIND } from '../src/notifications/assistant-brief';
import { EmailChannel } from '../src/notifications/channels';
import { NotificationsService } from '../src/notifications/notifications.service';
import { AssistantBriefService } from '../src/report-delivery/assistant-brief.service';
import { addDays } from '../src/report-delivery/digest';
import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';

describe('Asistan özeti • kişisel bildirim ve e-posta', () => {
  let app: INestApplication, db: Client, owner: SignedUp, other: SignedUp;
  const mail = new MemoryMailSender();
  const path = '/notifications/preferences';
  const api = () => as(app, owner.token, owner.accountId);
  const notices = () => app.get(NotificationsService);
  const briefs = () => app.get(AssistantBriefService);
  const base = new Date(Date.now() - 5 * 86400000).toISOString().slice(0, 10);
  const at = (day: number, hour: number) => new Date(addDays(base, day) + 'T' + String(hour).padStart(2, '0') + ':00:00+03:00');
  let now = at(0, 8);
  const brief = (changes = {}) => ({ enabled: true, branchId: owner.branchId, sendHour: 9, risksOnly: false, ...changes });
  const categories = [{ code: BRIEF_KIND, inApp: true, push: false, email: true }];
  const mails = () => mail.sent.filter(m => m.to === owner.email && m.subject.includes('Asistan özeti'));
  async function waitUntil(test: () => Promise<boolean>) {
    for (let i = 0; i < 100; i++) {
      if (await test()) return;
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    throw new Error('İşlem sonrasında gönderim beklenenden uzun sürdü.');
  }

  beforeAll(async () => {
    app = await createTestApp({ notificationChannels: [new EmailChannel(mail)] });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    owner = await signup(app, 'Özet kafe');
    other = await signup(app, 'Başka işletme');
    notices().now = () => now;
    await api().put('/modules/AI').send({ enabled: true }).expect(200);
    const src = await api().post('/sales-sources').send({ businessId: owner.businessId, name: 'Özet', kind: 'API' }).expect(201);
    const key = await api().post('/sales-sources/' + src.body.id + '/keys').send({ branchId: owner.branchId, name: 'Özet' }).expect(201);
    await request(app.getHttpServer()).post('/integrations/sales').set('Authorization', 'Bearer ' + key.body.key)
      .send({ sales: [
        { externalId: 'dun', soldAt: at(-1, 12).toISOString(), total: 150.37 },
        { externalId: 'iade', soldAt: at(-1, 13).toISOString(), total: 30, type: 'RETURN' },
        { externalId: 'hafta', soldAt: at(-8, 12).toISOString(), total: 240.74 },
      ] }).expect(200);
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('varsayılan kapalıdır, diğer hesabın şubesini ve hatalı saati reddeder', async () => {
    const view = (await api().get(path).expect(200)).body;
    expect(view.assistantBrief.enabled).toBe(false);
    expect(view.assistantBriefNextAt).toBeNull();
    expect(view.assistantBriefBranches.map((b: { id: string }) => b.id)).toEqual([owner.branchId]);
    for (const change of [{ branchId: other.branchId }, { branchId: null }, { sendHour: 24 }]) {
      await api().put(path).send({ assistantBrief: brief(change) }).expect(400);
    }
  });

  it('gerçek fişleri geçen haftayla karşılaştırır, eşzamanlı iki zamanlayıcı tek bildirim ve tek e-posta oluşturur', async () => {
    const saved = (await api().put(path).send({ assistantBrief: brief({ risksOnly: true }), categories }).expect(200)).body;
    expect(saved.assistantBriefNextAt).toBe(at(0, 9).toISOString());
    expect(await briefs().runAccount(owner.accountId, now)).toBe(0);
    now = at(0, 9);
    const results = await Promise.all([briefs().runDue(now), briefs().runAccount(owner.accountId, now)]);
    expect(results[0] + results[1]).toBe(1);
    await waitUntil(async () => mails().length > 0);
    expect(mails()).toHaveLength(1);
    expect(mails()[0].text).toContain('Ciro düştü');
    expect(mails()[0].text).toContain('120,37');
    expect(mails()[0].text).toContain('240,74');
    expect(mails()[0].text).toContain('150,37');
    const items = (await api().get('/notifications').expect(200)).body.items.filter((x: { kind: string }) => x.kind === BRIEF_KIND);
    expect(items).toHaveLength(1);
    expect(items[0].link).toContain('branchId=' + owner.branchId);
    expect(items[0].link).toContain('from=' + addDays(base, -1));
    const link = new URL(items[0].link, 'https://example.invalid');
    expect(link.pathname).toBe('/panel/satis-raporlari/branches');
    const report = (await api().get('/sales-reports/branches' + link.search).expect(200)).body;
    // Entegrasyon tutarı TL, veritabanı ve rapor kuruş cinsindedir.
    expect(report.rows).toHaveLength(1);
    expect(report.rows[0]).toMatchObject({ net: 12037, receipts: 1, avgBasket: 15037 });
    const changed = (await api().put(path).send({ assistantBrief: brief({ sendHour: 10, risksOnly: true }) }).expect(200)).body;
    expect(changed.assistantBriefNextAt).toBe(at(1, 10).toISOString());
  });

  it('risk olmayan gün göndermez, kapatıldığında zamanlamayı kaldırır', async () => {
    now = at(1, 10);
    expect(await briefs().runAccount(owner.accountId, now)).toBe(0);
    const off = (await api().put(path).send({ assistantBrief: brief({ enabled: false }) }).expect(200)).body;
    expect(off.assistantBriefNextAt).toBeNull();
    expect(await briefs().runAccount(owner.accountId, at(2, 10))).toBe(0);
  });

  it('sessiz saatte bekletir, asistan yetkisi kaldırıldığında kuyruktan da göndermez', async () => {
    await api().put(path).send({
      assistantBrief: brief(), categories,
      quietHours: { enabled: true, start: '08:00', end: '11:00', mode: 'DIGEST', timeZone: 'Europe/Istanbul' },
    }).expect(200);
    now = at(2, 9);
    expect(await briefs().runAccount(owner.accountId, now)).toBe(1);
    await waitUntil(async () => !!(await db.query('SELECT 1 FROM notification_outbox WHERE account_id=$1 AND kind=$2', [owner.accountId, BRIEF_KIND])).rows.length);
    await api().put('/modules/AI').send({ enabled: false }).expect(200);
    now = at(2, 11);
    const result = await notices().releaseDue(now);
    expect(result.dropped).toBeGreaterThanOrEqual(1);
    const items = (await api().get('/notifications').expect(200)).body.items.filter((x: { kind: string }) => x.kind === BRIEF_KIND);
    expect(items).toHaveLength(2);
    for (const item of items) expect(item).toMatchObject({ body: null, link: null, entityId: null });
    expect(mails()).toHaveLength(1);
    expect(await briefs().runAccount(owner.accountId, at(3, 10))).toBe(0);
  });

  it('geçici kapanma kişinin seçimini silmez, açılınca kaldığı yerden devam eder', async () => {
    await api().put('/modules/AI').send({ enabled: true }).expect(200);
    now = at(3, 11);
    await api().put(path).send({ assistantBrief: brief(), categories, quietHours: { enabled: false, start: '08:00', end: '11:00', mode: 'DIGEST', timeZone: 'Europe/Istanbul' } }).expect(200);
    const sent = async () => Number((await db.query('SELECT count(*) FROM notifications WHERE account_id=$1 AND kind=$2', [owner.accountId, BRIEF_KIND])).rows[0].count);
    const before = await sent();
    const { status } = (await db.query('SELECT status FROM accounts WHERE id=$1', [owner.accountId])).rows[0];
    // Asistan ayarı kapalı, sonra abonelik askıda: ikisinde de özet gitmez.
    await api().put('/ai/settings').send({ assistantEnabled: false }).expect(200);
    expect(await briefs().runAccount(owner.accountId, at(4, 9))).toBe(0);
    await api().put('/ai/settings').send({ assistantEnabled: true }).expect(200);
    await db.query("UPDATE accounts SET status='SUSPENDED' WHERE id=$1", [owner.accountId]);
    expect(await briefs().runAccount(owner.accountId, at(5, 9))).toBe(0);
    await db.query('UPDATE accounts SET status=$2 WHERE id=$1', [owner.accountId, status]);
    expect(await sent()).toBe(before);
    expect((await api().get(path).expect(200)).body.assistantBrief).toMatchObject({ enabled: true, branchId: owner.branchId });
    now = at(6, 9);
    expect(await briefs().runAccount(owner.accountId, now)).toBe(1);
    // Aynı gün kapatıp açmak ikinci özet üretmez.
    await api().put(path).send({ assistantBrief: brief({ enabled: false }) }).expect(200);
    await api().put(path).send({ assistantBrief: brief({ sendHour: 10 }) }).expect(200);
    expect(await briefs().runAccount(owner.accountId, at(6, 10))).toBe(0);
    expect(await sent()).toBe(before + 1);
  });

  it('duraklamış seçimi hiç seçilmemişten ayırır, diğer alanlar kaydedilince korur', async () => {
    now = at(6, 11);
    const view = async () => (await api().get(path).expect(200)).body;
    const saved = async () => (await db.query('SELECT assistant_brief_branch_id AS id, assistant_brief_hour AS hour FROM notification_preferences WHERE account_id=$1', [owner.accountId])).rows[0];
    expect((await as(app, other.token, other.accountId).get(path).expect(200)).body.assistantBriefPaused).toBe(false);
    await api().put(path).send({ assistantBrief: brief() }).expect(200);
    expect(await view()).toMatchObject({ assistantBriefPaused: false, assistantBrief: { enabled: true } });

    // Dört duraklama yolu da aynı görünür; şubenin adı ve kimliği dönmez.
    const second = (await api().post('/branches').send({ businessId: owner.businessId, name: 'Yedek' }).expect(201)).body.id;
    const pauses: [() => Promise<unknown>, () => Promise<unknown>][] = [
      [() => api().put('/modules/AI').send({ enabled: false }).expect(200), () => api().put('/modules/AI').send({ enabled: true }).expect(200)],
      [() => api().put('/modules/SALES').send({ enabled: false }).expect(200), () => api().put('/modules/SALES').send({ enabled: true }).expect(200)],
      [() => api().put('/ai/settings').send({ assistantEnabled: false }).expect(200), () => api().put('/ai/settings').send({ assistantEnabled: true }).expect(200)],
      [() => api().post(`/branches/${owner.branchId}/archive`), () => api().post(`/branches/${owner.branchId}/restore`)],
    ];
    for (const [pause, resume] of pauses) {
      await pause();
      const paused = await view();
      expect(paused).toMatchObject({ assistantBriefPaused: true, assistantBriefNextAt: null, assistantBrief: { enabled: false, branchId: null } });
      expect(JSON.stringify(paused)).not.toContain(owner.branchId);
      // Ekranın aldığı değerleri başka saatle ve başka tercihle geri kaydetmesi seçimi silmez.
      const put = (await api().put(path).send({ assistantBrief: { ...paused.assistantBrief, sendHour: 12 }, categories }).expect(200)).body;
      expect(put).toMatchObject({ assistantBriefPaused: true, assistantBrief: { enabled: false, branchId: null, sendHour: 12 } });
      await api().put(path).send({ categories }).expect(200);
      expect(await saved()).toEqual({ id: owner.branchId, hour: 12 });
      await resume();
      expect(await view()).toMatchObject({ assistantBriefPaused: false, assistantBrief: { enabled: true, branchId: owner.branchId, sendHour: 12 } });
    }
    now = at(7, 12);
    expect(await briefs().runAccount(owner.accountId, now)).toBe(1);

    await api().post(`/branches/${owner.branchId}/archive`);
    const replaced = (await api().put(path).send({ assistantBrief: brief({ branchId: second }) }).expect(200)).body;
    expect(replaced).toMatchObject({ assistantBriefPaused: false, assistantBrief: { enabled: true, branchId: second } });
    const off = (await api().put(path).send({ assistantBrief: brief({ enabled: false, branchId: second }) }).expect(200)).body;
    expect(off).toMatchObject({ assistantBriefPaused: false, assistantBrief: { enabled: false, branchId: null } });
    await api().post(`/branches/${owner.branchId}/restore`);
    expect((await saved()).id).toBeNull();
  });

  it('ekran duraklamışken erişim geri gelirse yalnız saati kaydetmek seçimi silmez', async () => {
    now = at(8, 8);
    const put = async (assistantBrief: object) => (await api().put(path).send({ assistantBrief }).expect(200)).body;
    await put(brief());
    await api().put('/modules/SALES').send({ enabled: false }).expect(200);
    const stale = (await api().get(path).expect(200)).body;
    expect(stale).toMatchObject({ assistantBriefPaused: true, assistantBrief: { enabled: false, branchId: null, sendHour: 9 } });
    await api().put('/modules/SALES').send({ enabled: true }).expect(200);

    expect(await put({ ...stale.assistantBrief, sendHour: 12 })).toMatchObject({
      assistantBriefPaused: false, assistantBriefNextAt: at(8, 12).toISOString(),
      assistantBrief: { enabled: true, branchId: owner.branchId, sendHour: 12 },
    });
    expect(await briefs().runAccount(owner.accountId, at(8, 9))).toBe(0);
    now = at(8, 12);
    expect(await briefs().runAccount(owner.accountId, now)).toBe(1);

    // Şubeyi taşıyan açık kapatma seçimi siler; sonraki saat kaydı onu geri getirmez.
    const off = await put(brief({ enabled: false }));
    expect(off).toMatchObject({ assistantBriefPaused: false, assistantBriefNextAt: null, assistantBrief: { enabled: false, branchId: null } });
    expect(await put({ ...off.assistantBrief, sendHour: 10 })).toMatchObject({ assistantBriefPaused: false, assistantBrief: { enabled: false, branchId: null, sendHour: 10 } });
  });

  it('birden çok şubeyi tek bildirimde toplar; şubelerden biri kapanınca metin gizlenir, bekleyen gönderim durur', async () => {
    now = at(9, 8);
    const inbox = async () => (await api().get('/notifications').expect(200)).body.items.filter((n: { kind: string }) => n.kind === BRIEF_KIND);
    const second = (await api().post('/branches').send({ businessId: owner.businessId, name: 'Çarşı' }).expect(201)).body.id;
    const src = await api().post('/sales-sources').send({ businessId: owner.businessId, name: 'İkinci', kind: 'API' }).expect(201);
    const send = async (branchId: string, externalId: string, total: number) => {
      const key = await api().post('/sales-sources/' + src.body.id + '/keys').send({ branchId, name: externalId }).expect(201);
      await request(app.getHttpServer()).post('/integrations/sales').set('Authorization', 'Bearer ' + key.body.key)
        .send({ sales: [{ externalId, soldAt: at(-2, 12).toISOString(), total }] }).expect(200);
    };
    await send(owner.branchId, 'ana', 100.25);
    await send(second, 'carsi', 200.5);
    // Geleceğe satış yazılamaz; aynı gün özetlensin diye saat geriye alınır.
    await db.query('UPDATE notification_preferences SET assistant_brief_last_day=NULL WHERE account_id=$1', [owner.accountId]);
    now = at(-1, 8);

    await api().put(path).send({ assistantBrief: brief({ moreBranchIds: [other.branchId] }) }).expect(400);
    const saved = (await api().put(path).send({ assistantBrief: brief({ moreBranchIds: [second] }), categories }).expect(200)).body;
    expect(saved).toMatchObject({ assistantBriefMissing: 0, assistantBrief: { branchId: owner.branchId, moreBranchIds: [second] } });
    // Eski ekran listeyi göndermez; seçim durur.
    expect((await api().put(path).send({ assistantBrief: brief() }).expect(200)).body.assistantBrief.moreBranchIds).toEqual([second]);

    const before = new Set((await inbox()).map((n: { id: string }) => n.id));
    now = at(-1, 9);
    expect(await briefs().runAccount(owner.accountId, now)).toBe(1);
    const latest = async () => (await inbox()).find((n: { id: string }) => !before.has(n.id));
    const note = await latest();
    expect(note.title).toContain('2 şube');
    expect(note.body.split('\n')).toHaveLength(3);
    expect(note.body.split('\n')[0]).toContain('300,75');
    expect(note.body).toContain('Çarşı: ');
    expect(note.body).toContain('200,50');
    expect(note.link).not.toContain('branchId');

    // Bekletilen e-posta bütün şubeleri taşır.
    const row = (await db.query('SELECT membership_id, title, body, scope_branch_ids FROM notifications WHERE id=$1', [note.id])).rows[0];
    expect([...row.scope_branch_ids].sort()).toEqual([owner.branchId, second].sort());
    const hold = () => db.query(`INSERT INTO notification_outbox (id, account_id, membership_id, branch_id, scope_branch_ids, kind, title, body, release_at, created_at)
      VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8, $8)`,
      [owner.accountId, row.membership_id, owner.branchId, row.scope_branch_ids, BRIEF_KIND, row.title, row.body, now.toISOString()]);

    await hold();
    await api().post(`/branches/${second}/archive`);
    const hidden = await latest();
    expect(hidden).toMatchObject({ title: 'Asistan özeti', body: null, link: null });
    const count = mails().length;
    await notices().releaseDue(now);
    expect(mails()).toHaveLength(count);
    // Kalan şube için özet sürer; seçim silinmez ve hangi şubenin eksik olduğu yazılmaz.
    const view = (await api().get(path).expect(200)).body;
    expect(view).toMatchObject({ assistantBriefPaused: false, assistantBriefMissing: 1, assistantBrief: { moreBranchIds: [] } });
    expect(JSON.stringify(view)).not.toContain(second);

    await api().post(`/branches/${second}/restore`);
    expect((await latest()).body).toBe(note.body);
    await hold();
    await notices().releaseDue(now);
    await waitUntil(async () => mails().length === count + 1);
    // Şube listesi değişince bekleyen eski özet gitmez.
    await hold();
    await api().put(path).send({ assistantBrief: brief({ moreBranchIds: [] }) }).expect(200);
    expect((await db.query('SELECT 1 FROM notification_outbox WHERE account_id=$1 AND kind=$2', [owner.accountId, BRIEF_KIND])).rowCount).toBe(0);
  });
});
