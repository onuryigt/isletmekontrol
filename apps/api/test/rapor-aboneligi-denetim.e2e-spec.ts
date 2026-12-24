/**
 * Rapor aboneliğinin sınır durumları: önizleyenin yetkisi, bir alıcının
 * hazırlanamayan içeriği, gönderim sırasında kopan veritabanı ve seçilebilen
 * her raporun her sıklıkta kurulabilmesi. E-posta sahte göndericiye gider.
 */
import { INestApplication } from '@nestjs/common';
import { existsSync } from 'node:fs';
import { Client } from 'pg';
import request from 'supertest';

import type { MemoryMailSender as Memory } from '../src/mail/mail';
import type { ReportSubscriptionsService as Service } from '../src/report-delivery/report-subscriptions.service';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const DAY = 86_400_000;
const yesterday = new Date(Date.now() + 3 * 3_600_000 - DAY).toISOString().slice(0, 10);
/** Dünün özetinin gönderim anı (bugün 08:00). */
const runAt = new Date(Date.parse(`${yesterday}T05:00:00Z`) + DAY);
const plain = (d: Date) => d.toISOString().slice(0, -1);

interface Person {
  token: string;
  email: string;
  membershipId: string;
}

describe('rapor aboneliği sınır durumları', () => {
  let app: INestApplication;
  let mail: Memory;
  let db: Client;
  let A: SignedUp;
  let service: Service;
  let ownerMember: string;
  let sales: Person;
  let stock: Person;

  const api = (p: { token: string }) => as(app, p.token, A.accountId);
  const body = (over: object = {}) => ({ name: 'Sabah raporu', sections: ['totals'], frequency: 'DAILY', sendHour: 8, memberIds: [ownerMember], emails: [], ...over });
  const create = async (over: object = {}) => {
    const s = (await api(A).post('/report-subscriptions').send(body(over)).expect(201)).body as { id: string };
    await db.query('UPDATE report_subscriptions SET next_run_at = $2 WHERE id = $1', [s.id, plain(runAt)]);
    return s.id;
  };
  const run = async (minutes: number) => {
    const before = mail.sent.length;
    await service.runAccount(A.accountId, new Date(runAt.getTime() + minutes * 60_000));
    return mail.sent.slice(before).map((m) => m.to).sort();
  };
  const remove = (id: string) => api(A).delete(`/report-subscriptions/${id}`).expect(204);
  const deliveries = async (id: string) => (await api(A).get(`/report-subscriptions/${id}/deliveries`).expect(200)).body as { recipient: string; status: string; error: string | null; files: unknown[] }[];

  async function person(name: string, permissions: { permission: string; scope: string }[]): Promise<Person> {
    const roleId = (await api(A).post('/roles').send({ name, permissions }).expect(201)).body.id;
    const email = uniqueEmail('rapor-sinir').toLowerCase();
    const inv = await api(A).post('/invitations').send({ email, roleId, units: [{ businessId: A.businessId }] }).expect(201);
    const acc = await request(app.getHttpServer()).post('/invitations/accept').send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200);
    const members = (await api(A).get('/report-subscriptions/recipients').expect(200)).body as { id: string; email: string }[];
    return { token: acc.body.accessToken, email, membershipId: members.find((m) => m.email === email)!.id };
  }

  beforeAll(async () => {
    const { MemoryMailSender } = await import('../src/mail/mail');
    mail = new MemoryMailSender();
    app = await createTestApp({ mail });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    service = app.get((await import('../src/report-delivery/report-subscriptions.service')).ReportSubscriptionsService);
    A = await signup(app, 'Sınır Kafe');
    await api(A).put('/modules/STOCK').send({ enabled: true }).expect(200);
    await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201);
    ownerMember = (await api(A).get('/report-subscriptions/recipients').expect(200)).body.find((r: { email: string }) => r.email === A.email).id;
    sales = await person('Satış Gören', [{ permission: 'SALES_VIEW', scope: 'BUSINESS' }, { permission: 'SALES_MANAGE', scope: 'BUSINESS' }]);
    stock = await person('Depocu', [{ permission: 'STOCK_VIEW', scope: 'BUSINESS' }]);

    const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: 'Kasa', kind: 'API' }).expect(201);
    const key = (await api(A).post(`/sales-sources/${src.body.id}/keys`).send({ branchId: A.branchId, name: 'Kasa 1' }).expect(201)).body.key as string;
    await request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`)
      .send({ sales: [1, 2].map((n) => ({ externalId: `S${n}`, receiptNo: `S${n}`, soldAt: `${yesterday}T12:00:00+03:00`, total: 80, items: [{ name: 'Latte', quantity: 1, unitPrice: 80, category: 'Kahve' }], payments: [{ method: 'Nakit', amount: 80 }] })) })
      .expect(200);
    const kg = (await api(A).get('/stock/units').expect(200)).body.items.find((u: { abbreviation: string }) => u.abbreviation === 'kg').id;
    const cat = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Kuru' }).expect(201)).body.id;
    const wh = (await api(A).get('/stock/warehouses').expect(200)).body.items.find((w: { branchId: string }) => w.branchId === A.branchId).id;
    const p = await api(A).post('/stock/products').send({ businessId: A.businessId, name: 'Çekirdek', categoryId: cat, unitId: kg, criticalLevel: 5 }).expect(201);
    await api(A).post('/stock/entries').send({ warehouseId: wh, lines: [{ productId: p.body.id, quantity: 2, unitId: kg, unitPrice: 10000 }] }).expect(201);
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('kayıtlı aboneliği önizleyen, aboneliği kuranın görüp kendisinin göremediği bölümü görmez', async () => {
    const id = await create({ sections: ['totals', 'stockOnHand'], report: { slug: 'staff-hours', format: 'csv' }, businessId: A.businessId });
    const mine = (await api(A).get(`/report-subscriptions/${id}/preview`).expect(200)).body;
    expect(mine.text).toContain('Çekirdek');
    const seen = (await api(sales).get(`/report-subscriptions/${id}/preview`).expect(200)).body;
    expect(seen.text).toContain('Net ciro');
    expect(seen.text + seen.html).not.toMatch(/Çekirdek|Personel-saat/);
    expect(seen.hiddenSections).toEqual(['stockOnHand']);
    expect(seen.report).toBeNull();
    await remove(id);
  });

  it('satış özeti hazırlanamasa da stok bölümünü alan kişiye e-postası gider', async () => {
    const id = await create({ sections: ['totals', 'stockCritical'], memberIds: [ownerMember, stock.membershipId] });
    await db.query(`UPDATE sales SET currency = 'EUR' WHERE account_id = $1 AND receipt_no = 'S2'`, [A.accountId]);
    try {
      expect(await run(1)).toEqual([stock.email]);
    } finally {
      await db.query(`UPDATE sales SET currency = 'TRY' WHERE account_id = $1`, [A.accountId]);
    }
    const rows = await deliveries(id);
    expect(rows.map((d) => [d.recipient, d.status]).sort()).toEqual([[A.email.toLowerCase(), 'FAILED'], [stock.email, 'SENT']].sort());
    expect(rows.find((d) => d.status === 'FAILED')!.error).toContain('para birimi');
    // Nedeni düzelince dönem yeniden çalışırsa yalnız gitmeyene gider.
    await db.query('UPDATE report_subscriptions SET next_run_at = $2 WHERE id = $1', [id, plain(new Date(runAt.getTime() + 3_600_000))]);
    expect(await run(61)).toEqual([A.email.toLowerCase()]);
    await remove(id);
  });

  it('gönderim sırasında veritabanı koparsa kalan alıcılara sonra devam edilir, giden yinelenmez', async () => {
    const id = await create({ memberIds: [ownerMember, sales.membershipId] });
    const target = service as unknown as { record: (...a: unknown[]) => Promise<string> };
    const record = target.record.bind(service);
    let broken = true;
    target.record = async (...a) => {
      if (broken) throw new Error('bağlantı koptu');
      return record(...a);
    };
    let first: string[];
    try {
      first = await run(1);
    } finally {
      broken = false;
      target.record = record;
    }
    expect(first).toHaveLength(1);
    const later = await run(20);
    expect([...first, ...later].sort()).toEqual([A.email.toLowerCase(), sales.email].sort());
    expect(await run(40)).toEqual([]);
    await remove(id);
  });

  it('hazırlanması hep hata veren gönderim üç denemeden sonra tek kayıtla kapanır', async () => {
    const id = await create();
    const target = service as unknown as { content: unknown };
    const content = target.content;
    target.content = async () => {
      throw new Error('hesap hatası');
    };
    try {
      for (const minutes of [1, 20, 40]) expect(await run(minutes)).toEqual([]);
    } finally {
      target.content = content;
    }
    expect(await run(60)).toEqual([]);
    expect((await deliveries(id)).map((d) => [d.recipient, d.status])).toEqual([['-', 'FAILED']]);
    expect((await db.query('SELECT run_at, run_attempts FROM report_subscriptions WHERE id = $1', [id])).rows[0]).toEqual({ run_at: null, run_attempts: 0 });
    await remove(id);
  });

  it('öncekiler uzun sürünce sıradaki gönderim eski saatle alınmaz; öteki sunucu onu yarıda kalmış sanmaz', async () => {
    const ids = [await create(), await create()];
    const send = mail.send.bind(mail);
    const now = Date.now;
    const claimed: Date[] = [];
    mail.send = async (m) => {
      const late = now() + 20 * 60_000;
      Date.now = () => late;
      claimed.push(...(await db.query(`SELECT to_char(max(run_claimed_at), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS at FROM report_subscriptions WHERE id = ANY($1::uuid[])`, [ids])).rows.map((r) => new Date(r.at)));
      return send(m);
    };
    try {
      expect(await run(1)).toHaveLength(2);
    } finally {
      Date.now = now;
      mail.send = send;
    }
    expect(claimed[1].getTime() - claimed[0].getTime()).toBeGreaterThan(15 * 60_000);
    for (const id of ids) await remove(id);
  });

  it('kaydı yazılamayan dosyanın içeriği diskte kalmaz', async () => {
    const { DeliveryFilesService } = await import('../src/report-delivery/delivery-files.service');
    const { ReportFileStorage } = await import('../src/report-delivery/report-file-storage');
    const storage = app.get(ReportFileStorage);
    const written: string[] = [];
    const write = storage.write.bind(storage);
    storage.write = (account, id, data) => {
      written.push(storage.pathOf(account, id));
      return write(account, id, data);
    };
    try {
      // Abonelik gönderim sürerken silinmiş: teslim kaydı yok.
      await app.get(DeliveryFilesService).save(A.accountId, '00000000-0000-4000-8000-000000000001', [{ filename: 'a.csv', contentType: 'text/csv', content: Buffer.from('a') }], { branches: {}, loyaltyBusinessIds: [] });
    } finally {
      storage.write = write;
    }
    expect(written).toHaveLength(1);
    expect(existsSync(written[0])).toBe(false);
  });

  it('yalnız göremeyeceği rapor seçiliyse kişi alıcı olarak eklenemez', async () => {
    const r = await api(A).post('/report-subscriptions').send(body({ sections: [], report: { slug: 'staff-hours' }, memberIds: [sales.membershipId] }));
    expect(r.status).toBe(400);
    expect(r.body.message).toContain('Satış Gören');
  });

  it('listelenen her rapor günlük, haftalık ve aylık dönemle hazırlanır', async () => {
    const { reports } = (await api(A).get('/report-subscriptions/catalog').expect(200)).body as { reports: { slug: string }[] };
    expect(reports.length).toBeGreaterThan(20);
    const failed: string[] = [];
    for (const { slug } of reports) {
      for (const when of [{ frequency: 'DAILY' }, { frequency: 'WEEKLY', weekday: 1 }, { frequency: 'MONTHLY', monthDay: 31 }]) {
        const r = await api(A).post('/report-subscriptions/preview').send(body({ ...when, sections: [], report: { slug, format: 'csv' } }));
        if (r.status !== 200 || r.body.report?.error || !r.body.report?.filename) failed.push(`${slug} ${when.frequency}: ${r.status} ${r.body.message ?? r.body.report?.error}`);
      }
    }
    expect(failed).toEqual([]);
  });
});
