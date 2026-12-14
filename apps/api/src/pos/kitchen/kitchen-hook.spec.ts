import type { Tx } from '../../db/prisma.service';
import type { StaffCtx } from '../pos-auth.service';
import { captureKitchenDrafts, confirmDeliveryKitchen, runKitchenHook, setKitchenHook } from './kitchen-hook';

it('eşzamanlı işlemlerde yalnız o adisyonun yeni üst kalemleri bir kez gönderilir', async () => {
  const hook = jest.fn().mockResolvedValue(undefined);
  setKitchenHook(hook);
  const first = {} as Tx;
  const second = {} as Tx;
  const line = { id: 'ilk', parentLineId: null, removedAt: null, course: null, sentAt: null,
    addedByMembershipId: null, name: 'Örnek', createdAt: new Date('2026-01-01T00:00:00Z') };
  const close = (tx: Tx, ticketId: string) => runKitchenHook({ tx, ticketId, ctx: {} as StaffCtx, type: 'UNLOCK' });
  try {
    captureKitchenDrafts(first, { id: 'a', lines: [
      line, { ...line, id: 'eski', sentAt: line.createdAt }, { ...line, id: 'iptal', removedAt: line.createdAt },
      { ...line, parentLineId: line.id, id: 'alt' },
    ] });
    captureKitchenDrafts(second, { id: 'b', lines: [{ ...line, id: 'ikinci' }] });
    await close(second, 'b');
    await close(first, 'a');
    await close(first, 'a');
    expect(hook.mock.calls.map(([a]) => a.payload?.lineIds)).toEqual([['ikinci'], ['ilk'], undefined]);
  } finally {
    setKitchenHook(null);
  }
});

it('paket onayı yalnız kendi şubesinin kayda geçmiş üst kalemleriyle mutfak kancasına gider', async () => {
  const hook = jest.fn().mockResolvedValue(undefined);
  const findMany = jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'satır' }]);
  const tx = { posTicketLine: { findMany } } as unknown as Tx;
  const ctx = { accountId: 'hesap', businessId: 'işletme', branchId: 'şube' } as StaffCtx;
  setKitchenHook(hook);
  try {
    await confirmDeliveryKitchen(tx, ctx, 'yabancı', 'ilk');
    expect(hook).not.toHaveBeenCalled();
    await confirmDeliveryKitchen(tx, ctx, 'adisyon', 'ikinci');
    expect(findMany.mock.calls[1][0].where).toEqual({
      accountId: 'hesap', ticketId: 'adisyon', parentLineId: null, removedAt: null, sentAt: { not: null },
      ticket: { businessId: 'işletme', branchId: 'şube', orderType: 'DELIVERY', tableId: null },
    });
    expect(hook).toHaveBeenCalledWith({
      tx, ctx, ticketId: 'adisyon', type: 'DELIVERY_CONFIRM', dto: { clientOpId: 'ikinci' }, payload: { lineIds: ['satır'] },
    });
  } finally {
    setKitchenHook(null);
  }
});
