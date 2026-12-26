import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../../db/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { CARD_TERMINAL, CardTerminal } from '../card-terminal';
import { PosEventsService } from '../events.service';
import { PosTicketsService } from '../tickets.service';
import { guard, FiscalService } from './fiscal.service';
import { lockTicket } from './documents';

/** Kesin ret için tek tekrar. Belirsiz ya da zaman aşımına uğrayan tahsilatı yineleme. */
export function retryDeclined(card:CardTerminal):CardTerminal {
  return {
    driver:card.driver, available:card.available,
    charge:r => card.charge(r), void:(id,tx) => card.void(id,tx),
    status:(id, expiresAt) => card.status(id, expiresAt), cancel:id => card.cancel(id),
    async refund(...args) {
      const result = await card.refund(...args);
      return result.outcome === 'DECLINED' && card.driver === 'fake' ? card.refund(...args) : result;
    },
  };
}

type Args<K extends keyof PosTicketsService> = Parameters<PosTicketsService[K]>;

/** Komut başlamadan önce anlamlı 423, işlem içindeki kancada ikinci denetim. */
@Injectable()
export class FiscalTickets extends PosTicketsService {
  private readonly retry:PosTicketsService;
  constructor(private readonly store:PrismaService, notices:NotificationsService, events:PosEventsService,
    @Inject(CARD_TERMINAL) card:CardTerminal, private readonly fiscal:FiscalService) {
    super(store,notices,events,card);
    this.retry = new PosTicketsService(store,notices,events,retryDeclined(card));
  }
  override async command(...args:Args<'command'>) {
    const [ctx,id,dto] = args;
    const retry = await this.store.run(ctx,async tx => {
      const seen = await tx.posTicketEvent.findUnique({where:{accountId_clientOpId:{accountId:ctx.accountId,clientOpId:dto.clientOpId}}});
      if (seen) return false;
      await guard(tx,ctx,id,dto.type,dto.targetTicketId);
      return dto.type === 'REFUND' && !!await tx.posFiscalTicket.count({where:{ticketId:id,branchId:ctx.branchId,state:'ISSUED'}});
    });
    return retry ? this.retry.command(...args) : super.command(...args);
  }
  override async preview(...args:Args<'preview'>) {
    const [tx,c,id,dto] = args;
    await guard(tx,c,id,dto.type,dto.targetTicketId);
    return super.preview(...args);
  }
  override async applyRequest(...args:Args<'applyRequest'>) {
    const [tx,c,id,dto] = args;
    await guard(tx,c,id,dto.type,dto.targetTicketId,true);
    return super.applyRequest(...args);
  }
  override async commandIn(...args:Args<'commandIn'>) {
    const [tx,c,id,dto] = args;
    await lockTicket(tx,c,id);
    await guard(tx,c,id,dto.type);
    return super.commandIn(...args);
  }
  override async joinReservation(...args:Args<'joinReservation'>) {
    const [tx,c,id] = args;
    await lockTicket(tx,c,id);
    await guard(tx,c,id,'SET_INFO');
    return super.joinReservation(...args);
  }
  override async orderLines(...args:Args<'orderLines'>) {
    const [tx,c,,,,,id] = args;
    if (id) {
      await lockTicket(tx,c,id);
      await guard(tx,c,id,'ADD_ITEM');
    }
    return super.orderLines(...args);
  }
  override async finishDelivery(...args:Args<'finishDelivery'>) {
    const [tx,c,id,action] = args;
    const type = 'DELIVERY_' + action.toUpperCase();
    await lockTicket(tx,c,id);
    await guard(tx,c,id,type);
    await super.finishDelivery(...args);
    if (action === 'deliver') await this.fiscal.onTicket({tx,ctx:c,ticketId:id,type});
  }
}
