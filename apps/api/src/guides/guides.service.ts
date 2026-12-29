import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { PrismaService } from '../db/prisma.service';
import { ALL_GUIDES_KEY, GuideStatusCode, progressFields, shouldSuggest, validGuideKey } from './guides';

export interface GuideProgressView {
  guideKey: string;
  status: GuideStatusCode;
  step: number;
  remindAt: string | null;
  completedAt: string | null;
  updatedAt: string;
  /** Kendiliğinden önerilsin mi (ertelemenin süresi dolduysa). */
  suggest: boolean;
}

/** Bazı rehberlerin ön koşulu olan kayıtlar (ör. promosyon turu ürün ister). */
export type GuideNeed = 'PRODUCT' | 'TABLE' | 'STOCK_ITEM';

/**
 * Kişinin rehber ilerlemesi. Her kayıt yalnızca kişinin kendisine aittir:
 * sorgular hem hesapla (satır düzeyi güvenlik) hem kullanıcı kimliğiyle
 * süzülür. Personel de kendi turlarını tutar; izin gerekmez.
 */
@Injectable()
export class GuidesService {
  constructor(private readonly db: PrismaService) {}

  private key(key: string) {
    if (!validGuideKey(key)) throw new BadRequestException('Rehber anahtarı geçersiz.');
    return key;
  }

  async list(access: Access, now = new Date()) {
    const { rows, missing } = await this.db.run(access, async (tx) => {
      const rows = await tx.guideProgress.findMany({ where: { userId: access.userId }, orderBy: { updatedAt: 'desc' } });
      // Yalnız "var mı" bilgisi: sayı ya da kayıt adı dönmez, izin gerekmez.
      const one = { where: { accountId: access.accountId, archivedAt: null }, select: { id: true } } as const;
      const found: [GuideNeed, unknown][] = [
        ['PRODUCT', await tx.posMenuItem.findFirst(one)],
        ['TABLE', await tx.posTable.findFirst(one)],
        ['STOCK_ITEM', await tx.stockProduct.findFirst(one)],
      ];
      return { rows, missing: found.filter(([, hit]) => !hit).map(([need]) => need) };
    });
    const allDismissed = rows.some((r) => r.guideKey === ALL_GUIDES_KEY && r.status === 'DISMISSED');
    const items: GuideProgressView[] = rows
      .filter((r) => r.guideKey !== ALL_GUIDES_KEY)
      .map((r) => ({
        guideKey: r.guideKey,
        status: r.status,
        step: r.step,
        remindAt: r.remindAt?.toISOString() ?? null,
        completedAt: r.completedAt?.toISOString() ?? null,
        updatedAt: r.updatedAt.toISOString(),
        suggest: shouldSuggest(r, allDismissed, now),
      }));
    return {
      suggestionsOff: allDismissed,
      items,
      done: items.filter((i) => i.status === 'DONE').length,
      /** Hesapta henüz olmayan kayıt türleri; bunları isteyen rehber kilitli görünür. */
      missing,
    };
  }

  async set(access: Access, rawKey: string, dto: { status: GuideStatusCode; step?: number; remindDays?: number }, now = new Date()) {
    const guideKey = this.key(rawKey);
    if (guideKey === ALL_GUIDES_KEY && dto.status !== 'DISMISSED') {
      throw new BadRequestException('Bütün öneriler yalnızca kapatılabilir; açmak için kaydı silin.');
    }
    const fields = progressFields(dto.status, dto, now);
    await this.db.run(access, (tx) =>
      tx.guideProgress.upsert({
        where: { accountId_userId_guideKey: { accountId: access.accountId, userId: access.userId, guideKey } },
        create: { accountId: access.accountId, userId: access.userId, guideKey, ...fields },
        update: fields,
      }),
    );
    return this.list(access, now);
  }

  /**
   * Ekibin rehber durumu (yalnız hesap sahibi): etkin üyelerin bitirdiği,
   * yarıda bıraktığı ve atladığı tur sayısı, son etkinlik. Turların
   * kendisi arayüzde olduğu için anahtar listesi de döner; yüzde arayüzde
   * kişinin görebildiği turlara göre hesaplanmaz, yalnız sayılar gösterilir.
   */
  async team(access: Access) {
    return this.db.run(access, async (tx) => {
      const members = await tx.membership.findMany({
        where: { status: 'ACTIVE' },
        select: { id: true, userId: true, user: { select: { fullName: true } }, role: { select: { name: true } } },
        orderBy: { createdAt: 'asc' },
      });
      const rows = await tx.guideProgress.findMany({
        where: { userId: { in: members.map((m) => m.userId) }, guideKey: { not: ALL_GUIDES_KEY } },
        select: { userId: true, guideKey: true, status: true, updatedAt: true },
      });
      return members.map((m) => {
        const mine = rows.filter((r) => r.userId === m.userId);
        const keys = (status: GuideStatusCode) => mine.filter((r) => r.status === status).map((r) => r.guideKey).sort();
        const last = mine.reduce<Date | null>((a, r) => (!a || r.updatedAt > a ? r.updatedAt : a), null);
        return {
          membershipId: m.id,
          name: m.user.fullName,
          role: m.role.name,
          done: keys('DONE'),
          started: keys('STARTED'),
          skipped: keys('SKIPPED').length + keys('DISMISSED').length,
          lastActivityAt: last?.toISOString() ?? null,
        };
      });
    });
  }

  /** Tek turu ya da (anahtar verilmezse) bütün turları sıfırlar; öneriler yeniden açılır. */
  async reset(access: Access, rawKey?: string) {
    const guideKey = rawKey === undefined ? undefined : this.key(rawKey);
    const res = await this.db.run(access, (tx) =>
      tx.guideProgress.deleteMany({ where: { userId: access.userId, ...(guideKey ? { guideKey } : {}) } }),
    );
    // Tek tur için silinecek kayıt yoksa 404: başka birinin anahtarıyla deneme "başarılı" görünmesin.
    if (guideKey && res.count === 0) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Bu rehber için kayıtlı ilerleme yok.' });
    return { removed: res.count };
  }
}
