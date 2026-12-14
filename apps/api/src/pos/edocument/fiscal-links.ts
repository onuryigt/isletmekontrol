import { Injectable } from '@nestjs/common';
import { PrismaService, Tx } from '../../db/prisma.service';
import { PosCatalogService } from '../catalog.service';
import { DeliveryDrivers } from '../delivery/drivers';
import { OrdersService } from '../delivery/orders.service';
import { PosPrintQueueService } from '../printing/print-queue.service';
import { EnqueueInput } from '../printing/print-types';
import { PosTicketsService } from '../tickets.service';
import { FiscalService } from './fiscal.service';
import { lockTicket } from './documents';

/** Otomatik platform onayları da elle onayla aynı yoldan geçer. */
@Injectable()
export class FiscalOrders extends OrdersService {
  constructor(db:PrismaService,tickets:PosTicketsService,catalog:PosCatalogService,drivers:DeliveryDrivers,
    private readonly fiscal:FiscalService) {
    super(db,tickets,catalog,drivers);
  }
  override async act(...args:Parameters<OrdersService['act']>) {
    const [tx,ctx,id,dto] = args;
    const result = await super.act(...args);
    if (dto.action === 'approve') {
      const {ticketId} = await tx.posDelivery.findFirstOrThrow({where:{id,branchId:ctx.branchId},select:{ticketId:true}});
      await lockTicket(tx,ctx,ticketId);
      await this.fiscal.onTicket({tx,ctx,ticketId,type:'DELIVERY_CONFIRM'});
    }
    return result;
  }
}

/** POS-6'nın otomatik kapanış fişi ile elle basılan nüsha aynı bilgiyi taşır. */
@Injectable()
export class FiscalPrintQueue extends PosPrintQueueService {
  override async enqueue(tx:Tx,input:EnqueueInput) {
    const {ticketId,branchId,accountId} = input;
    if (!ticketId || !['RECEIPT','BILL'].includes(input.kind)) return super.enqueue(tx,input);
    const docs = await tx.posFiscalDocument.findMany({
      where:{accountId,branchId,ticketId,status:'OK',kind:{in:['ARCHIVE','INVOICE','ADDITION','RECEIPT','REFUND']}},
      orderBy:{createdAt:'asc'},select:{number:true,ettn:true},
    });
    if (!docs.length) return super.enqueue(tx,input);
    const header = [{text:'DENEME · Mali değeri yoktur',bold:true},
      ...docs.flatMap(d=>[{text:'Belge '+d.number},...(d.ettn ? [{text:'ETTN '+d.ettn}]:[])])];
    return super.enqueue(tx,{...input,content:undefined,document:{...input.document,lines:[...header,...input.document.lines]}});
  }
}
