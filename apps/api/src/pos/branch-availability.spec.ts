import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { PrismaService } from '../db/prisma.service';
import { CallerController } from './delivery/caller.controller';
import { PosAuthService, sha256 } from './pos-auth.service';
import { PosTerminalsService } from './terminals.service';
import { menuToken, businessToken } from './qr/menu';
import { QrService } from './qr/qr.service';

jest.mock('../modules/module-state', () => ({ loadModuleState: async () => ({ active: ['POS', 'SALES', 'QR'] }) }));

const accountId = randomUUID();
const off = randomUUID();
const on = randomUUID();
const device = 'ipt_' + 'A'.repeat(43);
const header = 'Bearer ' + device;
const blocked = { response: { statusCode: 403, code: 'MODULE_DISABLED', module: 'POS' } };

function fixture(restriction = 'POS') {
  const branch = { id: off, businessId: 'business', business: { name: 'Marka' } };
  const terminal = { id: 't', branchId: off, branch, tokenHash: sha256(device), name: 'Kasa', lastSeenAt: null };
  const resolver = jest.fn().mockImplementation(async () => [{
    terminal_id: 't', account_id: accountId, branch_id: terminal.branchId, expires_at: new Date(Date.now() + 60_000),
    id: 'phone', branchId: terminal.branchId, accountId,
  }]);
  const policies = jest.fn(async (_sql: unknown, tenant: string, id?: string) => {
    expect(tenant).toBe(accountId);
    return (id === off || !id) && restriction ? [{ branchId: off, blocked: [restriction] }] : [];
  });
  const account = { status: 'ACTIVE', trialEndsAt: null };
  const tx = {
    $queryRaw: policies,
    account: { findUnique: async () => account, findUniqueOrThrow: async () => account },
    branch: { findFirst: async () => branch, findUnique: async () => branch },
    posAccessGrant: { deleteMany: jest.fn() },
    posTerminal: { findUnique: async () => terminal, findFirst: async () => terminal, update: jest.fn(), updateMany: jest.fn(), create: jest.fn() },
    posCallerDevice: { findFirst: jest.fn(), updateMany: jest.fn() },
    posDeliverySettings: {
      findFirst: async () => ({ settings: { qr: { published: true }, branch: {} } }),
      findMany: async () => [{ branchId: off, branch: { name: 'Kapalı' } }, { branchId: on, branch: { name: 'Açık' } }],
    },
    branchWorkingHours: { findMany: async () => [] },
    // u-merkez F4: tatil takvimi (bugünün geçerli saati)
    businessHoliday: { findMany: async () => [] },
    branchSpecialDay: { findMany: async () => [] },
    branchHolidayPolicy: { findUnique: async () => null },
  };
  const db = {
    run: (ctx: { accountId?: string }, fn: Function) => fn(ctx.accountId ? tx : { $queryRaw: resolver }),
  } as unknown as PrismaService;
  const auth = new PosAuthService(db, {} as never, {} as never);
  return { db, auth, tx, terminal, policies, enable: () => { restriction = ''; } };
}

describe('Şube satış modülü', () => {
  beforeEach(() => { jest.replaceProperty(process, 'env', { ...process.env, JWT_SECRET: randomUUID() }); });
  afterEach(() => { jest.restoreAllMocks(); });

  it.each(['POS', 'SALES'])('%s kapalıysa eşlenmiş cihazın okuma ve satışını engeller, geri açınca aynı cihaz çalışır', async key => {
    const { auth, tx, terminal, enable } = fixture(key);
    await expect(auth.terminal(header)).rejects.toMatchObject(blocked);
    await expect(auth.staff(header, 'session', { write: true })).rejects.toMatchObject(blocked);
    expect(tx.posTerminal.update).not.toHaveBeenCalled();
    await expect(auth.logout(header, 'session')).resolves.toEqual({ ok: true });
    expect(tx.posAccessGrant.deleteMany).toHaveBeenCalledTimes(1);
    terminal.branchId = on;
    await expect(auth.terminal(header)).resolves.toMatchObject({ branchId: on });
    terminal.branchId = off;
    enable();
    await expect(auth.terminal(header, { write: true })).resolves.toMatchObject({ branchId: off });
  });

  it('eski eşleme kodunu tüketmez ve aynı şubede yeni terminal açmaz', async () => {
    const { db, tx } = fixture();
    const service = new PosTerminalsService(db, {} as never);
    await expect(service.pair('ABCD-EFGH')).rejects.toMatchObject(blocked);
    const access = { accountId, coversBranch: () => true };
    await expect(service.pairHere(access as never, { branchId: off, name: 'Kasa' })).rejects.toMatchObject(blocked);
    expect(tx.posTerminal.updateMany).not.toHaveBeenCalled();
    expect(tx.posTerminal.create).not.toHaveBeenCalled();
  });

  it('şube kapalıyken telefon eşleştirme ve durum sorgusunu reddeder', async () => {
    const { db, tx } = fixture();
    const service = new CallerController(db, {} as never);
    await expect(service.pair({ code: '12345678', deviceName: 'Telefon' })).rejects.toMatchObject(blocked);
    await expect(service.status('Bearer ipc_' + 'A'.repeat(43))).rejects.toMatchObject(blocked);
    expect(tx.posCallerDevice.updateMany).not.toHaveBeenCalled();
    expect(tx.posCallerDevice.findFirst).not.toHaveBeenCalled();
  });

  it('basılı şube bağlantısını kapatır, ortak QR kodunda diğer şubeyi gösterir', async () => {
    const { db } = fixture();
    const qr = new QrService(db, {} as never, {} as never, {} as never);
    await expect(qr.menu(menuToken({ accountId, branchId: off, tableId: null }))).rejects.toMatchObject({ status: 403 });
    await expect(qr.menu(businessToken(accountId, 'business'))).resolves.toEqual({
      name: 'Marka', branches: [{ name: 'Açık', token: menuToken({ accountId, branchId: on, tableId: null }) }],
    });
  });
});
