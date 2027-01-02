/**
 * Kapanış turu (k-ag): genel merkez ağ yönetimi. Bölge ve alan, format,
 * şube profili ve durum geçmişi, bölge kırılımlı ciro, açılış projesi ve
 * göreve çevirme, şube belgeleri (uyum, dosya, bitiş bildirimi), ürün
 * lansmanı ve hazırlık, çok şubeye tek seferde görev. Hesap yalıtımı, şube
 * kapsamı ve tek işletmede kapalılık.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { NetworkDocumentsService } from '../src/network/network-documents.service';
import { NetworkService } from '../src/network/network.service';
import { as, createTestApp, setBusinessModel, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const DAY = 86_400_000;
/** Şubenin (İstanbul, UTC+3) takvimiyle bugünden `days` gün sonrası; UTC günü 00:00-03:00 arasında bir gün geride kalır. */
const dayOf = (days: number) => new Date(Date.now() + 3 * 3_600_000 + days * DAY).toISOString().slice(0, 10);
const ist = (day: string, time: string) => `${day}T${time}:00+03:00`;
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

describe('genel merkez ağ yönetimi', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoy: string;
  let izmir: string;
  let mgr: { token: string; membershipId: string };
  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);

  async function invite(roleName: string, branchId: string, name: string) {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('ag'), roleId: role.id, units: [{ branchId }] }).expect(201);
    const res = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    const m = await db.query(`SELECT m.id FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.account_id = $1 AND u.full_name = $2`, [A.accountId, name]);
    return { token: res.body.accessToken as string, membershipId: m.rows[0].id as string };
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Ağ Kafe');
    B = await signup(app, 'Başka Kafe');
    await setBusinessModel(A.accountId, 'MULTI_BRANCH');
    await setBusinessModel(B.accountId, 'MULTI_BRANCH');
    kadikoy = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    izmir = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'İzmir' }).expect(201)).body.id;
    mgr = await invite('Şube Müdürü', kadikoy, 'Kadıköy Müdürü');
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('tek işletmeli hesapta kapalı', async () => {
    const S = await signup(app, 'Tek Kafe');
    await setBusinessModel(S.accountId, 'SINGLE');
    await as(app, S.token, S.accountId).get('/network/overview').expect(403);
  });

  it('bölge, alan, format, profil ve durum geçmişi', async () => {
    const marmara = (await api(A).post('/network/regions').send({ name: 'Marmara', code: 'MAR' }).expect(201)).body;
    const anadolu = (await api(A).post('/network/regions').send({ name: 'Anadolu Yakası', parentId: marmara.id }).expect(201)).body;
    const ege = (await api(A).post('/network/regions').send({ name: 'Ege' }).expect(201)).body;
    // Üç kat yok: alanın altına alan eklenemez.
    await api(A).post('/network/regions').send({ name: 'Derin', parentId: anadolu.id }).expect(400);
    const avm = (await api(A).post('/network/formats').send({ name: 'AVM' }).expect(201)).body;
    // Şube müdürü hesap geneli tanım yapamaz.
    await api(mgr).post('/network/regions').send({ name: 'Yasak' }).expect(403);

    await api(A).put(`/network/branches/${kadikoy}/profile`).send({ regionId: anadolu.id, formatId: avm.id, areaM2: 120, seats: 40, openedOn: '2024-05-01' }).expect(200);
    await api(A).put(`/network/branches/${izmir}/profile`).send({ regionId: ege.id }).expect(200);
    await api(A).put(`/network/branches/${A.branchId}/profile`).send({ regionId: marmara.id }).expect(200);
    // Şube müdürü kendi şubesini düzenler, başka şubeyi düzenleyemez.
    await api(mgr).put(`/network/branches/${kadikoy}/profile`).send({ phone: '0216 000 00 00' }).expect(200);
    await api(mgr).put(`/network/branches/${izmir}/profile`).send({ phone: '1' }).expect(404);

    const ov = (await api(A).get('/network/overview').expect(200)).body;
    const k = ov.branches.find((b: any) => b.branchId === kadikoy);
    expect(k).toMatchObject({ regionName: 'Marmara', areaName: 'Anadolu Yakası', formatName: 'AVM', status: 'ACTIVE', areaM2: 120, phone: '0216 000 00 00' });
    expect(k.ageDays).toBeGreaterThan(300);
    expect(ov.regions.find((r: any) => r.id === marmara.id).branchCount).toBe(2);
    // Şube müdürü yalnız kendi şubesini görür.
    const mine = (await api(mgr).get('/network/overview').expect(200)).body;
    expect(mine.branches.map((b: any) => b.branchId)).toEqual([kadikoy]);
    expect(mine.canManageNetwork).toBe(false);

    // Şube seçicisi eşlemesi
    const map = (await api(mgr).get('/network-branch-regions').expect(200)).body;
    expect(map).toEqual([expect.objectContaining({ branchId: kadikoy, regionName: 'Marmara', areaName: 'Anadolu Yakası' })]);

    // Durum: geçersiz geçiş, nedensiz kapanış, geçmiş
    await api(A).post(`/network/branches/${izmir}/status`).send({ status: 'PLANNED' }).expect(400);
    await api(A).post(`/network/branches/${izmir}/status`).send({ status: 'RENOVATION', effectiveOn: dayOf(-10), reason: 'Mutfak yenileme' }).expect(201);
    await api(A).post(`/network/branches/${izmir}/status`).send({ status: 'ACTIVE', effectiveOn: dayOf(-3) }).expect(201);
    await api(A).post(`/network/branches/${izmir}/status`).send({ status: 'CLOSED' }).expect(400);
    const hist = (await api(A).get(`/network/branches/${izmir}/status-history`).expect(200)).body;
    expect(hist.map((h: any) => h.toStatus)).toEqual(['ACTIVE', 'RENOVATION']);
    expect(hist[1]).toMatchObject({ fromStatus: 'ACTIVE', durationDays: 7, reason: 'Mutfak yenileme' });

    // Başka hesap göremez.
    await api(B, B).get(`/network/branches/${izmir}/status-history`).expect(404);
    expect((await api(B, B).get('/network/overview').expect(200)).body.regions).toEqual([]);
    const rls = await db.query(`SELECT count(*)::int AS n FROM network_regions WHERE account_id = $1`, [A.accountId]);
    expect(rls.rows[0].n).toBe(3);
  });

  it('bölge kırılımlı ciro ve önceki dönem', async () => {
    const key = async (branchId: string) => {
      const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: `Kasa ${branchId.slice(0, 4)}`, kind: 'API' }).expect(201);
      return (await api(A).post(`/sales-sources/${src.body.id}/keys`).send({ branchId, name: 'Kasa' }).expect(201)).body.key as string;
    };
    const push = (k: string, body: object) => request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${k}`).send(body).expect(200);
    const D = dayOf(-2);
    const P = dayOf(-4);
    const sale = (id: string, day: string, total: number) => ({ externalId: id, receiptNo: id, soldAt: ist(day, '12:00'), total, items: [{ name: 'Latte', quantity: 1, unitPrice: total, category: 'Kahve' }], payments: [{ method: 'Nakit', amount: total }] });
    await push(await key(kadikoy), { sales: [sale('K1', D, 400), sale('K0', P, 200)] });
    await push(await key(izmir), { sales: [sale('I1', D, 200)] });
    const r = (await api(A).get('/network/region-sales').query({ from: dayOf(-2), to: dayOf(-1) }).expect(200)).body;
    const marmara = r.regions.find((x: any) => x.regionName === 'Marmara');
    const ege = r.regions.find((x: any) => x.regionName === 'Ege');
    expect(marmara.revenue).toBe(2 * ege.revenue);
    expect(marmara.changePct).toBe(100);
    expect(r.areas[0]).toMatchObject({ areaName: 'Anadolu Yakası', branches: 1 });
    expect(marmara.sharePct + ege.sharePct).toBeCloseTo(100, 0);
    await api(A).get('/network/region-sales').query({ from: dayOf(-1), to: dayOf(-3) }).expect(400);
  });

  it('açılış projesi: hazır aşamalar, gecikme, göreve çevirme', async () => {
    const yeni = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Bornova' }).expect(201)).body.id;
    await api(A).post(`/network/branches/${yeni}/status`).send({ status: 'TEMP_CLOSED' }).expect(201);
    await api(A).post(`/network/branches/${yeni}/status`).send({ status: 'CLOSED', reason: 'Yer değişti' }).expect(201);
    await api(A).post(`/network/branches/${yeni}/status`).send({ status: 'OPENING' }).expect(201);
    const target = dayOf(30);
    const p = (await api(A).post('/network/openings').send({ branchId: yeni, name: 'Bornova açılışı', targetOn: target }).expect(201)).body;
    expect(p.steps.length).toBeGreaterThan(10);
    expect(p.steps.at(-1)).toMatchObject({ title: 'Açılış günü', dueOn: target });
    // İlk adımın günü geçmiş: proje risktedir.
    expect(p.progress.atRisk).toBe(true);
    await api(A).post('/network/openings').send({ branchId: yeni, name: 'İkinci' }).expect(400);
    await api(A).patch(`/network/openings/${p.id}`).send({ status: 'DONE' }).expect(400);

    const step = p.steps[0];
    const done = (await api(A).patch(`/network/openings/${p.id}/steps/${step.id}`).send({ done: true }).expect(200)).body;
    expect(done.progress.done).toBe(1);
    const withTask = (await api(A).post(`/network/openings/${p.id}/steps/${p.steps[1].id}/task`).expect(201)).body;
    const taskId = withTask.steps.find((s: any) => s.id === p.steps[1].id).taskId;
    expect(taskId).toBeTruthy();
    await api(A).post(`/network/openings/${p.id}/steps/${p.steps[1].id}/task`).expect(400);
    await api(A).post(`/tasks/${taskId}/complete`).send({ done: true }).expect(201);
    const list = (await api(A).get('/network/openings').expect(200)).body;
    const synced = list.find((x: any) => x.id === p.id);
    expect(synced.steps.find((s: any) => s.id === p.steps[1].id).doneAt).toBeTruthy();
    expect(synced.progress.done).toBe(2);
    // Şube müdürü başka şubenin projesini göremez.
    expect((await api(mgr).get('/network/openings').expect(200)).body).toEqual([]);
  });

  it('şube belgeleri: uyum, dosya, bitiş bildirimi', async () => {
    await api(A).post('/network/documents').send({ branchId: kadikoy, kind: 'YOK', title: 'x' }).expect(400);
    const lease = (await api(A).post('/network/documents').send({ branchId: kadikoy, kind: 'LEASE', title: 'Kira', expiresOn: dayOf(10), warnDays: 30 }).expect(201)).body;
    expect(lease).toMatchObject({ status: 'EXPIRING', daysLeft: 10 });
    await api(A).post('/network/documents').send({ branchId: kadikoy, kind: 'FIRE', title: 'Yangın', expiresOn: dayOf(-1) }).expect(201);
    await api(mgr).post('/network/documents').send({ branchId: izmir, kind: 'LEASE', title: 'x' }).expect(404);

    const list = (await api(A).get('/network/documents').expect(200)).body;
    const k = list.compliance.find((c: any) => c.branchId === kadikoy);
    expect(k.expired).toEqual(['Yangın uygunluk belgesi']);
    expect(k.met).toBe(1);
    expect(list.counts).toMatchObject({ expired: 1, expiring: 1 });

    await request(app.getHttpServer()).post(`/network/documents/${lease.id}/file`).set('Authorization', `Bearer ${A.token}`).set('X-Account-Id', A.accountId).attach('file', Buffer.from('düz metin'), 'a.txt').expect(400);
    const up = await request(app.getHttpServer()).post(`/network/documents/${lease.id}/file`).set('Authorization', `Bearer ${A.token}`).set('X-Account-Id', A.accountId).attach('file', PDF, 'kira.pdf').expect(201);
    expect(up.body).toMatchObject({ hasFile: true, fileName: 'kira.pdf' });
    const file = await api(mgr).get(`/network/documents/${lease.id}/file`).expect(200);
    expect(file.headers['content-type']).toContain('application/pdf');
    await api(B, B).get(`/network/documents/${lease.id}/file`).expect(404);

    const svc = app.get(NetworkDocumentsService);
    const sent = await svc.notifyAccount(A.accountId);
    expect(sent).toBeGreaterThan(0);
    expect(await svc.notifyAccount(A.accountId)).toBe(0);
    const n = await db.query(`SELECT count(*)::int AS n FROM notifications WHERE account_id = $1 AND kind LIKE 'BRANCH_DOCUMENT_%' AND membership_id = $2`, [A.accountId, mgr.membershipId]);
    expect(n.rows[0].n).toBe(2);
    // Yenilenen belge yeniden uyarılır.
    await api(A).patch(`/network/documents/${lease.id}`).send({ expiresOn: dayOf(5) }).expect(200);
    expect(await svc.notifyAccount(A.accountId)).toBeGreaterThan(0);
    await api(A).delete(`/network/documents/${lease.id}`).expect(200);
  });

  it('ürün lansmanı: hedef, otomatik ve elle hazırlık', async () => {
    const item = (await db.query(
      `INSERT INTO pos_menu_items (id, account_id, business_id, name, product_key, price, updated_at) VALUES (gen_random_uuid(), $1, $2, 'Kış Latte', 'n:kis latte', 9500, now()) RETURNING id`,
      [A.accountId, A.businessId],
    )).rows[0].id;
    const ege = (await api(A).get('/network/overview').expect(200)).body.regions.find((r: any) => r.name === 'Marmara');
    const l = (await api(A).post('/network/launches').send({ name: 'Kış menüsü', itemId: item, launchOn: dayOf(2), regionIds: [ege.id], checklist: ['Personel eğitimi', 'Afiş'] }).expect(201)).body;
    // Marmara + Anadolu Yakası alanı: merkez ve Kadıköy.
    expect(l.branchCount).toBe(2);
    const kad = l.branches.find((b: any) => b.branchId === kadikoy);
    expect(kad.auto.find((c: any) => c.key === 'auto:price').ok).toBe(true);
    expect(kad.auto.find((c: any) => c.key === 'auto:recipe').ok).toBe(false);
    expect(l.atRisk).toContain('Kadıköy');
    await api(mgr).post('/network/launches').send({ name: 'Yasak', launchOn: dayOf(1), branchIds: [kadikoy] }).expect(403);
    const items = (await api(A).get('/network/launch-items').expect(200)).body;
    expect(items.map((i: any) => i.id)).toContain(item);
    await api(mgr).get('/network/launch-items').expect(403);
    await api(mgr).put(`/network/launches/${l.id}/branches/${kadikoy}/checks`).send({ item: 'Afiş', done: true }).expect(200);
    await api(mgr).put(`/network/launches/${l.id}/branches/${A.branchId}/checks`).send({ item: 'Afiş', done: true }).expect(404);
    await api(mgr).put(`/network/launches/${l.id}/branches/${kadikoy}/checks`).send({ item: 'Yok', done: true }).expect(400);
    const mine = (await api(mgr).get('/network/launches').expect(200)).body;
    expect(mine[0].branches.map((b: any) => b.branchId)).toEqual([kadikoy]);
    expect(mine[0].branches[0].manual.find((m: any) => m.item === 'Afiş').done).toBe(true);
  });

  it('çok şubeye tek seferde görev, kapsam ve hatırlatma', async () => {
    const preview = (await api(A).post('/network/target-preview').send({ branchIds: [kadikoy, izmir, A.branchId] }).expect(200)).body;
    expect(preview.branches).toHaveLength(3);
    const d = (await api(A).post('/network/dispatches').send({ title: 'Kış dekorasyonu', branchIds: [kadikoy, izmir, A.branchId], checklist: ['Vitrin', 'Masa'], urgent: true }).expect(201)).body;
    expect(d.created).toBe(3);
    const tasks = await db.query(`SELECT id, branch_id FROM tasks WHERE group_id = $1`, [d.id]);
    expect(tasks.rows).toHaveLength(3);
    // Müdür başka şubeye dağıtamaz.
    await api(mgr).post('/network/dispatches').send({ title: 'Yasak', branchIds: [izmir] }).expect(403);
    const kTask = tasks.rows.find((t: any) => t.branch_id === kadikoy).id;
    await api(mgr).post(`/tasks/${kTask}/complete`).send({ done: true }).expect(201);
    const all = (await api(A).get('/network/dispatches').expect(200)).body;
    expect(all[0]).toMatchObject({ id: d.id, visible: 3, done: 1, percent: 33 });
    const mine = (await api(mgr).get('/network/dispatches').expect(200)).body;
    expect(mine[0]).toMatchObject({ visible: 1, done: 1 });
    expect((await api(A).post(`/network/dispatches/${d.id}/remind`).expect(200)).body.reminded).toBe(2);
    expect((await api(B, B).get('/network/dispatches').expect(200)).body).toEqual([]);
  });

  it('lansman kasada satışa açılır, geri alınır; lansman gününde kendiliğinden açılır', async () => {
    const item = (await db.query(
      `INSERT INTO pos_menu_items (id, account_id, business_id, name, product_key, price, active, updated_at) VALUES (gen_random_uuid(), $1, $2, 'Bahar Kurabiyesi', 'n:bahar kurabiyesi', 4500, false, now()) RETURNING id`,
      [A.accountId, A.businessId],
    )).rows[0].id;
    // Kadıköy'de tükendi işareti, İzmir'de kapalı ama fiyatlı satır var.
    await db.query(`INSERT INTO pos_stock_outs (id, account_id, branch_id, menu_item_id, name, set_by_name) VALUES (gen_random_uuid(), $1, $2, $3, 'Bahar Kurabiyesi', 'Test')`, [A.accountId, kadikoy, item]);
    await db.query(`INSERT INTO pos_menu_item_prices (id, account_id, item_id, branch_id, price, available, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, 4800, false, now())`, [A.accountId, item, izmir]);
    const state = async () => ({
      active: (await db.query(`SELECT active FROM pos_menu_items WHERE id = $1`, [item])).rows[0].active,
      prices: (await db.query(`SELECT branch_id, price, available FROM pos_menu_item_prices WHERE item_id = $1 ORDER BY branch_id`, [item])).rows,
      outs: (await db.query(`SELECT branch_id FROM pos_stock_outs WHERE menu_item_id = $1`, [item])).rows.map((r: any) => r.branch_id),
    });
    const before = await state();

    const l = (await api(A).post('/network/launches').send({ name: 'Bahar', itemId: item, launchOn: dayOf(0), branchIds: [kadikoy, izmir], autoLive: false }).expect(201)).body;
    expect(l.autoLive).toBe(false);
    await api(mgr).post(`/network/launches/${l.id}/live`).expect(403);
    const live = (await api(A).post(`/network/launches/${l.id}/live`).expect(200)).body;
    expect(live.status).toBe('LIVE');
    expect(live.liveAt).toBeTruthy();
    for (const b of live.branches) expect(b.auto.find((c: any) => c.key === 'auto:price').ok).toBe(true);
    const on = await state();
    expect(on.active).toBe(true);
    expect(on.outs).toEqual([]);
    // Hedef dışındaki merkez şube kapalı tutulur; İzmir'in fiyatı korunarak açılır.
    expect(on.prices).toEqual(expect.arrayContaining([
      { branch_id: A.branchId, price: null, available: false },
      { branch_id: izmir, price: 4800, available: true },
    ]));

    // Geri alma: kasa eski hâline döner, lansman planlanmışa iner, kendiliğinden açılmaz.
    const back = (await api(A).post(`/network/launches/${l.id}/revert`).expect(200)).body;
    expect(back).toMatchObject({ status: 'PLANNED', liveAt: null, autoLive: false });
    expect(await state()).toEqual(before);
    const svc = app.get(NetworkService);
    await svc.openDueLaunches();
    expect((await db.query(`SELECT status FROM product_launches WHERE id = $1`, [l.id])).rows[0].status).toBe('PLANNED');

    // Zamanlayıcı: günü gelen açılır, ileri tarihli beklemede kalır.
    const due = (await api(A).post('/network/launches').send({ name: 'Bahar bugün', itemId: item, launchOn: dayOf(0), branchIds: [kadikoy] }).expect(201)).body;
    const later = (await api(A).post('/network/launches').send({ name: 'Bahar sonra', itemId: item, launchOn: dayOf(5), branchIds: [izmir] }).expect(201)).body;
    expect(due.autoLive).toBe(true);
    expect(await svc.openDueLaunches()).toBeGreaterThanOrEqual(1);
    const st = async (id: string) => (await db.query(`SELECT status, live_by_name FROM product_launches WHERE id = $1`, [id])).rows[0];
    expect(await st(due.id)).toEqual({ status: 'LIVE', live_by_name: 'Lansman günü (kendiliğinden)' });
    expect((await st(later.id)).status).toBe('PLANNED');
    expect((await state()).outs).toEqual([]);
    // İptal de geri alır.
    await api(A).patch(`/network/launches/${due.id}`).send({ status: 'CANCELLED' }).expect(200);
    expect((await st(due.id)).status).toBe('CANCELLED');
    expect(await state()).toEqual(before);
    // Ürünü olmayan lansman kasada açılamaz.
    const bare = (await api(A).post('/network/launches').send({ name: 'Ürünsüz', launchOn: dayOf(1), branchIds: [kadikoy] }).expect(201)).body;
    await api(A).post(`/network/launches/${bare.id}/live`).expect(400);
  });

  it('bölge sorumlusu yalnız kendi bölgesinin şubelerini görür ve yönetir', async () => {
    const bornova = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Bornova' }).expect(201)).body.id;
    const ov = (await api(A).get('/network/overview').expect(200)).body;
    const ege = ov.regions.find((r: any) => r.name === 'Ege');
    const marmara = ov.regions.find((r: any) => r.name === 'Marmara');
    await api(A).put(`/network/branches/${bornova}/profile`).send({ regionId: ege.id }).expect(200);
    const rm = await invite('Şube Müdürü', bornova, 'Ege Sorumlusu');
    const ids = async () => (await api(rm).get('/network/overview').expect(200)).body.branches.map((b: any) => b.branchName).sort();
    expect(await ids()).toEqual(['Bornova']);

    await api(A).put(`/network/regions/${ege.id}`).send({ name: 'Ege', managerMembershipId: rm.membershipId }).expect(200);
    // Bölgenin şubeleri kapsama girer, başka bölge girmez.
    expect(await ids()).toEqual(['Bornova', 'İzmir']);
    // Kişi listesinde ve kartında da yazar: kendi şubesinin dışında nereyi gördüğü bilinsin.
    const row = (await api(A).get('/members').expect(200)).body.find((m: any) => m.id === rm.membershipId);
    expect(row.regions).toEqual(['Ege']);
    expect((await api(A).get(`/personnel/people/${rm.membershipId}`).expect(200)).body.person.regions).toEqual(['Ege']);
    await api(rm).put(`/network/branches/${izmir}/profile`).send({ phone: '0232 000 00 00' }).expect(200);
    await api(rm).put(`/network/branches/${kadikoy}/profile`).send({ phone: '1' }).expect(404);
    await api(rm).get(`/network/branches/${kadikoy}/status-history`).expect(404);
    // Yalnız ağ yöneticisi şubenin bölgesini değiştirir (bölge yetki verir).
    await api(rm).put(`/network/branches/${izmir}/profile`).send({ regionId: marmara.id }).expect(403);
    await api(mgr).put(`/network/branches/${kadikoy}/profile`).send({ regionId: ege.id }).expect(403);
    // Ağ dışı işlerde de aynı kapsam: bölgedeki şubeye görev verir, başka bölgeye veremez.
    await api(rm).post('/network/dispatches').send({ title: 'Ege vitrin', branchIds: [izmir, bornova] }).expect(201);
    await api(rm).post('/network/dispatches').send({ title: 'Yasak', branchIds: [kadikoy] }).expect(403);
    // Ağ modülü dışındaki şube listesi de bölgeye göre süzülür.
    const mine = (await api(rm).get('/me/branches?permission=TASK_MANAGE').expect(200)).body;
    const mineIds = (Array.isArray(mine) ? mine : mine.branches).map((b: any) => b.id ?? b.branchId).sort();
    expect(mineIds).toEqual([izmir, bornova].sort());

    // Üst bölgenin sorumlusu alanlarının şubelerini de alır.
    await api(A).put(`/network/regions/${ege.id}`).send({ name: 'Ege', managerMembershipId: null }).expect(200);
    expect(await ids()).toEqual(['Bornova']);
    await api(A).put(`/network/regions/${marmara.id}`).send({ name: 'Marmara', code: 'MAR', managerMembershipId: rm.membershipId }).expect(200);
    const names = await ids();
    expect(names).toContain('Kadıköy');
    expect(names).not.toContain('İzmir');
    await api(A).put(`/network/regions/${marmara.id}`).send({ name: 'Marmara', code: 'MAR', managerMembershipId: null }).expect(200);
    expect(await ids()).toEqual(['Bornova']);
  });
});
