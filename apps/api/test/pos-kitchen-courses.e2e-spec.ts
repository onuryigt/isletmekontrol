/**
 * POS-6 marş (kurs) uçtan uca: marşa atama, ilk marş hemen gider, sonrakiler
 * bekler (mutfak fişinde ve KDS'te görünmez); ateşleme numarası zorunlu, boş
 * marş 400, çift ateşleme 409; sıra dışı ateşleme uyarısı; atla → sonraki
 * ateşlemeyle gider; atlamayı 10 sn içinde geri alma; gönderilmiş kalemin
 * marşı değişmez; SEND {holdCourses}.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { kitchenApp, kitchenItems, kitchenSetup, printJobs, slipWords } from './pos6-kit';

jest.setTimeout(120_000);

describe('POS-6 marş sistemi', () => {
  let app: INestApplication;
  let db: Client;
  let S: Awaited<ReturnType<typeof kitchenSetup>>;
  const id: Record<string, string> = {};
  let m1: any;

  beforeAll(async () => {
    const k = await kitchenApp();
    app = k.app;
    db = k.db;
    S = await kitchenSetup(app, 'Marşlı Lokanta');
    id.corba = await S.item({ name: 'Çorba', price: 8_000 });
    id.kebap = await S.item({ name: 'Kebap', price: 30_000 });
    id.tatli = await S.item({ name: 'Künefe', price: 12_000 });
    id.cay = await S.item({ name: 'Çay', price: 2_000 });
    id.sicak = await S.station('Sıcak', { isDefault: true });
    await S.printer('Sıcak yazıcı', { stationId: id.sicak });
    await S.printSettings({ coursesEnabled: true, courseNames: ['Başlangıç', 'Ana yemek', 'Tatlı'] });
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  /** Masaya çorba(1), kebap(2), künefe(3), çay (marşsız) ekler; marşları atar. */
  async function coursed(table: string, save = true, kebap = id.kebap, tatli = id.tatli) {
    let t = await S.ticket(S.W(), [id.corba, kebap, tatli, id.cay], { table, save: false });
    const line = (m: string) => t.lines.find((l: any) => l.menuItemId === m).id;
    t = (await S.cmd(S.W(), t, { type: 'ASSIGN_COURSE', lineIds: [line(id.corba)], course: 1 })).ticket;
    t = (await S.cmd(S.W(), t, { type: 'ASSIGN_COURSE', lineIds: [line(kebap)], course: 2 })).ticket;
    t = (await S.cmd(S.W(), t, { type: 'ASSIGN_COURSE', lineIds: [line(tatli)], course: 3 })).ticket;
    if (save) {
      await S.W().post(`/pos/tickets/${t.id}/unlock`).expect(200);
      t = await S.relock(S.W(), t.id);
    }
    return { t, line };
  }
  const statusOf = async (ticketId: string) => Object.fromEntries((await kitchenItems(db, ticketId)).map((i) => [i.name, i.status]));
  const kds = async () => (await S.K().get('/pos/kds/state').expect(200)).body;

  it('ilk marş ve marşsız kalem hemen gider; sonraki marşlar bekler (fişte ve KDS\'te yok)', async () => {
    const { t } = await coursed('M1');
    m1 = t;
    expect(await statusOf(t.id)).toEqual({ Çorba: 'SENT', Kebap: 'HELD', Künefe: 'HELD', Çay: 'SENT' });
    const jobs = await printJobs(db, t.id);
    expect(jobs).toHaveLength(1);
    expect(slipWords(jobs[0].content)).toContain('ÇORBA');
    expect(slipWords(jobs[0].content)).not.toContain('KEBAP');
    const state = await kds();
    const mine = state.orders.filter((o: any) => o.ticketId === t.id);
    expect(mine.flatMap((o: any) => o.items.map((i: any) => i.name)).sort()).toEqual(['Çay', 'Çorba']);
    expect(state.heldCourses.filter((h: any) => h.ticketId === t.id).map((h: any) => [h.course, h.courseName, h.status])).toEqual(
      expect.arrayContaining([
        [2, 'Ana yemek', 'HELD'],
        [3, 'Tatlı', 'HELD'],
      ]),
    );
    const view = (await S.W().get(`/pos/kitchen/tickets/${t.id}`).expect(200)).body;
    expect(view.lines.map((l: { name: string }) => l.name)).toEqual(['Çay', 'Çorba', 'Kebap', 'Künefe']);
    expect(view.courses.map((c: any) => [c.number, c.status, c.pending])).toEqual([
      [1, 'FIRED', 0],
      [2, 'HELD', 1],
      [3, 'HELD', 1],
    ]);
  });

  it('önceki marş bitince salon sıradaki marşın vaktini verir; gönderilince kalkar', async () => {
    const t = m1;
    const due = async () => {
      const view = (await S.W().get('/pos/floor').expect(200)).body;
      return [...view.areas.flatMap((a: any) => a.tables).flatMap((x: any) => x.tickets), ...view.quickTickets].find((x: any) => x.id === t.id).courseDueAt;
    };
    expect(await due()).toBeNull();
    const ready = new Date(Date.now() - 5 * 60_000);
    await db.query("UPDATE pos_kitchen_items SET status = 'READY', ready_at = $2 WHERE ticket_id = $1 AND name = 'Çorba'", [t.id, ready.toISOString().replace('Z', '')]);
    expect(await due()).toBe(new Date(ready.getTime() + 20 * 60_000).toISOString());
    await S.cmd(S.W(), await S.relock(S.W(), t.id), { type: 'FIRE_COURSE', course: 2 });
    expect(await due()).toBeNull();
  });

  it('ateşleme: numara zorunlu, boş marş 400, gönderilen marş 409; ateşlenen marş fişe ve KDS\'e düşer', async () => {
    let { t } = await coursed('M2');
    expect((await S.cmd(S.W(), t, { type: 'FIRE_COURSE' }, 400)).code).toBe('POS_COURSE_REQUIRED');
    expect((await S.cmd(S.W(), t, { type: 'FIRE_COURSE', course: 5 }, 400)).code).toBe('POS_COURSE_EMPTY');
    expect((await S.cmd(S.W(), t, { type: 'FIRE_COURSE', course: 1 }, 409)).code).toBe('POS_COURSE_FIRED');
    const fired = await S.cmd(S.W(), t, { type: 'FIRE_COURSE', course: 2 });
    t = fired.ticket;
    expect(await statusOf(t.id)).toMatchObject({ Kebap: 'SENT', Künefe: 'HELD' });
    const kebapJob = (await printJobs(db, t.id)).find((j) => slipWords(j.content).includes('KEBAP'))!;
    expect(slipWords(kebapJob.content)).toContain('ANAYEMEK');
    expect((await kds()).orders.some((o: any) => o.ticketId === t.id && o.items.some((i: any) => i.name === 'Kebap'))).toBe(true);
    // Çift dokunuş: ikinci ateşleme 409 (yeni clientOpId ile).
    expect((await S.cmd(S.W(), t, { type: 'FIRE_COURSE', course: 2 }, 409)).code).toBe('POS_COURSE_FIRED');
    const ev = (await db.query(`SELECT payload FROM pos_ticket_events WHERE ticket_id = $1 AND type = 'FIRE_COURSE'`, [t.id])).rows;
    expect(ev).toEqual([{ payload: expect.objectContaining({ course: 2, fired: [2], items: 1 }) }]);
  });

  it('sıra dışı ateşleme uyarı taşır; atlanan marş sonraki ateşlemeyle gider; atlama 10 sn içinde geri alınır', async () => {
    let { t } = await coursed('M3');
    t = (await S.cmd(S.W(), t, { type: 'SKIP_COURSE', course: 2 })).ticket;
    t = (await S.cmd(S.W(), t, { type: 'UNSKIP_COURSE', course: 2 })).ticket;
    expect((await S.cmd(S.W(), t, { type: 'UNSKIP_COURSE', course: 2 }, 409)).code).toBe('POS_COURSE_NOT_SKIPPED');
    t = (await S.cmd(S.W(), t, { type: 'SKIP_COURSE', course: 2 })).ticket;
    expect((await S.cmd(S.W(), t, { type: 'SKIP_COURSE', course: 2 }, 409)).code).toBe('POS_COURSE_SKIPPED');
    // 10 sn geçti: geri alınamaz.
    await db.query(`UPDATE pos_ticket_courses SET skipped_at = (now() AT TIME ZONE 'UTC') - interval '11 seconds' WHERE ticket_id = $1 AND number = 2`, [t.id]);
    expect((await S.cmd(S.W(), t, { type: 'UNSKIP_COURSE', course: 2 }, 409)).code).toBe('POS_UNSKIP_EXPIRED');
    expect(await statusOf(t.id)).toMatchObject({ Kebap: 'HELD' });
    t = (await S.cmd(S.W(), t, { type: 'FIRE_COURSE', course: 3 })).ticket;
    expect(await statusOf(t.id)).toMatchObject({ Kebap: 'SENT', Künefe: 'SENT' });
    const ev = (await db.query(`SELECT payload FROM pos_ticket_events WHERE ticket_id = $1 AND type = 'FIRE_COURSE'`, [t.id])).rows[0].payload;
    expect(ev).toMatchObject({ course: 3, fired: [2, 3] });
    expect(ev.outOfOrder).toBeUndefined();
    // Sıra dışı: 2 beklerken 3 ateşlenir, uyarı olay günlüğünde.
    let b = (await coursed('M4')).t;
    b = (await S.cmd(S.W(), b, { type: 'FIRE_COURSE', course: 3 })).ticket;
    const ev2 = (await db.query(`SELECT payload FROM pos_ticket_events WHERE ticket_id = $1 AND type = 'FIRE_COURSE'`, [b.id])).rows[0].payload;
    expect(ev2).toMatchObject({ course: 3, outOfOrder: true });
  });

  it('marş ataması: gönderilmiş kalem değişmez (400), bekleyen kalem başka marşa geçer', async () => {
    const { t, line } = await coursed('M5');
    const before = await kitchenItems(db, t.id);
    const targetId = before.find(i => i.name === 'Künefe')!.order_id;
    const oldId = before.find(i => i.name === 'Kebap')!.order_id;
    expect(oldId).not.toBe(targetId);
    expect((await S.cmd(S.W(), t, { type: 'ASSIGN_COURSE', lineIds: [line(id.corba)], course: 2 }, 400)).code).toBe('POS_LINE_SENT');
    expect((await S.cmd(S.W(), t, { type: 'ASSIGN_COURSE', lineIds: [line(id.kebap)], course: 1 }, 409)).code).toBe('POS_COURSE_FIRED');
    const moved = (await S.cmd(S.W(), t, { type: 'ASSIGN_COURSE', lineIds: [line(id.kebap)], course: 3 })).ticket;
    const items = await kitchenItems(db, t.id);
    const kebap = items.find((i) => i.name === 'Kebap')!;
    const kunefe = items.find((i) => i.name === 'Künefe')!;
    expect([kebap.course, kebap.status, kebap.order_id]).toEqual([3, 'HELD', kunefe.order_id]);
    expect(kunefe.order_id).toBe(targetId);
    expect((await db.query('SELECT id FROM pos_kitchen_orders WHERE ticket_id = $1 AND id = $2', [t.id, oldId])).rows).toEqual([]);
    await S.cmd(S.W(), moved, { type: 'FIRE_COURSE', course: 3 });
    expect(await statusOf(t.id)).toMatchObject({ Kebap: 'SENT', Künefe: 'SENT' });
    const card = (await kds()).orders.find((o: { id: string }) => o.id === targetId);
    expect(card.items.map((i: { name: string }) => i.name).sort()).toEqual(['Kebap', 'Künefe']);
  });

  it('SEND {holdCourses}: ilk marş gider, sonrakiler bekler; bekletmesiz SEND hepsini gönderir', async () => {
    const a = (await coursed('M6', false)).t;
    await S.cmd(S.W(), a, { type: 'SEND', holdCourses: true });
    expect(await statusOf(a.id)).toEqual({ Çorba: 'SENT', Kebap: 'HELD', Künefe: 'HELD', Çay: 'SENT' });
    const b = (await coursed('M7', false)).t;
    await S.cmd(S.W(), b, { type: 'SEND' });
    expect(await statusOf(b.id)).toEqual({ Çorba: 'SENT', Kebap: 'SENT', Künefe: 'SENT', Çay: 'SENT' });
    const courses = (await db.query(`SELECT number, status FROM pos_ticket_courses WHERE ticket_id = $1 ORDER BY number`, [b.id])).rows;
    expect(courses).toEqual([
      { number: 1, status: 'FIRED' },
      { number: 2, status: 'FIRED' },
      { number: 3, status: 'FIRED' },
    ]);
  });

  it('marş değişince aynı istasyondaki farklı yazıcıların kartı ve fişi karışmaz', async () => {
    const stationId = await S.station('Hazırlık');
    const first = await S.printer('Izgara', { stationId });
    const second = await S.printer('Tatlı', { stationId });
    const kebap = await S.item({ name: 'Şiş kebap', price: 15000 });
    const tatli = await S.item({ name: 'Sade künefe', price: 6000 });
    await S.admin().put('/pos/routes').send({ businessId: S.A.businessId, items: [
      { menuItemId: kebap, printerIds: [first] },
      { menuItemId: tatli, printerIds: [second] },
    ] }).expect(200);
    const { t, line } = await coursed('M8', true, kebap, tatli);
    const moved = (await S.cmd(S.W(), t, { type: 'ASSIGN_COURSE', lineIds: [line(kebap)], course: 3 })).ticket;
    const held = (await kitchenItems(db, t.id)).filter(i => i.course === 3);
    expect(held).toHaveLength(2);
    expect(held[0].order_id).not.toBe(held[1].order_id);
    const before = new Set((await printJobs(db, t.id)).map(j => j.id));
    await S.cmd(S.W(), moved, { type: 'FIRE_COURSE', course: 3 });
    const jobs = (await printJobs(db, t.id)).filter(j => !before.has(j.id));
    expect(jobs).toHaveLength(2);
    const grill = slipWords(jobs.find(j => j.printer_id === first)!.content);
    const dessert = slipWords(jobs.find(j => j.printer_id === second)!.content);
    expect(grill).toContain('KEBAP');
    expect(grill).not.toContain('KÜNEFE');
    expect(dessert).toContain('KÜNEFE');
    expect(dessert).not.toContain('KEBAP');
  });
});
