/** Masalar misafire uyuyor mu: masa planı panelden kurulur, adisyonlar gerçek tablodan okunur, kim görür. */
import { addDays } from '../src/workforce/availability';
import { Kisi, merkezKit, MerkezKit } from './merkez-kit';
import { istanbulDay } from './saat-kit';

const today = istanbulDay();

describe('masalar misafire uyuyor mu', () => {
  let k: MerkezKit;
  let mudur: Kisi;
  let calisan: Kisi;
  let area: { id: string; layoutVersion: number; tables: any[] };
  const get = (who: { token: string } = k.A, branchId = k.A.branchId, account = k.A) => k.api(who, account).get(`/pos/tables/fit?branchId=${branchId}`);
  const plan = async () => (await k.api(k.A).get(`/pos/floor-plan?branchId=${k.A.branchId}`).expect(200)).body.areas.find((a: any) => a.id === area.id);
  const save = async (change: (t: any) => any) => {
    const a = await plan();
    return k.api(k.A).put(`/pos/areas/${a.id}/layout`).send({ layoutVersion: a.layoutVersion, tables: a.tables.map(({ openTickets, dirty, ...t }: any) => change(t)), fixtures: a.fixtures }).expect(200);
  };

  beforeAll(async () => {
    k = await merkezKit('Masa Uyumu');
    for (const a of [k.A, k.B]) await k.api(a, a).put('/modules/POS').send({ enabled: true }).expect(200);
    area = (await k.api(k.A).post('/pos/areas').send({ branchId: k.A.branchId, name: 'Salon' }).expect(201)).body;
    await k.api(k.A).post(`/pos/areas/${area.id}/tables`).send({ count: 8, prefix: 'S', seats: 4 }).expect(201);
    await k.db.query(`UPDATE pos_tables SET created_at = now() - interval '200 days' WHERE branch_id = $1`, [k.A.branchId]);
    // On gün, sekiz masa 19.00–21.00 dolu: beş masada iki, üç masada dört kişi. Gel-al ve iptal karışmaz.
    await k.db.query(
      `INSERT INTO pos_tickets (id, account_id, business_id, branch_id, number, status, order_type, opened_at, closed_at, opened_by_name, business_date, table_id, guest_count, updated_at)
       SELECT gen_random_uuid(), $1, $3, $2, 1000 + n * 100 + t.i * 3 + x.s, x.status::"PosTicketStatus", x.type, ($4::date - n + interval '19 hours') AT TIME ZONE 'Europe/Istanbul' AT TIME ZONE 'UTC',
         ($4::date - n + interval '21 hours') AT TIME ZONE 'Europe/Istanbul' AT TIME ZONE 'UTC', 'Deneme', $4::date - n, t.id, CASE WHEN x.s > 0 THEN 9 WHEN t.i <= 5 THEN 2 ELSE 4 END, now()
       FROM generate_series(1, 10) n, (SELECT id, row_number() OVER (ORDER BY sort_order)::int AS i FROM pos_tables WHERE branch_id = $2) t, (VALUES (0, 'PAID', 'DINE_IN'), (1, 'CANCELLED', 'DINE_IN'), (2, 'PAID', 'TAKEAWAY')) x(s, status, type)`,
      [k.A.accountId, k.A.branchId, k.A.businessId, today],
    );
    mudur = await k.davet('Şube Müdürü', 'Müdür', [{ branchId: k.sube2 }]);
    calisan = await k.davet('Personel', 'Çalışan', [{ branchId: k.A.branchId }]);
  }, 120_000);
  afterAll(() => k.kapat());

  it('masalar doluyken boş sandalyeyi ve bölünecek masayı söyler', async () => {
    const r = (await get().expect(200)).body;
    expect(r).toMatchObject({ status: 'OK', from: addDays(today, -56), to: addDays(today, -1), planChanged: null, sameSeats: 4, tickets: 80, guestPct: 100, fullDays: 10, fullMinutes: 120, peakHour: 19, emptySeatPct: 31 });
    expect(r.sizes).toEqual([{ seats: 4, tables: 8, avgGuests: 2.8, halfPct: 63, split: 2 }]);
    expect(r.weekdays).toHaveLength(3);
  });

  it('rezervasyonla ayrılan ikinci masa, adisyonu olmasa da doludur', async () => {
    const t = (await k.db.query(`SELECT id FROM pos_tables WHERE branch_id = $1 ORDER BY sort_order`, [k.A.branchId])).rows.map((r) => r.id);
    await k.db.query(`UPDATE pos_tickets SET status = 'CANCELLED' WHERE table_id = $1 AND status = 'PAID' AND business_date < $2::date - 1`, [t[7], today]);
    expect((await get().expect(200)).body).toMatchObject({ status: 'NOT_FULL', fullDays: 1 });
    await k.db.query(
      `WITH r AS (INSERT INTO pos_reservations (id, account_id, branch_id, request_id, status, name, party_size, starts_at, ends_at, ticket_id, seated_at, created_by_name, updated_at)
         SELECT gen_random_uuid(), $1, $2, gen_random_uuid(), 'SEATED', 'Grup', 4, opened_at, closed_at, id, opened_at, 'Deneme', now() FROM pos_tickets WHERE table_id = $3 AND status = 'PAID' AND order_type = 'DINE_IN' RETURNING id)
       INSERT INTO pos_reservation_tables (reservation_id, table_id, account_id, sort_order) SELECT r.id, x.id, $1, x.o FROM r, (VALUES ($3::uuid, 0), ($4::uuid, 1)) x(id, o)`,
      [k.A.accountId, k.A.branchId, t[6], t[7]],
    );
    expect((await get().expect(200)).body).toMatchObject({ status: 'OK', fullDays: 10, fullMinutes: 120 });
  });

  it('müdür yalnız kendi şubesine bakar; yetkisiz çalışan ve başka hesap göremez', async () => {
    expect((await get(mudur, k.sube2).expect(200)).body).toMatchObject({ status: 'FEW_TABLES', sizes: [] });
    await get(mudur).expect(403);
    await get(calisan).expect(403);
    await get(k.B, k.A.branchId, k.B).expect(404);
  });

  it('masanın yeri değişince hesap sürer, kişi sayısı değişince yeni planla baştan başlar', async () => {
    await save((t) => ({ ...t, name: `${t.name}x` }));
    expect((await get().expect(200)).body.status).toBe('OK');
    await save((t) => ({ ...t, seats: 2 }));
    expect((await k.izler('pos.layout_saved')).map((i) => i.meta.seats)).toEqual([undefined, 8]);
    expect((await get().expect(200)).body).toMatchObject({ status: 'PLAN_CHANGED', planChanged: today, sizes: [] });
  });
});
