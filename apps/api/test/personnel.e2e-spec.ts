/**
 * 39. aşama: personel kartı ve özlük dosyası.
 *
 * Kişi listesi (arama, süzgeç, çalışan/pasif/ayrılan), kart ve sekmeleri,
 * işe giriş ve kıdem, "mesai aktif" anahtarı, özlük bilgileri (kimlik
 * numarası ve IBAN veritabanında şifreli, yanıtta maskeli), uyarı ve
 * teşekkür kayıtları, belge takibi ve bitiş bildirimi, kişinin kendi
 * dosyası ve düzeltme istekleri, davette doldurulan bilgiler, işten çıkış
 * ve geri alma, sahiplik devri. Hesaplar arası ayrım ve şube kapsamı her
 * bölümde ayrıca denenir.
 */
import { INestApplication } from '@nestjs/common';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from 'pg';
import request from 'supertest';

import { PersonnelDocumentsService } from '../src/personnel/personnel-documents.service';
import { addTillPerson, as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const DAY = 86_400_000;
const TZ = 'Europe/Istanbul';
const istDay = (offset: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + offset * DAY));

const TCKN = '10000000146';
const IBAN = 'TR330006100519786457841326';
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]), Buffer.alloc(64, 1)]);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');

interface Person {
  token: string;
  membershipId: string;
  email: string;
}

describe('personel kartı ve özlük dosyası', () => {
  let app: INestApplication;
  let db: Client;
  let uploadDir: string;
  let documents: PersonnelDocumentsService;
  let A: SignedUp;
  let B: SignedUp;
  let ownerId: string; // A hesabının sahibinin üyeliği
  let kadikoyId: string;
  let mgr: Person; // Merkez şube müdürü
  let kmgr: Person; // Kadıköy şube müdürü
  let ali: Person; // Merkez personeli
  let ayse: Person; // Merkez personeli
  let cem: Person; // Kadıköy personeli
  let roles: Record<string, string>;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const kinds = async (p: { token: string }, account = A) =>
    ((await api(p, account).get('/notifications?limit=100').expect(200)).body.items as { kind: string; title: string; body: string; link: string }[]);
  const audits = async (action: string, account = A) =>
    ((await api(account, account).get(`/account/audit-logs?action=${action}&limit=50`).expect(200)).body.items as { action: string; entityId: string; meta: any }[]);

  async function invite(roleName: string, units: object[], name: string, extra: object = {}): Promise<Person> {
    const email = uniqueEmail('ozluk');
    const inv = await api(A).post('/invitations').send({ email, roleId: roles[roleName], units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true, ...extra })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId, email };
  }

  beforeAll(async () => {
    uploadDir = mkdtempSync(join(tmpdir(), 'ozluk-'));
    process.env.UPLOAD_DIR = uploadDir;
    process.env.PERSONNEL_FILE_MAX_MB = '1';
    app = await createTestApp();
    documents = app.get(PersonnelDocumentsService);
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Özlük Kafe');
    B = await signup(app, 'Başka Restoran');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    const roleRows = (await api(A).get('/roles').expect(200)).body as { id: string; name: string }[];
    roles = Object.fromEntries(roleRows.map((r) => [r.name, r.id]));
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
    kmgr = await invite('Şube Müdürü', [{ branchId: kadikoyId }], 'Müdür Kadıköy');
    ali = await invite('Personel', [{ branchId: A.branchId }], 'Ali Çalışkan');
    ayse = await invite('Personel', [{ branchId: A.branchId }], 'Ayşe Işık');
    cem = await invite('Personel', [{ branchId: kadikoyId }], 'Cem Kadıköylü');
    const members = (await api(A).get('/members').expect(200)).body as { id: string; role: { isOwner: boolean } }[];
    ownerId = members.find((m) => m.role.isOwner)!.id;
  });

  afterAll(async () => {
    await db.end();
    await app.close();
    delete process.env.UPLOAD_DIR;
    delete process.env.PERSONNEL_FILE_MAX_MB;
    rmSync(uploadDir, { recursive: true, force: true });
  });

  // ---------------------------------------------------------------------------
  describe('yetki şablonları', () => {
    it('sahip üç özlük iznini, müdürler görme ve düzenlemeyi alır; hassas veri yalnızca sahipte', async () => {
      const rows = (await api(A).get('/roles').expect(200)).body as { name: string; permissions: { permission: string; scope: string }[] }[];
      const of = (name: string) => rows.find((r) => r.name === name)!.permissions.filter((p) => p.permission.startsWith('PERSONNEL_'));
      expect(of('Hesap Sahibi').map((p) => p.permission).sort()).toEqual(['PERSONNEL_MANAGE', 'PERSONNEL_SENSITIVE', 'PERSONNEL_VIEW']);
      expect(of('Şube Müdürü').map((p) => `${p.permission}:${p.scope}`).sort()).toEqual(['PERSONNEL_MANAGE:BRANCH', 'PERSONNEL_VIEW:BRANCH']);
      expect(of('İşletme Yöneticisi').map((p) => `${p.permission}:${p.scope}`).sort()).toEqual(['PERSONNEL_MANAGE:BUSINESS', 'PERSONNEL_VIEW:BUSINESS']);
      expect(of('Personel')).toEqual([]);
    });
  });

  // ---------------------------------------------------------------------------
  describe('kişi listesi', () => {
    it('sayaçlar, arama, rol ve şube süzgeci', async () => {
      const all = (await api(A).get('/personnel/people').expect(200)).body;
      expect(all.counts).toEqual({ active: 6, passive: 0, departed: 0, total: 6 });
      expect(all.people.map((p: any) => p.user.fullName)).toEqual(
        ['Ali Çalışkan', 'Ayşe Işık', 'Cem Kadıköylü', 'Hesap Sahibi', 'Müdür Kadıköy', 'Müdür Merkez'],
      );
      // Türkçe büyük/küçük harf: "IŞIK" küçük harfte "ışık" olur.
      const q = (await api(A).get(`/personnel/people?q=${encodeURIComponent('IŞIK')}`).expect(200)).body;
      expect(q.people.map((p: any) => p.user.fullName)).toEqual(['Ayşe Işık']);
      expect(q.counts.total).toBe(1);
      const byMail = (await api(A).get(`/personnel/people?q=${encodeURIComponent(cem.email)}`).expect(200)).body;
      expect(byMail.people).toHaveLength(1);
      const byRole = (await api(A).get(`/personnel/people?roleId=${roles['Personel']}`).expect(200)).body;
      expect(byRole.people).toHaveLength(3);
      const byBranch = (await api(A).get(`/personnel/people?branchId=${kadikoyId}`).expect(200)).body;
      expect(byBranch.people.map((p: any) => p.user.fullName)).toEqual(['Cem Kadıköylü', 'Müdür Kadıköy']);
      expect(byBranch.people[0].branches).toEqual([{ id: kadikoyId, name: 'Kadıköy', businessName: 'Özlük Kafe' }]);
    });

    it('şube müdürü yalnızca kendi şubesinin kişilerini görür; personel listeyi göremez', async () => {
      const mine = (await api(mgr).get('/personnel/people').expect(200)).body;
      expect(mine.people.map((p: any) => p.user.fullName)).toEqual(['Ali Çalışkan', 'Ayşe Işık', 'Müdür Merkez']);
      expect(mine.people.find((p: any) => p.id === mgr.membershipId).self).toBe(true);
      await api(ali).get('/personnel/people').expect(403);
    });

    it('başka hesap bu hesabın kişilerini göremez', async () => {
      const other = (await api(B, B).get('/personnel/people').expect(200)).body;
      expect(other.people).toHaveLength(1);
      await api(B, B).get(`/personnel/people/${ali.membershipId}`).expect(404);
      await api(B, B).get(`/personnel/people/${ali.membershipId}/profile`).expect(404);
      // Başka hesabın jetonuyla bu hesabı seçmek de olmaz.
      await api(B, A).get('/personnel/people').expect(403);
    });

    it('geçersiz süzgeç reddedilir', async () => {
      await api(A).get('/personnel/people?state=HEPSI').expect(400);
      await api(A).get('/personnel/people?roleId=abc').expect(400);
    });
  });

  // ---------------------------------------------------------------------------
  describe('kart ve sekmeler', () => {
    it('sahip bütün sekmeleri görür; prim modülü kapalıyken sekme kilitli gelir', async () => {
      const card = (await api(A).get(`/personnel/people/${ali.membershipId}`).expect(200)).body;
      expect(card.person.user.fullName).toBe('Ali Çalışkan');
      expect(card.person.state).toBe('ACTIVE');
      const tabs = Object.fromEntries(card.tabs.map((t: any) => [t.key, t]));
      expect(Object.keys(tabs)).toEqual(['overview', 'shifts', 'attendance', 'leaves', 'tasks', 'bonus', 'payments', 'records', 'documents', 'profile', 'account']);
      expect(tabs.bonus).toEqual({ key: 'bonus', state: 'locked', module: 'BONUS' });
      expect(card.can).toMatchObject({ manageAccount: true, depart: true, fileManage: true, sensitive: true, sensitiveManage: true, transferOwnership: true });

      await api(A).put('/modules/BONUS').send({ enabled: true }).expect(200);
      const open = (await api(A).get(`/personnel/people/${ali.membershipId}`).expect(200)).body;
      expect(open.tabs.find((t: any) => t.key === 'bonus')).toEqual({ key: 'bonus', state: 'open' });
      await api(A).put('/modules/BONUS').send({ enabled: false }).expect(200);
    });

    it('şube müdürü kendi şubesindeki kişinin kartını açar, hassas veri yetkisi yoktur', async () => {
      const card = (await api(mgr).get(`/personnel/people/${ali.membershipId}`).expect(200)).body;
      expect(card.can).toMatchObject({ fileView: true, fileManage: true, sensitive: false, sensitiveManage: false, transferOwnership: false });
      // Kapsam dışındaki kişi "yok" gibi görünür.
      await api(mgr).get(`/personnel/people/${cem.membershipId}`).expect(404);
      await api(mgr).get(`/personnel/people/${cem.membershipId}/overview`).expect(404);
    });

    it('kişi kendi kartını görür ama özlük sekmeleri yönetici görünümünde açılmaz', async () => {
      const card = (await api(ali).get(`/personnel/people/${ali.membershipId}`).expect(200)).body;
      expect(card.person.self).toBe(true);
      expect(card.can).toMatchObject({ manageAccount: false, depart: false, fileView: false, fileManage: false, recordsView: false });
      expect(card.tabs.map((t: any) => t.key)).not.toContain('records');
      await api(ali).get(`/personnel/people/${ayse.membershipId}`).expect(404);
    });

    it('müdür kendi kartında hesap bölümünü ve kendi kayıtlarını yönetemez', async () => {
      const card = (await api(mgr).get(`/personnel/people/${mgr.membershipId}`).expect(200)).body;
      expect(card.can).toMatchObject({ manageAccount: false, depart: false, fileView: true, fileManage: false, recordsView: false });
      await api(mgr).get(`/personnel/people/${mgr.membershipId}/records`).expect(403);
      await api(mgr).put(`/personnel/people/${mgr.membershipId}/profile`).send({ city: 'İzmir' }).expect(403);
    });

    it('genel görünüm bu haftanın günlerini ve özetleri verir', async () => {
      const start = new Date(Date.now() + 2 * 3600_000);
      await api(A)
        .post('/shifts')
        .send({ branchId: A.branchId, membershipId: ayse.membershipId, startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 4 * 3600_000).toISOString(), allowWarnings: true, allowUnavailable: true })
        .expect(201);
      const o = (await api(A).get(`/personnel/people/${ayse.membershipId}/overview`).expect(200)).body;
      expect(o.week.days).toHaveLength(7);
      expect(o.week.days[0].date).toBe(o.week.from);
      expect(new Date(`${o.week.from}T12:00:00Z`).getUTCDay()).toBe(1); // hafta pazartesi başlar
      const shiftDay = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(start);
      // Vardiya iki saat sonra: pazar gece yarısına denk gelmediyse bu haftanın içindedir.
      if (shiftDay <= o.week.to) {
        expect(o.week.plannedMinutes).toBe(240);
        expect(o.week.days.find((d: any) => d.date === shiftDay).shifts).toHaveLength(1);
      }
      expect(o.week.workedMinutes).toBe(0);
      expect(o.tasks).toEqual(expect.objectContaining({ open: 0 }));
      expect(o.leaves).toEqual(expect.objectContaining({ pending: 0 }));
    });
  });

  // ---------------------------------------------------------------------------
  describe('hesap bölümü: işe giriş, kıdem ve mesai', () => {
    it('işe giriş tarihi kıdemi hesaplar; geçersiz tarih reddedilir', async () => {
      const hired = istDay(-400);
      const res = (await api(mgr).patch(`/personnel/people/${ali.membershipId}/employment`).send({ hiredOn: hired }).expect(200)).body;
      expect(res.hiredOn).toBe(hired);
      expect(res.seniority.years).toBe(1);
      expect(res.seniority.totalDays).toBe(400);
      expect(res.seniority.text).toMatch(/^1 yıl/);
      await api(mgr).patch(`/personnel/people/${ali.membershipId}/employment`).send({ hiredOn: '2024-02-30' }).expect(400);
      await api(mgr).patch(`/personnel/people/${ali.membershipId}/employment`).send({ hiredOn: istDay(800) }).expect(400);
      await api(mgr).patch(`/personnel/people/${ali.membershipId}/employment`).send({ hiredOn: 'dün' }).expect(400);
      const log = (await audits('member.employment_updated'))[0];
      expect(log.entityId).toBe(ali.membershipId);
      expect(log.meta).toMatchObject({ hiredOnFrom: null, hiredOnTo: hired });
      // Eski üyeler ucunda da görünür.
      const members = (await api(A).get('/members').expect(200)).body as any[];
      expect(members.find((m) => m.id === ali.membershipId)).toMatchObject({ hiredOn: hired, shiftEnabled: true, leftOn: null });
    });

    it('kapsam ve yetki: personel, başka şubenin müdürü ve başka hesap değiştiremez', async () => {
      await api(ali).patch(`/personnel/people/${ayse.membershipId}/employment`).send({ shiftEnabled: false }).expect(403);
      await api(kmgr).patch(`/personnel/people/${ali.membershipId}/employment`).send({ shiftEnabled: false }).expect(404);
      await api(B, B).patch(`/personnel/people/${ali.membershipId}/employment`).send({ shiftEnabled: false }).expect(404);
      // Müdür kendi hesabını ve hesap sahibini değiştiremez.
      await api(mgr).patch(`/personnel/people/${mgr.membershipId}/employment`).send({ shiftEnabled: false }).expect(403);
      await api(mgr).patch(`/personnel/people/${ownerId}/employment`).send({ shiftEnabled: false }).expect(404);
    });

    it('mesai kapalıyken yeni vardiya yazılamaz ve kişi puantajda beklenmez; açılınca döner', async () => {
      const day = istDay(0);
      const sheet = async () =>
        ((await api(A).get(`/timesheet?from=${day}&to=${day}&branchId=${A.branchId}`).expect(200)).body.rows as { membershipId: string }[]).map((r) => r.membershipId);
      expect(await sheet()).toContain(ali.membershipId);

      const off = (await api(mgr).patch(`/personnel/people/${ali.membershipId}/employment`).send({ shiftEnabled: false }).expect(200)).body;
      expect(off.shiftEnabled).toBe(false);
      expect(off.futureShifts).toBe(0);
      expect(await sheet()).not.toContain(ali.membershipId);

      const start = new Date(Date.now() + 26 * 3600_000);
      const shift = { branchId: A.branchId, membershipId: ali.membershipId, startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 4 * 3600_000).toISOString(), allowWarnings: true, allowUnavailable: true };
      const denied = await api(mgr).post('/shifts').send(shift).expect(400);
      expect(denied.body.code).toBe('SHIFT_DISABLED');
      expect(denied.body.message).toContain('Ali Çalışkan için mesai kapalı');
      const staff = (await api(mgr).get(`/branches/${A.branchId}/staff`).expect(200)).body as any[];
      expect(staff.find((s) => s.membershipId === ali.membershipId).shiftEnabled).toBe(false);

      await api(mgr).patch(`/personnel/people/${ali.membershipId}/employment`).send({ shiftEnabled: true }).expect(200);
      await api(mgr).post('/shifts').send(shift).expect(201);
      expect(await sheet()).toContain(ali.membershipId);
      // Planlı vardiyası varken kapatılırsa vardiya silinmez, sayısı söylenir.
      const again = (await api(mgr).patch(`/personnel/people/${ali.membershipId}/employment`).send({ shiftEnabled: false }).expect(200)).body;
      expect(again.futureShifts).toBe(1);
      await api(mgr).patch(`/personnel/people/${ali.membershipId}/employment`).send({ shiftEnabled: true }).expect(200);
    });
  });

  // ---------------------------------------------------------------------------
  describe('özlük bilgileri ve hassas alanlar', () => {
    it('müdür düz alanları yazar; kimlik ve banka bilgisi için hassas veri yetkisi gerekir', async () => {
      const saved = (
        await api(mgr)
          .put(`/personnel/people/${ali.membershipId}/profile`)
          .send({ birthDate: '1994-05-17', nationality: 'tr', maritalStatus: 'SINGLE', city: ' İstanbul ', emergencyName: 'Veli Çalışkan', emergencyPhone: '0532 111 22 33', salaryDay: 5 })
          .expect(200)
      ).body;
      expect(saved).toMatchObject({ birthDate: '1994-05-17', nationality: 'TR', maritalStatus: 'SINGLE', city: 'İstanbul', emergencyName: 'Veli Çalışkan', salaryDay: 5 });
      expect(saved.emergencyPhone).toBeTruthy();
      expect(saved.age).toBeGreaterThanOrEqual(31);
      expect(saved.sensitive.nationalId).toEqual({ set: false, masked: null });
      await api(mgr).put(`/personnel/people/${ali.membershipId}/profile`).send({ iban: IBAN }).expect(403);
      await api(mgr).put(`/personnel/people/${ali.membershipId}/profile`).send({ nationalId: TCKN }).expect(403);
    });

    it('eğitim durumu, en yüksek eğitim ve son okul saklanır; listede olmayan seçenek reddedilir', async () => {
      const path = `/personnel/people/${ali.membershipId}/profile`;
      const education = { educationStatus: 'STUDENT', educationLevel: 'BACHELOR', lastSchool: 'Örnek Üniversitesi', childCount: 2 };
      await api(mgr).put(path).send(education).expect(200);
      expect((await api(mgr).get(path).expect(200)).body).toMatchObject(education);
      expect((await api(mgr).put(path).send({ educationStatus: 'TERK' }).expect(400)).body.message).toContain('Eğitim durumu seçeneği geçersiz.');
      expect((await api(mgr).put(path).send({ educationLevel: 'KURS' }).expect(400)).body.message).toContain('Eğitim seviyesi seçeneği geçersiz.');
      // Biri boşaltılınca öbürleri kalır.
      await api(mgr).put(path).send({ educationStatus: '' }).expect(200);
      expect((await api(mgr).get(path).expect(200)).body).toMatchObject({ ...education, educationStatus: null });
    });

    it('doğrulama: kimlik numarası, IBAN, yaş ve seçenekler', async () => {
      const put = (body: object) => api(A).put(`/personnel/people/${ali.membershipId}/profile`).send(body);
      expect((await put({ nationalId: '12345678901' }).expect(400)).body.message).toContain('kimlik');
      expect((await put({ iban: 'TR330006100519786457841327' }).expect(400)).body.message).toContain('IBAN');
      await put({ birthDate: istDay(-365 * 10) }).expect(400);
      await put({ maritalStatus: 'KARISIK' }).expect(400);
      await put({ salaryDay: 32 }).expect(400);
      // Sağlık verisi tutulmaz: böyle bir alan yoktur.
      await put({ bloodType: 'A+' }).expect(400);
      await put({ disability: 'yok' }).expect(400);
    });

    it('kimlik numarası ve IBAN veritabanında şifreli durur, yanıtta maskeli gelir', async () => {
      const saved = (await api(A).put(`/personnel/people/${ali.membershipId}/profile`).send({ nationalId: TCKN, iban: 'tr33 0006 1005 1978 6457 8413 26', bankName: 'Ziraat' }).expect(200)).body;
      expect(saved.sensitive.nationalId).toEqual({ set: true, masked: '•••••••••46' });
      expect(saved.sensitive.iban).toEqual({ set: true, masked: 'TR•• •••• •••• •••• •••• ••13 26' });
      expect(JSON.stringify(saved)).not.toContain(TCKN);
      expect(JSON.stringify(saved)).not.toContain(IBAN);

      const { rows } = await db.query('SELECT national_id_enc, iban_enc, to_jsonb(p)::text AS raw FROM member_profiles p WHERE membership_id = $1', [ali.membershipId]);
      expect(rows[0].national_id_enc).toMatch(/^e1\./);
      expect(rows[0].iban_enc).toMatch(/^e1\./);
      expect(rows[0].raw).not.toContain(TCKN);
      expect(rows[0].raw).not.toContain(IBAN);
      // Aynı değer iki kez şifrelenince farklı metin çıkar (rastgele başlangıç vektörü).
      await api(A).put(`/personnel/people/${ayse.membershipId}/profile`).send({ nationalId: TCKN }).expect(200);
      const other = await db.query('SELECT national_id_enc FROM member_profiles WHERE membership_id = $1', [ayse.membershipId]);
      expect(other.rows[0].national_id_enc).not.toBe(rows[0].national_id_enc);
      await api(A).put(`/personnel/people/${ayse.membershipId}/profile`).send({ nationalId: null }).expect(200);

      // İşlem kaydında yalnızca alan adları vardır.
      const logs = await audits('personnel.profile_updated');
      expect(logs[0].meta.fields).toEqual(['nationalId']);
      expect(JSON.stringify(logs)).not.toContain(TCKN);
      expect(JSON.stringify(logs)).not.toContain(IBAN);
    });

    it('açık değer yalnızca hassas veri yetkisiyle ve kayda geçerek görülür', async () => {
      const masked = (await api(mgr).get(`/personnel/people/${ali.membershipId}/profile`).expect(200)).body;
      expect(masked.sensitive.iban.masked).toBe('TR•• •••• •••• •••• •••• ••13 26');
      expect(masked.sensitive.iban.value).toBeUndefined();
      await api(mgr).get(`/personnel/people/${ali.membershipId}/profile?reveal=true`).expect(403);

      const before = (await audits('personnel.sensitive_viewed')).length;
      const open = (await api(A).get(`/personnel/people/${ali.membershipId}/profile?reveal=true`).expect(200)).body;
      expect(open.sensitive.nationalId.value).toBe(TCKN);
      expect(open.sensitive.iban.value).toBe(IBAN);
      const logs = await audits('personnel.sensitive_viewed');
      expect(logs).toHaveLength(before + 1);
      expect(logs[0].entityId).toBe(ali.membershipId);
      expect(logs[0].meta.fields).toEqual(['nationalId', 'iban']);
      expect(JSON.stringify(logs)).not.toContain(TCKN);
    });

    it('şifreli değer başka kişinin satırına kopyalanırsa açılmaz', async () => {
      await api(A).put(`/personnel/people/${ayse.membershipId}/profile`).send({ city: 'Ankara' }).expect(200);
      await db.query(
        'UPDATE member_profiles SET iban_enc = (SELECT iban_enc FROM member_profiles WHERE membership_id = $1) WHERE membership_id = $2',
        [ali.membershipId, ayse.membershipId],
      );
      const open = (await api(A).get(`/personnel/people/${ayse.membershipId}/profile?reveal=true`).expect(200)).body;
      expect(open.sensitive.iban).toEqual({ set: true, masked: '••••', value: null });
      await db.query('UPDATE member_profiles SET iban_enc = NULL WHERE membership_id = $1', [ayse.membershipId]);
    });

    it('özel rol: şube kapsamında hassas veri izni yalnızca o şubenin kişilerinde geçerlidir', async () => {
      const role = await api(A)
        .post('/roles')
        .send({
          name: 'İK Sorumlusu',
          permissions: ['MEMBER_VIEW', 'PERSONNEL_VIEW', 'PERSONNEL_MANAGE', 'PERSONNEL_SENSITIVE'].map((permission) => ({ permission, scope: 'BRANCH' })),
        })
        .expect(201);
      roles['İK Sorumlusu'] = role.body.id;
      const ik = await invite('İK Sorumlusu', [{ branchId: A.branchId }], 'İnsan Kaynakları');
      const open = (await api(ik).get(`/personnel/people/${ali.membershipId}/profile?reveal=true`).expect(200)).body;
      expect(open.sensitive.iban.value).toBe(IBAN);
      await api(ik).get(`/personnel/people/${cem.membershipId}/profile`).expect(404);
      // Kendi dosyasını yönetici olarak değiştiremez.
      await api(ik).put(`/personnel/people/${ik.membershipId}/profile`).send({ iban: IBAN }).expect(403);
      await api(A).delete(`/members/${ik.membershipId}`).expect(200);
    });

    it('başka şubenin müdürü ve personel özlük bilgilerine erişemez', async () => {
      await api(kmgr).get(`/personnel/people/${ali.membershipId}/profile`).expect(404);
      await api(kmgr).put(`/personnel/people/${ali.membershipId}/profile`).send({ city: 'Bursa' }).expect(404);
      await api(ali).get(`/personnel/people/${ayse.membershipId}/profile`).expect(403);
      await api(ali).get(`/personnel/people/${ali.membershipId}/profile`).expect(403);
    });
  });

  // ---------------------------------------------------------------------------
  describe('fotoğraf', () => {
    it('kişi kendi fotoğrafını yükler, yöneticisi görür; tür ve boyut denetlenir', async () => {
      await api(ali).post(`/personnel/people/${ali.membershipId}/photo`).attach('file', Buffer.from('<svg></svg>'), { filename: 'x.jpg', contentType: 'image/jpeg' }).expect(400);
      await api(ali).post(`/personnel/people/${ali.membershipId}/photo`).attach('file', PDF, 'a.pdf').expect(400);
      const big = Buffer.concat([JPEG, Buffer.alloc(1024 * 1024 + 10, 2)]);
      await api(ali).post(`/personnel/people/${ali.membershipId}/photo`).attach('file', big, 'b.jpg').expect(413);
      const up = (await api(ali).post(`/personnel/people/${ali.membershipId}/photo`).attach('file', JPEG, 'ben.jpg').expect(200)).body;
      expect(up).toEqual({ hasPhoto: true });
      const got = await api(mgr).get(`/personnel/people/${ali.membershipId}/photo`).expect(200);
      expect(got.headers['content-type']).toBe('image/jpeg');
      expect(got.headers['x-content-type-options']).toBe('nosniff');
      expect(Buffer.compare(got.body, JPEG)).toBe(0);
      const list = (await api(mgr).get('/personnel/people').expect(200)).body;
      expect(list.people.find((p: any) => p.id === ali.membershipId).hasPhoto).toBe(true);
    });

    it('başkası değiştiremez; kapsam dışı ve başka hesap göremez', async () => {
      await api(ayse).post(`/personnel/people/${ali.membershipId}/photo`).attach('file', JPEG, 'a.jpg').expect(404);
      await api(kmgr).get(`/personnel/people/${ali.membershipId}/photo`).expect(404);
      await api(B, B).get(`/personnel/people/${ali.membershipId}/photo`).expect(404);
      await api(kmgr).delete(`/personnel/people/${ali.membershipId}/photo`).expect(404);
      // Yeni fotoğraf eskisinin dosyasını siler.
      await api(mgr).post(`/personnel/people/${ali.membershipId}/photo`).attach('file', JPEG, 'yeni.jpg').expect(200);
      expect(readdirSync(join(uploadDir, A.accountId, 'personnel', ali.membershipId))).toHaveLength(1);
      await api(mgr).delete(`/personnel/people/${ali.membershipId}/photo`).expect(200);
      await api(mgr).get(`/personnel/people/${ali.membershipId}/photo`).expect(404);
      expect(readdirSync(join(uploadDir, A.accountId, 'personnel', ali.membershipId))).toHaveLength(0);
    });
  });

  // ---------------------------------------------------------------------------
  describe('uyarı, ikaz, teşekkür ve notlar', () => {
    let warningId: string;
    let noteId: string;

    it('müdür kayıt ekler; kişiye açık kayıt bildirim gönderir, gizli not göndermez', async () => {
      const w = await api(mgr)
        .post(`/personnel/people/${ali.membershipId}/records`)
        .send({ kind: 'WARNING', occurredOn: istDay(-1), title: 'Geç kalma', body: 'Üç gün üst üste geç geldi.', visibleToMember: true })
        .expect(201);
      warningId = w.body.id;
      expect(w.body).toMatchObject({ kind: 'WARNING', title: 'Geç kalma', visibleToMember: true, createdByName: 'Müdür Merkez', seenAt: null });
      const n = await api(mgr)
        .post(`/personnel/people/${ali.membershipId}/records`)
        .send({ kind: 'NOTE', occurredOn: istDay(0), title: 'Deneme süresi görüşmesi' })
        .expect(201);
      noteId = n.body.id;
      expect(n.body.visibleToMember).toBe(false);
      const got = (await kinds(ali)).filter((k) => k.kind === 'PERSONNEL_RECORD_ADDED');
      expect(got).toHaveLength(1);
      expect(got[0].link).toBe('/m/dosyam');
      await api(mgr).post(`/personnel/people/${ali.membershipId}/records`).send({ kind: 'COMMENDATION', occurredOn: istDay(2), title: 'Erken teşekkür' }).expect(400);
      await api(mgr).post(`/personnel/people/${ali.membershipId}/records`).send({ kind: 'CEZA', occurredOn: istDay(0), title: 'x' }).expect(400);
    });

    it('liste türe göre sayar ve süzer', async () => {
      const all = (await api(A).get(`/personnel/people/${ali.membershipId}/records`).expect(200)).body;
      expect(all.records.map((r: any) => r.title)).toEqual(['Deneme süresi görüşmesi', 'Geç kalma']);
      expect(all.counts).toMatchObject({ NOTE: 1, WARNING: 1, REPRIMAND: 0, COMMENDATION: 0 });
      const onlyWarnings = (await api(A).get(`/personnel/people/${ali.membershipId}/records?kind=WARNING`).expect(200)).body;
      expect(onlyWarnings.records).toHaveLength(1);
    });

    it('kişi yalnızca kendisine açık kaydı görür; ilk görüşte görüldü işaretlenir', async () => {
      const mine = (await api(ali).get('/personnel/my-file').expect(200)).body;
      expect(mine.records.map((r: any) => r.title)).toEqual(['Geç kalma']);
      expect(mine.records[0].isNew).toBe(true);
      const again = (await api(ali).get('/personnel/my-file').expect(200)).body;
      expect(again.records[0].isNew).toBe(false);
      const seen = (await api(mgr).get(`/personnel/people/${ali.membershipId}/records`).expect(200)).body.records.find((r: any) => r.id === warningId);
      expect(seen.seenAt).not.toBeNull();
    });

    it('yetki: personel, başka şubenin müdürü ve başka hesap göremez, değiştiremez', async () => {
      await api(ali).get(`/personnel/people/${ayse.membershipId}/records`).expect(403);
      await api(kmgr).get(`/personnel/people/${ali.membershipId}/records`).expect(404);
      await api(kmgr).patch(`/personnel/records/${warningId}`).send({ title: 'Değişti' }).expect(404);
      await api(kmgr).delete(`/personnel/records/${warningId}`).expect(404);
      await api(B, B).get(`/personnel/people/${ali.membershipId}/records`).expect(404);
      await api(B, B).patch(`/personnel/records/${warningId}`).send({ title: 'Değişti' }).expect(404);
      await api(B, B).delete(`/personnel/records/${noteId}`).expect(404);
    });

    it('güncelleme ve silme işlem kaydına yazılır', async () => {
      const up = (await api(mgr).patch(`/personnel/records/${noteId}`).send({ kind: 'COMMENDATION', title: 'Yoğun günde destek', visibleToMember: true }).expect(200)).body;
      expect(up).toMatchObject({ kind: 'COMMENDATION', title: 'Yoğun günde destek', visibleToMember: true });
      expect((await kinds(ali)).filter((k) => k.kind === 'PERSONNEL_RECORD_ADDED')).toHaveLength(2);
      await api(mgr).delete(`/personnel/records/${warningId}`).expect(200);
      const left = (await api(mgr).get(`/personnel/people/${ali.membershipId}/records`).expect(200)).body;
      expect(left.records.map((r: any) => r.id)).toEqual([noteId]);
      expect((await audits('personnel.record_deleted'))[0].entityId).toBe(warningId);
      // Kayıt metni işlem kaydına yazılmaz.
      expect(JSON.stringify(await audits('personnel.record_created'))).not.toContain('Üç gün üst üste');
    });
  });

  // ---------------------------------------------------------------------------
  describe('belge türleri, belgeler ve bitiş takibi', () => {
    let hygieneId: string;
    let contractId: string;
    let docId: string;

    it('belge türlerini hesap ya da işletme kapsamındaki yetkili tanımlar', async () => {
      const h = await api(A).post('/personnel/document-types').send({ name: 'Hijyen Belgesi', warnDays: 30, required: true }).expect(201);
      hygieneId = h.body.id;
      expect(h.body).toMatchObject({ name: 'Hijyen Belgesi', hasExpiry: true, warnDays: 30, required: true, archived: false, documentCount: 0 });
      const c = await api(A).post('/personnel/document-types').send({ name: 'İş Sözleşmesi', hasExpiry: false }).expect(201);
      contractId = c.body.id;
      expect((await api(A).post('/personnel/document-types').send({ name: 'hijyen belgesi' }).expect(409)).body.message).toContain('zaten var');
      await api(A).post('/personnel/document-types').send({ name: 'X', warnDays: 400 }).expect(400);
      // Şube müdürü türleri görür ama tanımlayamaz.
      expect((await api(mgr).get('/personnel/document-types').expect(200)).body).toHaveLength(2);
      await api(mgr).post('/personnel/document-types').send({ name: 'Ehliyet' }).expect(403);
      await api(mgr).patch(`/personnel/document-types/${hygieneId}`).send({ warnDays: 10 }).expect(403);
      await api(ali).get('/personnel/document-types').expect(403);
      // Başka hesap bu türleri görmez, değiştiremez, kendi belgesinde kullanamaz.
      expect((await api(B, B).get('/personnel/document-types').expect(200)).body).toEqual([]);
      await api(B, B).patch(`/personnel/document-types/${hygieneId}`).send({ name: 'Ele geçti' }).expect(404);
      const bMembers = (await api(B, B).get('/members').expect(200)).body as any[];
      await api(B, B).post(`/personnel/people/${bMembers[0].id}/documents`).send({ typeId: hygieneId, expiresOn: istDay(90) }).expect(400);
    });

    it('belge eklenir; bitiş tarihi kuralları denetlenir', async () => {
      const post = (body: object) => api(mgr).post(`/personnel/people/${ali.membershipId}/documents`).send(body);
      expect((await post({ typeId: hygieneId }).expect(400)).body.message).toContain('bitiş tarihi gerekli');
      await post({ typeId: hygieneId, issuedOn: istDay(-10), expiresOn: istDay(-20) }).expect(400);
      await post({ typeId: hygieneId, issuedOn: istDay(5), expiresOn: istDay(50) }).expect(400);
      const d = (await post({ typeId: hygieneId, number: 'HJ-2024-17', issuedOn: istDay(-355), expiresOn: istDay(10), note: 'İlçe sağlık müdürlüğü' }).expect(201)).body;
      docId = d.id;
      expect(d).toMatchObject({ typeName: 'Hijyen Belgesi', number: 'HJ-2024-17', status: 'EXPIRING', daysLeft: 10, hasFile: false });
      const c = (await post({ typeId: contractId, issuedOn: istDay(-400) }).expect(201)).body;
      expect(c).toMatchObject({ status: 'NO_EXPIRY', daysLeft: null });
      const list = (await api(mgr).get(`/personnel/people/${ali.membershipId}/documents`).expect(200)).body;
      expect(list.documents.map((x: any) => x.typeName)).toEqual(['Hijyen Belgesi', 'İş Sözleşmesi']);
      expect(list.missing).toEqual([]);
      const ayseDocs = (await api(mgr).get(`/personnel/people/${ayse.membershipId}/documents`).expect(200)).body;
      expect(ayseDocs.missing).toEqual([{ typeId: hygieneId, typeName: 'Hijyen Belgesi' }]);
    });

    it('dosya yüklenir, yetkili ve belgenin sahibi indirir; tür denetlenir', async () => {
      await api(mgr).post(`/personnel/documents/${docId}/file`).attach('file', Buffer.from('MZ\x90\x00 çalıştırılabilir'), 'belge.pdf').expect(400);
      const up = (await api(mgr).post(`/personnel/documents/${docId}/file`).attach('file', PDF, 'hijyen belgesi.pdf').expect(200)).body;
      expect(up).toMatchObject({ hasFile: true, fileName: 'hijyen belgesi.pdf', fileMime: 'application/pdf', fileSize: PDF.length });
      const got = await api(mgr).get(`/personnel/documents/${docId}/file`).buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      }).expect(200);
      expect(got.headers['content-type']).toBe('application/pdf');
      expect(got.headers['cache-control']).toBe('private, no-store');
      expect(Buffer.compare(got.body, PDF)).toBe(0);
      await api(ali).get(`/personnel/documents/${docId}/file`).expect(200);
      await api(ayse).get(`/personnel/documents/${docId}/file`).expect(404);
      await api(kmgr).get(`/personnel/documents/${docId}/file`).expect(404);
      await api(B, B).get(`/personnel/documents/${docId}/file`).expect(404);
      // Dosya yolu yanıtlarda ve veritabanı dışında görünmez.
      expect(JSON.stringify(up)).not.toContain('personnel/');
    });

    it('yetki: personel ekleyemez; başka şube ve başka hesap dokunamaz', async () => {
      await api(ali).post(`/personnel/people/${ali.membershipId}/documents`).send({ typeId: contractId }).expect(403);
      await api(kmgr).post(`/personnel/people/${ali.membershipId}/documents`).send({ typeId: contractId }).expect(404);
      await api(kmgr).patch(`/personnel/documents/${docId}`).send({ note: 'x' }).expect(404);
      await api(kmgr).delete(`/personnel/documents/${docId}`).expect(404);
      await api(B, B).patch(`/personnel/documents/${docId}`).send({ note: 'x' }).expect(404);
      await api(B, B).delete(`/personnel/documents/${docId}`).expect(404);
      await api(B, B).post(`/personnel/documents/${docId}/file`).attach('file', PDF, 'a.pdf').expect(404);
    });

    it('takip listesi süresi yaklaşan, dolan ve eksik belgeleri gösterir', async () => {
      await api(kmgr).post(`/personnel/people/${cem.membershipId}/documents`).send({ typeId: hygieneId, issuedOn: istDay(-400), expiresOn: istDay(-5) }).expect(201);
      const t = (await api(A).get('/personnel/documents/tracking').expect(200)).body;
      expect(t.summary).toMatchObject({ expired: 1, expiring: 1, missing: 4, people: 6 });
      expect(t.rows[0]).toMatchObject({ personName: 'Cem Kadıköylü', status: 'EXPIRED', daysLeft: -5 });
      expect(t.rows.filter((r: any) => r.status === 'MISSING').map((r: any) => r.personName)).toEqual(['Ayşe Işık', 'Hesap Sahibi', 'Müdür Kadıköy', 'Müdür Merkez']);
      expect(t.rows[t.rows.length - 1]).toMatchObject({ personName: 'Ali Çalışkan', status: 'EXPIRING', daysLeft: 10, hasFile: true });
      // Şube müdürü yalnızca kendi şubesini görür.
      const mine = (await api(mgr).get('/personnel/documents/tracking?status=ALL').expect(200)).body;
      expect([...new Set(mine.rows.map((r: any) => r.personName))].sort()).toEqual(['Ali Çalışkan', 'Ayşe Işık', 'Müdür Merkez']);
      const expired = (await api(A).get(`/personnel/documents/tracking?status=EXPIRED&branchId=${kadikoyId}`).expect(200)).body;
      expect(expired.rows).toHaveLength(1);
      await api(ali).get('/personnel/documents/tracking').expect(403);
      // Başka hesap bu belgeleri görmez.
      const other = (await api(B, B).get('/personnel/documents/tracking?status=ALL').expect(200)).body;
      expect(other.rows).toEqual([]);
      // Kişi listesinde özet.
      const people = (await api(A).get('/personnel/people').expect(200)).body.people;
      expect(people.find((p: any) => p.id === ali.membershipId).documents).toEqual({ total: 2, expired: 0, expiring: 1, missing: 0 });
      expect(people.find((p: any) => p.id === cem.membershipId).documents).toMatchObject({ expired: 1 });
    });

    it('bitiş bildirimi yöneticilere ve kişiye bir kez gider; belge yenilenince yeniden uyarır', async () => {
      const sent = await documents.notifyAccount(A.accountId);
      expect(sent).toBeGreaterThanOrEqual(4);
      const aliGot = (await kinds(ali)).filter((k) => k.kind.startsWith('PERSONNEL_DOCUMENT_'));
      expect(aliGot).toHaveLength(1);
      expect(aliGot[0]).toMatchObject({ kind: 'PERSONNEL_DOCUMENT_EXPIRING', title: 'Hijyen Belgesi belgenizin süresi 10 gün sonra doluyor', link: '/m/dosyam' });
      const mgrGot = (await kinds(mgr)).filter((k) => k.kind.startsWith('PERSONNEL_DOCUMENT_'));
      expect(mgrGot.map((k) => k.title)).toEqual(['Ali Çalışkan: Hijyen Belgesi belgesinin süresi 10 gün sonra doluyor']);
      expect(mgrGot[0].link).toBe(`/panel/kisiler/${ali.membershipId}?sekme=belgeler`);
      // Kadıköy müdürü yalnızca kendi şubesindeki kişinin belgesini öğrenir.
      const kmgrGot = (await kinds(kmgr)).filter((k) => k.kind.startsWith('PERSONNEL_DOCUMENT_'));
      expect(kmgrGot.map((k) => k.title)).toEqual(['Cem Kadıköylü: Hijyen Belgesi belgesinin süresi doldu']);
      expect((await kinds(cem)).filter((k) => k.kind === 'PERSONNEL_DOCUMENT_EXPIRED')).toHaveLength(1);
      // İkinci çalışmada yeni bildirim yok.
      expect(await documents.notifyAccount(A.accountId)).toBe(0);
      // Süre dolunca "doldu" bildirimi ayrıca gider.
      expect(await documents.notifyAccount(A.accountId, new Date(Date.now() + 12 * DAY))).toBeGreaterThanOrEqual(2);
      expect((await kinds(ali)).filter((k) => k.kind === 'PERSONNEL_DOCUMENT_EXPIRED')).toHaveLength(1);
      expect(await documents.notifyAccount(A.accountId, new Date(Date.now() + 12 * DAY))).toBe(0);
      // Belge yenilenir: durum geçerli olur, yeni bitişe yaklaşınca yeniden uyarılır.
      const renewed = (await api(mgr).patch(`/personnel/documents/${docId}`).send({ issuedOn: istDay(0), expiresOn: istDay(365) }).expect(200)).body;
      expect(renewed).toMatchObject({ status: 'VALID', daysLeft: 365 });
      expect(await documents.notifyAccount(A.accountId)).toBe(0);
      expect(await documents.notifyAccount(A.accountId, new Date(Date.now() + 340 * DAY))).toBeGreaterThanOrEqual(2);
      // Zamanlayıcının hesapları bulduğu yol (hesaplar arası güvenli işlev) çalışır. Ortak test
      // veritabanında başka dosyaların hesapları da olabilir (demo kurulumu gibi): ilk tur onların
      // bekleyen bildirimlerini gönderir, bu hesaba yeni bildirim gitmez; ikinci tur hiçbir şey göndermez.
      const before = (await kinds(mgr)).length;
      await documents.notifyDue();
      expect((await kinds(mgr)).length).toBe(before);
      expect(await documents.notifyDue()).toBe(0);
      // Başka hesaba hiçbir belge bildirimi gitmez.
      expect((await kinds(B, B)).filter((k) => k.kind.startsWith('PERSONNEL_'))).toEqual([]);
    });

    it('tür kaldırılınca takipten çıkar, kişinin kartında kalır; silinen belgenin dosyası da silinir', async () => {
      await api(A).delete(`/personnel/document-types/${contractId}`).expect(200);
      expect((await api(A).get('/personnel/document-types').expect(200)).body.map((t: any) => t.name)).toEqual(['Hijyen Belgesi']);
      expect((await api(A).get('/personnel/document-types?includeArchived=true').expect(200)).body).toHaveLength(2);
      await api(mgr).post(`/personnel/people/${ayse.membershipId}/documents`).send({ typeId: contractId }).expect(400);
      const list = (await api(mgr).get(`/personnel/people/${ali.membershipId}/documents`).expect(200)).body;
      expect(list.documents).toHaveLength(2);
      const dir = join(uploadDir, A.accountId, 'personnel', ali.membershipId);
      expect(readdirSync(dir)).toHaveLength(1);
      await api(mgr).delete(`/personnel/documents/${docId}`).expect(200);
      expect(readdirSync(dir)).toHaveLength(0);
      await api(mgr).get(`/personnel/documents/${docId}/file`).expect(404);
    });
  });

  // ---------------------------------------------------------------------------
  describe('kişinin kendi dosyası ve düzeltme istekleri', () => {
    let changeId: string;

    it('kişi dosyasını görür: hassas alanlar kendisine de maskelidir', async () => {
      const mine = (await api(ali).get('/personnel/my-file').expect(200)).body;
      expect(mine.person.user.fullName).toBe('Ali Çalışkan');
      expect(mine.person.hiredOn).toBe(istDay(-400));
      expect(mine.profile.city).toBe('İstanbul');
      expect(mine.profile.sensitive.iban).toEqual({ set: true, masked: 'TR•• •••• •••• •••• •••• ••13 26' });
      expect(JSON.stringify(mine)).not.toContain(IBAN);
      expect(JSON.stringify(mine)).not.toContain(TCKN);
      expect(mine.pendingChange).toBeNull();
      expect(mine.missingDocuments).toEqual([{ typeId: expect.any(String), typeName: 'Hijyen Belgesi' }]);
    });

    it('düzeltme gönderir: aynı kalan alanlar isteğe girmez, yöneticilere bildirim gider', async () => {
      await api(ali).post('/personnel/my-file/changes').send({}).expect(400);
      expect((await api(ali).post('/personnel/my-file/changes').send({ city: 'İstanbul' }).expect(400)).body.message).toContain('değişiklik yok');
      await api(ali).post('/personnel/my-file/changes').send({ iban: 'TR00' }).expect(400);
      const ch = (
        await api(ali)
          .post('/personnel/my-file/changes')
          .send({ city: 'İstanbul', district: 'Kadıköy', addressLine: 'Moda Cad. No: 5', iban: 'TR320010009999901234567890', note: 'Taşındım, bankam değişti' })
          .expect(200)
      ).body;
      changeId = ch.id;
      expect(ch.status).toBe('PENDING');
      expect(ch.fields.map((f: any) => f.field)).toEqual(['addressLine', 'district', 'iban']);
      expect(ch.items.find((i: any) => i.field === 'iban')).toMatchObject({ sensitive: true, from: 'TR•• •••• •••• •••• •••• ••13 26', to: 'TR•• •••• •••• •••• •••• ••78 90' });
      // Bekleyen istekte de hassas değer şifrelidir.
      const { rows } = await db.query('SELECT to_jsonb(c)::text AS raw, sensitive_enc FROM member_profile_changes c WHERE id = $1', [changeId]);
      expect(rows[0].sensitive_enc).toMatch(/^e1\./);
      expect(rows[0].raw).not.toContain('TR320010009999901234567890');
      // Bildirim: şube müdürü ve hesap sahibi; kişinin kendisi ve başka şube değil.
      expect((await kinds(mgr)).filter((k) => k.kind === 'PERSONNEL_CHANGE_SUBMITTED').map((k) => k.title)).toEqual(['Ali Çalışkan özlük bilgilerinde düzeltme istedi']);
      expect((await kinds(A)).filter((k) => k.kind === 'PERSONNEL_CHANGE_SUBMITTED')).toHaveLength(1);
      expect((await kinds(kmgr)).filter((k) => k.kind === 'PERSONNEL_CHANGE_SUBMITTED')).toHaveLength(0);
      // İkinci gönderim aynı isteğe eklenir, yeniden bildirim gitmez.
      const more = (await api(ali).post('/personnel/my-file/changes').send({ postalCode: '34710' }).expect(200)).body;
      expect(more.id).toBe(changeId);
      expect(more.fields.map((f: any) => f.field)).toEqual(['addressLine', 'district', 'postalCode', 'iban']);
      expect((await kinds(mgr)).filter((k) => k.kind === 'PERSONNEL_CHANGE_SUBMITTED')).toHaveLength(1);
      expect((await api(mgr).get('/personnel/people').expect(200)).body.people.find((p: any) => p.id === ali.membershipId).pendingChange).toBe(true);
    });

    it('kuyruk kapsamla sınırlıdır; hassas değerler maskeli, açık hali yetki ister', async () => {
      const q = (await api(mgr).get('/personnel/change-requests').expect(200)).body.changes;
      expect(q).toHaveLength(1);
      expect(q[0].person.fullName).toBe('Ali Çalışkan');
      expect(q[0].can).toEqual({ decide: true, decideSensitive: false, reveal: false });
      expect(q[0].items.find((i: any) => i.field === 'district')).toMatchObject({ from: null, to: 'Kadıköy' });
      expect(JSON.stringify(q)).not.toContain('TR320010009999901234567890');
      expect((await api(kmgr).get('/personnel/change-requests').expect(200)).body.changes).toEqual([]);
      expect((await api(B, B).get('/personnel/change-requests').expect(200)).body.changes).toEqual([]);
      await api(kmgr).get(`/personnel/change-requests/${changeId}`).expect(404);
      await api(B, B).get(`/personnel/change-requests/${changeId}`).expect(404);
      await api(ali).get('/personnel/change-requests').expect(403);
      await api(mgr).get(`/personnel/change-requests/${changeId}?reveal=true`).expect(403);
      const open = (await api(A).get(`/personnel/change-requests/${changeId}?reveal=true`).expect(200)).body;
      expect(open.items.find((i: any) => i.field === 'iban')).toMatchObject({ from: IBAN, to: 'TR320010009999901234567890' });
    });

    it('hassas veri yetkisi olmayan müdür düz alanları onaylar; banka bilgisi yetkiliyi bekler', async () => {
      await api(kmgr).post(`/personnel/change-requests/${changeId}/approve`).send({}).expect(404);
      await api(B, B).post(`/personnel/change-requests/${changeId}/approve`).send({}).expect(404);
      await api(ali).post(`/personnel/change-requests/${changeId}/approve`).send({}).expect(403);
      await api(mgr).post(`/personnel/change-requests/${changeId}/approve`).send({ fields: ['iban'] }).expect(403);
      await api(mgr).post(`/personnel/change-requests/${changeId}/approve`).send({ fields: ['salaryDay'] }).expect(400);
      const res = (await api(mgr).post(`/personnel/change-requests/${changeId}/approve`).send({ fields: ['addressLine', 'district'], note: 'Adres güncellendi' }).expect(200)).body;
      expect(res.applied).toEqual(['addressLine', 'district']);
      expect(res.declined).toEqual(['postalCode']);
      expect(res.carried).toEqual(['iban']);
      expect(res.change.status).toBe('APPROVED');
      await api(mgr).post(`/personnel/change-requests/${changeId}/approve`).send({}).expect(409);
      const profile = (await api(mgr).get(`/personnel/people/${ali.membershipId}/profile`).expect(200)).body;
      expect(profile).toMatchObject({ addressLine: 'Moda Cad. No: 5', district: 'Kadıköy', postalCode: null });
      expect(profile.sensitive.iban.masked).toBe('TR•• •••• •••• •••• •••• ••13 26');
      // Karar verilen istekte değerler silinir, alan adları kalır.
      const { rows } = await db.query('SELECT changes, sensitive_enc, applied_fields FROM member_profile_changes WHERE id = $1', [changeId]);
      expect(rows[0]).toMatchObject({ changes: {}, sensitive_enc: null, applied_fields: ['addressLine', 'district'] });
      const got = (await kinds(ali)).find((k) => k.kind === 'PERSONNEL_CHANGE_APPROVED')!;
      expect(got.body).toBe('Onaylanan: Adres, İlçe. İşlenmeyen: Posta kodu. Onay bekleyen: IBAN.');

      // Kalan IBAN yeni bir bekleyen istekte durur; hesap sahibi onaylar.
      const pending = (await api(A).get('/personnel/change-requests').expect(200)).body.changes;
      expect(pending).toHaveLength(1);
      expect(pending[0].id).toBe(res.carriedChangeId);
      expect(pending[0].fields.map((f: any) => f.field)).toEqual(['iban']);
      await api(mgr).post(`/personnel/change-requests/${res.carriedChangeId}/approve`).send({}).expect(403);
      const done = (await api(A).post(`/personnel/change-requests/${res.carriedChangeId}/approve`).send({}).expect(200)).body;
      expect(done.applied).toEqual(['iban']);
      const open = (await api(A).get(`/personnel/people/${ali.membershipId}/profile?reveal=true`).expect(200)).body;
      expect(open.sensitive.iban.value).toBe('TR320010009999901234567890');
      const logs = await audits('personnel.change_decided');
      expect(logs[0].meta).toMatchObject({ decision: 'APPROVED', applied: ['iban'] });
      expect(JSON.stringify(logs)).not.toContain('TR320010009999901234567890');
    });

    it('ret neden ister; kişi isteğini geri çekebilir', async () => {
      const ch = (await api(ali).post('/personnel/my-file/changes').send({ maritalStatus: 'MARRIED', childCount: 1 }).expect(200)).body;
      await api(mgr).post(`/personnel/change-requests/${ch.id}/reject`).send({}).expect(400);
      await api(kmgr).post(`/personnel/change-requests/${ch.id}/reject`).send({ note: 'Olmaz' }).expect(404);
      const rej = (await api(mgr).post(`/personnel/change-requests/${ch.id}/reject`).send({ note: 'Evlilik cüzdanı fotokopisi gerekli' }).expect(200)).body;
      expect(rej).toMatchObject({ status: 'REJECTED', decisionNote: 'Evlilik cüzdanı fotokopisi gerekli', decidedByName: 'Müdür Merkez', items: [] });
      expect((await kinds(ali)).find((k) => k.kind === 'PERSONNEL_CHANGE_REJECTED')!.body).toBe('Neden: Evlilik cüzdanı fotokopisi gerekli');
      const mine = (await api(ali).get('/personnel/my-file').expect(200)).body;
      expect(mine.pendingChange).toBeNull();
      expect(mine.lastDecision).toMatchObject({ status: 'REJECTED', decisionNote: 'Evlilik cüzdanı fotokopisi gerekli' });
      expect(mine.profile.maritalStatus).toBe('SINGLE');

      await api(ali).delete('/personnel/my-file/changes').expect(404);
      await api(ali).post('/personnel/my-file/changes').send({ homePhone: '0216 333 44 55' }).expect(200);
      await api(ali).delete('/personnel/my-file/changes').expect(200);
      expect((await api(ali).get('/personnel/my-file').expect(200)).body.pendingChange).toBeNull();
      expect((await api(mgr).get('/personnel/change-requests').expect(200)).body.changes).toEqual([]);
    });

    it('müdür kendi isteğini onaylayamaz; kuyruğunda da görmez', async () => {
      const ch = (await api(mgr).post('/personnel/my-file/changes').send({ city: 'İzmir' }).expect(200)).body;
      expect((await api(mgr).get('/personnel/change-requests').expect(200)).body.changes).toEqual([]);
      await api(mgr).post(`/personnel/change-requests/${ch.id}/approve`).send({}).expect(404);
      const mine = (await api(A).get('/personnel/change-requests').expect(200)).body.changes;
      expect(mine.map((c: any) => c.id)).toEqual([ch.id]);
      await api(A).post(`/personnel/change-requests/${ch.id}/approve`).send({}).expect(200);
      expect((await api(mgr).get('/personnel/my-file').expect(200)).body.profile.city).toBe('İzmir');
    });

    it('davette doldurulan bilgiler karta yazılmaz, onay kuyruğuna düşer', async () => {
      const deniz = await invite('Personel', [{ branchId: A.branchId }], 'Deniz Yeni', {
        profile: { birthDate: '1999-03-02', nationality: 'TR', nationalId: TCKN, iban: IBAN, emergencyName: 'Anne Yeni', emergencyPhone: '0533 000 11 22', city: '' },
      });
      const profile = (await api(mgr).get(`/personnel/people/${deniz.membershipId}/profile`).expect(200)).body;
      expect(profile.birthDate).toBeNull();
      expect(profile.sensitive.nationalId.set).toBe(false);
      const q = (await api(mgr).get(`/personnel/change-requests?membershipId=${deniz.membershipId}`).expect(200)).body.changes;
      expect(q).toHaveLength(1);
      expect(q[0].source).toBe('INVITATION');
      expect(q[0].fields.map((f: any) => f.field)).toEqual(['birthDate', 'nationality', 'emergencyName', 'emergencyPhone', 'nationalId', 'iban']);
      expect((await kinds(mgr)).filter((k) => k.kind === 'PERSONNEL_CHANGE_SUBMITTED').map((k) => k.title)).toContain('Deniz Yeni özlük bilgilerini doldurdu');
      const mine = (await api(deniz).get('/personnel/my-file').expect(200)).body;
      expect(mine.pendingChange.fields).toHaveLength(6);
      // Hesap sahibi hepsini onaylar.
      const done = (await api(A).post(`/personnel/change-requests/${q[0].id}/approve`).send({}).expect(200)).body;
      expect(done.applied).toHaveLength(6);
      const open = (await api(A).get(`/personnel/people/${deniz.membershipId}/profile?reveal=true`).expect(200)).body;
      expect(open).toMatchObject({ birthDate: '1999-03-02', emergencyName: 'Anne Yeni' });
      expect(open.sensitive.nationalId.value).toBe(TCKN);

      // Geçersiz özlük bilgisi daveti kabul ettirmez; davet yeniden kullanılabilir kalır.
      const email = uniqueEmail('ozluk');
      const inv = await api(A).post('/invitations').send({ email, roleId: roles['Personel'], units: [{ branchId: A.branchId }] }).expect(201);
      const accept = (profileBody: object) =>
        request(app.getHttpServer())
          .post('/invitations/accept')
          .send({ token: inv.body.token, fullName: 'Hatalı Giriş', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true, profile: profileBody });
      await accept({ nationalId: '11111111111', nationality: 'TR' }).expect(400);
      await accept({ bloodType: '0+' }).expect(400);
      await accept({}).expect(200);
    });
  });

  // ---------------------------------------------------------------------------
  describe('işten çıkış ve geri alma', () => {
    it('ayrılış tarihi ve nedeni yazılır; kişi hesaba giremez, ayrılanlar listesine geçer', async () => {
      const start = new Date(Date.now() + 50 * 3600_000);
      await api(mgr)
        .post('/shifts')
        .send({ branchId: A.branchId, membershipId: ayse.membershipId, startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 4 * 3600_000).toISOString(), allowWarnings: true, allowUnavailable: true })
        .expect(201);
      await api(ayse).post('/personnel/my-file/changes').send({ city: 'Bursa' }).expect(200);

      const body = { leftOn: istDay(0), reason: 'RESIGNED', note: 'Şehir değiştiriyor' };
      await api(mgr).post(`/personnel/people/${ayse.membershipId}/departure`).send({ ...body, leftOn: istDay(3) }).expect(400);
      await api(mgr).post(`/personnel/people/${ayse.membershipId}/departure`).send({ ...body, reason: 'KOVULDU' }).expect(400);
      await api(mgr).post(`/personnel/people/${ayse.membershipId}/departure`).send({ leftOn: istDay(0) }).expect(400);
      await api(kmgr).post(`/personnel/people/${ayse.membershipId}/departure`).send(body).expect(404);
      await api(B, B).post(`/personnel/people/${ayse.membershipId}/departure`).send(body).expect(404);
      await api(ali).post(`/personnel/people/${ayse.membershipId}/departure`).send(body).expect(403);
      await api(mgr).post(`/personnel/people/${mgr.membershipId}/departure`).send(body).expect(403);

      const res = (await api(mgr).post(`/personnel/people/${ayse.membershipId}/departure`).send(body).expect(200)).body;
      expect(res).toMatchObject({ state: 'DEPARTED', status: 'DISABLED', leftOn: istDay(0), leaveReason: 'RESIGNED', leaveNote: 'Şehir değiştiriyor' });
      expect(res.removedShifts).toBeGreaterThanOrEqual(1);
      await api(mgr).post(`/personnel/people/${ayse.membershipId}/departure`).send(body).expect(409);
      // Hesaba erişimi kapanır.
      await api(ayse).get('/personnel/my-file').expect(403);
      // Bekleyen düzeltmesi iptal olur.
      expect((await api(mgr).get(`/personnel/change-requests?membershipId=${ayse.membershipId}`).expect(200)).body.changes).toEqual([]);

      const active = (await api(mgr).get('/personnel/people').expect(200)).body;
      expect(active.people.map((p: any) => p.id)).not.toContain(ayse.membershipId);
      expect(active.counts.departed).toBe(1);
      const departed = (await api(mgr).get('/personnel/people?state=DEPARTED').expect(200)).body;
      expect(departed.people.map((p: any) => p.user.fullName)).toEqual(['Ayşe Işık']);
      const card = (await api(mgr).get(`/personnel/people/${ayse.membershipId}`).expect(200)).body;
      expect(card.person).toMatchObject({ state: 'DEPARTED', departedByName: 'Müdür Merkez' });
      expect((await audits('member.departed'))[0].meta).toMatchObject({ reason: 'RESIGNED', leftOn: istDay(0) });
      // Ayrılan kişiye vardiya yazılamaz.
      await api(mgr)
        .post('/shifts')
        .send({ branchId: A.branchId, membershipId: ayse.membershipId, startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 4 * 3600_000).toISOString() })
        .expect(404);
    });

    it('geri alma kişiyi yeniden etkinleştirir; yeni işe giriş tarihi verilebilir', async () => {
      await api(kmgr).post(`/personnel/people/${ayse.membershipId}/rehire`).send({}).expect(404);
      await api(ali).post(`/personnel/people/${ayse.membershipId}/rehire`).send({}).expect(403);
      const res = (await api(mgr).post(`/personnel/people/${ayse.membershipId}/rehire`).send({ hiredOn: istDay(0) }).expect(200)).body;
      expect(res).toMatchObject({ state: 'ACTIVE', status: 'ACTIVE', leftOn: null, leaveReason: null, hiredOn: istDay(0) });
      await api(ayse).get('/personnel/my-file').expect(200);
      await api(mgr).post(`/personnel/people/${ayse.membershipId}/rehire`).send({}).expect(409);
      expect((await audits('member.rehired'))[0].meta).toMatchObject({ previousReason: 'RESIGNED' });
    });

    it('eski "pasif" anahtarı ayrılış sayılmaz; ayrılmış kişi oradan yalnız kartın sürümüyle etkinleşir ve ayrılış bilgisi kalkar', async () => {
      await api(A).patch(`/members/${cem.membershipId}`).send({ status: 'DISABLED' }).expect(200);
      const passive = (await api(A).get('/personnel/people?state=PASSIVE').expect(200)).body;
      expect(passive.people.map((p: any) => p.user.fullName)).toEqual(['Cem Kadıköylü']);
      expect(passive.counts).toMatchObject({ passive: 1, departed: 0 });
      // Pasif kişi için de ayrılış kaydedilebilir.
      await api(A).post(`/personnel/people/${cem.membershipId}/departure`).send({ leftOn: istDay(-2), reason: 'CONTRACT_END' }).expect(200);
      expect((await api(A).get('/personnel/people?state=DEPARTED').expect(200)).body.people).toHaveLength(1);
      const departed = (await api(A).get(`/personnel/people/${cem.membershipId}`).expect(200)).body.person;
      expect((await api(A).patch(`/members/${cem.membershipId}`).send({ status: 'ACTIVE' }).expect(409)).body.code).toBe('MEMBER_DEPARTED');
      expect((await api(A).get(`/personnel/people/${cem.membershipId}`).expect(200)).body.person).toEqual(departed);
      const back = (await api(A).patch(`/members/${cem.membershipId}`).send({ status: 'ACTIVE', expectedVersion: departed.version }).expect(200)).body;
      expect(back.status).toBe('ACTIVE');
      const card = (await api(A).get(`/personnel/people/${cem.membershipId}`).expect(200)).body;
      expect(card.person).toMatchObject({ state: 'ACTIVE', leftOn: null, leaveReason: null });
      // Veritabanı kuralı: ayrılış bilgisi yalnızca pasif üyelikte durabilir.
      await expect(db.query("UPDATE memberships SET left_on = CURRENT_DATE, leave_reason = 'OTHER' WHERE id = $1", [cem.membershipId])).rejects.toThrow(/memberships_departure_check/);
    });

    it('tek hesap sahibinin çıkışı kaydedilemez', async () => {
      // Sahip kendi çıkışını kaydedemez; başka sahip olmadığı için başkası da yapamaz.
      await api(A).post(`/personnel/people/${ownerId}/departure`).send({ leftOn: istDay(0), reason: 'OTHER' }).expect(403);
      await api(mgr).post(`/personnel/people/${ownerId}/departure`).send({ leftOn: istDay(0), reason: 'OTHER' }).expect(404);
    });
  });

  // ---------------------------------------------------------------------------
  describe('kişisel veri: dışa aktarma ve silme', () => {
    it('kişinin kendi dışa aktarımında dosyası açık halde yer alır', async () => {
      const me = (await as(app, ali.token).get('/me/export').expect(200)).body;
      const file = me.accounts[0].personnelFile;
      expect(file.hiredOn).toBeTruthy();
      expect(file.profile).toMatchObject({ city: 'İstanbul', district: 'Kadıköy', nationalId: TCKN, iban: 'TR320010009999901234567890' });
      expect(file.records.map((r: any) => r.title)).toEqual(['Yoğun günde destek']);
      expect(file.documents.map((d: any) => d.type)).toEqual(['İş Sözleşmesi']);
      expect(file.changeRequests.length).toBeGreaterThanOrEqual(3);
      expect(JSON.stringify(file)).not.toContain('personnel/');
    });

    it('hesap dışa aktarımında kimlik numarası ve IBAN yalnızca maskelidir', async () => {
      const res = await api(A).get('/account/export').expect(200);
      const text = JSON.stringify(res.body);
      expect(text).not.toContain(TCKN);
      expect(text).not.toContain('TR320010009999901234567890');
      expect(text).not.toContain('e1.');
      const p = res.body.memberProfiles.find((x: any) => x.membershipId === ali.membershipId);
      expect(p.city).toBe('İstanbul');
      expect(p.sensitive.nationalId).toEqual({ set: true, masked: '•••••••••46' });
      expect(res.body.memberRecords.length).toBeGreaterThanOrEqual(1);
      expect(res.body.personnelDocumentTypes).toHaveLength(2);
      expect(res.body.memberDocuments.every((d: any) => !('fileKey' in d))).toBe(true);
      expect(res.body.memberProfileChanges.every((c: any) => !('sensitiveEnc' in c) && !('changes' in c))).toBe(true);
      expect(res.body.members.find((m: any) => m.id === ali.membershipId).hiredOn).toBeTruthy();
    });

    it('kişi hesabını silince özlük bilgileri, belgeleri ve dosyaları silinir; işyeri kayıtları kalır', async () => {
      await api(ali).post(`/personnel/people/${ali.membershipId}/photo`).attach('file', JPEG, 'ben.jpg').expect(200);
      const dir = join(uploadDir, A.accountId, 'personnel', ali.membershipId);
      expect(readdirSync(dir)).toHaveLength(1);
      await as(app, ali.token).post('/me/delete').send({ password: 'parola-12345' }).expect(200);
      const count = async (table: string) => Number((await db.query(`SELECT count(*) FROM ${table} WHERE membership_id = $1`, [ali.membershipId])).rows[0].count);
      expect(await count('member_profiles')).toBe(0);
      expect(await count('member_documents')).toBe(0);
      expect(await count('member_profile_changes')).toBe(0);
      expect(await count('member_records')).toBe(1);
      expect(() => readdirSync(dir)).toThrow();
    });

    it('üyelik hesaptan çıkarılınca dosyaları da silinir', async () => {
      await api(ayse).post(`/personnel/people/${ayse.membershipId}/photo`).attach('file', JPEG, 'a.jpg').expect(200);
      const dir = join(uploadDir, A.accountId, 'personnel', ayse.membershipId);
      expect(readdirSync(dir)).toHaveLength(1);
      await api(A).delete(`/members/${ayse.membershipId}`).expect(200);
      expect(() => readdirSync(dir)).toThrow();
      const { rows } = await db.query('SELECT count(*) FROM member_profiles WHERE membership_id = $1', [ayse.membershipId]);
      expect(Number(rows[0].count)).toBe(0);
    });
  });

  // ---------------------------------------------------------------------------
  describe('e-postasız kasa personeli', () => {
    let till: { membershipId: string; userId: string };

    beforeAll(async () => {
      till = await addTillPerson(A, 'Kasım Kasa');
    });

    it('listede ve kartta e-postası boş metindir, giriş biçimi TILL gelir', async () => {
      const list = (await api(A).get('/personnel/people').expect(200)).body.people as any[];
      const row = list.find((p) => p.id === till.membershipId);
      expect(row).toMatchObject({ status: 'ACTIVE', loginType: 'TILL', user: { id: till.userId, fullName: 'Kasım Kasa', email: '', phone: null } });
      expect(row.user).not.toHaveProperty('tillAccountId');
      expect(list.find((p) => p.id === cem.membershipId)).toMatchObject({ loginType: 'PANEL', user: { email: cem.email } });
      const card = (await api(mgr).get(`/personnel/people/${till.membershipId}`).expect(200)).body;
      expect(card.person).toMatchObject({ loginType: 'TILL', user: { email: '' } });
      const can = async (id: string) => (await api(A).get(`/personnel/people/${id}`).expect(200)).body.can;
      expect((await can(cem.membershipId)).transferOwnership).toBe(true);
      expect((await can(till.membershipId)).transferOwnership).toBe(false);
    });

    it('arama boş e-postada hata vermez; adla bulunur', async () => {
      const names = async (q: string) =>
        ((await api(A).get(`/personnel/people?q=${encodeURIComponent(q)}`).expect(200)).body.people as any[]).map((p) => p.user.fullName);
      expect(await names('KASIM')).toEqual(['Kasım Kasa']);
      expect(await names('@')).not.toContain('Kasım Kasa');
      expect(await names('null')).toEqual([]);
      const found = (await api(A).get('/personnel/documents/tracking?q=kas%C4%B1m').expect(200)).body;
      expect(JSON.stringify(found)).not.toContain('null@');
    });

    it('özlük, ayrılış ve yeniden işe alma e-postasız kişide de çalışır', async () => {
      await api(A).put(`/personnel/people/${till.membershipId}/profile`).send({ city: 'İzmir' }).expect(200);
      const gone = await api(A).post(`/personnel/people/${till.membershipId}/departure`).send({ leftOn: istDay(0), reason: 'RESIGNED' }).expect(200);
      expect(gone.body).toMatchObject({ state: 'DEPARTED', loginType: 'TILL', user: { email: '' } });
      const back = await api(A).post(`/personnel/people/${till.membershipId}/rehire`).send({}).expect(200);
      expect(back.body).toMatchObject({ state: 'ACTIVE', loginType: 'TILL', user: { email: '' } });
    });

    it('sahiplik adayları arasında yoktur; doğrudan istek TILL_CANNOT_OWN ile reddedilir', async () => {
      const options = (await api(A).get('/account/ownership-transfer/options').expect(200)).body;
      expect(options.candidates.map((c: any) => c.membershipId)).not.toContain(till.membershipId);
      expect(options.candidates.map((c: any) => c.membershipId)).toContain(cem.membershipId);
      const res = await api(A)
        .post('/account/ownership-transfer')
        .send({ membershipId: till.membershipId, password: 'parola-12345', newRoleId: roles['İşletme Yöneticisi'] })
        .expect(400);
      expect(res.body).toMatchObject({ code: 'TILL_CANNOT_OWN', message: 'Hesap sahipliği kasa personeline devredilemez.' });
      const members = (await api(A).get('/members').expect(200)).body as any[];
      expect(members.filter((m) => m.role.isOwner).map((m) => m.id)).toEqual([ownerId]);
    });
  });

  // ---------------------------------------------------------------------------
  describe('sahiplik devri', () => {
    it('yalnızca hesap sahibi başlatır; parola yeniden doğrulanır', async () => {
      const body = { membershipId: mgr.membershipId, password: 'parola-12345', newRoleId: roles['İşletme Yöneticisi'] };
      await api(mgr).post('/account/ownership-transfer').send({ ...body, membershipId: kmgr.membershipId }).expect(403);
      await api(mgr).get('/account/ownership-transfer/options').expect(403);
      expect((await api(A).post('/account/ownership-transfer').send({ ...body, password: 'yanlis-parola' }).expect(400)).body.message).toBe('Parola yanlış.');
      await api(A).post('/account/ownership-transfer').send({ ...body, membershipId: ownerId }).expect(400);
      await api(A).post('/account/ownership-transfer').send({ ...body, newRoleId: roles['Hesap Sahibi'] }).expect(400);
      await api(A).post('/account/ownership-transfer').send({ membershipId: mgr.membershipId, newRoleId: roles['Personel'] }).expect(400);
      // Başka hesabın kişisine devredilemez.
      const bMembers = (await api(B, B).get('/members').expect(200)).body as any[];
      await api(A).post('/account/ownership-transfer').send({ ...body, membershipId: bMembers[0].id }).expect(404);
      // Etkin olmayan kişiye devredilemez.
      await api(A).patch(`/members/${cem.membershipId}`).send({ status: 'DISABLED' }).expect(200);
      await api(A).post('/account/ownership-transfer').send({ ...body, membershipId: cem.membershipId }).expect(400);
      await api(A).patch(`/members/${cem.membershipId}`).send({ status: 'ACTIVE' }).expect(200);
      const options = (await api(A).get('/account/ownership-transfer/options').expect(200)).body;
      expect(options.candidates.map((c: any) => c.fullName)).toEqual(expect.arrayContaining(['Müdür Merkez', 'Müdür Kadıköy', 'Cem Kadıköylü']));
      expect(options.candidates.map((c: any) => c.membershipId)).not.toContain(ownerId);
      expect(options.roles.map((r: any) => r.name)).not.toContain('Hesap Sahibi');
      // Hiçbiri sahipliği değiştirmedi.
      const members = (await api(A).get('/members').expect(200)).body as any[];
      expect(members.filter((m) => m.role.isOwner).map((m) => m.id)).toEqual([ownerId]);
    });

    it('devir tek adımda yapılır: yeni sahip atanır, eski sahip seçtiği role iner, iki tarafa bildirim gider', async () => {
      const res = (
        await api(A)
          .post('/account/ownership-transfer')
          .send({ membershipId: mgr.membershipId, password: 'parola-12345', newRoleId: roles['İşletme Yöneticisi'] })
          .expect(200)
      ).body;
      expect(res).toMatchObject({
        transferred: true,
        newOwner: { membershipId: mgr.membershipId, fullName: 'Müdür Merkez' },
        previousOwner: { membershipId: ownerId, roleName: 'İşletme Yöneticisi' },
        unitsAssigned: 1,
      });
      const members = (await api(mgr).get('/members').expect(200)).body as any[];
      expect(members.filter((m) => m.role.isOwner).map((m) => m.id)).toEqual([mgr.membershipId]);
      const old = members.find((m) => m.id === ownerId);
      expect(old.role.name).toBe('İşletme Yöneticisi');
      expect(old.units).toEqual([{ businessId: A.businessId, branchId: null, archived: false, locked: false }]);
      // Eski sahip artık sahip işlemi yapamaz; yeni sahip yapar.
      await api(A).get('/account/ownership-transfer/options').expect(403);
      await api(A).get('/account/audit-logs').expect(403);
      const logs = (await api(mgr).get('/account/audit-logs?action=account.ownership_transferred').expect(200)).body.items;
      expect(logs).toHaveLength(1);
      expect(logs[0].meta).toMatchObject({ toMembershipId: mgr.membershipId, previousOwnerRole: 'İşletme Yöneticisi', newOwnerPreviousRole: 'Şube Müdürü' });
      expect((await kinds(mgr)).find((k) => k.kind === 'OWNERSHIP_TRANSFERRED')!.title).toBe('Özlük Kafe hesabının sahibi oldunuz');
      expect((await kinds(A)).find((k) => k.kind === 'OWNERSHIP_TRANSFERRED')!.title).toBe('Hesap sahipliğini devrettiniz');
      // Eski sahip işletme kapsamında çalışmaya devam eder: kişileri görür, hassas veriyi göremez.
      const people = (await api(A).get('/personnel/people').expect(200)).body;
      expect(people.people.length).toBeGreaterThanOrEqual(3);
      await api(A).get(`/personnel/people/${cem.membershipId}/profile?reveal=true`).expect(403);
      // Yeni sahip kart üzerinden devri görebilir.
      const card = (await api(mgr).get(`/personnel/people/${ownerId}`).expect(200)).body;
      expect(card.can.transferOwnership).toBe(true);
    });
  });
});
