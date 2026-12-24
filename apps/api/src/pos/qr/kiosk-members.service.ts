import { ConflictException, ForbiddenException, Injectable } from '@nestjs/common';

import { PrismaService, type Tx } from '../../db/prisma.service';
import { activeProgram } from '../loyalty-pay';
import type { TerminalCtx } from '../pos-auth.service';
import { type KioskSession, loginByCard, loginView } from './kiosk-members';
import type { KioskCardDto } from './kiosk-members.dto';
import { checkInService, memberLoginOf } from './kiosk-settings';
import { QrService } from './qr.service';

/** Kioskta kart koduyla üye girişi. Siparişe yazılması `QrService.submit` içindedir. */
@Injectable()
export class KioskMembersService {
  constructor(private readonly db: PrismaService, private readonly qr: QrService) {}

  /** Kiosk, oturum, ayar ve sadakat programı denetlenir; sonra iş yapılır. */
  private run<T>(term: TerminalCtx, dto: { session: string; ticketToken: string },
    work: (tx: Tx, s: KioskSession, program: NonNullable<Awaited<ReturnType<typeof activeProgram>>>) => Promise<T>) {
    return this.db.run({ accountId: term.accountId }, async (tx) => {
      const { kiosk, session } = await this.qr.kioskSession(tx, term, dto);
      checkInService(kiosk);
      const program = await activeProgram(tx, term.businessId, term.branchId);
      if (!program) throw new ConflictException({ statusCode: 409, code: 'LOYALTY_PROGRAM_INACTIVE', message: 'Sadakat programı etkin değil.' });
      if (!memberLoginOf(kiosk)) throw new ForbiddenException({ statusCode: 403, code: 'POS_KIOSK_MEMBER_OFF', message: 'Bu kioskta üye girişi kapalı. Menüyü yenileyin.' });
      return work(tx, session, program);
    });
  }

  async card(term: TerminalCtx, dto: KioskCardDto) {
    const r = await this.run(term, dto, async (tx, s, program) => {
      const m = await loginByCard(tx, s, dto.code);
      return m instanceof Error ? m : loginView(tx, m, program, 'CARD', false);
    });
    if (r instanceof Error) throw r;
    return r;
  }
}
