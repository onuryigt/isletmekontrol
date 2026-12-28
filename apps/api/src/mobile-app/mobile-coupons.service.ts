/**
 * Üyenin tek kullanımlık kodları (docs/sozlesme/uygulama-kuponlari.md): basılı ya da
 * gönderilmiş ücretsiz ürün kodu uygulamadan eklenir, "Kuponlarım" listesinde durur
 * ve kasada okutulur. Hak kasada, bugünkü kupon kurallarıyla kullanılır.
 */
import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { isModuleEnabled } from '../modules/module-state';
import { codeLocked, countWrongCode, tooManyCodes } from '../pos/code-misses';
import { COUPON_FROM, couponStatus, couponText, promotionOfCode } from '../pos/coupon-codes.service';
import type { CouponStatus } from '../pos/ops.dto';
import { MobileAppService } from './mobile-app.service';
import { lockMembers } from './mobile-repeat';

const LIST_LIMIT = 50;
interface Row { id: string; code: string; status: CouponStatus; claimedAt: Date; promotionId: string }
const used = () => new ConflictException({ statusCode: 409, code: 'APP_COUPON_USED', message: tmsg('Bu kod daha önce kullanılmış ya da başka bir hesaba eklenmiş.') });

@Injectable()
export class MobileCouponsService {
  constructor(private readonly app: MobileAppService) {}

  list(raw: string | undefined) {
    return this.app.member(raw, async (tx, { member }) => ({ items: await this.views(tx, member.id) }));
  }

  async claim(raw: string | undefined, typed: string) {
    const out = await this.app.member(raw, async (tx, { member }): Promise<HttpException | { coupon: object; duplicate?: true }> => {
      if (!(await isModuleEnabled(tx, 'POS'))) throw new NotFoundException(tmsg('Kupon kodu bulunamadı.'));
      if (member.frozenAt) throw new ForbiddenException(tmsg('Kartınız incelemede; kod eklenemez.'));
      // Kod deneyerek bulunmasın: kasadaki sınır üyeye de uygulanır. Yanlış deneme sayılsın diye hata döndürülür, işlem geri alınmaz.
      const actor = { accountId: member.accountId, terminalId: member.id, membershipId: member.id };
      if (await codeLocked(tx, actor)) return tooManyCodes();
      const hit = await promotionOfCode(tx, member.businessId, typed);
      if (!hit) return (await countWrongCode(tx, actor)) ? tooManyCodes() : new NotFoundException({ statusCode: 404, code: 'APP_COUPON_NOT_FOUND', message: tmsg('Kupon kodu bulunamadı.') });
      const { promotion: p, single } = hit;
      if (!single) throw new BadRequestException({ statusCode: 400, code: 'APP_COUPON_SHARED', message: tmsg('Bu kod herkese açık; eklemeniz gerekmez, kasada söylemeniz yeterli.') });
      // Önce üye, sonra kod. Kod beklenmez: kasa kodu tutarken üyeyi bekleyebilir.
      await lockMembers(tx, member.id);
      const [free] = await tx.$queryRaw<{ member_id: string | null }[]>`SELECT member_id FROM pos_coupon_codes WHERE id = ${single.id}::uuid FOR UPDATE SKIP LOCKED`;
      if (!free) throw used();
      if (free.member_id === member.id) return { coupon: (await this.views(tx, member.id, single.id))[0], duplicate: true };
      const [{ status }] = await tx.$queryRaw<{ status: CouponStatus }[]>(Prisma.sql`SELECT ${couponStatus(new Date())} AS status ${COUPON_FROM} WHERE c.id = ${single.id}::uuid`);
      if (free.member_id || status !== 'AVAILABLE') throw used();
      if (!p.active || p.archivedAt || (p.endsAt && p.endsAt <= new Date())) throw new ConflictException({ statusCode: 409, code: 'APP_COUPON_ENDED', message: tmsg('Bu kodun kampanyası sona ermiş.') });
      if (p.memberIds.length && !p.memberIds.includes(member.id)) throw used();
      await tx.posCouponCode.update({ where: { id: single.id }, data: { memberId: member.id, claimedAt: new Date() } });
      return { coupon: (await this.views(tx, member.id, single.id))[0] };
    });
    if (out instanceof HttpException) throw out;
    return out;
  }

  /** En son eklenen üstte. Süresi dolan ya da kampanyası kapanan kod `EXPIRED` görünür. */
  private async views(tx: Tx, memberId: string, id?: string) {
    const now = new Date();
    const rows = await tx.$queryRaw<Row[]>(Prisma.sql`
      SELECT c.id, c.code, ${couponStatus(now)} AS status, c.claimed_at AS "claimedAt", c.promotion_id AS "promotionId" ${COUPON_FROM}
      WHERE c.member_id = ${memberId}::uuid ${id ? Prisma.sql`AND c.id = ${id}::uuid` : Prisma.empty}
      ORDER BY c.claimed_at DESC, c.id LIMIT ${LIST_LIMIT}`);
    const promos = new Map((await tx.posPromotion.findMany({ where: { id: { in: rows.map((r) => r.promotionId) } } })).map((p) => [p.id, p]));
    const branches = new Map((await tx.branch.findMany({ where: { id: { in: [...promos.values()].flatMap((p) => p.branchIds) }, archivedAt: null }, select: { id: true, name: true } })).map((b) => [b.id, b.name]));
    return rows.map((r) => {
      const p = promos.get(r.promotionId)!;
      const over = !p.active || !!p.archivedAt || (!!p.endsAt && p.endsAt <= now);
      return {
        id: r.id, code: couponText(r.code), name: p.name, description: p.description, freeItem: p.effectType === 'FREE_ITEM',
        status: r.status === 'AVAILABLE' && over ? 'EXPIRED' : r.status,
        startsAt: p.startsAt, endsAt: p.endsAt, weekdays: p.weekdays, dailyStart: p.dailyStart, dailyEnd: p.dailyEnd,
        /** Boş: bütün şubeler. */
        branches: p.branchIds.flatMap((b) => branches.get(b) ?? []),
        claimedAt: r.claimedAt,
      };
    });
  }
}
