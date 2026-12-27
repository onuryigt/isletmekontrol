/** Gelir merkezleri (docs/sozlesme/gelir-merkezi.md): şube içindeki bar, bahçe gibi ayrı satış yerleri. */
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { PosRevenueCenter } from '@prisma/client';

import type { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import { PrismaService, type Tx } from '../../db/prisma.service';
import { coveredBranch } from '../../finance/finance-common';
import { tmsg } from '../../i18n/msg';
import { PosEventsService } from '../events.service';
import type { CreateRevenueCenterDto, UpdateRevenueCenterDto } from './revenue-centers.dto';

const MAX_CENTERS = 30;
const ORDER = [{ sortOrder: 'asc' as const }, { createdAt: 'asc' as const }, { id: 'asc' as const }];
const fold = (name: string) => name.trim().toLocaleLowerCase('tr');
// Ekleme, kaldırma ve bağlama aynı kilitle sıralanır: kaldırılan merkeze bölüm ya da cihaz bağlanmaz.
const lock = (tx: Tx, branchId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-gelir-merkezi:' + branchId},0))`;
const centersOf = (tx: Tx, branchId: string) => tx.posRevenueCenter.findMany({ where: { branchId, archivedAt: null }, orderBy: ORDER });

/** Bölüme ya da cihaza bağlanacak merkez; bu şubenin kullanımdaki merkezi olmalıdır. */
export async function centerFor(tx: Tx, branchId: string, id: string | null): Promise<string | null> {
  if (!id) return null;
  await lock(tx, branchId);
  if (!(await centersOf(tx, branchId)).some((c) => c.id === id)) {
    throw new BadRequestException({ statusCode: 400, code: 'POS_REVENUE_CENTER_INVALID', message: tmsg('Gelir merkezi bu şubede bulunamadı.') });
  }
  return id;
}

@Injectable()
export class RevenueCentersService {
  constructor(private readonly db: PrismaService, private readonly events: PosEventsService) {}

  list(access: Access, branchId: string) {
    return this.db.run(access, async (tx) => {
      await coveredBranch(tx, access, branchId, ['POS_MANAGE']);
      return { limit: MAX_CENTERS, centers: await this.views(tx, branchId) };
    });
  }

  create(access: Access, dto: CreateRevenueCenterDto) {
    return this.change(access, dto.branchId, async (tx, centers) => {
      this.freeName(centers, dto.name);
      if (centers.length >= MAX_CENTERS) throw new ConflictException({ statusCode: 409, code: 'REVENUE_CENTER_LIMIT', message: tmsg('Bir şubede en çok {sayi} gelir merkezi olabilir.', { sayi: MAX_CENTERS }) });
      const row = await tx.posRevenueCenter.create({ data: { accountId: access.accountId, branchId: dto.branchId, name: dto.name, sortOrder: (centers.at(-1)?.sortOrder ?? -1) + 1 } });
      await audit(tx, access, { action: 'pos.revenue_center_created', entityType: 'BRANCH', entityId: dto.branchId, meta: { centerId: row.id, name: row.name } });
      return this.one(tx, dto.branchId, row.id);
    });
  }

  async update(access: Access, id: string, dto: UpdateRevenueCenterDto) {
    const branchId = await this.branchOf(access, id);
    return this.change(access, branchId, async (tx, centers) => {
      const center = this.find(centers, id);
      if (dto.name !== undefined) this.freeName(centers.filter((c) => c.id !== id), dto.name);
      await tx.posRevenueCenter.update({ where: { id }, data: { name: dto.name, sortOrder: dto.sortOrder } });
      if (dto.name !== undefined && dto.name !== center.name)
        await audit(tx, access, { action: 'pos.revenue_center_updated', entityType: 'BRANCH', entityId: branchId, meta: { centerId: id, before: center.name, after: dto.name } });
      return this.one(tx, branchId, id);
    });
  }

  /** Merkez silinmez: eski satışları adıyla kalır, bölümleri ve cihazları merkezsiz olur. */
  async archive(access: Access, id: string) {
    const branchId = await this.branchOf(access, id);
    return this.change(access, branchId, async (tx, centers) => {
      const center = this.find(centers, id);
      const { areas, terminals } = await this.one(tx, branchId, id);
      await tx.posArea.updateMany({ where: { branchId, revenueCenterId: id }, data: { revenueCenterId: null } });
      await tx.posTerminal.updateMany({ where: { branchId, revenueCenterId: id }, data: { revenueCenterId: null } });
      await tx.posRevenueCenter.update({ where: { id }, data: { archivedAt: new Date() } });
      await audit(tx, access, { action: 'pos.revenue_center_archived', entityType: 'BRANCH', entityId: branchId,
        meta: { centerId: id, name: center.name, areas: areas.map((a) => a.name), terminals: terminals.map((t) => t.name) } });
      return { ok: true };
    });
  }

  private async change<T>(access: Access, branchId: string, work: (tx: Tx, centers: PosRevenueCenter[]) => Promise<T>) {
    const result = await this.db.run(access, async (tx) => {
      await coveredBranch(tx, access, branchId, ['POS_MANAGE']);
      await lock(tx, branchId);
      return work(tx, await centersOf(tx, branchId));
    });
    this.events.publish(branchId, { type: 'floor' });
    return result;
  }

  private async branchOf(access: Access, id: string) {
    const row = await this.db.run(access, (tx) => tx.posRevenueCenter.findUnique({ where: { id }, select: { branchId: true } }));
    if (!row) throw this.missing();
    return row.branchId;
  }

  private missing() {
    return new NotFoundException({ statusCode: 404, code: 'REVENUE_CENTER_NOT_FOUND', message: tmsg('Gelir merkezi bu şubede bulunamadı.') });
  }

  private find(centers: PosRevenueCenter[], id: string) {
    const center = centers.find((c) => c.id === id);
    if (!center) throw this.missing();
    return center;
  }

  private freeName(others: PosRevenueCenter[], name: string) {
    if (others.some((c) => fold(c.name) === fold(name))) throw new ConflictException({ statusCode: 409, code: 'REVENUE_CENTER_NAME_TAKEN', message: tmsg('Bu şubede aynı adlı bir gelir merkezi var.') });
  }

  private async one(tx: Tx, branchId: string, id: string) {
    return (await this.views(tx, branchId)).find((c) => c.id === id)!;
  }

  private async views(tx: Tx, branchId: string) {
    const select = { id: true, name: true, revenueCenterId: true };
    const [centers, areas, terminals] = await Promise.all([
      centersOf(tx, branchId),
      tx.posArea.findMany({ where: { branchId, archivedAt: null, revenueCenterId: { not: null } }, orderBy: ORDER, select }),
      tx.posTerminal.findMany({ where: { branchId, revokedAt: null, revenueCenterId: { not: null } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select }),
    ]);
    const linked = (rows: typeof areas, id: string) => rows.filter((r) => r.revenueCenterId === id).map((r) => ({ id: r.id, name: r.name }));
    return centers.map((c) => ({ id: c.id, name: c.name, sortOrder: c.sortOrder, areas: linked(areas, c.id), terminals: linked(terminals, c.id) }));
  }
}
