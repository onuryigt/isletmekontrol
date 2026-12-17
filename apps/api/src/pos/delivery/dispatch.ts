import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService, Tx } from '../../db/prisma.service';
import { confirmDeliveryKitchen, type KitchenActor } from '../kitchen/kitchen-hook';
import { DeliveryDrivers, Scope } from './drivers';
import { settings } from './settings';

/** Aynı dakikada birden çok süreç uyansa bile yalnız koşullu güncellemeyi kazanan gönderir. */
export async function dispatch(tx: Tx, s: Scope, id: string, now: Date, drivers: DeliveryDrivers, actor?: KitchenActor) {
  const where = { accountId: s.accountId, branchId: s.branchId, id, status: 'ACCEPTED', kitchenAt: null, kitchenDue: { lte: now } };
  const result = await tx.posDelivery.updateMany({ where, data: { kitchenAt: now } });
  if (!result.count) return;
  const row = await tx.posDelivery.findFirstOrThrow({
    where: { accountId: s.accountId, branchId: s.branchId, id,
      ticket: { branchId: s.branchId, tableId: null, status: 'OPEN', orderType: { in: ['TAKEAWAY', 'DELIVERY'] } } },
    select: { ticketId: true, ticket: { select: { orderType: true } }, branch: { select: {
      businessId: true, name: true, timezone: true, business: { select: { name: true, timezone: true } },
    } } },
  });
  const context = actor ?? {
    accountId: s.accountId, branchId: s.branchId, businessId: row.branch.businessId, branchName: row.branch.name,
    businessName: row.branch.business.name, timezone: row.branch.timezone ?? row.branch.business.timezone,
    terminalId: null, terminalName: 'Zamanlayıcı', staffName: 'Zamanlı sipariş',
  };
  await tx.posTicketLine.updateMany({ where: { accountId: s.accountId, ticketId: row.ticketId, removedAt: null, sentAt: null }, data: { sentAt: now } });
  const print = (await settings(tx, s)).branch.printOnAccept;
  await confirmDeliveryKitchen(tx, context, row.ticketId, id, row.ticket.orderType === 'TAKEAWAY' ? 'TAKEAWAY' : 'DELIVERY', print);
  await drivers.kitchen.send({ accountId: s.accountId, branchId: s.branchId, id, ticketId: row.ticketId, print });
}

@Injectable()
export class DeliveryClock implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running = false;
  constructor(private db: PrismaService, private drivers: DeliveryDrivers) { }
  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.tick().catch(() => Logger.error('Paket zamanlayıcısı yeniden deneyecek.')), 10000);
    this.timer.unref();
  }
  onModuleDestroy() { clearInterval(this.timer); }
  async tick(now = new Date()) {
    if (this.running) return;
    this.running = true;
    try {
      const accounts = await this.db.run({}, tx => tx.$queryRaw<{ id: string }[]>`SELECT pos_delivery_due_accounts AS id FROM pos_delivery_due_accounts()`);
      for (const { id } of accounts) await this.run(id, now).catch(() => Logger.error('Hesabın paket işleri yeniden denenecek.'));
    } finally { this.running = false; }
  }
  run(accountId: string, now: Date) {
    return this.db.run({ accountId }, async tx => {
      // İptal ve mutfak gönderimi aynı satır üzerinde sıralanır.
      const due = await tx.posDelivery.findMany({ where: { status: 'ACCEPTED', kitchenDue: { lte: now }, kitchenAt: null }, take: 100, orderBy: { kitchenDue: 'asc' } });
      for (const d of due) await dispatch(tx, d, d.id, now, this.drivers);
      const active = await tx.posDelivery.findMany({ where: { completedAt: null, addressId: { not: null } }, select: { addressId: true } });
      await tx.posAddress.deleteMany({ where: { expiresAt: { lte: now }, id: { notIn: active.map(a => a.addressId!) } } });
      await tx.posServiceCall.deleteMany({ where: { phoneCipher: { not: null }, createdAt: { lt: new Date(+now - 86400000) } } });
    });
  }
}
