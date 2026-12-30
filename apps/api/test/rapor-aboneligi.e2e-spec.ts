/**
 * Süzgeçli, aylık ve stoklu rapor aboneliği; gönderilmiş dosyanın indirilmesi.
 * İçerik alıcının o anki yetkisiyle üretilir, göremediği bölüm hiç yazılmaz;
 * aynı dönem aynı kişiye bir kez gider (iki sunucu, saat değişikliği, yarıda
 * kalan gönderim). E-posta sahte göndericiye gider.
 */
import { INestApplication } from '@nestjs/common';
import { existsSync } from 'node:fs';
import { Client } from 'pg';
import request from 'supertest';

import type { MailMessage, MemoryMailSender as Memory } from '../src/mail/mail';
import type { ReportSubscriptionsService as Service } from '../src/report-delivery/report-subscriptions.service';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const DAY = 86_400_000;
const day = (at: Date) => new Date(at.getTime() + 3 * 3_600_000).toISOString().slice(0, 10);
const yesterday = day(new Date(Date.now() - DAY));

interface Person {
  token: string;
  email: string;
  membershipId: string;
  roleId: string;
}

describe('süzgeçli, aylık ve stoklu rapor aboneliği', () => {
  let app: INestApplication;
  let mail: Memory & { driver: string };
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let north: string;
  let service: Service;
  let ownerMember: string;
  let sales: Person; // Satışı görür, stoğu ve müşteri uygulamasını görmez.
  let stock: Person; // Yalnız stoğu görür.
  let narrow: Person; // Yalnız Kadıköy'ün satışını ve stoğunu görür.

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const body = (over: object = {}) => ({ name: 'Sabah raporu', sections: ['totals'], frequency: 'DAILY', sendHour: 8, memberIds: [ownerMember], emails: [], ...over });
  /** Günlük abonelik bugün 08:00'e kurulur: dönemi, satışların girildiği dündür. */
  const create = async (over: object = {}, by: { token: string } = A) => {
    const s = (await api(by).post('/report-subscriptions').send(body(over)).expect(201)).body;
    if (s.frequency !== 'DAILY') return s;
    const nextRunAt = new Date(Date.parse(`${yesterday}T05:00:00Z`) + DAY).toISOString();
    await db.query('UPDATE report_subscriptions SET next_run_at = $2 WHERE id = $1', [s.id, nextRunAt.slice(0, -1)]);
    return { ...s, nextRunAt };
  };
  const due = (s: { nextRunAt: string }) => new Date(new Date(s.nextRunAt).getTime() + 60_000);
  const run = async (s: { nextRunAt: string }, at = due(s)) => {
    const before = mail.sent.length;
    await service.runAccount(A.accountId, at);
    return mail.sent.slice(before);
  };
  const to = (list: MailMessage[], p: { email: string }) => list.find((m) => m.to === p.email.toLowerCase());
  const deliveries = async (id: string, p: { token: string } = A) => (await api(p).get(`/report-subscriptions/${id}/deliveries`).expect(200)).body;
  const remove = (id: string) => api(A).delete(`/report-subscriptions/${id}`).expect(204);
  const file = (p: { token: string }, id: string, account = A) =>
    api(p, account).get(`/report-deliveries/files/${id}/download`).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });

  async function person(name: string, permissions: { permission: string; scope: string }[], units: object[] = [{ businessId: A.businessId }]): Promise<Person> {
    const roleId = (await api(A).post('/roles').send({ name, permissions }).expect(201)).body.id;
    const email = uniqueEmail('rapor-abone');
    const inv = await api(A).post('/invitations').send({ email, roleId, units }).expect(201);
    const acc = await request(app.getHttpServer()).post('/invitations/accept').send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200);
    const members = (await api(A).get('/report-subscriptions/recipients').expect(200)).body as { id: string; email: string }[];
    return { token: acc.body.accessToken, email, roleId, membershipId: members.find((m) => m.email === email)!.id };
  }

  beforeAll(async () => {
    const { MemoryMailSender } = await import('../src/mail/mail');
    mail = new MemoryMailSender() as Memory & { driver: string };
    app = await createTestApp({ mail });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    service = app.get((await import('../src/report-delivery/report-subscriptions.service')).ReportSubscriptionsService);
    A = await signup(app, 'Abone Kafe');
    B = await signup(app, 'Öteki Kafe');
    await api(A).put('/modules/STOCK').send({ enabled: true }).expect(200);
    north = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    ownerMember = (await api(A).get('/report-subscriptions/recipients').expect(200)).body.find((r: { email: string }) => r.email === A.email).id;
    const biz = (permission: string) => ({ permission, scope: 'BUSINESS' });
    sales = await person('Satış Gören', [biz('SALES_VIEW')]);
    stock = await person('Depocu', [biz('STOCK_VIEW')]);
    narrow = await person('Kadıköy Müdürü', [{ permission: 'SALES_VIEW', scope: 'BRANCH' }, { permission: 'STOCK_VIEW', scope: 'BRANCH' }], [{ branchId: north }]);

    const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: 'Kasa', kind: 'API' }).expect(201);
    for (const [branchId, no, product, price] of [[A.branchId, 'M1', 'Latte', 80], [north, 'K1', 'Çay', 30]] as const) {
      const key = (await api(A).post(`/sales-sources/${src.body.id}/keys`).send({ branchId, name: `Kasa ${no}` }).expect(201)).body.key as string;
      await request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`)
        .send({ sales: [{ externalId: no, receiptNo: no, soldAt: `${yesterday}T12:00:00+03:00`, total: price, items: [{ name: product, quantity: 1, unitPrice: price, category: product === 'Latte' ? 'Kahve' : 'Sıcak' }], payments: [{ method: 'Nakit', amount: price }] }] })
        .expect(200);
    }

    // Merkezde 2 kg çekirdek (kritik 5), Kadıköy'de 40 kg un (kritik 5).
    const kg = (await api(A).get('/stock/units').expect(200)).body.items.find((u: { abbreviation: string }) => u.abbreviation === 'kg').id;
    const cat = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Kuru' }).expect(201)).body.id;
    const whs = (await api(A).get('/stock/warehouses').expect(200)).body.items;
    for (const [name, branchId, quantity] of [['Çekirdek', A.branchId, 2], ['Un', north, 40]] as const) {
      const p = await api(A).post('/stock/products').send({ businessId: A.businessId, name, categoryId: cat, unitId: kg, criticalLevel: 5 }).expect(201);
      const wh = whs.find((w: { branchId: string }) => w.branchId === branchId).id;
      await api(A).post('/stock/entries').send({ warehouseId: wh, lines: [{ productId: p.body.id, quantity, unitId: kg, unitPrice: 10000 }] }).expect(201);
    }
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('katalog sıklıkları, stok bölümlerini ve seçilebilir raporları verir', async () => {
    const c = (await api(A).get('/report-subscriptions/catalog').expect(200)).body;
    expect(c.frequencies).toEqual(['DAILY', 'WEEKLY', 'MONTHLY']);
    expect(c).toMatchObject({ deliveryFiles: true, fileTtlDays: 35, mailEnabled: true });
    expect(c.sections.map((s: { key: string }) => s.key)).toEqual(expect.arrayContaining(['stockCritical', 'stockOnHand']));
    const ledger = c.reports.find((r: { slug: string }) => r.slug === 'sell-counts');
    expect(ledger.filters).toContain('categories');
    expect(ledger.filters).not.toContain('range');
    expect(c.reports.some((r: { slug: string }) => r.slug === 'ledger-day')).toBe(false);
    // Ek izin isteyen rapor izni olmayana listelenmez, eklenemez.
    const mine = (await api(sales).get('/report-subscriptions/catalog').expect(200)).body.reports.map((r: { slug: string }) => r.slug);
    expect(mine).toContain('ledger');
    expect(mine).not.toContain('staff-hours');
    await api(sales).post('/report-subscriptions').send(body({ memberIds: [sales.membershipId], report: { slug: 'staff-hours' } })).expect(404);
    const en = await api(A).get('/report-subscriptions/catalog').set('Accept-Language', 'en').expect(200);
    expect(en.body.sections.find((s: { key: string }) => s.key === 'stockCritical').label).toBe('Critical stock');
  });

  describe('alıcının kendi yetkisi', () => {
    it('göremediği bölüm e-postaya ve eke hiç yazılmaz; aboneliği kuran görse bile', async () => {
      const s = await create({ sections: ['totals', 'mobile', 'stockCritical', 'stockOnHand'], memberIds: [ownerMember, sales.membershipId, stock.membershipId] });
      const out = await run(s);
      expect(out).toHaveLength(3);
      const owner = to(out, A)!;
      expect(owner.text).toContain('Net ciro · 110,00 TL');
      expect(owner.text).toMatch(/MÜŞTERİ UYGULAMASI/);
      expect(owner.text).toContain('Çekirdek · 2 kg · 5 kg');
      expect(owner.text).toContain('Un · 40 kg');

      const seller = to(out, sales)!;
      expect(seller.text).toContain('Net ciro · 110,00 TL');
      expect(seller.text + seller.html).not.toMatch(/müşteri uygulaması|stok|çekirdek/i);

      const keeper = to(out, stock)!;
      expect(keeper.text).toContain('Çekirdek · 2 kg · 5 kg');
      expect(keeper.text + keeper.html).not.toMatch(/ciro|110,00|fiş|satış kaydı/i);

      // Ekte "Özet" sayfası (ciro) yalnız satışı görene gider.
      const sheets = (m: MailMessage) => m.attachments!.find((x) => x.filename.endsWith('.xlsx'))!.content.toString('latin1').match(/xl\/worksheets\/sheet\d+\.xml/g)!.length;
      expect(sheets(owner)).toBeGreaterThan(sheets(keeper));
      await remove(s.id);
    });

    it('müşteri uygulaması bölümü, onu görme izni olmayan alıcıya sızmaz', async () => {
      const s = await create({ sections: ['totals', 'mobile'], memberIds: [ownerMember, sales.membershipId] });
      const out = await run(s);
      expect(to(out, A)!.text).toMatch(/müşteri uygulaması/i);
      expect(to(out, sales)!.text).not.toMatch(/müşteri uygulaması/i);
      await remove(s.id);
    });

    it('şubeyi görmeyen alıcı eklenemez; yalnız stok aboneliğinde stok izni aranır, dar yetkili yalnız kendi şubesini alır', async () => {
      const denied = await api(A).post('/report-subscriptions').send(body({ memberIds: [stock.membershipId] })).expect(400);
      expect(denied.body.message).toContain('Depocu');
      expect((await api(A).post('/report-subscriptions').send(body({ sections: ['stockCritical'], memberIds: [sales.membershipId] })).expect(400)).body.message).toContain('stoğunu');
      const s = await create({ sections: ['stockOnHand'], memberIds: [stock.membershipId, narrow.membershipId] });
      const out = await run(s);
      expect(to(out, stock)!.text).toContain('Çekirdek');
      expect(to(out, narrow)!.text).toContain('Kadıköy · Un · 40 kg');
      expect(to(out, narrow)!.text).not.toContain('Çekirdek');
      expect(to(out, narrow)!.text).not.toContain('satış kaydı');
      await remove(s.id);
    });

    it('tüketim ve sayım farkı dönemin hareketlerinden gelir; stoğu görmeyen alıcıya yazılmaz', async () => {
      const wh = (await api(A).get('/stock/warehouses').expect(200)).body.items.find((w: { branchId: string }) => w.branchId === A.branchId).id;
      const bean = (await api(A).get('/stock/products').query({ businessId: A.businessId }).expect(200)).body.items.find((p: { name: string }) => p.name === 'Çekirdek');
      const reasonId = (await api(A).get('/stock/waste-reasons').query({ businessId: A.businessId }).expect(200)).body.items[0].id;
      const waste = (businessDate: string, quantity: number) => api(A).post('/stock/wastes').send({ warehouseId: wh, wasteDate: businessDate, lines: [{ productId: bean.id, quantity, unitId: bean.unitId ?? bean.unit.id, reasonId }] }).expect(201);
      await waste(yesterday, 0.5);
      await waste(new Date(Date.parse(yesterday) - 3 * DAY).toISOString().slice(0, 10), 0.25);
      await db.query(
        `INSERT INTO stock_movements (id, account_id, business_id, branch_id, warehouse_id, product_id, type, quantity, balance_after, entered_quantity, entered_unit_id, unit_cost, business_date, source_type, created_by_name)
         SELECT gen_random_uuid(), account_id, business_id, branch_id, warehouse_id, product_id, 'COUNT_CORRECTION', -0.3, balance_after - 0.3, -0.3, entered_unit_id, unit_cost, business_date, 'COUNT', 'Deneme'
         FROM stock_movements WHERE account_id = $1 AND type = 'WASTE' AND business_date = $2::date`,
        [A.accountId, yesterday],
      );
      const s = await create({ sections: ['totals', 'stockUsage', 'stockCounts'], memberIds: [ownerMember, sales.membershipId, stock.membershipId, narrow.membershipId], branchId: null });
      const out = await run(s);
      for (const p of [A, stock]) {
        expect(to(out, p)!.text).toContain('Çekirdek · 0,8 kg · 80,00 TL');
        expect(to(out, p)!.text).toContain('Çekirdek · -0,3 kg · -30,00 TL');
      }
      expect(to(out, sales)!.text + to(out, sales)!.html).not.toMatch(/tüketim|sayım|çekirdek/i);
      expect(to(out, narrow)!.text).toContain('Bu dönemde stok tüketimi yok.');
      expect(to(out, narrow)!.text).not.toContain('Çekirdek');
      // Dönem içinde arşivlenen şubenin hareketi rapordaki gibi e-postada da kalır.
      await db.query('UPDATE branches SET archived_at = now() WHERE id = $1', [A.branchId]);
      try {
        const again = await create({ sections: ['totals', 'stockUsage'], memberIds: [ownerMember], branchId: null });
        expect(to(await run(again), A)!.text).toContain('Çekirdek · 0,8 kg · 80,00 TL');
        await remove(again.id);
      } finally {
        await db.query('UPDATE branches SET archived_at = NULL WHERE id = $1', [A.branchId]);
      }
      await remove(s.id);
    });

    it('izin sonradan kalkarsa o anki yetki geçerlidir', async () => {
      const s = await create({ sections: ['totals', 'stockOnHand'], memberIds: [stock.membershipId, sales.membershipId] });
      await db.query(`DELETE FROM role_permissions WHERE role_id = $1`, [stock.roleId]);
      try {
        const out = await run(s);
        expect(out.map((m) => m.to)).toEqual([sales.email.toLowerCase()]);
        const row = (await deliveries(s.id)).find((d: { recipient: string }) => d.recipient === stock.email.toLowerCase());
        expect(row).toMatchObject({ status: 'SKIPPED', files: [] });
      } finally {
        await api(A).patch(`/roles/${stock.roleId}`).send({ permissions: [{ permission: 'STOCK_VIEW', scope: 'BUSINESS' }] });
        await remove(s.id);
      }
    });

    it('alıcının yetkisi daha geniş olsa da içerik aboneliğin kapsamında kalır', async () => {
      const s = await create({ sections: ['totals', 'stockOnHand'], memberIds: [narrow.membershipId] }, narrow);
      await db.query('UPDATE report_subscriptions SET member_ids = array_append(member_ids, $2::uuid) WHERE id = $1', [s.id, ownerMember]);
      const owner = to(await run(s), A)!;
      expect(owner.text).toContain('Net ciro · 30,00 TL');
      expect(owner.text).toContain('Un · 40 kg');
      expect(owner.text).not.toContain('Çekirdek');
      await remove(s.id);
    });
  });

  describe('süzgeçli rapor', () => {
    it('kaydedilen süzgeç ve dönemle üretilir, alıcıya dosya olarak gider', async () => {
      const s = await create({ sections: [], report: { slug: 'sell-counts', format: 'csv', params: { categories: 'Kahve', from: '2020-01-01', to: '2020-01-02' } }, memberIds: [ownerMember, sales.membershipId] });
      expect(s.report).toEqual({ slug: 'sell-counts', title: 'Satış sayıları', format: 'csv', params: { categories: 'Kahve' } });
      const out = await run(s);
      expect(out).toHaveLength(2);
      for (const m of out) {
        expect(m.text).toContain('Ekteki rapor: Satış sayıları (1 satır).');
        expect(m.text).not.toContain('satış kaydı yok');
        expect(m.attachments!.map((a) => a.filename)).toEqual([`satis-sell-counts-${yesterday}_${yesterday}.csv`]);
        const csv = m.attachments![0].content.toString('utf8');
        expect(csv).toContain('Latte');
        expect(csv).not.toContain('Çay');
      }
      await remove(s.id);
    });

    it('geçersiz süzgeç, bilinmeyen rapor ve kapsamla çelişen şube reddedilir; süzgeç daralır, sessizce genişlemez', async () => {
      const post = (report: object, over: object = {}) => api(A).post('/report-subscriptions').send(body({ report, ...over }));
      await post({ slug: 'yok-boyle' }).expect(404);
      await post({ slug: 'ledger-day' }).expect(404);
      await post({ slug: 'ledger', format: 'docx' }).expect(400);
      await post({ slug: 'ledger', params: { hacker: '1' } }).expect(400);
      await post({ slug: 'ledger', params: { amountMin: 'x' } }).expect(400);
      await post({ slug: 'ledger', params: { branchId: north } }).expect(400);
      const ok = await post({ slug: 'ledger', params: { branchId: north } }, { branchId: north }).expect(201);
      expect(ok.body.report.params).toEqual({});
      await remove(ok.body.id);
      await api(A).post('/report-subscriptions').send(body({ sections: [] })).expect(400);
    });

    it('raporun ek iznini görmeyen alıcıya rapor hiç yazılmaz', async () => {
      const s = await create({ sections: ['totals'], report: { slug: 'staff-hours' }, memberIds: [ownerMember, sales.membershipId] });
      const out = await run(s);
      expect(to(out, A)!.text).toContain('Ekteki rapor: Personel-saat başı satış');
      expect(to(out, sales)!.text).not.toMatch(/Ekteki rapor|Personel-saat/);
      expect(to(out, sales)!.attachments!.every((a) => !a.filename.includes('staff-hours'))).toBe(true);
      await remove(s.id);
    });

    it('alanı bilmeyen eski ekran kaydedince rapor ve ay günü korunur; null kaldırır', async () => {
      const s = await create({ frequency: 'MONTHLY', monthDay: 31, report: { slug: 'ledger', params: { orderType: 'DELIVERY' } } });
      expect(s).toMatchObject({ frequency: 'MONTHLY', monthDay: 31, scheduleLabel: 'Her ayın son günü 08:00' });
      const old = (await api(A).put(`/report-subscriptions/${s.id}`).send(body({ name: 'Yeni ad', frequency: 'MONTHLY', weekday: null })).expect(200)).body;
      expect(old).toMatchObject({ name: 'Yeni ad', monthDay: 31, report: { slug: 'ledger', format: 'xlsx', params: { orderType: 'DELIVERY' } } });
      const cleared = (await api(A).put(`/report-subscriptions/${s.id}`).send(body({ report: null })).expect(200)).body;
      expect(cleared).toMatchObject({ frequency: 'DAILY', monthDay: null, report: null });
      await api(A).post('/report-subscriptions').send(body({ frequency: 'MONTHLY' })).expect(400);
      await api(A).post('/report-subscriptions').send(body({ frequency: 'MONTHLY', monthDay: 32 })).expect(400);
      await remove(s.id);
    });

    it('önizleme dosyayı ve gizlenen bölümleri söyler, hiçbir şey göndermez', async () => {
      const before = mail.sent.length;
      const p = (await api(sales).post('/report-subscriptions/preview').send(body({ sections: ['totals', 'stockOnHand'], memberIds: [sales.membershipId], report: { slug: 'ledger', format: 'csv' } })).expect(200)).body;
      expect(p.hiddenSections).toEqual(['stockOnHand']);
      expect(p.report).toMatchObject({ title: 'Gün defteri', attached: true, error: null });
      expect(p.report.filename).toMatch(/^satis-ledger-.*\.csv$/);
      expect(mail.sent.length).toBe(before);
    });
  });

  describe('bir kez gönderim', () => {
    it('aylık abonelik önceki takvim ayını bir kez gönderir, sonraki aya kurulur', async () => {
      const s = await create({ frequency: 'MONTHLY', monthDay: 1 });
      const out = await run(s);
      expect(out).toHaveLength(1);
      const [d] = await deliveries(s.id);
      const first = `${day(new Date(s.nextRunAt)).slice(0, 7)}-01`;
      const last = day(new Date(Date.parse(first) - DAY));
      expect(d).toMatchObject({ status: 'SENT', periodFrom: `${last.slice(0, 7)}-01`, periodTo: last });
      expect(await run(s)).toHaveLength(0);
      const next = (await api(A).get('/report-subscriptions').expect(200)).body.find((x: { id: string }) => x.id === s.id);
      expect(day(new Date(next.nextRunAt)).slice(8)).toBe('01');
      expect(new Date(next.nextRunAt).getTime()).toBeGreaterThan(due(s).getTime());
      await remove(s.id);
    });

    it('iki sunucu aynı anda çalışınca her alıcıya tek e-posta gider', async () => {
      const s = await create({ memberIds: [ownerMember, sales.membershipId] });
      const before = mail.sent.length;
      await Promise.all([service.runAccount(A.accountId, due(s)), service.runAccount(A.accountId, due(s)), service.runAccount(A.accountId, due(s))]);
      expect(mail.sent.length - before).toBe(2);
      expect(await deliveries(s.id)).toHaveLength(2);
      await remove(s.id);
    });

    it('gönderim saati değişince aynı dönem ikinci kez gitmez', async () => {
      const s = await create();
      const at = due(s);
      expect(await run(s, at)).toHaveLength(1);
      await db.query('UPDATE report_subscriptions SET next_run_at = $2 WHERE id = $1', [s.id, new Date(at.getTime() + 3_600_000).toISOString().slice(0, -1)]);
      expect(await run(s, new Date(at.getTime() + 2 * 3_600_000))).toHaveLength(0);
      expect(await deliveries(s.id)).toHaveLength(1);
      const row = (await api(A).get('/report-subscriptions').expect(200)).body.find((x: { id: string }) => x.id === s.id);
      expect(row.lastStatus).toBe('SENT');
      await remove(s.id);
    });

    it('sunucu gönderirken kapanırsa kalan alıcıya gider; sonucu bilinmeyen yeniden gitmez', async () => {
      const s = await create({ memberIds: [ownerMember, sales.membershipId] });
      const at = due(s);
      const runAt = new Date(s.nextRunAt);
      const plain = (d: Date) => d.toISOString().slice(0, -1);
      const period = day(new Date(runAt.getTime() - DAY));
      // Sunucu gönderimi almış, ilk alıcıya yollarken kapanmış.
      await db.query('UPDATE report_subscriptions SET next_run_at = $2, run_at = $3, run_claimed_at = $3, run_attempts = 1 WHERE id = $1', [s.id, plain(new Date(runAt.getTime() + DAY)), plain(runAt)]);
      await db.query(
        `INSERT INTO report_delivery_claims (id, account_id, subscription_id, run_key, recipient, subject, period_from, period_to, claimed_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, 'x', $5, $5, now() at time zone 'utc' - interval '1 hour')`,
        [A.accountId, s.id, `D:${period}`, A.email.toLowerCase(), period],
      );
      expect(await run(s, at)).toHaveLength(0); // Daha yeni alınmış: öteki sunucu sürdürüyor olabilir.
      const { ReportDeliveryScheduler } = await import('../src/report-delivery/report-delivery.scheduler');
      const accounts = await db.query('SELECT report_job_account_ids AS id FROM report_job_account_ids($1::timestamp)', [plain(new Date(runAt.getTime() + 20 * 60_000))]);
      expect(ReportDeliveryScheduler).toBeDefined();
      expect(accounts.rows.map((r) => r.id)).toContain(A.accountId);
      const out = await run(s, new Date(runAt.getTime() + 20 * 60_000));
      expect(out.map((m) => m.to)).toEqual([sales.email.toLowerCase()]);
      const unknown = (await deliveries(s.id)).find((d: { recipient: string }) => d.recipient === A.email.toLowerCase());
      expect(unknown).toMatchObject({ status: 'FAILED', uncertain: true });
      const row = (await api(A).get('/report-subscriptions').expect(200)).body.find((x: { id: string }) => x.id === s.id);
      expect(row.lastStatus).toBe('PARTIAL');
      expect(await run(s, new Date(runAt.getTime() + 50 * 60_000))).toHaveLength(0);
      await remove(s.id);
    });

    it('e-posta sunucusu reddederse dönem yeniden çalışınca yalnız ona gider', async () => {
      const s = await create({ memberIds: [ownerMember, sales.membershipId] });
      const at = due(s);
      const send = mail.send.bind(mail);
      mail.send = async (m: MailMessage) => {
        if (m.to === A.email.toLowerCase()) throw new Error('Sunucu reddetti');
        return send(m);
      };
      try {
        expect((await run(s, at)).map((m) => m.to)).toEqual([sales.email.toLowerCase()]);
      } finally {
        mail.send = send;
      }
      await db.query('UPDATE report_subscriptions SET next_run_at = $2 WHERE id = $1', [s.id, new Date(at.getTime() + 3_600_000).toISOString().slice(0, -1)]);
      expect((await run(s, new Date(at.getTime() + 2 * 3_600_000))).map((m) => m.to)).toEqual([A.email.toLowerCase()]);
      expect((await deliveries(s.id)).map((d: { status: string }) => d.status).sort()).toEqual(['FAILED', 'SENT', 'SENT']);
      expect((await api(A).get('/report-subscriptions').expect(200)).body.find((x: { id: string }) => x.id === s.id).lastStatus).toBe('SENT');
      await remove(s.id);
    });

    it('e-posta gönderimi kapalı kurulumda "gönderildi" denmez, dosya panelden iner', async () => {
      const s = await create({ sections: ['totals'] });
      Object.defineProperty(mail, 'driver', { value: 'none', configurable: true });
      try {
        expect(await run(s)).toHaveLength(0);
        expect((await api(A).get('/report-subscriptions/catalog').expect(200)).body.mailEnabled).toBe(false);
      } finally {
        Object.defineProperty(mail, 'driver', { value: 'memory', configurable: true });
      }
      const [d] = await deliveries(s.id);
      expect(d).toMatchObject({ status: 'SKIPPED' });
      expect(d.error).toContain('kapalı');
      await file(A, d.files[0].id).expect(200);
      await remove(s.id);
    });
  });

  describe('gönderilmiş dosya', () => {
    let subId: string;
    let sent: MailMessage[];
    const row = async (p: { email: string }) => (await deliveries(subId)).find((d: { recipient: string }) => d.recipient === p.email.toLowerCase());

    beforeAll(async () => {
      const s = await create({ sections: ['totals', 'stockOnHand'], report: { slug: 'sell-counts', format: 'csv' }, memberIds: [ownerMember, sales.membershipId, stock.membershipId] });
      subId = s.id;
      sent = await run(s);
      expect(sent).toHaveLength(3);
    });

    it('alıcıya giden içeriğin aynısı iner; veri sonradan değişse de', async () => {
      const d = await row(sales);
      expect(d.files).toHaveLength(2);
      const mine = to(sent, sales)!;
      await db.query(`UPDATE sales SET total = total + 100 WHERE account_id = $1`, [A.accountId]);
      try {
        for (const f of d.files) {
          const res = await file(sales, f.id).expect(200);
          expect(Buffer.compare(res.body, mine.attachments!.find((a) => a.filename === f.fileName)!.content)).toBe(0);
          expect(res.headers['content-disposition']).toContain('attachment');
        }
      } finally {
        await db.query(`UPDATE sales SET total = total - 100 WHERE account_id = $1`, [A.accountId]);
      }
      const log = await api(A).get('/audit-trail').query({ action: 'report.delivery_file_downloaded' }).expect(200);
      expect((log.body.items ?? log.body).length).toBeGreaterThan(0);
    });

    it('satış izni olmayan alıcı kendi dosyasını listeler ve indirir, başkasınınkini indiremez', async () => {
      const got = (await api(stock).get('/report-deliveries/received').expect(200)).body;
      const own = got.items.find((i: { name: string }) => i.name === 'Sabah raporu');
      expect(own.files).toHaveLength(1);
      expect(own.files[0].downloadable).toBe(true);
      await file(stock, own.files[0].id).expect(200);
      await file(stock, (await row(sales)).files[0].id).expect(404);
      await api(stock).get(`/report-subscriptions/${subId}/deliveries`).expect(403);
    });

    it('aboneliği görmeyen üye ve başka hesap dosyayı bulamaz; hesap sahibi hepsini indirir', async () => {
      const id = (await row(sales)).files[0].id;
      await file(narrow, id).expect(404);
      await file(B, id, B).expect(404);
      await file(B, id).expect(403);
      expect((await api(B, B).get('/report-deliveries/received').expect(200)).body.items).toEqual([]);
      for (const p of [sales, stock]) for (const f of (await row(p)).files) await file(A, f.id).expect(200);
    });

    it('izni kalkan alıcı eski dosyayı indiremez; aboneliği yöneten dar yetkili kişi stoklu dosyayı indiremez', async () => {
      const id = (await row(stock)).files[0].id;
      await db.query(`DELETE FROM role_permissions WHERE role_id = $1`, [stock.roleId]);
      try {
        expect((await file(stock, id)).status).toBe(403);
        const got = (await api(stock).get('/report-deliveries/received').expect(200)).body;
        expect(got.items[0].files[0].downloadable).toBe(false);
      } finally {
        await api(A).patch(`/roles/${stock.roleId}`).send({ permissions: [{ permission: 'STOCK_VIEW', scope: 'BUSINESS' }] });
      }
      const manager = await person('Satış Yöneticisi', [{ permission: 'SALES_VIEW', scope: 'ACCOUNT' }, { permission: 'SALES_MANAGE', scope: 'ACCOUNT' }]);
      const seen = await deliveries(subId, manager);
      const of = (p: { email: string }) => seen.find((d: { recipient: string }) => d.recipient === p.email.toLowerCase());
      expect(of(stock).files[0].downloadable).toBe(false);
      await file(manager, of(stock).files[0].id).expect(403);
      expect(of(sales).files.every((f: { downloadable: boolean }) => f.downloadable)).toBe(true);
      await file(manager, of(sales).files[0].id).expect(200);
    });

    it('süresi dolan dosya inmez, kaydı ve içeriği silinir; abonelik silinince de içerik kalmaz', async () => {
      const { ReportFileStorage } = await import('../src/report-delivery/report-file-storage');
      const storage = app.get(ReportFileStorage);
      const blobs = async () => (await db.query('SELECT DISTINCT f.blob_id AS id FROM report_delivery_files f JOIN report_deliveries d ON d.id = f.delivery_id WHERE d.subscription_id = $1', [subId])).rows.map((r) => storage.pathOf(A.accountId, r.id));
      const id = (await row(sales)).files[0].id;
      const old = (await db.query('SELECT blob_id AS id FROM report_delivery_files WHERE id = $1', [id])).rows[0].id;
      await db.query(`UPDATE report_delivery_files SET expires_at = '2020-01-01' WHERE id = $1`, [id]);
      await file(sales, id).expect(404);
      expect((await row(sales)).files).toHaveLength(1);
      await service.runAccount(A.accountId, new Date());
      expect((await db.query('SELECT 1 FROM report_delivery_files WHERE id = $1', [id])).rowCount).toBe(0);
      const shared = (await db.query('SELECT count(*)::int AS n FROM report_delivery_files WHERE blob_id = $1', [old])).rows[0].n;
      expect(existsSync(storage.pathOf(A.accountId, old))).toBe(shared > 0);
      const left = await blobs();
      expect(left.length).toBeGreaterThan(0);
      expect(left.every((p) => existsSync(p))).toBe(true);
      await remove(subId);
      expect(left.some((p) => existsSync(p))).toBe(false);
    });
  });
});
