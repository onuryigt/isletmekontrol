import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import request from 'supertest';
import { defaults } from '../src/pos/delivery/settings';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(120000);
describe('Memnun kalmayan misafir masadayken şubeyi yönetene haber', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, tableId: string, token: string, open: string;
  /** Misafirin sayfası: menüyü açtığı andaki hesabın kodu. */
  const page = async (code = token) => (await request(app.getHttpServer()).get('/pos/qr').set('x-menu-token', code).expect(200)).body as { ticketToken: string | null; feedbackTicket: boolean };
  const send = async (dto: object, session = randomUUID(), code = token, ticketToken?: string | null) => {
    const bill = ticketToken === undefined ? (await page(code)).ticketToken : ticketToken;
    await request(app.getHttpServer()).post('/pos/qr/feedback').set('x-menu-token', code).send({ session, ...dto, ...(bill ? { ticketToken: bill } : {}) }).expect(201);
  };
  const notes = async () => (await db.query("SELECT n.title, n.body, n.link, n.entity_id, m.id AS member FROM notifications n JOIN memberships m ON m.id=n.membership_id WHERE n.account_id=$1 AND n.kind='POS_COMPLAINT_GUEST' ORDER BY n.created_at", [a.accountId])).rows;
  const clear = () => db.query("DELETE FROM notifications WHERE account_id=$1", [a.accountId]);
  const close = () => db.query("UPDATE pos_tickets SET status='CANCELLED', closed_at=now() WHERE table_id=$1 AND status='OPEN'", [tableId]);
  const ticket = async () => (await a.t.post('/pos/tickets').send({ tableId, clientOpId: randomUUID() }).expect(200)).body.ticket;

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Mutsuz Kafe');
    tableId = await a.table();
    await a.save('/menu', { ...defaults.qr, published: true });
    const links = (await a.api.get(a.panel).expect(200)).body.links as { id: string | null; url: string }[];
    token = links.find((l) => l.id === tableId)!.url.split('#')[1];
    open = links.find((l) => l.id === null)!.url.split('#')[1];
    await a.kit.invite('Şube Müdürü', [{ branchId: a.branchId }], 'Nöbetçi Müdür');
    const other = (await a.api.post('/branches').send({ businessId: a.businessId, name: 'Öteki' }).expect(201)).body.id;
    await a.kit.invite('Şube Müdürü', [{ branchId: other }], 'Öteki Müdür');
    await a.kit.invite('Personel', [{ branchId: a.branchId }], 'Garson Kişi');
  });
  beforeEach(clear);
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('masada hesap yokken ya da masasız menüden gelen düşük puanda haber gitmez', async () => {
    await send({ stars: 1 });
    await send({ stars: 1 }, randomUUID(), open);
    expect(await notes()).toEqual([]);
  });

  it('hesabı açık masadan düşük puan gelince şubeyi yönetenlere bir kez gider; başka şubenin müdürüne ve garsona gitmez', async () => {
    const tk = await ticket();
    const name = (await db.query('SELECT name FROM pos_tables WHERE id=$1', [tableId])).rows[0].name;
    await send({ stars: 4 }); await send({ mood: 'OK' }); await send({ recommend: false });
    expect(await notes()).toEqual([]);

    await send({ stars: 2 });
    const rows = await notes();
    const people = (await db.query("SELECT m.id, u.full_name FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.account_id=$1", [a.accountId])).rows;
    const who = rows.map((r) => people.find((p) => p.id === r.member)!.full_name);
    expect(who).toContain('Nöbetçi Müdür');
    expect(who).not.toContain('Öteki Müdür');
    expect(who).not.toContain('Garson Kişi');
    expect(rows[0]).toMatchObject({ title: `${name} memnun değil`, entity_id: tk.id, link: '/panel/satis-ekrani/paket/rapor?sube=' + a.branchId });
    expect(rows[0].body).toContain('2 yıldız');
    expect(rows[0].body).toContain('Hesap henüz kapanmadı');

    // Aynı hesapta ikinci misafir de düşük puan verse yeni bildirim yağmaz.
    await send({ mood: 'BAD' }); await send({ stars: 1, comment: 'Çok bekledik' });
    expect(await notes()).toHaveLength(rows.length);
    await close();
  });

  it('yorumlu görüş şikâyete dönerse bildirim şikâyeti açar; yanıtını düşüren misafir de sayılır; yeni hesapta yeniden haber gider', async () => {
    const tk = await ticket();
    const session = randomUUID();
    await send({ stars: 5 }, session);
    expect(await notes()).toEqual([]);
    await send({ stars: 1, comment: 'Çorba soğuk geldi' }, session);
    const [row] = await notes();
    const complaint = (await db.query("SELECT id FROM pos_complaints WHERE account_id=$1 AND summary='Çorba soğuk geldi'", [a.accountId])).rows[0].id;
    expect(row).toMatchObject({ entity_id: tk.id, link: `/panel/satis-ekrani/sikayetler?sube=${a.branchId}&id=${complaint}` });
    expect(row.body).toContain('Çorba soğuk geldi');
  });

  it('kalkmış misafirin puanı masaya yeni oturanlara yazılmaz; onların kendi puanı yine haber verir', async () => {
    await close();
    await ticket();
    const old = await page();
    expect(old.feedbackTicket).toBe(true);
    await close();
    const now = await ticket();
    await send({ stars: 1 }, randomUUID(), token, old.ticketToken);
    await send({ stars: 1 }, randomUUID(), token, null);
    await send({ stars: 1 }, randomUUID(), token, 'uydurma.kod');
    expect(await notes()).toEqual([]);
    await send({ stars: 1 });
    expect((await notes()).map((n) => n.entity_id)).toContain(now.id);
  });

  it('menüyü hesap açılmadan okutan misafirin puanı, arada hesap kapanmadıysa sayılır', async () => {
    await close();
    const visit = (session: string) => request(app.getHttpServer()).post('/pos/qr/visit').set('x-menu-token', token).send({ session }).expect(201);
    const [first, second, unseen] = [randomUUID(), randomUUID(), randomUUID()];
    await visit(first);
    await visit(second);
    const tk = await ticket();
    // Menüyü açtığı bilinmeyenin puanı kimin hesabı olduğu belli olmadan haber doğurmaz.
    await send({ stars: 1 }, unseen, token, null);
    expect(await notes()).toEqual([]);
    await send({ stars: 1 }, first, token, null);
    expect((await notes()).map((n) => n.entity_id)).toContain(tk.id);
    // O hesap kapandı, masaya yenileri oturdu: eski sayfanın puanı onlara yazılmaz.
    await clear();
    await close();
    await ticket();
    await send({ stars: 1 }, second, token, null);
    expect(await notes()).toEqual([]);
  });

  it('okutanın hesabı başka masaya taşındıysa ya da hiç açılmadıysa puanı masaya sonradan oturanlara yazılmaz', async () => {
    await close();
    const visit = async () => { const session = randomUUID(); await request(app.getHttpServer()).post('/pos/qr/visit').set('x-menu-token', token).send({ session }).expect(201); return session; };
    const moved = await visit();
    const tk = await ticket();
    const area = (await a.api.post('/pos/areas').send({ branchId: a.branchId, name: 'Bahçe' }).expect(201)).body.id;
    const other = (await a.api.put(`/pos/areas/${area}/layout`).send({ layoutVersion: 1, tables: [{ name: 'B1', shape: 'RECT', x: 0, y: 0, w: 1, h: 1, rotation: 0, seats: 4 }], fixtures: [] }).expect(200)).body.tables[0].id;
    await a.kit.cmd(a.t, tk, { type: 'MOVE_TABLE', tableId: other });
    await ticket();
    await send({ stars: 1 }, moved, token, null);
    expect(await notes()).toEqual([]);
    await close();

    const left = await visit();
    await db.query("UPDATE pos_qr_visits SET created_at = created_at - interval '40 minutes' WHERE account_id=$1", [a.accountId]);
    await ticket();
    await send({ stars: 1 }, left, token, null);
    expect(await notes()).toEqual([]);
  });

  it('satış ekranı yetkisi kişiye özel kaldırılan müdüre haber gitmez', async () => {
    await close();
    await ticket();
    const id = (await db.query("SELECT m.id FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.account_id=$1 AND u.full_name='Nöbetçi Müdür'", [a.accountId])).rows[0].id;
    await db.query("INSERT INTO member_permission_overrides (id, account_id, membership_id, permission, effect, updated_at) VALUES (gen_random_uuid(), $1, $2, 'POS_MANAGE', 'REVOKE', now())", [a.accountId, id]);
    await send({ stars: 1 });
    const told = (await notes()).map((n) => n.member);
    expect(told.length).toBeGreaterThan(0);
    expect(told).not.toContain(id);
    await db.query('DELETE FROM member_permission_overrides WHERE membership_id=$1', [id]);
  });

  it('bildirim kişinin dilinde yazar', async () => {
    await close();
    await ticket();
    await db.query("UPDATE memberships SET language='en' WHERE account_id=$1 AND id IN (SELECT m.id FROM memberships m JOIN users u ON u.id=m.user_id WHERE u.full_name='Nöbetçi Müdür')", [a.accountId]);
    await send({ mood: 'BAD' });
    expect((await notes()).map((n) => n.title).some((t) => /is not happy/.test(t))).toBe(true);
  });
});
