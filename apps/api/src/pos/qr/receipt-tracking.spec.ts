import { NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PrismaService, Tx } from '../../db/prisma.service';
import { defaultBlocks, sampleBill } from '../printing/receipt-blocks';
import { renderReceipt } from '../printing/receipt-render';
import { PosReceiptsService } from '../printing/receipts.service';
import { progress, readReceiptToken, receiptStatus, receiptTrackingUrl } from './receipt-tracking';

const scope = { accountId: randomUUID(), branchId: randomUUID(), ticketId: randomUUID() };
const originalSecret = process.env.JWT_SECRET;
beforeAll(() => { process.env.JWT_SECRET = randomUUID(); });
afterAll(() => {
  if (!originalSecret) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = originalSecret;
});
const token = (now?: number) => new URL(receiptTrackingUrl(scope, now)).hash.slice(1);

it('her baskıda farklı belirteç üretir, süre aşımı ve değişikliği reddeder', () => {
  const now = Date.now();
  const first = token(now);
  expect(first).not.toBe(token(now));
  expect(Buffer.from(first, 'base64url').toString()).not.toContain(scope.ticketId);
  expect(readReceiptToken(first, now)).toEqual(scope);
  expect(() => readReceiptToken(first, now + 6 * 3600000)).toThrow(NotFoundException);
  for (const bad of [undefined, {}, '', 'a'.repeat(257), (first[0] === 'a' ? 'b' : 'a') + first.slice(1)]) {
    expect(() => readReceiptToken(bad, now)).toThrow(NotFoundException);
  }
});

it('yalnız takip seçilen gerçek fişe QR kod basar, ön izlemede geçerli bağlantı oluşturmaz', async () => {
  const blocks = defaultBlocks('BILL');
  const qr = blocks.find(b => b.type === 'QR')!;
  const tx = {
    posReceiptTemplate: { findMany: async () => [{ blocks, stationIds: [] }] },
    posPrintSettings: { findUnique: async () => null },
  } as unknown as Tx;
  const service = new PosReceiptsService();
  async function render(trackingTicketId?: string) {
    const { document } = await service.document(tx, { ...scope, businessId: randomUUID() }, 'BILL', sampleBill(), { columns: 42, trackingTicketId });
    return document.lines.find(l => l.kind === 'qr')?.value;
  }
  expect(await render(scope.ticketId)).toBe(sampleBill().qr?.url);
  qr.options.orderTracking = true;
  expect(await render()).toBeUndefined();
  const link = new URL((await render(scope.ticketId))!);
  expect(link.pathname).toBe('/siparis-takip');
  expect(readReceiptToken(link.hash.slice(1))).toEqual(scope);
});

it('dijital fiş 30 gün açılır; takip belirteci fişi açmaz', async () => {
  const now = Date.now();
  const digital = new URL(receiptTrackingUrl(scope, now, 'receipt')).hash.slice(1);
  const day = 24 * 3600000;
  expect(readReceiptToken(digital, now + 29 * day, 'receipt')).toEqual(scope);
  expect(() => readReceiptToken(digital, now + 30 * day, 'receipt')).toThrow(NotFoundException);
  expect(() => readReceiptToken(digital, now)).toThrow(NotFoundException);
  expect(() => readReceiptToken(token(now), now, 'receipt')).toThrow(NotFoundException);

  const blocks = defaultBlocks('BILL');
  blocks.find((b) => b.type === 'QR')!.options.digitalReceipt = true;
  const tx = { posReceiptTemplate: { findMany: async () => [{ blocks, stationIds: [] }] }, posPrintSettings: { findUnique: async () => null } } as unknown as Tx;
  const { document } = await new PosReceiptsService().document(tx, { ...scope, businessId: randomUUID() }, 'BILL', sampleBill(), { columns: 42, trackingTicketId: scope.ticketId });
  const link = new URL(document.lines.find((l) => l.kind === 'qr')!.value!);
  expect(readReceiptToken(link.hash.slice(1), Date.now(), 'receipt')).toEqual(scope);
  expect(JSON.stringify(document.lines)).toContain('Fişinizi telefonunuzda açın');

  // Önizlemede yer tutucu, kesintide kasanın bastığı fişte (adres yok) hiçbir şey çıkmaz.
  const text = (data: object) => JSON.stringify(renderReceipt('BILL', blocks, data as never, 42));
  expect(text(sampleBill())).toContain('Takip kodu baskıda oluşur');
  expect(text({ ...sampleBill(), trackingUrl: undefined })).not.toContain('Fişinizi telefonunuzda açın');
});

it('hesap ve şube kapsamını doğrular, yalnız durum döndürür', async () => {
  const findFirst = jest.fn().mockResolvedValue({ status: 'PAID', deliveries: [], customerName: 'Gizli' });
  const findMany = jest.fn().mockResolvedValue([{ status: 'READY' }, { status: 'SENT' }]);
  const policies = jest.fn().mockResolvedValue([]);
  const run = jest.fn((_ctx, f) => f({ $queryRaw: policies, account: { findUnique: async () => null }, posTicket: { findFirst }, posKitchenItem: { findMany } }));
  const db = { run } as unknown as PrismaService;
  await expect(receiptStatus(db, token())).resolves.toEqual({ status: 'PREPARING' });
  expect(run).toHaveBeenCalledWith({ accountId: scope.accountId }, expect.any(Function));
  expect(findFirst.mock.calls[0][0].where).toMatchObject({ accountId: scope.accountId, branchId: scope.branchId, id: scope.ticketId });
  expect(findMany.mock.calls[0][0].where).toEqual(scope);
  policies.mockResolvedValueOnce([{ blocked: ['POS'] }]);
  await expect(receiptStatus(db, token())).rejects.toThrow(NotFoundException);
  expect(findFirst).toHaveBeenCalledTimes(1);
  findFirst.mockResolvedValueOnce(null);
  await expect(receiptStatus(db, token())).rejects.toThrow(NotFoundException);
});

it('servis ve teslimat aşamalarını ayırır, iptal edilen kalemi hazırlıkta saymaz', () => {
  expect(progress('OPEN', undefined, ['READY', 'VOIDED'])).toBe('READY');
  expect(progress('OPEN', undefined, ['SERVED'])).toBe('COMPLETED');
  expect(progress('OPEN', undefined, ['HELD'])).toBe('RECEIVED');
  expect(progress('OPEN', { status: 'HANDOVER', kitchenAt: new Date() }, [])).toBe('ON_WAY');
  expect(progress('CANCELLED', { status: 'READY', kitchenAt: new Date() }, [])).toBe('CANCELLED');
});
