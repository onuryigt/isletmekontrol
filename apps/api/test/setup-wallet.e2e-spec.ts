import { NotificationsService } from '../src/notifications/notifications.service';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { grantExtra, reserveSetup, finishSetup, setupBalance } from '../src/ai/setup-wallet';
import { chargeCredits } from '../src/ai/ai-ledger';
import { PrismaService, type Tx } from '../src/db/prisma.service';
import { createTestApp, signup } from './helpers';

describe('Kurulum kredileri', () => {
  let app: INestApplication;
  let db: PrismaService;
  beforeAll(async () => {
    app = await createTestApp();
    db = app.get(PrismaService);
  });
  afterAll(async () => app.close());

  async function wallet(monthly = 10) {
    const { accountId, userId, branchId } = await signup(app);
    const run = <T>(fn: (tx: Tx) => Promise<T>) => db.run({ accountId, userId }, fn);
    const membershipId = await run(async tx => (await tx.membership.findFirstOrThrow({ where: { accountId, userId } })).id);
    const access = { accountId, membershipId };
    const balance = (now?: Date) => run(tx => setupBalance(tx, access, monthly, now));
    const reserve = (requestId: string, credits: number, now?: Date) => run(tx => reserveSetup(tx, access, monthly,
      { requestId, branchId, credits, model: 'gpt-image-1.5:low', feature: 'style' }, now));
    const finish = (key: string, success: boolean, now?: Date) => run(tx => finishSetup(tx, access, key, success, app.get(NotificationsService), now));
    const extra = (id: string, credits: number) => run(tx => grantExtra(tx, accountId, credits, id));
    const charge = (credits: number) => run(tx => chargeCredits(tx,
      { ...access, credits, feature: 'ASSISTANT', balance: 999, now: new Date() }));
    return { run, access, accountId, branchId, membershipId, balance, reserve, finish, extra, charge };
  }

  it('kurulum kredisi eşiğe inince yöneticiyi ayda bir kez uyarır, ayrılan veya iade edilen kredi bildirim üretmez', async () => {
    const w = await wallet();
    const warnings = () => w.run(tx => tx.notification.findMany({
      where: { accountId: w.accountId, membershipId: w.membershipId, kind: { in: ['AI_CREDITS_LOW', 'AI_CREDITS_EXHAUSTED'] } },
    }));
    const canceled = randomUUID(), charged = randomUUID(), next = randomUUID();
    const first = randomUUID();
    await w.reserve(canceled, 9);
    await w.reserve(first, 1);
    await w.finish(first, true);
    expect(await warnings()).toHaveLength(0);
    await w.finish(canceled, false);
    await w.reserve(charged, 7);
    expect(await warnings()).toHaveLength(0);
    await Promise.all([w.finish(charged, true), w.finish(charged, true)]);
    expect(await warnings()).toMatchObject([{ kind: 'AI_CREDITS_LOW' }]);
    await w.reserve(next, 2);
    await w.finish(next, true);
    expect(await warnings()).toHaveLength(1);
  });

  it('kurulumda uyarı eşiği sıfırsa kredi bitse bile bildirim göndermez', async () => {
    const w = await wallet();
    await w.run(tx => tx.aiSettings.upsert({ where: { accountId: w.accountId },
      create: { accountId: w.accountId, warnPercent: 0 }, update: { warnPercent: 0 } }));
    const key = randomUUID();
    await w.reserve(key, 10);
    await w.finish(key, true);
    expect(await w.run(tx => tx.notification.count({ where: { accountId: w.accountId, kind: 'AI_CREDITS_EXHAUSTED' } }))).toBe(0);
  });

  it('iki rezervasyon, başka özellik ve aynı işlemin tekrarları tek bakiyeyi paylaşır', async () => {
    const w = await wallet();
    const ids = [randomUUID(), randomUUID()];
    const requests = await Promise.allSettled(ids.map(id => w.reserve(id, 8)));
    expect(requests.map(r => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    const winner = ids[requests.findIndex(r => r.status === 'fulfilled')];
    expect(await w.balance()).toMatchObject({ balance: 2, reserved: 8, low: true });
    await expect(w.reserve(winner, 8)).rejects.toMatchObject({ status: 409 });
    const charges = await Promise.allSettled([w.charge(10), w.charge(10)]);
    expect(charges.filter(r => r.status === 'fulfilled')).toEqual([{ status: 'fulfilled', value: 2 }]);
    await Promise.all([w.finish(winner, true), w.finish(winner, true)]);
    expect(await w.balance()).toMatchObject({ balance: 0, reserved: 0 });
    const rows = await w.run(tx => tx.aiCreditEntry.findMany({ where: { kind: 'USAGE' } }));
    expect(rows).toHaveLength(2);
    expect(rows.find(r => r.uniqueKey === 'setup:' + winner)).toMatchObject({
      model: 'gpt-image-1.5:low', amount: -8, membershipId: w.membershipId, note: 'Ürün görseli',
    });
  });

  it('başarısız ve süresi biten işlemler bakiye döndürür, kimlik yeniden kullanılamaz', async () => {
    const w = await wallet();
    const key = randomUUID();
    await w.reserve(key, 9);
    await w.finish(key, false);
    await w.finish(key, false);
    expect(await w.balance()).toMatchObject({ balance: 10, reserved: 0 });
    await expect(w.reserve(key, 9)).rejects.toMatchObject({ status: 409 });
    await expect(w.finish(key, true)).rejects.toMatchObject({ status: 409 });
    const other = randomUUID();
    await w.reserve(other, 10);
    const late = new Date(Date.now() + 11 * 60_000);
    expect(await w.balance(late)).toMatchObject({ balance: 10, reserved: 0 });
    await expect(w.finish(other, true, late)).rejects.toMatchObject({ status: 409 });
    await expect(w.reserve(other, 10, late)).rejects.toMatchObject({ status: 409 });
  });

  it('kişi limiti ortak ve ayrılmış tutara duyarlı, ek kredi mükerrer yüklenmez', async () => {
    const w = await wallet();
    const id = randomUUID();
    const granted = await Promise.all([w.extra(id, 6), w.extra(id, 6)]);
    expect(granted.filter(r => r.applied)).toHaveLength(1);
    await expect(w.extra(id, 3)).rejects.toMatchObject({ status: 409 });
    await expect(w.extra(randomUUID(), -2)).rejects.toMatchObject({ status: 400 });
    await w.run(tx => tx.aiSettings.create({ data: { accountId: w.accountId, perUserMonthlyLimit: 5 } }));
    const key = randomUUID();
    await w.reserve(key, 3);
    expect(await w.balance()).toMatchObject({ balance: 13, memberRemaining: 2 });
    await expect(w.reserve(randomUUID(), 3)).rejects.toMatchObject({ status: 429 });
    expect(await w.charge(4)).toBe(2);
    await w.finish(key, true);
    expect(await w.balance()).toMatchObject({ balance: 11, memberRemaining: 0 });
    await expect(w.charge(1)).rejects.toMatchObject({ status: 429 });
  });

  it('İstanbul ay devrinde geç dönen işlem önceki aya, kalan ek kredi yeni aya aittir', async () => {
    const before = new Date('2029-01-31T20:59:30Z');
    const after = new Date('2029-01-31T21:00:30Z');
    const w = await wallet();
    await w.extra(randomUUID(), 5);
    const [first, second] = [randomUUID(), randomUUID()];
    await w.reserve(first, 8, before);
    await w.reserve(second, 6, before);
    expect(await w.balance(after)).toMatchObject({ period: '2029-02', balance: 11, reserved: 14 });
    await w.finish(first, true, after);
    await w.finish(second, false, after);
    expect(await w.balance(after)).toMatchObject({ balance: 15, reserved: 0 });
    const rows = await w.run(tx => tx.aiCreditEntry.findMany({ where: { period: '2029-01' } }));
    expect(rows.find(r => r.kind === 'USAGE')?.amount).toBe(-8);
    expect(rows.find(r => r.kind === 'EXPIRY')?.amount).toBe(-2);
    expect(rows.filter(r => r.kind === 'EXPIRY')).toHaveLength(1);
  });

  it('hesaplar birbirinin rezervasyonunu göremez, değiştiremez veya şubesini kullanamaz', async () => {
    const a = await wallet(), b = await wallet();
    const key = randomUUID();
    await a.reserve(key, 7);
    expect(await b.run(tx => tx.$queryRaw`SELECT request_id FROM ai_setup_holds`)).toEqual([]);
    await expect(b.finish(key, true)).rejects.toMatchObject({ status: 404 });
    await expect(b.run(tx => reserveSetup(tx, b.access, 10, {
      requestId: key, branchId: a.branchId, feature: 'guide', credits: 1, model: 'gpt-4.1-mini',
    }))).rejects.toMatchObject({ status: 404 });
    await b.reserve(key, 2);
    expect(await a.balance()).toMatchObject({ balance: 3, reserved: 7 });
    expect(await b.balance()).toMatchObject({ balance: 8, reserved: 2 });
  });
});
