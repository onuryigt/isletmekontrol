/** İş günü bitince açık kalan adisyon: yöneticiye bir kez, taşınanı değil kapanmamış kalanı yazarak gider. */
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import { OpenTicketNoticeService } from '../src/pos/drawer/open-ticket-notice.service';
import { createTestApp, signup } from './helpers';
import { tillKit, type Till } from './pos-kasa-gun-kit';
import { istDay } from './pos5-kit';

jest.setTimeout(180_000);
const HOUR = 3600_000;

describe('Açık kalan adisyon bildirimi', () => {
  let k: Till, second: INestApplication;
  /** İstanbul gününün başı: varsayılan şubede iş günü gece yarısı biter. */
  const midnight = (back = 0) => new Date(`${istDay(back)}T00:00:00+03:00`);
  const notices = async (membershipId?: string) => (await k.db.query(`SELECT * FROM notifications WHERE account_id = $1 AND kind = 'POS_OPEN_TICKETS' AND ($2::uuid IS NULL OR membership_id = $2) ORDER BY created_at`, [k.A.accountId, membershipId ?? null])).rows;
  const logs = async () => (await k.db.query(`SELECT entity_id, recipients FROM scheduled_notice_logs WHERE account_id = $1 AND kind = 'OPEN_TICKET'`, [k.A.accountId])).rows;
  const run = async (now: Date, ...apps: INestApplication[]) => { await Promise.all((apps.length ? apps : [k.app]).map(a => a.get(OpenTicketNoticeService).run(now))); };
  const reset = () => k.db.query(`DELETE FROM notifications WHERE account_id = $1`, [k.A.accountId]);
  let partial: any, full: any, owner: string;

  beforeAll(async () => {
    k = await tillKit('Açık adisyon kafe');
    second = await createTestApp();
    owner = (await k.db.query(`SELECT m.id FROM memberships m WHERE m.account_id = $1 AND m.user_id = $2`, [k.A.accountId, k.A.userId])).rows[0].id;
    const { id } = await k.open();
    // Gün içindeki süre uyarısı ayrı denenir; burada yalnız gün sonu bildirimi.
    await k.kit.api(k.A).put('/pos/settings').send({ businessId: k.A.businessId, settings: { staleNotice: false } }).expect(200);
    // Dünden kalan: 300 TL'nin 100 TL'si alınmış bir adisyon ile hiç ödenmemiş 20 TL'lik adisyon.
    partial = await k.ticketWith(k.M(), [[k.items.kebap, 1]]);
    await k.pay(partial, k.methods.cash, { mode: 'AMOUNT', amount: 10_000 });
    full = await k.ticketWith(k.M(), [[k.items.cay, 1]]);
    await k.dayBack();
    // Bugün açılan adisyonun günü bitmedi.
    await k.ticketWith(k.M(), [[k.items.tatli, 1]]);
    expect(id).toBeTruthy();
  });
  afterAll(async () => { await second?.close(); await k?.close(); });

  it('gün bitiminden 60 dakika dolmadan ve kasa açıkken servis sürüyor olabileceği için gitmez', async () => {
    await run(new Date(+midnight() + 0.9 * HOUR));
    await run(new Date(+midnight() + 5.9 * HOUR));
    expect(await notices()).toEqual([]);
  });

  it('gün bitince şubenin yöneticilerine bir kez gider; iki sunucu ve sonraki turlar tekrarlamaz', async () => {
    const at = new Date(+midnight() + 6 * HOUR);
    await run(at, k.app, second);
    await run(new Date(+at + HOUR), k.app, second);
    const rows = await notices();
    expect(rows.map(r => r.membership_id).sort()).toEqual([owner, k.manager.membershipId].sort());
    const branch = (await k.db.query('SELECT name FROM branches WHERE id = $1', [k.A.branchId])).rows[0].name;
    // 300 TL'nin alınan 100 TL'si söylenmez: kalan 200 + 20.
    expect(rows[0]).toMatchObject({ title: `Gün bitti, 2 adisyon açık kaldı: ${branch}`, body: `Ödenmemiş kalan ₺220,00. Adisyonlar: #${partial.number}, #${full.number}.`,
      entity_type: 'BRANCH', entity_id: k.A.branchId, link: `/panel/satis-ekrani/kasa?sube=${k.A.branchId}` });
    expect((await logs()).map(r => [r.entity_id, r.recipients]).sort()).toEqual([[partial.id, 2], [full.id, 2]].sort());
  });

  it('kapanan adisyon için gitmez; yeniden açılıp yine kalan yeniden bildirilir', async () => {
    await reset();
    await k.db.query(`UPDATE pos_tickets SET reopened_at = $2 WHERE id = $1`, [full.id, new Date(+midnight() + 10 * HOUR).toISOString().replace('Z', '')]);
    await run(new Date(+midnight() + 20 * HOUR));
    expect(await notices()).toEqual([]);
    // Ertesi gün: bugün açılan tatlı da kaldı, yeniden açılan çay da.
    await run(new Date(+midnight(-1) + 7 * HOUR));
    const [n] = await notices(owner);
    expect(n.title).toContain('2 adisyon');
    expect(n.body).toContain('₺120,00');
    expect(n.body).not.toContain(`#${partial.number}`);
  });

  it('kasa raporunu göremeyen yönetici tutarı görmez; izni kalkan hiç almaz; satış ekranı kapalıysa gitmez', async () => {
    const again = async () => { await reset(); await k.db.query(`DELETE FROM scheduled_notice_logs WHERE account_id = $1`, [k.A.accountId]); await run(new Date(+midnight(-1) + 7 * HOUR)); };
    const revoke = (permission: string) => k.db.query(`INSERT INTO member_permission_overrides (id, account_id, membership_id, permission, effect, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, 'REVOKE', now())`, [k.A.accountId, k.manager.membershipId, permission]);
    await revoke('POS_REPORTS_VIEW');
    await again();
    expect((await notices(k.manager.membershipId)).map(r => r.body)).toEqual([expect.stringMatching(/^Adisyonlar: #.*Tahsil edip kapatın ya da iptal edin\.$/)]);
    expect((await notices(owner))[0].body).toContain('₺320,00');
    await revoke('POS_MANAGE');
    await again();
    expect(await notices(k.manager.membershipId)).toEqual([]);
    expect(await notices(owner)).toHaveLength(1);
    await k.db.query(`UPDATE account_modules SET enabled = false WHERE account_id = $1 AND module = 'POS'`, [k.A.accountId]);
    await again();
    expect(await notices()).toEqual([]);
  });

  it('başka hesap etkilenmez', async () => {
    const B = await signup(k.app, 'Komşu kasa');
    await run(new Date(+midnight(-1) + 8 * HOUR));
    expect((await k.db.query(`SELECT 1 FROM notifications WHERE account_id = $1 AND kind = 'POS_OPEN_TICKETS'`, [B.accountId])).rows).toEqual([]);
  });
});

describe('Açık adisyon bildirimi: ileri tarihli sipariş ve çok sayıda açık adisyon', () => {
  let k: Till;
  const midnight = (back = 0) => new Date(`${istDay(back)}T00:00:00+03:00`);
  const utc = (d: Date) => d.toISOString().replace('Z', '');
  const run = (now: Date) => k.app.get(OpenTicketNoticeService).run(now);
  const mine = async () => (await k.db.query(`SELECT n.title, n.body FROM notifications n JOIN memberships m ON m.id = n.membership_id WHERE n.account_id = $1 AND m.user_id = $2 AND n.kind = 'POS_OPEN_TICKETS' ORDER BY n.created_at`, [k.A.accountId, k.A.userId])).rows as { title: string; body: string }[];
  const candidate = async (now: Date) => (await k.db.query(`SELECT 1 FROM pos_open_ticket_account_ids($1) id WHERE id = $2`, [utc(now), k.A.accountId])).rows.length;
  const order = async (item: string, over: { promised?: Date; collected?: boolean } = {}) => {
    const t = await k.ticketWith(k.M(), [[item, 1]]);
    await k.db.query(`UPDATE pos_tickets SET opened_at = $2 WHERE id = $1`, [t.id, utc(new Date(+midnight() - 4 * HOUR))]);
    await k.db.query(`INSERT INTO pos_deliveries (id, account_id, branch_id, ticket_id, client_op_id, channel, courier, payment_channel, collected, items, note, timeline, commission_bp, promised_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, 'DELIVERY', 'OWN', $5, $6, '[]', '', '[]', 0, $7)`,
      [k.A.accountId, k.A.branchId, t.id, randomUUID(), over.collected ? 'ONLINE' : 'CASH', !!over.collected, over.promised ? utc(over.promised) : null]);
    return t;
  };
  beforeAll(async () => { k = await tillKit('İleri tarihli kafe'); });
  afterAll(async () => { await k?.close(); });

  it('teslim günü gelmemiş sipariş açık kalmış sayılmaz; teslim günü bitince bildirilir, çevrimiçi ödenmiş olan kalana girmez', async () => {
    const at = new Date(+midnight() + 7 * HOUR);
    const future = await order(k.items.kebap, { promised: new Date(+midnight() + 19 * HOUR) });
    expect(await candidate(at)).toBe(0);
    await run(at);
    expect(await mine()).toEqual([]);
    const paid = await order(k.items.tatli, { collected: true }), cash = await order(k.items.cay);
    expect(await candidate(at)).toBe(1);
    await run(at);
    const [first] = await mine();
    expect(first.body).toBe(`Ödenmemiş kalan ₺20,00. Adisyonlar: #${paid.number}, #${cash.number}.`);
    await run(new Date(+midnight(-1) + 7 * HOUR));
    expect((await mine())[1].body).toBe(`Ödenmemiş kalan ₺300,00. Adisyonlar: #${future.number}.`);
  });

  it('şubede bildirilmiş yüzlerce eski adisyon dururken yeni açık kalan da bildirilir, hepsi tek bildirimde', async () => {
    await k.db.query(`INSERT INTO pos_tickets (id, account_id, business_id, branch_id, number, opened_at, opened_by_name, total, updated_at)
      SELECT gen_random_uuid(), $1, $2, $3, 10000 + i, $4::timestamp - interval '30 days' + i * interval '1 minute', 'Eski', 100, now() FROM generate_series(1, 620) i`, [k.A.accountId, k.A.businessId, k.A.branchId, utc(midnight())]);
    const at = new Date(+midnight(-1) + 8 * HOUR), before = (await mine()).length;
    await run(at);
    const old = (await mine()).slice(before);
    expect(old).toHaveLength(1);
    expect(old[0].title).toContain('620 adisyon');
    expect(old[0].body).toContain('₺620,00');
    const t = await k.ticketWith(k.M(), [[k.items.cay, 1]]);
    await run(new Date(+midnight(-1) + 9 * HOUR));
    const all = await mine();
    expect(all).toHaveLength(before + 2);
    expect(all.at(-1)!.body).toBe(`Ödenmemiş kalan ₺20,00. Adisyonlar: #${t.number}.`);
    expect(await candidate(new Date(+midnight(-1) + 9 * HOUR))).toBe(0);
  });
});

describe('Gün içinde uzun süredir açık kalan adisyon', () => {
  let k: Till, second: INestApplication;
  const MIN = 60_000;
  const utc = (d: Date) => d.toISOString().replace('Z', '');
  /** Gün bitti bildirimi araya girmesin diye saat İstanbul gününün ortasından yürür. */
  const noon = new Date(+new Date(`${istDay(0)}T00:00:00+03:00`) + 12 * HOUR);
  const after = (minutes: number) => new Date(+noon + minutes * MIN);
  const run = async (now: Date, ...apps: INestApplication[]) => { await Promise.all((apps.length ? apps : [k.app]).map(a => a.get(OpenTicketNoticeService).run(now))); };
  const mine = async () => (await k.db.query(`SELECT n.title, n.body, n.link FROM notifications n JOIN memberships m ON m.id = n.membership_id WHERE n.account_id = $1 AND m.user_id = $2 AND n.kind = 'POS_OPEN_TICKETS' ORDER BY n.created_at, n.title`, [k.A.accountId, k.A.userId])).rows;
  const openedAt = async (item: string, at: Date) => {
    const t = await k.ticketWith(k.M(), [[item, 1]]);
    await k.db.query(`UPDATE pos_tickets SET opened_at = $2 WHERE id = $1`, [t.id, utc(at)]);
    return t;
  };
  const setting = (settings: object) => k.kit.api(k.A).put('/pos/settings').send({ businessId: k.A.businessId, settings });
  let first: any;

  beforeAll(async () => {
    k = await tillKit('Uzun açık kafe');
    second = await createTestApp();
    first = await openedAt(k.items.kebap, noon);
  });
  afterAll(async () => { await second?.close(); await k?.close(); });

  it('süre işletmenin ayarından gelir; dolmadan gitmez, dolunca iki sunucudan bir kez gider', async () => {
    await setting({ staleMinutes: 29 }).expect(400);
    await setting({ staleMinutes: 45 }).expect(200);
    await run(after(44));
    expect(await mine()).toEqual([]);
    await run(after(46), k.app, second);
    await run(after(60), k.app, second);
    const branch = (await k.db.query('SELECT name FROM branches WHERE id = $1', [k.A.branchId])).rows[0].name;
    expect(await mine()).toEqual([{ title: `1 adisyon 45 dakikadan uzun süredir açık: ${branch}`, body: `Ödenmemiş kalan ₺300,00. Adisyonlar: #${first.number}.`, link: `/panel/satis-ekrani/kasa?sube=${k.A.branchId}` }]);
    expect((await k.db.query(`SELECT recipients FROM scheduled_notice_logs WHERE account_id = $1 AND kind = 'LONG_OPEN_TICKET'`, [k.A.accountId])).rows).toEqual([{ recipients: 2 }]);
  });

  it('yeni adisyonda öncekini yinelemez; teslim saati gelmemiş sipariş beklenir', async () => {
    const late = await openedAt(k.items.cay, after(60)), order = await openedAt(k.items.tatli, after(60));
    await k.db.query(`INSERT INTO pos_deliveries (id, account_id, branch_id, ticket_id, client_op_id, channel, courier, payment_channel, collected, items, note, timeline, commission_bp, promised_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, 'DELIVERY', 'OWN', 'CASH', false, '[]', '', '[]', 0, $5)`, [k.A.accountId, k.A.branchId, order.id, randomUUID(), utc(after(120))]);
    await run(after(106));
    expect((await mine()).map(n => n.body)).toEqual([expect.stringContaining(`#${first.number}.`), `Ödenmemiş kalan ₺20,00. Adisyonlar: #${late.number}.`]);
    await run(after(166));
    expect((await mine())[2].body).toBe(`Ödenmemiş kalan ₺100,00. Adisyonlar: #${order.number}.`);
  });

  it('kapatılınca gitmez; açılınca süre aşan bildirilir, gün bitince yine ayrıca bildirilir', async () => {
    await setting({ staleMinutes: 45, staleNotice: false }).expect(200);
    const t = await openedAt(k.items.cay, after(180));
    await run(after(300));
    expect(await mine()).toHaveLength(3);
    await setting({ staleMinutes: 45, staleNotice: true }).expect(200);
    await run(after(300));
    expect((await mine())[3].body).toContain(`#${t.number}.`);
    await run(after(20 * 60));
    const all = await mine();
    expect(all).toHaveLength(5);
    expect(all.filter(n => n.title.startsWith('Gün bitti, 4 adisyon açık kaldı'))).toHaveLength(1);
    // Gün sonunda bildirilen adisyon için süre uyarısı artık gitmez.
    await k.db.query(`DELETE FROM scheduled_notice_logs WHERE account_id = $1 AND kind = 'LONG_OPEN_TICKET'`, [k.A.accountId]);
    await run(after(21 * 60));
    expect(await mine()).toHaveLength(5);
  });
});
