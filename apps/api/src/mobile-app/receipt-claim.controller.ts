import { Body, Controller, Headers, HttpCode, Injectable, Post } from '@nestjs/common';
import { IsString, MaxLength } from 'class-validator';

import { Public } from '../common/decorators';
import { RateLimit } from '../common/rate-limit';
import { pooled } from '../loyalty/loyalty-pool';
import { readReceiptToken } from '../pos/qr/receipt-tracking';
import { PosTicketsService } from '../pos/tickets.service';
import { MobileAppService } from './mobile-app.service';
import { appAccess, branchSelect, ctxOf, ticketMember } from './mobile-pos.service';
import { claimClosed, claimOpen, holdDailyClaim } from './receipt-claim';

class ReceiptClaimDto {
  /** Dijital fişin adresindeki kod (`/siparis-takip#` sonrası). */
  @IsString() @MaxLength(200) token!: string;
}

@Injectable()
export class ReceiptClaimService {
  constructor(private readonly app: MobileAppService, private readonly tickets: PosTicketsService) {}

  claim(session: string | undefined, token: string) {
    return this.app.member(session, async (tx, { member }) => {
      const r = readReceiptToken(token, Date.now(), 'receipt');
      const branch = r.accountId !== member.accountId ? null
        : await tx.branch.findFirst({ where: { id: r.branchId, accountId: member.accountId, businessId: member.businessId, archivedAt: null }, select: branchSelect });
      if (!branch || member.frozenAt) throw claimClosed();
      const who = ticketMember(member);
      await this.tickets.claimReceipt(tx, ctxOf(member.accountId, branch, 'Mobil uygulama', appAccess(member.accountId, [])), r.ticketId, who, async (total) => {
        if (!(await claimOpen(tx, member.businessId, branch.id, total))) throw claimClosed();
        await holdDailyClaim(tx, member.id, who.ref);
      });
      const { saleId } = await tx.posTicket.findUniqueOrThrow({ where: { id: r.ticketId }, select: { saleId: true } });
      const earn = saleId && await tx.loyaltyTransaction.findFirst({ where: { saleId, kind: 'EARN', reversedAt: null, memberId: member.id } });
      // Kazandırmayan fiş üyeye bağlanmaz: işlem geri alınır.
      if (!earn || earn.points <= 0) throw claimClosed();
      const fresh = await tx.loyaltyMember.findUniqueOrThrow({ where: { id: member.id } });
      return { points: earn.points, balance: (await pooled(tx, fresh, earn.programBranchId)).balance };
    });
  }
}

/** Müşteri uygulamasında (`/uye`) fişten puan alma; üye oturumu ister. */
@Controller('mobile-app/receipt-claim')
@Public()
@RateLimit({ name: 'musteri-uygulamasi-fis-puani', limit: 20, windowSec: 600, by: ['ip'] })
export class ReceiptClaimController {
  constructor(private readonly service: ReceiptClaimService) {}

  @Post()
  @HttpCode(200)
  claim(@Headers('x-member-session') session: string, @Body() dto: ReceiptClaimDto) {
    return this.service.claim(session, dto.token);
  }
}
