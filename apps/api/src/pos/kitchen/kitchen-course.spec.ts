import type { Tx } from '../../db/prisma.service';
import type { StaffCtx } from '../pos-auth.service';
import type { PosPrintQueueService } from '../printing/print-queue.service';
import type { PosReceiptsService } from '../printing/receipts.service';
import type { PosKitchenEventsService } from './kitchen-events.service';
import { PosKitchenService } from './kitchen.service';

it('marş değişikliği aynı hesap, şube ve adisyondaki bekleyen karta taşır, boşalan kartı kaldırır', async () => {
  const now = new Date('2026-01-01T12:00:00Z');
  const scope = { accountId: 'hesap', branchId: 'şube', ticketId: 'adisyon' };
  const line = { id: 'satır', name: 'Örnek', parentLineId: null, course: 2, sentAt: now, removedAt: null, addedByMembershipId: null, createdAt: now };
  const ticket = { id: scope.ticketId, number: 1, tableId: 'masa', version: 1, status: 'OPEN', lines: [line], lockSince: now };
  const item = { id: 'kalem', orderId: 'eski', lineId: line.id, parentLineId: null, stationId: 'bar', menuItemId: null, status: 'HELD', course: 2 };
  const target = { ...item, id: 'hedef', orderId: 'yeni', lineId: 'başka satır', course: 3 };
  const findMany = jest.fn().mockImplementation(({ where }) => {
    if (where.orderId) return where.orderId === 'eski' ? [] : [target, item];
    return where.course === 3 ? [target] : [item];
  });
  const update = jest.fn();
  const create = jest.fn();
  const deleteMany = jest.fn();
  const empty = { findMany: async () => [] };
  const tx = {
    posTicket: { findUniqueOrThrow: async () => ticket },
    posTicketLine: { findMany: async () => [line], updateMany: jest.fn() },
    posTicketCourse: { findMany: async () => [2, 3].map(number => ({ number, status: 'HELD' })) },
    posKitchenItem: { findMany, update },
    posKitchenOrder: { create, deleteMany, findUnique: async () => ({ status: 'OPEN' }), update: jest.fn() },
    posStation: { findMany: async () => [{ id: 'bar', isDefault: true }] },
    posPrinter: empty, posStationRoute: empty, posMenuCategory: empty,
  } as unknown as Tx;
  const service = new PosKitchenService(
    { printSettings: async () => ({ values: { coursesEnabled: true }, rules: [] }) } as unknown as PosReceiptsService,
    {} as PosPrintQueueService,
    { publish: jest.fn() } as unknown as PosKitchenEventsService,
  );
  await service.command({
    tx, ticket, now, ctx: { accountId: scope.accountId, branchId: scope.branchId, businessId: 'işletme' } as StaffCtx,
    dto: { type: 'ASSIGN_COURSE', clientOpId: 'işlem', course: 3, lineIds: [line.id] }, ticketData: {},
  });
  expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
    where: { ...scope, course: 3, status: 'HELD', order: { ...scope, course: 3, kind: 'ORDER', status: 'OPEN' } },
  }));
  expect(create).not.toHaveBeenCalled();
  expect(update).toHaveBeenCalledTimes(1);
  expect(update).toHaveBeenCalledWith({ where: { id: item.id }, data: { orderId: target.orderId, course: 3, version: { increment: 1 } } });
  expect(deleteMany).toHaveBeenCalledWith({ where: { id: 'eski' } });
});
