/**
 * Açık canlı bağlantıların (SSE) oturumla bağı. Bağlantı yalnız açılırken
 * denetlenir; oturum bu hesapta sonradan kapatılırsa bağlantı da hemen kapanır.
 * Haber öbür sunucu süreçlerine olay köprüsüyle gider; köprü koptuysa oturum
 * veritabanından yeniden denetlenir.
 */
import { Injectable } from '@nestjs/common';

import type { Access } from '../access/access';
import { PrismaService } from '../db/prisma.service';
import { onCommit } from '../db/request-context';
import { personKey, PosEventsService } from '../pos/events.service';
import { memberSessionOpen, type UsedSession } from './member-session-gate';

@Injectable()
export class LiveSessionsService {
  constructor(
    private readonly db: PrismaService,
    private readonly events: PosEventsService,
  ) {}

  /** Bağlantıyı açan oturum kapatılınca `stop` çağrılır. Dönen işlev izlemeyi bırakır. */
  follow(access: Access, session: UsedSession | undefined, stop: () => void): () => void {
    const check = () => {
      if (!session) return;
      void this.db
        .run(access, (tx) => memberSessionOpen(tx, access, session, { touch: false }))
        .then((open) => open || stop(), stop);
    };
    const off = this.events.subscribe(personKey(access.membershipId), (e) => {
      if (e.type === 'session') {
        if (!e.sessions || (session?.id && e.sessions.includes(session.id))) stop();
      } else if (e.type !== 'person') check();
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
