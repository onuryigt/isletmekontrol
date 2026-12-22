import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { REQUEST_KEY_RETENTION_DAYS } from '../common/request-key';
import { PrismaService } from '../db/prisma.service';

/** Süresi geçmiş istek anahtarlarını siler; kayıtların kendisine dokunmaz. */
@Injectable()
export class RequestKeysService {
  constructor(private readonly db: PrismaService) {}

  async purgeExpired(now = new Date()): Promise<number> {
    const before = new Date(now.getTime() - REQUEST_KEY_RETENTION_DAYS * 86_400_000);
    const ids = await this.db.run({}, (tx) =>
      tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT request_key_expired_account_ids AS id FROM request_key_expired_account_ids(${before.toISOString()}::timestamp)`),
    );
    let removed = 0;
    for (const { id: accountId } of ids) {
      removed += (await this.db.run({ accountId }, (tx) => tx.requestKey.deleteMany({ where: { createdAt: { lt: before } } }))).count;
    }
    return removed;
  }
}
