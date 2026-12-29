import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Access } from '../access/access';
import type { AccessService } from '../access/access.service';
import { MemoryRateLimiter } from '../common/rate-limit';
import type { PrismaService } from '../db/prisma.service';
import { BranchKeysController, ExternalReadController } from './branch-keys.controller';

const branchId = randomUUID();
const accountId = randomUUID();
const membershipId = randomUUID();
const businessId = randomUUID();
const keyId = randomUUID();
const userId = randomUUID();
const token = 'Bearer iko_' + 'A'.repeat(43);
const request = { name: 'Özet', scopes: ['sales:read' as const], expiresInDays: 14 };
const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
const validate = (value: unknown) => pipe.transform(value, {
  type: 'body', metatype: Reflect.getMetadata('design:paramtypes', BranchKeysController.prototype, 'issue')[2],
});

function fixture() {
  const access = {
    accountId, membershipId, userId, has: jest.fn(() => true), moduleEnabled: jest.fn(() => true), coversBranch: jest.fn(() => true),
  };
  const hit = { id: keyId, account_id: accountId, user_id: userId };
  const entry = { branch_id: branchId, scopes: ['sales:read', 'products:read'] };
  const resolve = jest.fn().mockResolvedValue([hit]);
  const policy = jest.fn().mockResolvedValue([]);
  const tx = {
    $queryRaw: jest.fn(async (sql: TemplateStringsArray, ...args: unknown[]) => {
      if (sql[0].includes('INSERT INTO')) return [{ id: keyId, expiresAt: new Date(), prefix: args[5] }];
      if (sql[0].includes('FROM open_api_keys')) return [entry];
      return policy();
    }),
    branch: { findUnique: async () => ({ id: branchId, businessId, business: { timezone: 'Europe/Istanbul', currency: 'TRY' } }) },
    business: { findUniqueOrThrow: async () => ({ currency: 'TRY' }) },
    account: { findUnique: async () => null },
    posMenuItem: { findMany: jest.fn().mockResolvedValue([]) },
    sale: { groupBy: jest.fn().mockResolvedValue([]) },
    auditLog: { create: jest.fn() },
  };
  const db = {
    run: (ctx: { accountId?: string }, fn: Function) => fn(ctx.accountId ? tx : { $queryRaw: resolve }),
  } as unknown as PrismaService;
  const load = jest.fn().mockResolvedValue({ ok: true, access, accountStatus: 'ACTIVE' });
  const limiter = new MemoryRateLimiter();
  const api = new ExternalReadController(db, { load } as unknown as AccessService, limiter);
  const admin = new BranchKeysController(db);
  return { api, admin, limiter, resolve, tx, entry, policy, access, load };
}

describe('Şube okuma anahtarları', () => {
  it('yalnız iki okuma kapsamına ve geçerli süreye izin verir', async () => {
    await expect(validate(request)).resolves.toMatchObject(request);
    for (const patch of [{ name: '  ' }, { scopes: [] }, { scopes: ['sales:read', 'sales:read'] }, { scopes: ['products:write'] },
      { expiresInDays: 0 }, { expiresInDays: 366 }, { expiresInDays: 1.5 }, { branchId }]) {
      await expect(validate({ ...request, ...patch })).rejects.toMatchObject({ status: 400 });
    }
  });

  it('açık anahtarı sorgu ve denetim kayıtlarına vermez, kapsamı doğrular', async () => {
    const { admin, tx, access } = fixture();
    const actor = access as unknown as Access;
    const first = await admin.issue(actor, branchId, request);
    const second = await admin.issue(actor, branchId, request);
    expect(first.key).toMatch(/^iko_[\w-]{43}$/);
    expect(second.key).not.toBe(first.key);
    expect(first.item.prefix).toBe(first.key.slice(0, 12));
    expect(JSON.stringify([tx.$queryRaw.mock.calls, tx.auditLog.create.mock.calls])).not.toContain(first.key);
    access.has.mockReturnValue(false);
    await expect(admin.issue(actor, branchId, request)).rejects.toMatchObject({ status: 403 });
    expect(tx.auditLog.create).toHaveBeenCalledTimes(2);
  });

  it('genel veri, terminal ve eski POS anahtarlarıyla çözümleme yapmaz', async () => {
    const { api, resolve } = fixture();
    for (const other of ['ika_', 'ikpos_', 'ipt_', 'ikp_']) {
      await expect(api.summary(token.replace('iko_', other), {})).rejects.toMatchObject({ status: 401 });
    }
    expect(resolve).not.toHaveBeenCalled();
    expect(() => api.summary(token, { branchId })).toThrow();
  });

  it('her çağrıda üyelik, yetki, şube ve iptal durumunu yeniden denetler', async () => {
    const { api, resolve, tx, policy, access, load, entry } = fixture();
    resolve.mockResolvedValueOnce([]);
    await expect(api.summary(token, {})).rejects.toMatchObject({ status: 401 });
    load.mockResolvedValueOnce({ ok: false });
    await expect(api.summary(token, {})).rejects.toMatchObject({ status: 401 });
    tx.$queryRaw.mockResolvedValueOnce([]);
    await expect(api.summary(token, {})).rejects.toMatchObject({ status: 401 });
    policy.mockResolvedValueOnce([{ branchId, blocked: ['POS'] }]);
    await expect(api.summary(token, {})).rejects.toMatchObject({ status: 403 });
    access.coversBranch.mockReturnValueOnce(true).mockReturnValueOnce(false);
    await expect(api.summary(token, {})).rejects.toMatchObject({ status: 403 });
    entry.scopes = ['products:read'];
    await expect(api.summary(token, {})).rejects.toMatchObject({ status: 403 });
    expect(tx.sale.groupBy).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });

  it('üründe şube fiyatı, açık fiyat ve imleç çalışır, günlük özette ayrıntı olmaz', async () => {
    const { api, tx } = fixture();
    const row = { name: 'Çay', price: 1000, prices: [{ price: 1200 }], cost: 500 };
    tx.posMenuItem.findMany.mockResolvedValueOnce([{ ...row, id: '1' }, { ...row, id: '2', openPrice: true }, { ...row, id: '3' }]);
    await expect(api.products(token, { limit: 2 })).resolves.toEqual({
      branchId, currency: 'TRY', nextCursor: '2', items: [
        { name: 'Çay', id: '1', category: null, price: 1200 }, { name: 'Çay', id: '2', category: null, price: null },
      ],
    });
    await expect(api.summary(token, {})).resolves.toEqual({
      branchId, currency: 'TRY', localFrom: expect.any(String), localTo: expect.any(String), revenue: 0, receipts: 0,
    });
    expect(tx.auditLog.create).toHaveBeenCalledTimes(2);
  });

  it('iki uç aynı anahtarın hız sınırını paylaşır', async () => {
    const { api, limiter, load } = fixture();
    for (let i = 0; i < 59; i++) limiter.hit('external-read:' + keyId, 60, 60_000);
    await api.products(token, {});
    await expect(api.summary(token, {})).rejects.toMatchObject({ status: 429 });
    expect(load).toHaveBeenCalledTimes(1);
  });
});
