/**
 * Derin satış raporlarının ayarları (38. aşama):
 *  - İş günü kuralı: şubenin "ertesi sabah" kesim saati. Bu saate kadar
 *    yapılan satış önceki günün satışıdır. Kural boşsa çalışma saatlerinden
 *    türetilir (gece yarısını geçen şubede kapanış saati), o da yoksa iş günü
 *    takvim günüdür. Kural değişince şubenin fişleri veritabanında yeniden
 *    günlenir (bkz. 20270114000150 göçü).
 *  - Ürün rapor grupları: hesap genelinde, kullanıcının kendi kurduğu ürün
 *    kümeleri ve muhasebe grup kodu. Ürün raporlarında süzgeç ve gruplama
 *    olarak kullanılır. Silinmez, arşivlenir ve geri alınır.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { SaveReportGroupDto, SetDayRuleDto } from './dto';
import { productKeyOf } from './normalized';
import { escapeLike, trMatch } from '../db/tr-search';

const VIEW = 'SALES_VIEW';
const MANAGE = 'SALES_MANAGE';

@Injectable()
export class SalesDepthAdminService {
  constructor(private readonly db: PrismaService) {}

  // ---- iş günü kuralı ----

  dayRules(access: Access) {
    const where = access.branchWhere(VIEW);
    if (!where) throw new ForbiddenException('Satışları görme yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      const branches = await tx.branch.findMany({
        where: { ...where, archivedAt: null, business: { archivedAt: null } },
        include: { business: { select: { name: true } }, salesTarget: { select: { openHour: true, closeHour: true } } },
        orderBy: [{ business: { name: 'asc' } }, { name: 'asc' }],
      });
      return branches.map((b) => {
        const fromHours = b.salesTarget && b.salesTarget.closeHour < b.salesTarget.openHour ? b.salesTarget.closeHour : null;
        const effective = b.dayCutoffHour ?? fromHours ?? 0;
        return {
          branchId: b.id,
          branchName: b.name,
          businessName: b.business.name,
          cutoffHour: b.dayCutoffHour,
          effectiveHour: effective,
          /** BRANCH: şubeye girilen saat; HOURS: çalışma saatlerinden; NONE: takvim günü. */
          source: b.dayCutoffHour !== null ? 'BRANCH' : fromHours !== null ? 'HOURS' : 'NONE',
          canManage: access.coversBranch(MANAGE, { id: b.id, businessId: b.businessId }),
        };
      });
    });
  }

  setDayRule(access: Access, branchId: string, dto: SetDayRuleDto) {
    return this.db.run(access, async (tx) => {
      const b = await tx.branch.findUnique({ where: { id: branchId }, include: { business: { select: { archivedAt: true } } } });
      if (!b || b.archivedAt || b.business.archivedAt) throw new NotFoundException('Şube bulunamadı.');
      if (!access.coversBranch(MANAGE, { id: b.id, businessId: b.businessId })) throw new ForbiddenException('Bu şubenin iş günü kuralını değiştiremezsiniz.');
      const cutoffHour = dto.cutoffHour ?? null;
      if (cutoffHour !== b.dayCutoffHour) {
        // Fişlerin iş günü veritabanı tetikleyicisiyle yeniden hesaplanır.
        await tx.branch.update({ where: { id: b.id }, data: { dayCutoffHour: cutoffHour } });
        await audit(tx, access, { action: 'sales.day_rule_set', entityType: 'BRANCH', entityId: b.id, meta: { from: b.dayCutoffHour, to: cutoffHour } });
      }
      return { branchId: b.id, cutoffHour };
    });
  }

  // ---- ürün rapor grupları ----

  private requireAccountManage(access: Access) {
    if (access.scopeOf(MANAGE) !== 'ACCOUNT') throw new ForbiddenException('Rapor grupları hesap genelindedir; düzenlemek için satış yönetimi yetkisinin hesap kapsamında olması gerekir.');
  }

  private view(g: { reportType: string; id: string; name: string; accountingCode: string | null; description: string | null; archivedAt: Date | null; updatedAt: Date; items: { productKey: string; productName: string }[] }) {
    return {
      id: g.id,
      name: g.name,
      reportType: g.reportType,
      accountingCode: g.accountingCode,
      description: g.description,
      archived: !!g.archivedAt,
      updatedAt: g.updatedAt,
      items: g.items.map((i) => ({ key: i.productKey, name: i.productName })).sort((a, b) => a.name.localeCompare(b.name, 'tr')),
    };
  }

  groups(access: Access, archived: boolean) {
    if (!access.branchWhere(VIEW)) throw new ForbiddenException('Satışları görme yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      const rows = await tx.productReportGroup.findMany({ where: { archivedAt: archived ? { not: null } : null }, include: { items: true }, orderBy: { name: 'asc' } });
      return { canManage: access.scopeOf(MANAGE) === 'ACCOUNT', groups: rows.map((g) => this.view(g)) };
    });
  }

  private clean(dto: SaveReportGroupDto) {
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Grup adı boş olamaz.');
    const items = new Map<string, string>();
    for (const i of dto.items) {
      const productName = i.name.trim();
      const key = productKeyOf(productName, i.code ?? null);
      if (productName && !items.has(key)) items.set(key, productName);
    }
    return { name, accountingCode: dto.accountingCode?.trim() || null, description: dto.description?.trim() || null, items: [...items.entries()].map(([productKey, productName]) => ({ productKey, productName })) };
  }

  private async assertFreeName(tx: Tx, name: string, exceptId?: string) {
    const clash = await tx.productReportGroup.findFirst({ where: { archivedAt: null, name: { equals: escapeLike(name), mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true } });
    if (clash) throw new ConflictException('Bu adla bir rapor grubu zaten var.');
  }

  createGroup(access: Access, dto: SaveReportGroupDto) {
    this.requireAccountManage(access);
    const data = this.clean(dto);
    return this.db.run(access, async (tx) => {
      await this.assertFreeName(tx, data.name);
      const g = await tx.productReportGroup.create({
        data: { accountId: access.accountId, name: data.name, reportType: dto.reportType ?? undefined, accountingCode: data.accountingCode, description: data.description, createdById: access.userId, items: { create: data.items.map((i) => ({ account: { connect: { id: access.accountId } }, ...i })) } },
        include: { items: true },
      });
      await audit(tx, access, { action: 'sales.report_group_created', entityType: 'PRODUCT_REPORT_GROUP', entityId: g.id, meta: { name: g.name, items: data.items.length } });
      return this.view(g);
    });
  }

  private async group(tx: Tx, id: string) {
    const g = await tx.productReportGroup.findUnique({ where: { id }, include: { items: true } });
    if (!g) throw new NotFoundException('Rapor grubu bulunamadı.');
    return g;
  }

  updateGroup(access: Access, id: string, dto: SaveReportGroupDto) {
    this.requireAccountManage(access);
    const data = this.clean(dto);
    return this.db.run(access, async (tx) => {
      const before = await this.group(tx, id);
      if (before.archivedAt) throw new BadRequestException('Arşivdeki grup düzenlenemez; önce geri alın.');
      await this.assertFreeName(tx, data.name, id);
      await tx.productReportGroupItem.deleteMany({ where: { groupId: id } });
      const g = await tx.productReportGroup.update({
        where: { id },
        data: { name: data.name, reportType: dto.reportType ?? undefined, accountingCode: data.accountingCode, description: data.description, items: { create: data.items.map((i) => ({ account: { connect: { id: access.accountId } }, ...i })) } },
        include: { items: true },
      });
      await audit(tx, access, { action: 'sales.report_group_updated', entityType: 'PRODUCT_REPORT_GROUP', entityId: id, meta: { name: g.name, items: data.items.length, itemsBefore: before.items.length } });
      return this.view(g);
    });
  }

  archiveGroup(access: Access, id: string, archived: boolean) {
    this.requireAccountManage(access);
    return this.db.run(access, async (tx) => {
      const before = await this.group(tx, id);
      if (!!before.archivedAt === archived) return this.view(before);
      if (!archived) await this.assertFreeName(tx, before.name, id);
      const g = await tx.productReportGroup.update({ where: { id }, data: { archivedAt: archived ? new Date() : null }, include: { items: true } });
      await audit(tx, access, { action: archived ? 'sales.report_group_archived' : 'sales.report_group_restored', entityType: 'PRODUCT_REPORT_GROUP', entityId: id, meta: { name: g.name } });
      return this.view(g);
    });
  }

  /** Gruba eklenecek ürünleri seçmek için: kapsamdaki satışlarda son 180 günde geçen ürünler. */
  products(access: Access, q?: string) {
    const where = access.branchWhere(VIEW);
    if (!where) throw new ForbiddenException('Satışları görme yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      const branchIds = (await tx.branch.findMany({ where, select: { id: true } })).map((b) => b.id);
      const term = q?.trim();
      const rows = await tx.$queryRaw<{ key: string; name: string; code: string | null; category: string | null; quantity: number }[]>(Prisma.sql`
        SELECT i.product_key AS key, MAX(i.name) AS name, MAX(i.product_code) AS code, MAX(i.category) AS category, COALESCE(SUM(i.quantity), 0)::float8 AS quantity
        FROM sale_items i JOIN sales s ON s.id = i.sale_id
        WHERE s.branch_id = ANY(${branchIds}::uuid[]) AND s.business_date >= (CURRENT_DATE - 180) AND i.product_key IS NOT NULL
          ${term ? Prisma.sql`AND (${trMatch(Prisma.sql`i.name`, term)} OR ${trMatch(Prisma.sql`i.product_code`, term)})` : Prisma.empty}
        GROUP BY i.product_key ORDER BY 2 LIMIT 500`);
      return rows.map((r) => ({ key: r.key, name: r.name, code: r.code, category: r.category, quantity: Math.round(Number(r.quantity) * 1000) / 1000 }));
    });
  }
}
