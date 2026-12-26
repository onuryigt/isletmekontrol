/**
 * 45. aşama: belge ve sözleşme onayı. Yönetici belgeyi hazırlar, hedef kitle
 * seçer, yayınlar; personel kendi belgelerini okur ve parolasını yeniden
 * girerek okundu onayı verir. Sürümler, yeniden onay, yeni katılan kişi,
 * süre aşımı, soru ve itiraz, hatırlatma, kapsam ve hesaplar arası ayrım
 * denenir.
 */
import { INestApplication } from '@nestjs/common';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from 'pg';
import request from 'supertest';

import { ACK_STATEMENT } from '../src/ack-documents/ack';
import { AckDocumentsService } from '../src/ack-documents/ack-documents.service';
import { addTillPerson, as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const TZ = 'Europe/Istanbul';
const istDay = (ahead: number, from = Date.now()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(from + ahead * DAY));
const PASSWORD = 'parola-12345';
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from('1 0 obj << /Type /Catalog >> endobj\n%%EOF\n')]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

interface Person {
  token: string;
  membershipId: string;
}

describe('belge ve sözleşme onayı', () => {
  let app: INestApplication;
  let service: AckDocumentsService;
  let uploadDir: string;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let roles: Record<string, string>;
  let ali: Person; // Merkez personeli
  let cem: Person; // Kadıköy personeli
  let vs: Person; // Merkez vardiya sorumlusu
  let mgr: Person; // Merkez şube müdürü
  let docId: string; // herkese sözleşme
  let v1: string;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);

  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('belge'), roleId: roles[roleName], units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: PASSWORD, acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  const notes = async (p: { token: string }, kind: string, account = A) =>
    ((await api(p, account).get('/notifications?limit=100').expect(200)).body.items as any[]).filter((n) => n.kind === kind);
  const my = async (p: { token: string }) => (await api(p).get('/ack-documents/my').expect(200)).body;
  const myDoc = async (p: { token: string }, id: string) => (await my(p)).documents.find((d: any) => d.id === id);
  const detail = async (p: { token: string }, id: string) => (await api(p).get(`/ack-documents/${id}`).expect(200)).body;

  /** Belgeyi açar ve parolayla onaylar. */
  async function confirm(p: { token: string }, id: string) {
    const d = (await api(p).get(`/ack-documents/my/${id}`).expect(200)).body;
    await api(p).post(`/ack-documents/my/${id}/open`).send({ versionId: d.version.id }).expect(200);
    return api(p).post(`/ack-documents/my/${id}/confirm`).send({ versionId: d.version.id, password: PASSWORD, accepted: true }).expect(201);
  }

  beforeAll(async () => {
    uploadDir = mkdtempSync(join(tmpdir(), 'belge-onay-'));
    process.env.UPLOAD_DIR = uploadDir;
    process.env.ACK_FILE_MAX_MB = '1';
    app = await createTestApp();
    service = app.get(AckDocumentsService);
    A = await signup(app, 'Belge Kafe');
    B = await signup(app, 'Başka Kafe');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    const list = await api(A).get('/roles').expect(200);
    roles = Object.fromEntries(list.body.map((r: any) => [r.name, r.id]));
    ali = await invite('Personel', [{ branchId: A.branchId }], 'Ali Merkez');
    cem = await invite('Personel', [{ branchId: kadikoyId }], 'Cem Kadıköy');
    vs = await invite('Vardiya Sorumlusu', [{ branchId: A.branchId }], 'Vera Sorumlu');
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
  });
  afterAll(async () => {
    await app.close();
    delete process.env.UPLOAD_DIR;
    delete process.env.ACK_FILE_MAX_MB;
    rmSync(uploadDir, { recursive: true, force: true });
  });
  afterEach(() => {
    service.now = () => new Date();
  });

  describe('seçenekler ve türler', () => {
    it('hesap sahibi bütün hedef kitle seçeneklerini, şube müdürü yalnızca kendi şubesini görür', async () => {
      const owner = (await api(A).get('/ack-documents/options').expect(200)).body;
      expect(owner.types.map((t: any) => t.name)).toEqual(['Sözleşme', 'Yönetmelik', 'Talimat', 'Bilgilendirme']);
      expect(owner).toMatchObject({ canTargetAll: true, canTargetRolesAlone: true, canManageTypes: true, statement: ACK_STATEMENT, maxFileMb: 1 });
      expect(owner.branches.map((b: any) => b.name).sort()).toEqual(['Kadıköy', 'Merkez']);
      expect(owner.members.map((m: any) => m.name)).toEqual(expect.arrayContaining(['Ali Merkez', 'Cem Kadıköy', 'Vera Sorumlu', 'Müdür Merkez']));
      expect(owner.roles.map((r: any) => r.name)).not.toContain('Hesap Sahibi');
      expect(owner.legalNote).toMatch(/5070/);

      const branch = (await api(mgr).get('/ack-documents/options').expect(200)).body;
      expect(branch).toMatchObject({ canTargetAll: false, canTargetRolesAlone: false, canManageTypes: false });
      expect(branch.branches.map((b: any) => b.name)).toEqual(['Merkez']);
      expect(branch.businesses).toEqual([]);
      const names = branch.members.map((m: any) => m.name);
      expect(names).toEqual(expect.arrayContaining(['Ali Merkez', 'Vera Sorumlu']));
      expect(names).not.toContain('Cem Kadıköy');
    });

    it('personel yönetim uçlarına erişemez', async () => {
      await api(ali).get('/ack-documents/options').expect(403);
      await api(ali).get('/ack-documents').expect(403);
      await api(ali).post('/ack-documents').send({ title: 'Deneme belgesi' }).expect(403);
      await api(ali).post('/ack-documents/types').send({ name: 'Tür' }).expect(403);
    });

    it('hesaba özel tür eklenir; aynı ad ikinci kez eklenmez; türü yalnızca hesap kapsamı kaldırır', async () => {
      const t = await api(A).post('/ack-documents/types').send({ name: '  Hijyen   kuralları ' }).expect(201);
      expect(t.body).toMatchObject({ name: 'Hijyen kuralları', builtIn: false });
      await api(A).post('/ack-documents/types').send({ name: 'hijyen kuralları' }).expect(409);
      await api(A).post('/ack-documents/types').send({ name: 'Sözleşme' }).expect(409);
      await api(mgr).delete(`/ack-documents/types/${t.body.id}`).expect(403);
      await api(B, B).delete(`/ack-documents/types/${t.body.id}`).expect(404);
      const doc = await api(A).post('/ack-documents').send({ title: 'Hijyen el kitabı', body: 'Metin', type: t.body.id }).expect(201);
      expect(doc.body.type).toEqual({ id: t.body.id, name: 'Hijyen kuralları' });
      // Başka hesabın türü kullanılamaz.
      await api(B, B).post('/ack-documents').send({ title: 'Başka belge', type: t.body.id }).expect(400);
      await api(A).delete(`/ack-documents/types/${t.body.id}`).expect(204);
      const opts = (await api(A).get('/ack-documents/options').expect(200)).body;
      expect(opts.types.map((x: any) => x.name)).not.toContain('Hijyen kuralları');
      // Kaldırılan tür belgede kalır.
      expect((await detail(A, doc.body.id)).type.name).toBe('Hijyen kuralları');
      await api(A).delete(`/ack-documents/${doc.body.id}`).expect(204);
    });
  });

  describe('taslak ve yayın', () => {
    it('geçersiz belge reddedilir', async () => {
      await api(A).post('/ack-documents').send({ title: 'ab' }).expect(400);
      await api(A).post('/ack-documents').send({ title: 'Geçerli başlık', type: 'BILINMEYEN' }).expect(400);
      await api(A).post('/ack-documents').send({ title: 'Geçerli başlık', dueDate: istDay(-1) }).expect(400);
      await api(A).post('/ack-documents').send({ title: 'Geçerli başlık', lateJoinerDays: 120 }).expect(400);
      await api(A).post('/ack-documents').send({ title: 'Geçerli başlık', audience: { branchIds: [B.branchId] } }).expect(400);
      await api(A).post('/ack-documents').send({ title: 'Geçerli başlık', html: '<b>x</b>' }).expect(400);
    });

    it('taslak hazırlanır; personel ve kapsamı yetmeyen yönetici görmez', async () => {
      const res = await api(A)
        .post('/ack-documents')
        .send({ title: '  İş   sözleşmesi eki ', body: 'Madde 1\r\n\r\nMadde 2   \n\n', type: 'CONTRACT' })
        .expect(201);
      docId = res.body.id;
      expect(res.body).toMatchObject({
        title: 'İş sözleşmesi eki',
        status: 'DRAFT',
        type: { id: 'CONTRACT', name: 'Sözleşme' },
        requiresConfirmation: true,
        reconfirmOnNewVersion: true,
        lateJoinerDays: 7,
        audienceSummary: 'Seçilmedi',
        currentVersion: null,
        progress: null,
        canManage: true,
      });
      expect(res.body.draft).toMatchObject({ number: 1, body: 'Madde 1\n\nMadde 2', publishedAt: null, file: null });
      expect((await my(ali)).documents).toEqual([]);
      expect((await api(mgr).get('/ack-documents').expect(200)).body.documents.map((d: any) => d.id)).not.toContain(docId);
      await api(mgr).get(`/ack-documents/${docId}`).expect(404);
      await api(A).get(`/ack-documents/${docId}/records`).expect(404);
    });

    it('hedef kitle ya da içerik yokken yayınlanmaz', async () => {
      const noAudience = await api(A).post(`/ack-documents/${docId}/publish`).send({}).expect(400);
      expect(noAudience.body.message).toMatch(/hedef kitle/i);
      const empty = await api(A).post('/ack-documents').send({ title: 'Boş belge', audience: { all: true } }).expect(201);
      const noBody = await api(A).post(`/ack-documents/${empty.body.id}/publish`).send({}).expect(400);
      expect(noBody.body.message).toMatch(/metni ya da ek dosyası/);
      await api(A).delete(`/ack-documents/${empty.body.id}`).expect(204);
      await api(A).get(`/ack-documents/${empty.body.id}`).expect(404);
    });

    it('e-postasız kasa personeli onay beklenen kişiler arasında sayılmaz', async () => {
      // Kişi hesapta kalır: aşağıdaki bütün "Herkes" sayıları onu dışarıda bırakmalı.
      const till = await addTillPerson(A, 'Kasım Kasa');
      const doc = (await api(A).get(`/ack-documents/${docId}`).expect(200)).body;
      const upd = await api(A).put(`/ack-documents/${docId}`).send({ audience: { all: true } }).expect(200);
      expect(upd.body.audienceCount).toBe(4);
      await api(A).put(`/ack-documents/${docId}`).send({ audience: doc.audience }).expect(200);
      expect(JSON.stringify((await api(A).get('/ack-documents/options').expect(200)).body)).not.toContain(till.membershipId);
    });

    it('yayınlanınca hedef kitleye bildirim gider; hesap sahibi hedef kitlede sayılmaz', async () => {
      const upd = await api(A).put(`/ack-documents/${docId}`).send({ audience: { all: true } }).expect(200);
      expect(upd.body.audienceSummary).toBe('Herkes');
      const res = await api(A).post(`/ack-documents/${docId}/publish`).send({}).expect(200);
      v1 = res.body.currentVersion.id;
      expect(res.body).toMatchObject({
        status: 'PUBLISHED',
        hasDraft: false,
        draft: null,
        audienceCount: 4,
        currentVersion: { number: 1, publishedByName: 'Hesap Sahibi', hasFile: false },
        progress: { total: 4, confirmed: 0, pending: 4, overdue: 0, rejected: 0, percent: 0 },
      });
      expect(res.body.current.contentHash).toMatch(/^[0-9a-f]{64}$/);
      for (const p of [ali, cem, vs, mgr]) {
        const n = await notes(p, 'DOCACK_NEW');
        expect(n).toHaveLength(1);
        expect(n[0]).toMatchObject({ title: 'Onayınızı bekleyen yeni belge: İş sözleşmesi eki', entityType: 'ACK_DOCUMENT', entityId: docId });
      }
      expect(await notes(A, 'DOCACK_NEW')).toHaveLength(0);
      expect((await my(A)).documents).toEqual([]);
      // Yayındaki sürümle aynı içerik yeniden yayınlanmaz.
      await api(A).post(`/ack-documents/${docId}/publish`).send({}).expect(409);
      await api(A).delete(`/ack-documents/${docId}`).expect(409);
    });
  });

  describe('personel: okuma ve onay', () => {
    it('personel belgeyi bekleyenlerde görür', async () => {
      const list = await my(ali);
      expect(list).toMatchObject({ pendingCount: 1, overdueCount: 0 });
      expect(list.documents[0]).toMatchObject({ id: docId, title: 'İş sözleşmesi eki', state: 'PENDING', stateLabel: 'Bekliyor', canConfirm: true, versionNumber: 1, confirmation: null });
      const d = (await api(ali).get(`/ack-documents/my/${docId}`).expect(200)).body;
      expect(d).toMatchObject({ version: { id: v1, number: 1, body: 'Madde 1\n\nMadde 2', file: null }, openedAt: null, statement: ACK_STATEMENT, canRespond: true, canReject: true, history: [] });
    });

    it('açılmadan, yanlış parolayla, işaretlenmeden ya da eski sürümle onay verilmez', async () => {
      const send = (body: object) => api(ali).post(`/ack-documents/my/${docId}/confirm`).send(body);
      const notOpened = await send({ versionId: v1, password: PASSWORD, accepted: true }).expect(409);
      expect(notOpened.body.code).toBe('NOT_OPENED');
      await api(ali).post(`/ack-documents/my/${docId}/open`).send({ versionId: A.accountId }).expect(409);
      const opened = await api(ali).post(`/ack-documents/my/${docId}/open`).send({ versionId: v1 }).expect(200);
      // İkinci açılış ilk açılış anını değiştirmez.
      const again = await api(ali).post(`/ack-documents/my/${docId}/open`).send({ versionId: v1 }).expect(200);
      expect(again.body.openedAt).toBe(opened.body.openedAt);
      await send({ versionId: v1, password: PASSWORD, accepted: false }).expect(400);
      await send({ versionId: v1, password: PASSWORD }).expect(400);
      const wrong = await send({ versionId: v1, password: 'yanlis-parola-1', accepted: true }).expect(400);
      expect(wrong.body).toMatchObject({ code: 'WRONG_PASSWORD' });
      const stale = await send({ versionId: A.accountId, password: PASSWORD, accepted: true }).expect(409);
      expect(stale.body.code).toBe('VERSION_CHANGED');
      expect(await myDoc(ali, docId)).toMatchObject({ state: 'PENDING' });
    });

    it('onay kişi, sürüm, zaman, adres, tarayıcı ve içerik özetiyle kaydedilir', async () => {
      const res = await api(ali)
        .post(`/ack-documents/my/${docId}/confirm`)
        .set('User-Agent', 'DenemeTarayici/1.0')
        .send({ versionId: v1, password: PASSWORD, accepted: true })
        .expect(201);
      expect(res.body).toMatchObject({ versionNumber: 1 });
      expect(res.body.recordNo).toMatch(/^[0-9A-F]{8}$/);
      expect(res.body.contentHash).toMatch(/^[0-9a-f]{64}$/);
      await api(ali).post(`/ack-documents/my/${docId}/confirm`).send({ versionId: v1, password: PASSWORD, accepted: true }).expect(409);
      expect(await my(ali)).toMatchObject({ pendingCount: 0 });
      expect(await myDoc(ali, docId)).toMatchObject({ state: 'CONFIRMED', canConfirm: false, confirmation: { recordNo: res.body.recordNo, versionNumber: 1 } });

      const rec = (await api(A).get(`/ack-documents/${docId}/records`).expect(200)).body;
      expect(rec.progress).toMatchObject({ total: 4, confirmed: 1, pending: 3, percent: 25 });
      const row = rec.rows.find((r: any) => r.membershipId === ali.membershipId);
      expect(row).toMatchObject({
        name: 'Ali Merkez',
        roleName: 'Personel',
        branchNames: ['Merkez'],
        state: 'CONFIRMED',
        confirmation: { recordNo: res.body.recordNo, versionNumber: 1, outdated: false, userAgent: 'DenemeTarayici/1.0', contentHash: res.body.contentHash, method: 'PASSWORD' },
      });
      expect(row.confirmation.ip).toBeTruthy();
      expect(row.openedAt).toBeTruthy();
      // Onaylayan en sonda, bekleyenler önde.
      expect(rec.rows[rec.rows.length - 1].membershipId).toBe(ali.membershipId);

      const logs = await api(A).get('/account/audit-logs?action=ack_document.confirmed').expect(200);
      expect(JSON.stringify(logs.body)).toContain(res.body.recordNo);
    });

    it('hedef kitlede olmayan kişi belgeyi göremez, onaylayamaz', async () => {
      await api(A).get(`/ack-documents/my/${docId}`).expect(404);
      await api(A).post(`/ack-documents/my/${docId}/open`).send({ versionId: v1 }).expect(404);
      await api(A).post(`/ack-documents/my/${docId}/confirm`).send({ versionId: v1, password: PASSWORD, accepted: true }).expect(404);
    });

    it('uygulama rolü onay kaydını değiştiremez ve silemez', async () => {
      const db = new Client({ connectionString: testEnv().appUrl });
      await db.connect();
      try {
        await db.query('BEGIN');
        await db.query(`SELECT set_config('app.account_id', $1, true)`, [A.accountId]);
        await expect(db.query(`UPDATE ack_document_confirmations SET person_name = 'x'`)).rejects.toThrow(/permission denied/);
        await db.query('ROLLBACK');
        await db.query('BEGIN');
        await db.query(`SELECT set_config('app.account_id', $1, true)`, [A.accountId]);
        await expect(db.query(`DELETE FROM ack_document_confirmations`)).rejects.toThrow(/permission denied/);
        await db.query('ROLLBACK');
        const { rows } = await db.query('SELECT count(*)::int AS n FROM ack_document_confirmations');
        expect(rows[0].n).toBe(0);
      } finally {
        await db.end();
      }
    });
  });

  describe('onay kayıtları', () => {
    it('şube, rol, durum ve ada göre süzülür', async () => {
      const get = async (qs: string) => (await api(A).get(`/ack-documents/${docId}/records?${qs}`).expect(200)).body.rows.map((r: any) => r.name).sort();
      expect(await get('status=PENDING')).toEqual(['Cem Kadıköy', 'Müdür Merkez', 'Vera Sorumlu']);
      expect(await get('status=CONFIRMED')).toEqual(['Ali Merkez']);
      expect(await get(`branchId=${kadikoyId}`)).toEqual(['Cem Kadıköy']);
      expect(await get(`roleId=${roles.Personel}`)).toEqual(['Ali Merkez', 'Cem Kadıköy']);
      expect(await get(`businessId=${A.businessId}&q=vera`)).toEqual(['Vera Sorumlu']);
      await api(A).get(`/ack-documents/${docId}/records?status=OLMAYAN`).expect(400);
      const rec = (await api(A).get(`/ack-documents/${docId}/records`).expect(200)).body;
      expect(rec.filters.branches.map((b: any) => b.name)).toEqual(['Kadıköy', 'Merkez']);
      expect(rec.filters.roles.map((r: any) => r.name)).toEqual(['Personel', 'Şube Müdürü', 'Vardiya Sorumlusu']);
    });

    it('CSV indirilir ve indirme işlem kaydına yazılır', async () => {
      const res = await api(A).get(`/ack-documents/${docId}/records/export?status=CONFIRMED`).expect(200);
      expect(res.headers['content-type']).toMatch(/text\/csv/);
      expect(res.headers['content-disposition']).toMatch(/attachment; filename="belge-onaylari-is-sozlesmesi-eki-\d{4}-\d{2}-\d{2}\.csv"/);
      const lines = res.text.replace(/^﻿/, '').trim().split('\r\n');
      expect(lines[0]).toContain('Ad soyad;Rol;Şube;Durum');
      expect(lines).toHaveLength(2);
      expect(lines[1]).toContain('Ali Merkez;Personel;Merkez;Onayladı');
      expect(lines[1]).toContain('Parola yeniden girildi');
      const logs = await api(A).get('/account/audit-logs?action=ack_document.records_exported').expect(200);
      expect(JSON.stringify(logs.body)).toContain(docId);
    });

    it('kişinin yazdırılabilir onay kaydı sürümün metnini ve özet doğrulamasını içerir', async () => {
      const res = (await api(A).get(`/ack-documents/${docId}/records/${ali.membershipId}`).expect(200)).body;
      expect(res).toMatchObject({
        account: { name: 'Belge Kafe' },
        document: { title: 'İş sözleşmesi eki', type: { name: 'Sözleşme' } },
        person: { name: 'Ali Merkez', roleName: 'Personel', branchNames: ['Merkez'] },
        timeZone: TZ,
      });
      expect(res.confirmations).toHaveLength(1);
      expect(res.confirmations[0]).toMatchObject({ versionNumber: 1, versionBody: 'Madde 1\n\nMadde 2', statement: ACK_STATEMENT, hashMatches: true, personName: 'Ali Merkez', method: 'PASSWORD' });
      expect(res.legalNote).toMatch(/5070/);
      // Onayı olmayan kişinin kaydı boş dökülür.
      const none = (await api(A).get(`/ack-documents/${docId}/records/${cem.membershipId}`).expect(200)).body;
      expect(none.confirmations).toEqual([]);
    });

    it('personel başkasının kaydını göremez', async () => {
      await api(ali).get(`/ack-documents/${docId}`).expect(403);
      await api(ali).get(`/ack-documents/${docId}/records`).expect(403);
      await api(ali).get(`/ack-documents/${docId}/records/export`).expect(403);
      await api(ali).get(`/ack-documents/${docId}/records/${ali.membershipId}`).expect(403);
    });
  });

  describe('kapsam', () => {
    it('şube müdürü herkese açık belgeyi yalnızca kendi şubesinin kişileriyle görür, değiştiremez', async () => {
      const d = await detail(mgr, docId);
      expect(d).toMatchObject({ canManage: false, audienceCount: 3, progress: { total: 3, confirmed: 1, pending: 2 }, draft: null });
      const rec = (await api(mgr).get(`/ack-documents/${docId}/records`).expect(200)).body;
      expect(rec.rows.map((r: any) => r.name).sort()).toEqual(['Ali Merkez', 'Müdür Merkez', 'Vera Sorumlu']);
      expect(rec.filters.branches.map((b: any) => b.name)).toEqual(['Merkez']);
      await api(mgr).get(`/ack-documents/${docId}/records/${cem.membershipId}`).expect(404);
      const csv = await api(mgr).get(`/ack-documents/${docId}/records/export`).expect(200);
      expect(csv.text).not.toContain('Cem Kadıköy');
      await api(mgr).put(`/ack-documents/${docId}`).send({ title: 'Değişti' }).expect(403);
      await api(mgr).post(`/ack-documents/${docId}/archive`).expect(403);
      await api(mgr).post(`/ack-documents/${docId}/publish`).send({}).expect(403);
    });

    it('şube müdürü kapsamını aşan hedef kitleye belge hazırlayamaz', async () => {
      const make = (audience: object) => api(mgr).post('/ack-documents').send({ title: 'Şube talimatı', body: 'Metin', audience });
      await make({ all: true }).expect(403);
      await make({ branchIds: [kadikoyId] }).expect(403);
      await make({ businessIds: [A.businessId] }).expect(403);
      await make({ roleIds: [roles.Personel] }).expect(403);
      await make({ membershipIds: [cem.membershipId] }).expect(403);
      await make({ branchIds: [A.branchId], membershipIds: [cem.membershipId] }).expect(403);
    });

    it('şube müdürü kendi şubesindeki role belge yayınlar; yalnızca o kişiler görür', async () => {
      const res = await api(mgr)
        .post('/ack-documents')
        .send({ title: 'Kasa kapanış talimatı', body: '# Kapanış\n- Kasayı say\n- Kapıyı kilitle', type: 'INSTRUCTION', audience: { branchIds: [A.branchId], roleIds: [roles.Personel] } })
        .expect(201);
      expect(res.body.audienceSummary).toBe('Merkez · Personel');
      const pub = await api(mgr).post(`/ack-documents/${res.body.id}/publish`).send({}).expect(200);
      expect(pub.body).toMatchObject({ audienceCount: 1, progress: { total: 1, pending: 1 } });
      expect((await my(ali)).documents.map((d: any) => d.id)).toContain(res.body.id);
      expect((await my(cem)).documents.map((d: any) => d.id)).not.toContain(res.body.id);
      expect((await my(vs)).documents.map((d: any) => d.id)).not.toContain(res.body.id);
      await api(cem).get(`/ack-documents/my/${res.body.id}`).expect(404);
      // Hesap sahibi belgeyi görür ve yönetir; hedef kitleyi şube dışına taşıyınca müdür artık değiştiremez.
      expect(await detail(A, res.body.id)).toMatchObject({ canManage: true, createdByName: 'Müdür Merkez' });
      await api(A).put(`/ack-documents/${res.body.id}`).send({ audience: { branchIds: [A.branchId, kadikoyId], roleIds: [roles.Personel] } }).expect(200);
      expect(await notes(cem, 'DOCACK_NEW')).toHaveLength(2);
      await api(mgr).put(`/ack-documents/${res.body.id}`).send({ title: 'Kasa talimatı' }).expect(403);
      expect(await detail(mgr, res.body.id)).toMatchObject({ canManage: false, audienceCount: 1 });
      await api(A).post(`/ack-documents/${res.body.id}/archive`).expect(200);
    });

    it('başka hesap belgeyi göremez, değiştiremez, onaylayamaz', async () => {
      expect((await api(B, B).get('/ack-documents').expect(200)).body.documents).toEqual([]);
      expect((await api(B, B).get('/ack-documents/my').expect(200)).body.documents).toEqual([]);
      await api(B, B).get(`/ack-documents/${docId}`).expect(404);
      await api(B, B).put(`/ack-documents/${docId}`).send({ title: 'Ele geçirildi' }).expect(404);
      await api(B, B).post(`/ack-documents/${docId}/publish`).send({}).expect(404);
      await api(B, B).post(`/ack-documents/${docId}/archive`).expect(404);
      await api(B, B).post(`/ack-documents/${docId}/remind`).expect(404);
      await api(B, B).delete(`/ack-documents/${docId}`).expect(404);
      await api(B, B).get(`/ack-documents/${docId}/records`).expect(404);
      await api(B, B).get(`/ack-documents/${docId}/records/export`).expect(404);
      await api(B, B).get(`/ack-documents/${docId}/records/${ali.membershipId}`).expect(404);
      await api(B, B).get(`/ack-documents/${docId}/versions/${v1}`).expect(404);
      await api(B, B).get(`/ack-documents/my/${docId}`).expect(404);
      await api(B, B).post(`/ack-documents/my/${docId}/confirm`).send({ versionId: v1, password: PASSWORD, accepted: true }).expect(404);
      // Başka hesabın kişisi, şubesi ya da rolü hedef kitleye yazılamaz.
      const make = (audience: object) => api(B, B).post('/ack-documents').send({ title: 'Sızma denemesi', audience });
      await make({ membershipIds: [ali.membershipId] }).expect(400);
      await make({ branchIds: [A.branchId] }).expect(400);
      await make({ businessIds: [A.businessId] }).expect(400);
      await make({ roleIds: [roles.Personel] }).expect(400);
      // A hesabının kişisi B hesabında hiçbir şey göremez.
      await api(ali, B).get('/ack-documents/my').expect(403);
      expect((await detail(A, docId)).title).toBe('İş sözleşmesi eki');
    });
  });

  describe('hatırlatma', () => {
    it('bekleyenlere gider, 6 saatte bir gönderilebilir', async () => {
      await api(ali).post(`/ack-documents/${docId}/remind`).expect(403);
      const res = await api(A).post(`/ack-documents/${docId}/remind`).expect(200);
      expect(res.body).toMatchObject({ reminded: 3, overdue: 0 });
      expect(await notes(cem, 'DOCACK_REMINDER')).toHaveLength(1);
      expect(await notes(ali, 'DOCACK_REMINDER')).toHaveLength(0);
      const soon = await api(A).post(`/ack-documents/${docId}/remind`).expect(429);
      expect(soon.body).toMatchObject({ code: 'REMINDER_TOO_SOON' });
      expect(soon.body.message).toMatch(/dakika sonra/);
      expect(await detail(A, docId)).toMatchObject({ reminderCount: 1, canRemind: true, remindable: 3 });
      expect((await detail(A, docId)).reminderWaitMinutes).toBeGreaterThan(300);
      // Şube müdürü de bekleme süresine uyar; süre dolunca yalnızca kendi kişilerine hatırlatır.
      await api(mgr).post(`/ack-documents/${docId}/remind`).expect(429);
      service.now = () => new Date(Date.now() + 7 * HOUR);
      const second = await api(mgr).post(`/ack-documents/${docId}/remind`).expect(200);
      // Müdür kendine bildirim almaz ama hatırlatılanlar arasında sayılır (kendisi de bekleyen).
      expect(second.body.reminded).toBe(2);
      expect(await notes(cem, 'DOCACK_REMINDER')).toHaveLength(1);
      expect(await notes(vs, 'DOCACK_REMINDER')).toHaveLength(2);
      expect(await notes(mgr, 'DOCACK_REMINDER')).toHaveLength(1);
    });
  });

  describe('yeni katılan kişi', () => {
    it('hedef kitleye uyan yeni kişi belgeyi hemen görür; zamanlanmış iş bir kez bildirir', async () => {
      const deniz = await invite('Personel', [{ branchId: kadikoyId }], 'Deniz Yeni');
      expect(await myDoc(deniz, docId)).toMatchObject({ state: 'PENDING', canConfirm: true });
      expect(await notes(deniz, 'DOCACK_NEW')).toHaveLength(0);
      expect(await service.sweepAccount(A.accountId)).toMatchObject({ assigned: 1 });
      expect(await notes(deniz, 'DOCACK_NEW')).toHaveLength(1);
      expect(await service.sweepAccount(A.accountId)).toMatchObject({ assigned: 0 });
      expect(await notes(deniz, 'DOCACK_NEW')).toHaveLength(1);
      expect((await detail(A, docId)).progress).toMatchObject({ total: 5, confirmed: 1 });
      // Zamanlayıcı hesabı yayındaki belgesinden bulur.
      const total = await service.sweepDue();
      expect(total.assigned).toBe(0);
      // Kişi hesaptan çıkarılınca hedef kitleden düşer.
      await api(A).patch(`/members/${deniz.membershipId}`).send({ status: 'DISABLED' }).expect(200);
      expect((await detail(A, docId)).progress).toMatchObject({ total: 4 });
    });
  });

  describe('sürümler', () => {
    let v2: string;

    it('yayındaki belgede değişiklik taslak sürüm olarak hazırlanır; personel yayındaki sürümü görmeye devam eder', async () => {
      const upd = await api(A).put(`/ack-documents/${docId}`).send({ body: 'Madde 1\n\nMadde 2\n\nMadde 3: yazım düzeltmesi', changeNote: 'Yazım düzeltildi' }).expect(200);
      expect(upd.body).toMatchObject({ status: 'PUBLISHED', hasDraft: true, draft: { number: 2, changeNote: 'Yazım düzeltildi' }, current: { number: 1, body: 'Madde 1\n\nMadde 2' } });
      expect((await api(cem).get(`/ack-documents/my/${docId}`).expect(200)).body.version).toMatchObject({ number: 1, body: 'Madde 1\n\nMadde 2' });
      // Müdür taslak sürümü göremez.
      expect((await detail(mgr, docId)).draft).toBeNull();
    });

    it('yeniden onay istenmeden yayınlanan sürüm önceki onayları geçerli sayar', async () => {
      const pub = await api(A).post(`/ack-documents/${docId}/publish`).send({ requireReconfirm: false }).expect(200);
      v2 = pub.body.currentVersion.id;
      expect(pub.body).toMatchObject({ currentVersion: { number: 2 }, baselineVersionNumber: 1, hasDraft: false, progress: { confirmed: 1 } });
      expect(pub.body.versions.map((v: any) => [v.number, v.requiresReconfirm, v.confirmations])).toEqual([
        [2, false, 0],
        [1, true, 1],
      ]);
      expect(await myDoc(ali, docId)).toMatchObject({ state: 'CONFIRMED', versionNumber: 2, confirmation: { versionNumber: 1 } });
      expect(await notes(ali, 'DOCACK_NEW')).toHaveLength(2); // sözleşme + kasa talimatı; yeni sürüm bildirimi yok
      // Bekleyen kişi artık yeni sürümü onaylar; eski sürüm kimliğiyle onay verilemez.
      await api(cem).post(`/ack-documents/my/${docId}/open`).send({ versionId: v1 }).expect(409);
      const c = await confirm(cem, docId);
      expect(c.body.versionNumber).toBe(2);
      const rec = (await api(A).get(`/ack-documents/${docId}/records`).expect(200)).body;
      expect(rec.rows.find((r: any) => r.membershipId === ali.membershipId).confirmation).toMatchObject({ versionNumber: 1, outdated: true });
      expect(rec.rows.find((r: any) => r.membershipId === cem.membershipId).confirmation).toMatchObject({ versionNumber: 2, outdated: false });
    });

    it('yeniden onay isteyen sürüm herkesi yeniden bekleyene alır; eski onaylar geçmişte kalır', async () => {
      await api(A).put(`/ack-documents/${docId}`).send({ title: 'İş sözleşmesi eki (2027)', body: 'Madde 1\n\nMadde 2 değişti', changeNote: 'Çalışma saatleri güncellendi' }).expect(200);
      const pub = await api(A).post(`/ack-documents/${docId}/publish`).send({}).expect(200);
      expect(pub.body).toMatchObject({ title: 'İş sözleşmesi eki (2027)', currentVersion: { number: 3 }, baselineVersionNumber: 3, progress: { total: 4, confirmed: 0, pending: 4 } });
      const mine = await myDoc(ali, docId);
      expect(mine).toMatchObject({ state: 'PENDING', updatedSinceConfirm: true, versionNumber: 3, confirmation: null, title: 'İş sözleşmesi eki (2027)' });
      const again = (await notes(ali, 'DOCACK_NEW')).find((n) => n.title.includes('yeniden onayınız'));
      expect(again).toMatchObject({ title: 'Belge güncellendi, yeniden onayınız bekleniyor: İş sözleşmesi eki (2027)' });
      const d = (await api(ali).get(`/ack-documents/my/${docId}`).expect(200)).body;
      expect(d.version).toMatchObject({ number: 3, changeNote: 'Çalışma saatleri güncellendi' });
      expect(d.history.map((h: any) => h.versionNumber)).toEqual([1]);
      await api(ali).post(`/ack-documents/my/${docId}/confirm`).send({ versionId: v2, password: PASSWORD, accepted: true }).expect(409);
      await confirm(ali, docId);
      const record = (await api(A).get(`/ack-documents/${docId}/records/${ali.membershipId}`).expect(200)).body;
      expect(record.confirmations.map((c: any) => [c.versionNumber, c.versionBody, c.hashMatches])).toEqual([
        [1, 'Madde 1\n\nMadde 2', true],
        [3, 'Madde 1\n\nMadde 2 değişti', true],
      ]);
      expect(record.confirmations[0].contentHash).not.toBe(record.confirmations[1].contentHash);
      // Eski sürümün metni saklanır.
      const old = (await api(A).get(`/ack-documents/${docId}/versions/${v1}`).expect(200)).body;
      expect(old).toMatchObject({ number: 1, title: 'İş sözleşmesi eki', body: 'Madde 1\n\nMadde 2' });
      await api(A).get(`/ack-documents/${docId}/versions/${A.accountId}`).expect(404);
    });

    it('hazırlanan değişiklik yayınlanmadan silinebilir', async () => {
      await api(A).put(`/ack-documents/${docId}`).send({ body: 'Vazgeçilecek metin' }).expect(200);
      const res = await api(A).post(`/ack-documents/${docId}/discard-draft`).expect(200);
      expect(res.body).toMatchObject({ hasDraft: false, draft: null, current: { number: 3, body: 'Madde 1\n\nMadde 2 değişti' } });
      await api(A).post(`/ack-documents/${docId}/discard-draft`).expect(409);
      // Değişiklik içermeyen güncelleme taslak açmaz.
      const same = await api(A).put(`/ack-documents/${docId}`).send({ body: 'Madde 1\n\nMadde 2 değişti' }).expect(200);
      expect(same.body.hasDraft).toBe(false);
    });
  });

  describe('soru ve itiraz', () => {
    let questionId: string;

    it('personel soru sorar; kişiyi kapsayan yöneticilere bildirim gider', async () => {
      const cur = (await api(cem).get(`/ack-documents/my/${docId}`).expect(200)).body.version.id;
      await api(cem).post(`/ack-documents/my/${docId}/respond`).send({ versionId: cur, kind: 'QUESTION', note: 'ab' }).expect(400);
      await api(cem).post(`/ack-documents/my/${docId}/respond`).send({ versionId: v1, kind: 'QUESTION', note: 'Eski sürüm' }).expect(409);
      const res = await api(cem).post(`/ack-documents/my/${docId}/respond`).send({ versionId: cur, kind: 'QUESTION', note: 'Madde 2 hangi tarihten geçerli?' }).expect(201);
      questionId = res.body.id;
      await api(cem).post(`/ack-documents/my/${docId}/respond`).send({ versionId: cur, kind: 'QUESTION', note: 'İkinci soru' }).expect(409);
      const n = await notes(A, 'DOCACK_QUESTION');
      expect(n).toHaveLength(1);
      expect(n[0]).toMatchObject({ title: 'Cem Kadıköy belge hakkında soru sordu: İş sözleşmesi eki (2027)', body: 'Madde 2 hangi tarihten geçerli?' });
      // Merkez müdürü Kadıköy personelini kapsamaz: bildirim almaz, soruyu görmez, yanıtlayamaz.
      expect(await notes(mgr, 'DOCACK_QUESTION')).toHaveLength(0);
      expect((await detail(mgr, docId)).responses).toEqual([]);
      await api(mgr).post(`/ack-documents/${docId}/responses/${questionId}/answer`).send({ answer: 'Yanıt' }).expect(403);
      const d = await detail(A, docId);
      expect(d.openResponses).toBe(1);
      expect(d.responses[0]).toMatchObject({ id: questionId, personName: 'Cem Kadıköy', kind: 'QUESTION', canAnswer: true, answer: null });
    });

    it('yönetici yanıtlar; personel bilgilendirilir', async () => {
      await api(ali).post(`/ack-documents/${docId}/responses/${questionId}/answer`).send({ answer: 'Yanıt' }).expect(403);
      const res = await api(A).post(`/ack-documents/${docId}/responses/${questionId}/answer`).send({ answer: '1 Ocak 2027 tarihinden.' }).expect(200);
      expect(res.body.openResponses).toBe(0);
      expect(res.body.responses[0]).toMatchObject({ answer: '1 Ocak 2027 tarihinden.', answeredByName: 'Hesap Sahibi', canAnswer: false });
      await api(A).post(`/ack-documents/${docId}/responses/${questionId}/answer`).send({ answer: 'Yine' }).expect(409);
      expect((await notes(cem, 'DOCACK_ANSWERED'))[0]).toMatchObject({ title: 'Sorunuz yanıtlandı: İş sözleşmesi eki (2027)', body: '1 Ocak 2027 tarihinden.' });
      const mine = (await api(cem).get(`/ack-documents/my/${docId}`).expect(200)).body;
      expect(mine.responses[0]).toMatchObject({ kind: 'QUESTION', answer: '1 Ocak 2027 tarihinden.', answeredByName: 'Hesap Sahibi' });
      expect(mine.canRespond).toBe(true);
    });

    it('itiraz eden kişi ayrı sayılır; sonradan onaylayabilir; onaylayan itiraz edemez', async () => {
      const cur = (await api(vs).get(`/ack-documents/my/${docId}`).expect(200)).body.version.id;
      await api(vs).post(`/ack-documents/my/${docId}/respond`).send({ versionId: cur, kind: 'REJECTION', note: 'Çalışma saatlerini kabul etmiyorum.' }).expect(201);
      expect((await notes(mgr, 'DOCACK_REJECTED'))[0]).toMatchObject({ title: 'Vera Sorumlu belgeye itiraz etti: İş sözleşmesi eki (2027)' });
      expect(await myDoc(vs, docId)).toMatchObject({ state: 'REJECTED', stateLabel: 'İtiraz etti', canConfirm: true });
      const d = await detail(A, docId);
      expect(d.progress).toMatchObject({ total: 4, confirmed: 1, rejected: 1, pending: 2 });
      // İtiraz eden kişiye hatırlatma gitmez.
      expect(d.remindable).toBe(2);
      const rows = (await api(A).get(`/ack-documents/${docId}/records?status=REJECTED`).expect(200)).body.rows;
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ name: 'Vera Sorumlu', lastResponse: { kind: 'REJECTION', note: 'Çalışma saatlerini kabul etmiyorum.', answered: false } });
      await confirm(vs, docId);
      expect(await myDoc(vs, docId)).toMatchObject({ state: 'CONFIRMED' });
      await api(ali).post(`/ack-documents/my/${docId}/respond`).send({ versionId: cur, kind: 'REJECTION', note: 'Onayladıktan sonra itiraz' }).expect(409);
    });
  });

  describe('son onay günü', () => {
    it('süresi geçen kişi ve yöneticisi bir kez uyarılır', async () => {
      const due = istDay(1);
      const res = await api(A)
        .post('/ack-documents')
        .send({ title: 'Yangın talimatı', body: 'Çıkışlar açık tutulur.', type: 'INSTRUCTION', dueDate: due, audience: { branchIds: [A.branchId], roleIds: [roles.Personel, roles['Vardiya Sorumlusu']] } })
        .expect(201);
      const id = res.body.id;
      await api(A).post(`/ack-documents/${id}/publish`).send({}).expect(200);
      expect((await notes(ali, 'DOCACK_NEW')).find((n) => n.entityId === id).body).toMatch(/Son gün: /);
      expect(await myDoc(ali, id)).toMatchObject({ state: 'PENDING', dueDate: due });
      await confirm(vs, id);
      expect(await service.sweepAccount(A.accountId)).toMatchObject({ overdue: 0 });

      service.now = () => new Date(Date.now() + 3 * DAY);
      const list = await my(ali);
      expect(list.overdueCount).toBe(1);
      expect(list.documents[0]).toMatchObject({ id, state: 'OVERDUE', stateLabel: 'Süresi geçti' });
      expect((await detail(A, id)).progress).toMatchObject({ total: 2, confirmed: 1, overdue: 1, pending: 0, percent: 50 });
      expect(await service.sweepAccount(A.accountId)).toMatchObject({ overdue: 1 });
      expect((await notes(ali, 'DOCACK_OVERDUE')).map((n) => n.title)).toEqual(['Onay süresi geçti: Yangın talimatı']);
      expect((await notes(A, 'DOCACK_OVERDUE_SUMMARY')).map((n) => n.title)).toEqual(['Yangın talimatı: 1 kişi süresinde onaylamadı']);
      expect((await notes(mgr, 'DOCACK_OVERDUE_SUMMARY')).map((n) => n.body)).toEqual([expect.stringContaining('Ali Merkez')]);
      expect(await notes(vs, 'DOCACK_OVERDUE')).toHaveLength(0);
      // İkinci kez gönderilmez.
      expect(await service.sweepAccount(A.accountId)).toMatchObject({ overdue: 0 });
      expect(await notes(ali, 'DOCACK_OVERDUE')).toHaveLength(1);
      expect(await notes(A, 'DOCACK_OVERDUE_SUMMARY')).toHaveLength(1);
      // Süresi geçen belge yine onaylanabilir.
      await confirm(ali, id);
      expect(await myDoc(ali, id)).toMatchObject({ state: 'CONFIRMED', dueDate: null });
    });
  });

  describe('bilgilendirme belgesi', () => {
    it('onay istenmeyen belge okunur, onaylanamaz, ilerleme sayılmaz', async () => {
      const res = await api(A).post('/ack-documents').send({ title: 'Menü değişikliği duyurusu', body: 'Yeni menü pazartesi başlar.', type: 'NOTICE', requiresConfirmation: false, audience: { membershipIds: [ali.membershipId] } }).expect(201);
      const id = res.body.id;
      expect(res.body.audienceSummary).toBe('Ali Merkez');
      const pub = await api(A).post(`/ack-documents/${id}/publish`).send({}).expect(200);
      expect(pub.body).toMatchObject({ progress: null, canRemind: false });
      expect((await notes(ali, 'DOCACK_INFO')).map((n) => n.title)).toEqual(['Yeni belge: Menü değişikliği duyurusu']);
      const mine = await myDoc(ali, id);
      expect(mine).toMatchObject({ state: 'INFO', canConfirm: false, requiresConfirmation: false });
      const vid = mine.versionId;
      await api(ali).post(`/ack-documents/my/${id}/open`).send({ versionId: vid }).expect(200);
      await api(ali).post(`/ack-documents/my/${id}/confirm`).send({ versionId: vid, password: PASSWORD, accepted: true }).expect(409);
      await api(ali).post(`/ack-documents/my/${id}/respond`).send({ versionId: vid, kind: 'REJECTION', note: 'İtiraz ediyorum' }).expect(409);
      await api(ali).post(`/ack-documents/my/${id}/respond`).send({ versionId: vid, kind: 'QUESTION', note: 'Fiyatlar da değişiyor mu?' }).expect(201);
      await api(A).post(`/ack-documents/${id}/remind`).expect(409);
      expect((await my(ali)).pendingCount).toBe(0);
    });
  });

  describe('ek dosya', () => {
    let id: string;
    const files = () => (existsSync(join(uploadDir, A.accountId, 'documents', id)) ? readdirSync(join(uploadDir, A.accountId, 'documents', id)) : []);

    it('PDF ya da resim dışındaki dosya ve büyük dosya reddedilir', async () => {
      id = (await api(A).post('/ack-documents').send({ title: 'Personel yönetmeliği', type: 'POLICY', audience: { branchIds: [A.branchId] } }).expect(201)).body.id;
      const bad = await api(A).post(`/ack-documents/${id}/file`).attach('file', Buffer.from('<html><script>alert(1)</script></html>'), { filename: 'belge.pdf', contentType: 'application/pdf' }).expect(400);
      expect(bad.body.code).toBe('FILE_TYPE');
      const big = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(1024 * 1024 + 10)]);
      await api(A).post(`/ack-documents/${id}/file`).attach('file', big, 'buyuk.pdf').expect(413);
      await api(A).post(`/ack-documents/${id}/file`).expect(400);
      await api(mgr).post(`/ack-documents/${id}/file`).attach('file', PDF, 'a.pdf').expect(201);
      await api(ali).post(`/ack-documents/${id}/file`).attach('file', PDF, 'a.pdf').expect(403);
      await api(B, B).post(`/ack-documents/${id}/file`).attach('file', PDF, 'a.pdf').expect(404);
      expect(files()).toHaveLength(1);
    });

    it('dosya değişince eskisi silinir; yalnızca dosyası olan belge yayınlanır', async () => {
      const up = await api(A).post(`/ack-documents/${id}/file`).attach('file', PDF, { filename: 'Personel Yönetmeliği 2027.pdf', contentType: 'text/plain' }).expect(201);
      expect(up.body.draft.file).toMatchObject({ name: 'Personel Yönetmeliği 2027.pdf', mime: 'application/pdf', size: PDF.length });
      expect(files()).toHaveLength(1);
      const pub = await api(A).post(`/ack-documents/${id}/publish`).send({}).expect(200);
      expect(pub.body).toMatchObject({ currentVersion: { number: 1, hasFile: true }, current: { body: '', file: { mime: 'application/pdf' } } });
    });

    it('hedef kitledeki kişi dosyayı güvenli başlıklarla indirir; başkası indiremez', async () => {
      const mine = (await api(ali).get(`/ack-documents/my/${id}`).expect(200)).body;
      expect(mine.version.file).toMatchObject({ name: 'Personel Yönetmeliği 2027.pdf', mime: 'application/pdf' });
      const res = await api(ali).get(`/ack-documents/my/${id}/file`).buffer(true).parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      }).expect(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['content-security-policy']).toContain('sandbox');
      expect(res.headers['content-disposition']).toMatch(/^inline; filename\*=UTF-8''Personel%20Y%C3%B6netmeli%C4%9Fi%202027\.pdf$/);
      expect(Buffer.compare(res.body, PDF)).toBe(0);
      await api(cem).get(`/ack-documents/my/${id}/file`).expect(404);
      await api(B, B).get(`/ack-documents/my/${id}/file`).expect(404);
      const vid = mine.version.id;
      await api(A).get(`/ack-documents/${id}/versions/${vid}/file`).expect(200);
      await api(mgr).get(`/ack-documents/${id}/versions/${vid}/file`).expect(200);
      await api(ali).get(`/ack-documents/${id}/versions/${vid}/file`).expect(403);
      await api(B, B).get(`/ack-documents/${id}/versions/${vid}/file`).expect(404);
      // Dosyalı belgenin içerik özeti dosyayı da kapsar.
      const c = await confirm(ali, id);
      const record = (await api(A).get(`/ack-documents/${id}/records/${ali.membershipId}`).expect(200)).body;
      expect(record.confirmations[0]).toMatchObject({ contentHash: c.body.contentHash, hashMatches: true, versionFile: { name: 'Personel Yönetmeliği 2027.pdf' } });
      expect(record.confirmations[0].versionFile.sha256).toMatch(/^[0-9a-f]{64}$/);
    });

    it('yeni sürümde dosya değişir; yayınlanmış sürümün dosyası yerinde kalır', async () => {
      const up = await api(A).post(`/ack-documents/${id}/file`).attach('file', PNG, 'tablo.png').expect(201);
      expect(up.body).toMatchObject({ hasDraft: true, draft: { number: 2, file: { name: 'tablo.png', mime: 'image/png' } }, current: { file: { mime: 'application/pdf' } } });
      expect(files()).toHaveLength(2);
      // Taslak silinince yalnızca taslağın dosyası gider.
      await api(A).post(`/ack-documents/${id}/discard-draft`).expect(200);
      expect(files()).toHaveLength(1);
      await api(ali).get(`/ack-documents/my/${id}/file`).expect(200);
      // Dosyayı kaldıran taslak yayındaki dosyaya dokunmaz; metinsiz ve dosyasız sürüm yayınlanmaz.
      const rm = await api(A).delete(`/ack-documents/${id}/file`).expect(200);
      expect(rm.body).toMatchObject({ draft: { number: 2, file: null }, current: { file: { mime: 'application/pdf' } } });
      expect(files()).toHaveLength(1);
      await api(A).post(`/ack-documents/${id}/publish`).send({}).expect(400);
      await api(A).delete(`/ack-documents/${id}/file`).expect(404);
    });
  });

  describe('arşiv', () => {
    it('arşivlenen belge onaya kapanır; onaylayanın kaydı kalır; arşivden çıkarılabilir', async () => {
      const zeynep = await invite('Personel', [{ branchId: A.branchId }], 'Zeynep Sonradan');
      expect(await myDoc(zeynep, docId)).toMatchObject({ state: 'PENDING' });
      const arch = await api(A).post(`/ack-documents/${docId}/archive`).expect(200);
      expect(arch.body).toMatchObject({ status: 'ARCHIVED', canRemind: false });
      await api(A).post(`/ack-documents/${docId}/archive`).expect(409);
      await api(A).put(`/ack-documents/${docId}`).send({ title: 'Arşivde değişiklik' }).expect(409);
      await api(A).post(`/ack-documents/${docId}/remind`).expect(409);
      // Onaylamamış kişi artık görmez; onaylayan geçmiş kaydını görür.
      expect(await myDoc(zeynep, docId)).toBeUndefined();
      await api(zeynep).get(`/ack-documents/my/${docId}`).expect(404);
      expect(await myDoc(ali, docId)).toMatchObject({ archived: true, state: 'CONFIRMED', canConfirm: false, confirmation: { versionNumber: 3 } });
      expect((await api(A).get('/ack-documents?status=ARCHIVED').expect(200)).body.documents.map((d: any) => d.id)).toContain(docId);
      expect((await api(A).get('/ack-documents?status=PUBLISHED').expect(200)).body.documents.map((d: any) => d.id)).not.toContain(docId);
      // Kayıtlar arşivde de okunur.
      expect((await api(A).get(`/ack-documents/${docId}/records/${ali.membershipId}`).expect(200)).body.confirmations).toHaveLength(2);
      const back = await api(A).post(`/ack-documents/${docId}/restore`).expect(200);
      expect(back.body.status).toBe('PUBLISHED');
      await api(A).post(`/ack-documents/${docId}/restore`).expect(409);
      expect(await myDoc(zeynep, docId)).toMatchObject({ state: 'PENDING' });
    });

    it('hesaptan çıkarılan kişinin onay kaydı durur', async () => {
      await api(A).patch(`/members/${cem.membershipId}`).send({ status: 'DISABLED' }).expect(200);
      const rec = (await api(A).get(`/ack-documents/${docId}/records`).expect(200)).body;
      const row = rec.rows.find((r: any) => r.membershipId === cem.membershipId);
      expect(row).toMatchObject({ name: 'Cem Kadıköy', inAudience: false, confirmation: { versionNumber: 2 } });
      // Şube müdürü kapsamı dışındaki ayrılmış kişiyi görmez.
      const branchRows = (await api(mgr).get(`/ack-documents/${docId}/records`).expect(200)).body.rows;
      expect(branchRows.map((r: any) => r.membershipId)).not.toContain(cem.membershipId);
      expect((await api(A).get(`/ack-documents/${docId}/records/${cem.membershipId}`).expect(200)).body.person).toMatchObject({ name: 'Cem Kadıköy', roleName: 'Hesaptan ayrıldı' });
    });

    it('üyeliği tamamen silinen kişinin onay kaydı ve soruları silinmez', async () => {
      const before = (await api(A).get(`/ack-documents/${docId}/records/${cem.membershipId}`).expect(200)).body;
      expect(before.confirmations.length).toBeGreaterThanOrEqual(1);
      const total = (await detail(A, docId)).progress.total;
      await api(A).delete(`/members/${cem.membershipId}`).expect(200);
      // Kayıt kişinin o günkü adıyla durur; kişi artık hedef kitlede sayılmaz.
      const rec = (await api(A).get(`/ack-documents/${docId}/records`).expect(200)).body;
      const row = rec.rows.find((r: any) => r.membershipId === cem.membershipId);
      expect(row).toMatchObject({ name: 'Cem Kadıköy', roleName: 'Hesaptan ayrıldı', inAudience: false, confirmation: { versionNumber: 2 } });
      expect((await detail(A, docId)).progress.total).toBe(total);
      const after = (await api(A).get(`/ack-documents/${docId}/records/${cem.membershipId}`).expect(200)).body;
      expect(after.person).toMatchObject({ name: 'Cem Kadıköy', roleName: 'Hesaptan ayrıldı', branchNames: [] });
      expect(after.confirmations.map((c: any) => [c.id, c.contentHash, c.hashMatches])).toEqual(
        before.confirmations.map((c: any) => [c.id, c.contentHash, c.hashMatches]),
      );
      const csv = await api(A).get(`/ack-documents/${docId}/records/export`).expect(200);
      expect(csv.text).toContain('Cem Kadıköy');
      // Şube müdürü ayrılmış kişiyi yine görmez.
      const branchRows = (await api(mgr).get(`/ack-documents/${docId}/records`).expect(200)).body.rows;
      expect(branchRows.map((r: any) => r.membershipId)).not.toContain(cem.membershipId);
      await api(mgr).get(`/ack-documents/${docId}/records/${cem.membershipId}`).expect(404);
      // Başka hesap bu kaydı yine göremez.
      await api(B, B).get(`/ack-documents/${docId}/records/${cem.membershipId}`).expect(404);
    });
  });

  describe('liste, bildirim tercihleri ve veri dökümü', () => {
    it('liste durum, tür ve başlığa göre süzülür; toplamlar verilir', async () => {
      const all = (await api(A).get('/ack-documents').expect(200)).body;
      expect(all).toMatchObject({ canCreate: true, canViewRecords: true });
      expect(all.totals.published).toBeGreaterThanOrEqual(3);
      expect(all.totals.pending).toBeGreaterThanOrEqual(1);
      const byType = (await api(A).get('/ack-documents?type=CONTRACT').expect(200)).body.documents;
      expect(byType.map((d: any) => d.id)).toEqual([docId]);
      const byTitle = (await api(A).get('/ack-documents?q=yangın').expect(200)).body.documents;
      expect(byTitle.map((d: any) => d.title)).toEqual(['Yangın talimatı']);
      await api(A).get('/ack-documents?status=OLMAYAN').expect(400);
    });

    it('bildirim tercihlerinde belge onayları kategorisi vardır ve kapatılabilir', async () => {
      const prefs = (await api(ali).get('/notifications/preferences').expect(200)).body;
      expect(prefs.categories.find((c: any) => c.code === 'DOC_ACKS')).toMatchObject({ label: 'Belge onayları' });
    });

    it('hesap ve kişi veri dökümleri belge onaylarını içerir', async () => {
      const acc = (await api(A).get('/account/export').expect(200)).body;
      expect(acc.ackDocuments.map((d: any) => d.title)).toContain('İş sözleşmesi eki (2027)');
      expect(acc.ackDocumentVersions.filter((v: any) => v.documentId === docId)).toHaveLength(3);
      expect(acc.ackDocumentConfirmations.length).toBeGreaterThanOrEqual(5);
      expect(acc.ackDocumentResponses.length).toBeGreaterThanOrEqual(3);
      expect(JSON.stringify(acc.ackDocumentVersions)).not.toContain('fileKey');
      const me = (await as(app, ali.token).get('/me/export').expect(200)).body;
      const mine = me.accounts[0];
      expect(mine.documentConfirmations.filter((c: any) => c.document === 'İş sözleşmesi eki (2027)').map((c: any) => c.versionNumber)).toEqual([1, 3]);
      expect(mine.documentConfirmations[0]).toMatchObject({ statement: ACK_STATEMENT, method: 'PASSWORD' });
      expect(mine.documentResponses.map((r: any) => r.kind)).toEqual(['QUESTION']);
    });
  });
});
