/**
 * Seçeneğin şubeye özgü ek fiyatı. Kaydı olmayan şubede seçeneğin merkez
 * fiyatı geçer; kanal fiyatı (paket, QR, kiosk) varsa her zamanki gibi ikisinin
 * de yerine geçer. Şubenin fiyatını o şubeyi kapsayan POS_MANAGE yazar.
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { actorName } from '../stock/stock-common';
import { PosEventsService } from './events.service';
import type { BranchOptionPricesDto } from './options-extra.dto';

const PERM = 'POS_MANAGE';
const bad = (message: string) => new BadRequestException({ statusCode: 400, code: 'POS_OPTIONS_INVALID', message });

@Injectable()
export class PosOptionPricesService {
  constructor(private readonly db: PrismaService, private readonly events: PosEventsService) {}

  private async group(tx: Tx, id: string) {
    const g = await tx.posOptionGroup.findUnique({
      where: { id },
      select: { id: true, name: true, kind: true, businessId: true, options: { where: { archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], select: { id: true, name: true, priceDelta: true } } },
    });
    if (!g) throw new NotFoundException('Seçim grubu bulunamadı.');
    return g;
  }

  /** Grubun seçenekleri: merkez fiyatı ve yetkili olunan şubelerin kendi fiyatları. */
  list(access: Access, groupId: string) {
    return this.db.run(access, async (tx) => {
      const g = await this.group(tx, groupId);
      const branches = (await tx.branch.findMany({ where: { businessId: g.businessId, archivedAt: null }, select: { id: true, name: true, businessId: true }, orderBy: { name: 'asc' } })).filter((b) => access.coversBranch(PERM, b));
      if (!branches.length) throw new ForbiddenException('Bu işletmenin satış kataloğunu görme yetkiniz yok.');
      const rows = await tx.posOptionPrice.findMany({ where: { optionId: { in: g.options.map((o) => o.id) }, branchId: { in: branches.map((b) => b.id) } }, select: { optionId: true, branchId: true, priceDelta: true, updatedByName: true, updatedAt: true } });
      return {
        groupId: g.id, name: g.name, kind: g.kind,
        branches: branches.map(({ id, name }) => ({ id, name })),
        options: g.options.map((o) => ({ ...o, branchPrices: rows.filter((r) => r.optionId === o.id).map(({ optionId: _, ...r }) => r) })),
      };
    });
  }

  /** Bir şubenin fiyatları; yalnız gönderilen seçenek değişir, null merkez fiyatına döndürür. */
  async set(access: Access, groupId: string, branchId: string, dto: BranchOptionPricesDto) {
    const res = await this.db.run(access, async (tx) => {
      const g = await this.group(tx, groupId);
      const branch = await tx.branch.findUnique({ where: { id: branchId }, select: { id: true, businessId: true, archivedAt: true, name: true } });
      if (!branch || branch.businessId !== g.businessId || branch.archivedAt) throw new NotFoundException('Şube bulunamadı.');
      if (!access.coversBranch(PERM, branch)) throw new ForbiddenException('Bu şubenin fiyatlarını değiştirme yetkiniz yok.');
      // Grubun türü aynı anda değişmesin (seçenekte eksi fiyat olmaz).
      await tx.$executeRaw`SELECT id FROM pos_option_groups WHERE account_id = ${access.accountId}::uuid AND id = ${groupId}::uuid FOR NO KEY UPDATE`;
      const kind = (await tx.posOptionGroup.findUnique({ where: { id: groupId }, select: { kind: true } }))!.kind;
      const optionOf = new Map(g.options.map((o) => [o.id, o]));
      if (new Set(dto.prices.map((p) => p.optionId)).size !== dto.prices.length) throw bad(tmsg('Bir seçeneğin fiyatı iki kez verilmiş.'));
      if (dto.prices.some((p) => !optionOf.has(p.optionId))) throw bad(tmsg('Seçenek bu gruba ait değil.'));
      if (kind !== 'PORTION' && dto.prices.some((p) => (p.priceDelta ?? 0) < 0)) throw bad(tmsg('Seçeneğin ek fiyatı eksi olamaz (yalnız porsiyonda küçük boy için eksi fark girilebilir).'));
      const now = new Map((await tx.posOptionPrice.findMany({ where: { branchId, optionId: { in: [...optionOf.keys()] } }, select: { optionId: true, priceDelta: true } })).map((r) => [r.optionId, r.priceDelta]));
      const by = await actorName(tx, access);
      const changes: { option: string; before: number | null; after: number | null }[] = [];
      for (const { optionId, priceDelta } of dto.prices) {
        const before = now.get(optionId) ?? null;
        if (before === priceDelta) continue;
        if (priceDelta === null) await tx.posOptionPrice.deleteMany({ where: { optionId, branchId } });
        else {
          await tx.posOptionPrice.upsert({
            where: { optionId_branchId: { optionId, branchId } },
            create: { accountId: access.accountId, optionId, branchId, priceDelta, updatedByName: by },
            update: { priceDelta, updatedByName: by },
          });
          now.set(optionId, priceDelta);
        }
        if (priceDelta === null) now.delete(optionId);
        changes.push({ option: optionOf.get(optionId)!.name, before, after: priceDelta });
      }
      if (changes.length) await audit(tx, access, { action: 'pos.option_branch_prices_set', entityType: 'PosOptionGroup', entityId: g.id, meta: { name: g.name, branchId, branch: branch.name, changes } });
      return { groupId: g.id, branchId, changed: changes.length, prices: [...now].map(([optionId, priceDelta]) => ({ optionId, priceDelta })) };
    });
    if (res.changed) this.events.publish(branchId, { type: 'menu' });
    return res;
  }
}
