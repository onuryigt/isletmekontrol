/** İş günü bitince açık kalan adisyon: yöneticiye bir kez, taşınanı değil kapanmamış kalanı yazarak gider. */
import type { INestApplication } from '@nestjs/common';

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
