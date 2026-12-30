/**
 * Açık canlı bağlantıların (SSE) oturumla bağı. Bağlantı yalnız açılırken
 * denetlenir; oturum bu hesapta sonradan kapatılırsa bağlantı da hemen kapanır.
 * Haber öbür sunucu süreçlerine olay köprüsüyle gider; köprü koptuysa oturum
 * veritabanından yeniden denetlenir.
 */
import { Injectable } from '@nestjs/common';

import type { Access } from '../access/access';
import { PrismaService } from '../db/prisma.service';
import { currentRequestMeta, onCommit } from '../db/request-context';
import { personKey, type PosEvent, PosEventsService } from '../pos/events.service';
import { memberSessionGate, type UsedSession } from './member-session-gate';

@Injectable()
export class LiveSessionsService {
  constructor(
    private readonly db: PrismaService,
    private readonly events: PosEventsService,
  ) {}

  /** Bağlantıyı açan oturum kapatılınca `stop` çağrılır; kişinin öbür olayları `each`e gider. Dönen işlev izlemeyi bırakır. */
  follow(access: Access, session: UsedSession | undefined, stop: () => void, each?: (e: PosEvent) => void): () => void {
    // Sonraki denetimler başka bir isteğin olayıyla başlar; bağlantıyı açan cihaz burada tutulur.
    const { userAgent } = currentRequestMeta();
    const check = () => {
      if (!session) return;
      void this.db
        .run(access, (tx) => memberSessionGate(tx, access, session, { touch: false, userAgent: userAgent ?? '' }))
        .then((gate) => gate === 'OPEN' || stop(), stop);
    };
    const off = this.events.subscribe(personKey(access.membershipId), (e) => {
      if (e.type === 'session') {
        if (!e.sessions || (session?.id && e.sessions.includes(session.id))) stop();
        return;
      }
      if (e.type !== 'person') check();
      each?.(e);
    });
    // Yetki denetimi ile dinlemenin başlaması arasında kapatılmış olabilir.
    check();
    return off;
  }

  /** İşlem kaydolunca bu oturumların (verilmezse hepsinin) canlı bağlantılarını kapatır. */
  end(membershipId: string, sessions?: string[]) {
    onCommit(() => void this.events.publish(personKey(membershipId), { type: 'session', ...(sessions ? { sessions } : {}) }));
  }
}
