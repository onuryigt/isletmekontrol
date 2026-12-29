/**
 * Cila 4: kenar durumları, gerçek PostgreSQL ve kısıtlı uygulama rolüyle.
 *  - Çıkışı unutulan kayıt puantajı, bordroyu şişirmez; yeni girişte kapanır.
 *  - Çift dokunuş / çift QR / aynı anda iki dosya: tek kayıt.
 *  - Gece yarısını geçen vardiya ve mesai başladığı güne yazılır.
 *  - Salt okunur hesapta değiştiren her uç kapalıdır (uç listesi otomatik).
 *  - Başka hesabın kimlikleriyle bütün uçlar taranır: veri sızmaz, değişmez.
 */
import { INestApplication, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ModulesContainer } from '@nestjs/core';
import { Client } from 'pg';
import request from 'supertest';

import { ALLOW_READ_ONLY_KEY, PUBLIC_KEY, USER_ONLY_KEY } from '../src/common/decorators';
import { PLATFORM_KEY } from '../src/platform/decorators';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';
import { istanbulDay } from './saat-kit';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

interface Person {
  token: string;
  membershipId: string;
}

interface RouteInfo {
  method: string;
  path: string;
  meta: (key: string) => unknown;
}

/** Uygulamadaki bütün denetleyici uçları (yeni uç eklenince kendiliğinden girer). */
function listRoutes(app: INestApplication): RouteInfo[] {
  const out: RouteInfo[] = [];
  for (const mod of app.get(ModulesContainer).values()) {
    for (const wrapper of mod.controllers.values()) {
      const ctrl = wrapper.metatype as (new (...a: unknown[]) => unknown) | null;
      if (!ctrl) continue;
      const bases = ([] as string[]).concat(Reflect.getMetadata(PATH_METADATA, ctrl) ?? '');
      const proto = ctrl.prototype as Record<string, unknown>;
      for (const name of Object.getOwnPropertyNames(proto)) {
        if (name === 'constructor') continue;
        const handler = proto[name] as object;
        if (typeof handler !== 'function') continue;
        const paths = Reflect.getMetadata(PATH_METADATA, handler);
        const method = Reflect.getMetadata(METHOD_METADATA, handler);
        if (paths === undefined || method === undefined) continue;
        const meta = (key: string) => Reflect.getMetadata(key, handler) ?? Reflect.getMetadata(key, ctrl);
        for (const base of bases) {
          for (const p of ([] as string[]).concat(paths)) {
            const path = ('/' + [base, p].filter((x) => x && x !== '/').join('/')).replace(/\/+/g, '/');
            out.push({ method: RequestMethod[method as number], path, meta });
          }
        }
      }
    }
  }
  return out;
}

const fill = (path: string, id: string) => path.replace(/:[A-Za-z]+/g, id);

describe('kenar durumları', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let staff: Person;

  const server = () => app.getHttpServer();
  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);

  async function invite(owner: SignedUp, roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(owner, owner).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(owner, owner).post('/invitations').send({ email: uniqueEmail('kenar'), roleId: role.id, units }).expect(201);
    const acc = await request(server())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  /** Kişinin açık kaydını `hours` saat öncesine çeker (çıkışı unutulmuş gibi). */
  async function ageOpenRecord(p: Person, hours: number) {
    const r = await db.query(`UPDATE attendance_records SET clock_in_at = now() - make_interval(hours => $2) WHERE membership_id = $1 AND clock_out_at IS NULL RETURNING id`, [
      p.membershipId,
      hours,
    ]);
    expect(r.rowCount).toBe(1);
    return r.rows[0].id as string;
  }

  async function pairedKiosk(owner: SignedUp, branchId: string, name: string) {
    const created = await api(owner, owner).post('/kiosks').send({ branchId, name }).expect(201);
    const paired = await request(server()).post('/kiosk/pair').send({ code: created.body.pairingCode }).expect(200);
    return paired.body.deviceToken as string;
  }
  const qrOf = async (deviceToken: string) => (await request(server()).get('/kiosk/qr').set('Authorization', `Bearer ${deviceToken}`).expect(200)).body.token as string;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Kenar Kafe');
    B = await signup(app, 'Gizli B İşletmesi zqx');
    staff = await invite(A, 'Personel', [{ branchId: A.branchId }], 'Ayla Kenar');
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  describe('çıkışı unutulan kayıt', () => {
    it('14 saati geçen açık kayıt "içeride" sayılmaz; yeni giriş eskisini süresiz kapatır', async () => {
      await api(staff).post('/attendance/clock-in').send({}).expect(201);
      const oldId = await ageOpenRecord(staff, 30);

      const me = await api(staff).get('/attendance/me').expect(200);
      expect(me.body.open).toBeNull();
      expect(me.body.missingClockOut).toMatchObject({ branchName: 'Merkez' });
      // Mola başlatılamaz: önce giriş.
      await api(staff).post('/attendance/break/start').send({}).expect(409);

      const fresh = await api(staff).post('/attendance/clock-in').send({}).expect(201);
      expect(fresh.body.id).not.toBe(oldId);
      const list = await api(A).get(`/attendance?from=${new Date(Date.now() - 2 * DAY).toISOString()}&to=${new Date(Date.now() + HOUR).toISOString()}`).expect(200);
      const old = list.body.find((r: any) => r.id === oldId);
      expect(old).toMatchObject({ missingClockOut: true, netMinutes: 0, grossMinutes: 0 });
      expect(old.clockOutAt).toBe(old.clockInAt);

      // Genel bakışta yöneticiye düşer.
      const today = await api(A).get('/overview/today').expect(200);
      expect(today.body.attention.items).toEqual(expect.arrayContaining([expect.objectContaining({ id: `clock-out:${oldId}`, kind: 'MISSING_CLOCK_OUT' })]));

      // Yönetici çıkış saatini girince işaret kalkar, süre sayılır.
      const inAt = new Date(old.clockInAt);
      const fixed = await api(A).patch(`/attendance/${oldId}`).send({ clockOutAt: new Date(inAt.getTime() + 8 * HOUR).toISOString(), reason: 'Çıkışı unutmuş' }).expect(200);
      expect(fixed.body).toMatchObject({ missingClockOut: false, netMinutes: 480 });
      const after = await api(A).get('/overview/today').expect(200);
      expect(after.body.attention.items.map((i: any) => i.id)).not.toContain(`clock-out:${oldId}`);
      await api(staff).post('/attendance/clock-out').send({}).expect(201);
    });

    it('unutulmuş açık kayıt puantaja saatlerce fazla mesai olarak girmez', async () => {
      await api(staff).post('/attendance/clock-in').send({}).expect(201);
      // 74 saat: önceki testin (30 saat önceki) kaydıyla hiçbir saatte aynı güne düşmesin.
      const id = await ageOpenRecord(staff, 74);
      const inAt = (await db.query(`SELECT clock_in_at FROM attendance_records WHERE id = $1`, [id])).rows[0].clock_in_at as Date;
      const day = new Date(inAt.getTime() + 3 * HOUR).toISOString().slice(0, 10); // İstanbul günü
      const ts = await api(A).get(`/timesheet?from=${day}&to=${day}`).expect(200);
      const row = ts.body.rows.find((r: any) => r.membershipId === staff.membershipId);
      expect(row.cells[0]).toMatchObject({ netMinutes: 0, open: true });
      expect(row.totals.overtimeMinutes).toBe(0);
    });

    it('unutulmuş kayıtla çıkışa basmak süreyi saymaz, kaydı yöneticiye bırakır', async () => {
      const res = await api(staff).post('/attendance/clock-out').send({}).expect(201);
      expect(res.body).toMatchObject({ missingClockOut: true, netMinutes: 0 });
      const me = await api(staff).get('/attendance/me').expect(200);
      expect(me.body).toMatchObject({ open: null, missingClockOut: null });
    });

    it('QR okutması unutulmuş kaydı kapatıp yeni giriş yapar', async () => {
      const device = await pairedKiosk(A, A.branchId, 'Kapı');
      await api(staff).post('/attendance/qr').send({ token: await qrOf(device), action: 'in' }).expect(200);
      await ageOpenRecord(staff, 20);
      const res = await api(staff).post('/attendance/qr').send({ token: await qrOf(device) }).expect(200);
      expect(res.body).toMatchObject({ action: 'in', closedMissingClockOut: true, record: { clockOutAt: null } });
      await api(staff).post('/attendance/clock-out').send({}).expect(201);
    });
  });

  describe('aynı anda iki istek', () => {
    it('çift dokunuşla iki giriş: tek kayıt, ikincisi anlamlı uyarı', async () => {
      const [a, b] = await Promise.all([api(staff).post('/attendance/clock-in').send({}), api(staff).post('/attendance/clock-in').send({})]);
      expect([a.status, b.status].sort()).toEqual([201, 409]);
      expect([a, b].find((r) => r.status === 409)!.body.message).toBe('Zaten giriş yaptınız. Önce çıkış yapın.');
      const open = await db.query(`SELECT count(*)::int AS n FROM attendance_records WHERE membership_id = $1 AND clock_out_at IS NULL`, [staff.membershipId]);
      expect(open.rows[0].n).toBe(1);
      await api(staff).post('/attendance/clock-out').send({}).expect(201);
    });

    it('aynı QR iki kez aynı anda okutulunca tek giriş', async () => {
      const device = await pairedKiosk(A, A.branchId, 'Kapı 2');
      const token = await qrOf(device);
      // Az önceki çıkış "çift okutma" sayılmasın.
      await db.query(`UPDATE attendance_records SET clock_out_at = clock_out_at - interval '5 minutes', clock_in_at = clock_in_at - interval '5 minutes' WHERE membership_id = $1`, [staff.membershipId]);
      const [a, b] = await Promise.all([api(staff).post('/attendance/qr').send({ token }), api(staff).post('/attendance/qr').send({ token })]);
      const statuses = [a.status, b.status].sort();
      expect(statuses).toEqual([200, 409]);
      const dup = [a, b].find((r) => r.status === 409)!;
      expect(['QR_DUPLICATE']).toContain(dup.body.code);
      const open = await db.query(`SELECT count(*)::int AS n FROM attendance_records WHERE membership_id = $1 AND clock_out_at IS NULL`, [staff.membershipId]);
      expect(open.rows[0].n).toBe(1);
      await api(staff).post('/attendance/clock-out').send({}).expect(201);
    });

    it('aynı dosya aynı anda iki kez içeri alınınca fişler bir kez yazılır', async () => {
      const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: 'Kasa', kind: 'FILE', branchId: A.branchId }).expect(201);
      const day = new Date(Date.now() - DAY).toISOString().slice(0, 10);
      const rows = [['Fiş No', 'Tarih', 'Tutar', 'Ödeme'], ...Array.from({ length: 40 }, (_, i) => [`K${i}`, `${day} 12:00`, '10,00', 'Nakit'])];
      const mapping = { rowMode: 'RECEIPT', dateOrder: 'YMD', decimalSeparator: ',', columns: { externalId: 'Fiş No', date: 'Tarih', total: 'Tutar', payment: 'Ödeme' } };
      const send = () => api(A).post(`/sales-sources/${src.body.id}/imports`).send({ fileName: 'satis.csv', rows, mapping });
      const results = await Promise.all([send(), send()]);
      for (const r of results) expect([201, 409]).toContain(r.status);
      const n = await db.query(`SELECT count(*)::int AS n FROM sales WHERE source_id = $1`, [src.body.id]);
      expect(n.rows[0].n).toBe(40);
      // Sonra yeniden gönderilse hepsi tekrar sayılır.
      const again = await send().expect(201);
      expect(again.body).toMatchObject({ createdCount: 0, duplicateCount: 40 });
    });
  });

  describe('gece yarısı', () => {
    it('22:00–06:00 mesai başladığı güne yazılır, ertesi güne bölünmez', async () => {
      // İstanbul (UTC+3): 22:00 = 19:00Z, 06:00 = 03:00Z ertesi gün.
      const base = new Date(Date.now() - 10 * DAY);
      base.setUTCHours(19, 0, 0, 0);
      const day0 = new Date(base.getTime() + 3 * HOUR).toISOString().slice(0, 10);
      const day1 = new Date(base.getTime() + DAY + 3 * HOUR).toISOString().slice(0, 10);
      await api(A)
        .post('/shifts')
        .send({ branchId: A.branchId, membershipId: staff.membershipId, startsAt: base.toISOString(), endsAt: new Date(base.getTime() + 8 * HOUR).toISOString() })
        .expect(201);
      await api(A)
        .post('/attendance')
        .send({ branchId: A.branchId, membershipId: staff.membershipId, clockInAt: base.toISOString(), clockOutAt: new Date(base.getTime() + 8 * HOUR).toISOString() })
        .expect(201);
      const ts = await api(A).get(`/timesheet?from=${day0}&to=${day1}`).expect(200);
      const row = ts.body.rows.find((r: any) => r.membershipId === staff.membershipId);
      expect(row.cells.map((c: any) => [c.day, c.netMinutes, c.status])).toEqual([
        [day0, 480, 'WORK'],
        [day1, 0, expect.not.stringMatching(/^ABSENT$/)],
      ]);
    });
  });

  describe('salt okunur hesap', () => {
    it('değiştiren her uç ACCOUNT_READ_ONLY ile kapalı (izin verilen istisnalar dışında)', async () => {
      const ro = await signup(app, 'Süresi Biten Kafe');
      await db.query(`UPDATE accounts SET trial_ends_at = now() - interval '1 minute' WHERE id = $1`, [ro.accountId]);
      const id = '00000000-0000-4000-8000-000000000000';
      const mutating = listRoutes(app).filter(
        (r) =>
          !['GET', 'HEAD', 'OPTIONS'].includes(r.method) &&
          !r.meta(PUBLIC_KEY) &&
          !r.meta(USER_ONLY_KEY) &&
          !r.meta(PLATFORM_KEY) &&
          !r.meta(ALLOW_READ_ONLY_KEY),
      );
      expect(mutating.length).toBeGreaterThan(80);
      const open: string[] = [];
      for (const r of mutating) {
        const res = await (api(ro, ro) as any)[r.method.toLowerCase()](fill(r.path, id)).send({});
        if (res.status !== 403 || res.body.code !== 'ACCOUNT_READ_ONLY') open.push(`${r.method} ${r.path} → ${res.status} ${res.body?.code ?? ''}`);
      }
      expect(open).toEqual([]);
    });
  });

  describe('hesaplar arası tarama', () => {
    const MARK = 'zqx';
    let bIds: string[];
    let fingerprint: () => Promise<string>;

    beforeAll(async () => {
      const bStaff = await invite(B, 'Personel', [{ branchId: B.branchId }], `Gizli Personel ${MARK}`);
      const branch = await api(B, B).post('/branches').send({ businessId: B.businessId, name: `Gizli Şube ${MARK}` }).expect(201);
      const shift = await api(B, B)
        .post('/shifts')
        .send({ branchId: B.branchId, membershipId: bStaff.membershipId, startsAt: new Date(Date.now() + DAY).toISOString(), endsAt: new Date(Date.now() + DAY + 8 * HOUR).toISOString(), note: `gizli not ${MARK}` })
        .expect(201);
      const rec = await api(B, B)
        .post('/attendance')
        .send({ branchId: B.branchId, membershipId: bStaff.membershipId, clockInAt: new Date(Date.now() - 30 * HOUR).toISOString(), clockOutAt: new Date(Date.now() - 22 * HOUR).toISOString(), note: `gizli kayıt ${MARK}` })
        .expect(201);
      const task = await api(B, B).post('/tasks').send({ branchId: B.branchId, title: `Gizli görev ${MARK}` }).expect(201);
      const leave = await api(bStaff, B).post('/leaves').send({ type: 'ANNUAL', startDate: istanbulDay(Date.now() + 10 * DAY), endDate: istanbulDay(Date.now() + 10 * DAY), note: `gizli izin ${MARK}` }).expect(201);
      const roles = await api(B, B).get('/roles').expect(200);
      bIds = [B.accountId, B.businessId, B.branchId, branch.body.id, bStaff.membershipId, shift.body.id, rec.body.id, task.body.id, leave.body.id, roles.body[0].id];

      const tables = await db.query(
        `SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'account_id' ORDER BY table_name`,
      );
      fingerprint = async () => {
        const parts: string[] = [];
        for (const { table_name } of tables.rows) {
          const r = await db.query(`SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h FROM "${table_name}" t WHERE account_id = $1`, [B.accountId]);
          parts.push(`${table_name}:${r.rows[0].h}`);
        }
        return parts.join('\n');
      };
    });

    // Uçların hepsi denenir; tarama kendi süresi olan bağımsız dilimlere bölünür. Tek denemede toplam süre
    // yavaş koşucuda sınırı aşıyordu (aynı kod 231, 307 ve 360+ sn). Dilimler birlikte bütün istekleri kapsar.
    const SLICES = 4;
    let okReads = 0;
    it.each(Array.from({ length: SLICES }, (_, i) => i + 1))('A hesabı B kimlikleriyle bütün uçları dener: B verisi görünmez ve değişmez (%i/4)', async (slice) => {
      const before = await fingerprint();
      const routes = listRoutes(app).filter((r) => !r.meta(PUBLIC_KEY) && !r.meta(PLATFORM_KEY));
      const leaks: string[] = [];
      const writes: string[] = [];
      const all: { r: (typeof routes)[number]; t: string }[] = [];
      for (const r of routes) {
        // Kimlik almayan yazma uçları (çıkış yap, hesabı sil...) A'nın kendi oturumunu bozar; bunlar yalnızca A'yı etkiler.
        if (r.method !== 'GET' && !r.path.includes(':')) continue;
        const targets = r.path.includes(':') ? bIds.map((id) => fill(r.path, id)) : [r.path];
        for (const t of targets) all.push({ r, t });
      }
      const jobs = all.filter((_, i) => i % SLICES === slice - 1);
      expect(jobs.length).toBeGreaterThan(1000);
      // Akış uçları (text/event-stream, ör. pano canlı akışı) bağlantıyı 5 dakikaya kadar açık tutar:
      // ilk parça okunup bağlantı kesilir. Sızıntı denetimi bu ilk parça üzerinde yapılır.
      const readHead = (res: any, cb: (err: Error | null, body: string) => void) => {
        let data = '';
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          cb(null, data);
        };
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          data += chunk;
          if (String(res.headers['content-type'] ?? '').startsWith('text/event-stream')) {
            finish();
            res.destroy();
          }
        });
        res.on('end', finish);
        res.on('close', finish);
      };
      const probe = async ({ r, t }: (typeof jobs)[number]) => {
        const query = r.method === 'GET' ? `?branchId=${B.branchId}&businessId=${B.businessId}&membershipId=${bIds[4]}` : '';
        const req = (api(A) as any)[r.method.toLowerCase()](t + query);
        const res = r.method === 'GET' ? await req.buffer(true).parse(readHead) : await req.send({});
        const text = `${res.text ?? ''}${typeof res.body === 'string' ? res.body : res.body && typeof res.body === 'object' ? JSON.stringify(res.body) : ''}`;
        if (r.method === 'GET' && res.status === 200) okReads++;
        if (text.includes(MARK)) leaks.push(`${r.method} ${t} → ${res.status}`);
        if (r.method !== 'GET' && res.status < 300 && r.path.includes(':')) writes.push(`${r.method} ${t} → ${res.status}`);
      };
      // Uç sayısı büyüdükçe sıralı tarama süre sınırını aşıyordu: kapsam aynı, istekler sınırlı eşzamanlılıkla gider.
      let next = 0;
      await Promise.all(
        Array.from({ length: 6 }, async () => {
          while (next < jobs.length) await probe(jobs[next++]);
        }),
      );
      expect(leaks).toEqual([]);
      // Tarama boşa dönmesin: A kendi oturumuyla uçların çoğunu okuyabilmeli.
      if (slice === SLICES) expect(okReads).toBeGreaterThan(20);
      const after = await fingerprint();
      expect(after).toBe(before);
      // Başka hesabın kaydına yazan uç 2xx dönmemeli; dönenler yalnızca kendi kullanıcısına ait işlemler olabilir.
      expect(writes.filter((w) => !/\/notifications\/|\/me\//.test(w))).toEqual([]);
      // Tarama her uç için birkaç istek atar; uç sayısı her fazla büyüdüğü için süresi de büyür.
    }, 360_000); // Her uç denenir (Aralık 2026: ~1700 uç, ~9500 istek). Sıralı tarama ve pano canlı akışının 300 sn beklemesi sınırı aşıyordu; akış ilk parçada kesilir, istekler 6'lı gider. Sınır dilim başınadır.
  });
});
