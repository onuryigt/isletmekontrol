import type { Tx } from '../../db/prisma.service';
import { Actor, FiscalService } from '../edocument/fiscal.service';
import { FiscalEnd, zLabel, zNumber } from './fiscal';
import { receiptTotal } from './report';

const from = new Date('2031-03-02T02:00:00Z');
const to = new Date('2031-03-03T02:00:00Z');
const scope = { accountId: 'hesap', branchId: 'şube' };
const ctx = { ...scope, businessId: 'işletme', access: { coversBranch: () => true } } as unknown as Actor;
const rows = [
  { externalId: 'a', total: 1201, type: 'SALE' },
  { externalId: 'a:refund:1', total: 200, type: 'RETURN' },
  { externalId: 'b', total: 400, type: 'SALE' },
] as const;
const summary = { stats: { from, to, receiptTotal: receiptTotal([...rows]) }, rows } as unknown as Parameters<FiscalEnd['close']>[2];

function setup() {
  const service = new FiscalService({} as never, {} as never, {} as never, {} as never, {} as never);
  const record = jest.spyOn(service, 'record').mockResolvedValue(undefined);
  const devices = [{ id: '1', name: 'Ön kasa', mode: 'OK' }, { id: '2', name: 'Yan kasa', mode: 'OK' }];
  const create = jest.fn(({ data }) => ({ ...data, id: 'belge-' + data.deviceId }));
  const findMany = jest.fn(({ where }) => where.deviceId === '1'
    ? [{ kind: 'RECEIPT', amount: 1200 }, { kind: 'REFUND', amount: 200 }]
    : [{ kind: 'RECEIPT', amount: 400 }]);
  const db = {
    posFiscalConfig: { findUnique: jest.fn(async () => ({ integration: 'AUTO', profiles: {} })) },
    posFiscalDevice: { findMany: jest.fn(async () => devices), count: jest.fn(async () => devices.length), update: jest.fn(),
      findFirst: jest.fn(({ where }) => devices.find(d => d.id === where.id)) },
    posTicketPayment: { count: jest.fn(async () => 0) },
    posFiscalTicket: { findMany: jest.fn(async () => [{ ticketId: 'a', deviceId: '1' }, { ticketId: 'b', deviceId: '2' }]) },
    posFiscalDocument: { create, findMany, count: jest.fn(async () => 3), groupBy: jest.fn(async () => devices.map(d => ({ deviceId: d.id }))),
      findUnique: jest.fn(({ where }) => create.mock.results.find(r => r.value.key === where.accountId_key.key)?.value) },
  };
  const tx = db as unknown as Tx;
  const end = new FiscalEnd(service);
  return { db, service, devices, record, create, findMany, close: (actor = ctx) => end.close(tx, actor, summary),
    retry: (plan: Awaited<ReturnType<typeof end.close>>) => end.retry(tx, ctx, plan, 'terminal') };
}

describe('Gün sonu ile ÖKC mutabakatı', () => {
  it('iki cihazda iadeyi bir kez düşer, bir kuruşluk eksiği gizlemez ve ikinci Z kesmez', async () => {
    const { db, close, create, findMany } = setup();
    const z = await close();
    expect(z).toMatchObject({ status: 'OK', expected: 1401, amount: 1400, difference: -1, devices: [
      { documentId: 'belge-1', expected: 1001, amount: 1000, difference: -1 },
      { documentId: 'belge-2', expected: 400, amount: 400, difference: 0 },
    ] });
    expect(zNumber(z)).toMatch(/^Z-.*?, Z-/);
    expect(create.mock.calls[0][0].data.payload).toMatchObject({ expected: 1001, difference: -1 });
    expect(db.posFiscalTicket.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining(scope) }));
    expect(findMany).toHaveBeenCalledWith({ where: { ...scope, deviceId: '1', status: 'OK',
      kind: { in: ['RECEIPT','REFUND'] }, createdAt: { gte: from, lt: to } } });
    expect(await close()).toEqual(z);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it.each([['OFFLINE', 'ERROR'], ['PAPER', 'ERROR'], ['BUSY', 'PENDING']])('%s durumunda yalnız eksik Z yeniden denenir', async (mode, status) => {
    const { devices, close, retry, create } = setup();
    devices[1].mode = mode;
    const z = await close();
    expect(z.status).toBe(status);
    expect(zNumber(z)).toBeNull();
    expect(z.difference).toBeUndefined();
    expect(z.devices[1]).toMatchObject({ status, message: expect.any(String) });
    devices[1].mode = 'OK';
    const result = await retry(z);
    expect(result.devices[0]).toEqual(z.devices[0]);
    expect(result).toMatchObject({ status: 'OK', expected: 1401, amount: 1400, difference: -1 });
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('yetkisiz kasiyer adına cihaz komutu üretmez, yönetici aynı tutarla tamamlar', async () => {
    const { close, retry, record } = setup();
    const z = await close({ ...ctx, access: { coversBranch: () => false } } as unknown as Actor);
    expect(z.status).toBe('PENDING');
    expect(record).not.toHaveBeenCalled();
    expect(await retry(z)).toMatchObject({ status: 'OK', expected: 1401 });
  });

  it('cihaz tanımlı değilse deneme numarası vermez', async () => {
    const { db, close, retry, record } = setup();
    db.posFiscalConfig.findUnique.mockResolvedValue({ integration: 'NONE', profiles: {} });
    db.posFiscalDocument.count.mockResolvedValue(0);
    const z = await close();
    expect(z).toMatchObject({ status: 'NOT_CONFIGURED', devices: [], message: expect.any(String) });
    expect(zNumber(z)).toBeNull();
    expect(zLabel(z)).toBe('Cihaz yok');
    expect(record).not.toHaveBeenCalled();
    // Önceden Z bekliyor kalan cihazsız gün de yeniden denenince yansız duruma geçer.
    expect(await retry({ ...z, status: 'PENDING', message: 'ÖKC eşlemesini kontrol edin.' })).toEqual(z);
  });

  it('bağlantı açık ama şubede cihaz yoksa Z beklenmez, cihaz eklenince yeniden denenir', async () => {
    const { db, service, devices, close, retry } = setup();
    const all = devices.splice(0);
    db.posFiscalDocument.count.mockResolvedValue(0);
    db.posFiscalDocument.groupBy.mockResolvedValue([]);
    const z = await close();
    expect(z.status).toBe('NOT_CONFIGURED');
    const route = jest.spyOn(service, 'route').mockResolvedValue({ device: null } as never);
    devices.push(all[0]);
    expect(await retry(z)).toMatchObject({ status: 'PENDING', devices: [], message: 'ÖKC eşlemesini kontrol edin.' });
    route.mockResolvedValue({ device: all[0] } as never);
    const later = await retry(z);
    expect(later).toMatchObject({ status: 'OK', devices: [{ deviceId: '1', expected: 1401 }] });
    expect(later.message).toBeUndefined();
  });

  it('gün içinde mali belge kesildiyse bağlantı kapansa da Z eksiktir', async () => {
    const { db, close, retry } = setup();
    db.posFiscalConfig.findUnique.mockResolvedValue({ integration: 'NONE', profiles: {} });
    const z = await close();
    expect(z).toMatchObject({ status: 'PENDING', devices: [], message: 'ÖKC eşlemesini kontrol edin.' });
    expect(zLabel(z)).toBe('Z bekliyor');
    expect(await retry(z)).toMatchObject({ status: 'PENDING', message: 'ÖKC bağlantısını etkinleştirin.' });
  });

  it('üretim kipinde deneme sürücüsü belge düzenlemez', async () => {
    const { close, create } = setup();
    const env = jest.replaceProperty(process, 'env', { ...process.env, NODE_ENV: 'production', FISCAL_DRIVER: 'fake' });
    try {
      const z = await close();
      expect(z.status).toBe('ERROR');
      expect(z.devices[0].message).toContain('devre dışı');
      expect(create).not.toHaveBeenCalled();
    } finally { env.restore(); }
  });

  it('bekleyen ödeme ve kayıt hatasını cihaz kesintisi saymaz', async () => {
    const { db, close, create } = setup();
    db.posTicketPayment.count.mockResolvedValueOnce(1);
    await expect(close()).rejects.toMatchObject({ response: { code: 'PENDING_PAYMENTS' } });
    create.mockImplementationOnce(() => { throw new Error('Kayıt başarısız'); });
    await expect(close()).rejects.toThrow('Kayıt başarısız');
  });
});
