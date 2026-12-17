import { PrismaService } from '../db/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SalesIngestService } from '../sales/ingest';
import { PosSyncService } from './pos-sync.service';
import { getAdapter } from './adapters';
import { openConnectionSecret } from './secret';
import { AdapterError } from './adapters/types';

jest.mock('../modules/module-state', () => ({ isModuleEnabled: async () => true }));
jest.mock('./secret', () => ({ openConnectionSecret: jest.fn() }));
jest.mock('./adapters', () => ({ getAdapter: jest.fn() }));

function setup(blocked: string[]) {
  const policy = { branchId: 'a', blocked };
  const source = (id: string) => ({ id, branchId: id, business: {}, kind: 'PULL', adapter: 'GOPOS', secretEnc: 'sample', syncEveryMinutes: 1 });
  const tx = {
    $queryRaw: jest.fn((sql: unknown, accountId?: string, branchId?: string) => {
      if (!accountId) return [{ id: 'account' }];
      expect(accountId).toBe('account');
      return !branchId || branchId === policy.branchId ? [policy] : [];
    }),
    account: { findUnique: () => ({ status: 'ACTIVE' }) },
    salesSource: {
      findUnique: ({ where }: { where: { id: string } }) => source(where.id),
      findMany: ({ where }: { where: { kind?: string } }) => where.kind ? [source('a'), source('b')] : [{ branchId: 'a' }],
      update: jest.fn(),
    },
    salesSourceEvent: { create: jest.fn() },
    posAgent: { findMany: () => [{ branchId: 'a' }], update: jest.fn() },
    posDayClose: { findMany: () => [{ branchId: 'a' }] },
    branch: { findUnique: jest.fn() },
  };
  const db = { run: (_: unknown, fn: (client: typeof tx) => unknown) => fn(tx) } as unknown as PrismaService;
  const notifications = {} as NotificationsService;
  const ingest = new SalesIngestService(db, notifications);
  jest.spyOn(ingest, 'resolve').mockResolvedValue({
    account_id: 'account', branch_id: 'a', key_id: 'test', source_id: 'source',
    prefix: 'ikp_', paused_at: null, revoked_at: null, source_archived_at: null,
  });
  const pull = jest.fn().mockResolvedValue({ sales: [], dayCloses: [], requests: 1, done: false });
  (getAdapter as jest.Mock).mockReturnValue({ key: 'GOPOS', parseConfig: () => ({}), pull });
  return { tx, policy, pull, ingest, sync: new PosSyncService(db, notifications) };
}

beforeEach(() => { jest.clearAllMocks(); });

describe.each(['SALES', 'POS_HUB'])('%s şube istisnası', (key) => {
  it('yalnız açık şubeyi çeker, kapalı şubeye uyarı ve takip kaydı yazmaz', async () => {
    const { tx, sync, pull } = setup([key]);
    expect(await sync.syncSource('account', 'a', { manual: true })).toMatchObject({ status: 'SKIPPED' });
    expect(openConnectionSecret).not.toHaveBeenCalled();
    const result = await sync.runDue();
    expect(result.synced).toMatchObject([{ sourceId: 'b', status: 'OK' }]);
    expect(pull).toHaveBeenCalledTimes(1);
    expect(tx.salesSource.update).toHaveBeenCalledTimes(1);
    expect(tx.salesSource.update.mock.calls[0][0].where.id).toBe('b');
    expect(tx.posAgent.update).not.toHaveBeenCalled();
  });

  it('satış, fiyat, Z, dosya ve ajan bildirimini yalnız ret günlüğüne alır', async () => {
    const { ingest, tx } = setup([key]);
    const at = '2026-01-12T20:00:00Z';
    for (const send of [
      () => ingest.push(null, { sales: [{ externalId: '1', soldAt: at, total: 12 }] }),
      () => ingest.pushPriceChanges(null, { priceChanges: [{ externalId: '2', product: 'Çay', oldPrice: 10, newPrice: 12, changedAt: at }] }),
      () => ingest.pushZReports(null, { zReports: [{ businessDate: '2026-01-12', total: 12 }] }),
      () => ingest.pushRows(null, { fileName: 'demo.csv', rows: [['id', 'tutar'], ['3', 12]] }),
      () => ingest.heartbeat(null, { instanceId: 'agent-one' }),
    ]) {
      await expect(send()).rejects.toMatchObject({ response: { statusCode: 403, code: 'MODULE_DISABLED' } });
    }
    expect(tx.branch.findUnique).not.toHaveBeenCalled();
    expect(tx.salesSourceEvent.create.mock.calls.map(([event]) => event.data.outcome)).toEqual(Array(5).fill('REJECTED'));
  });
});

it.each([true, false])('çekme sırasında kapatılırsa sonuç veya hata işlenmez (hata = %s)', async (failed) => {
  const { tx, sync, pull, policy } = setup([]);
  pull.mockImplementationOnce(async () => {
    policy.blocked.push('POS_HUB');
    if (failed) throw new AdapterError('Deneme', 'BAD_RESPONSE');
    return { sales: [{}], dayCloses: [], done: true };
  });
  await expect(sync.syncSource('account', 'a')).resolves.toMatchObject({ status: 'SKIPPED' });
  expect(tx.salesSource.update).not.toHaveBeenCalled();
  expect(tx.salesSourceEvent.create).not.toHaveBeenCalled();
  policy.blocked = [];
  await expect(sync.syncSource('account', 'a')).resolves.toMatchObject({ status: 'OK' });
});
