/** Ürün paketleri: panelde tanım ve satılan paketlerin listesi, kasada müşterinin kalan hakkı. */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type PosItemPackage } from '@prisma/client';

import type { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import { PrismaService, type Tx } from '../../db/prisma.service';
import { trMatch } from '../../db/tr-search';
import { tmsg } from '../../i18n/msg';
import { imageUrlOf } from '../catalog-extras';
import { PosEventsService } from '../events.service';
import type { StaffCtx } from '../pos-auth.service';
import { entitledMember } from '../promo-rights';
import { assertTicketsVisible } from '../ticket-visibility';
import { coveredLines, daysLeft, grantRows, type GrantUse, leftOf, leftToday, packageMember, readGrants, separatePrice, stateOf } from './packages';
import { packageReport } from './packages-report';
import type { GrantListQueryDto, PackageReportQueryDto, SavePackageDto, UpdateGrantDto } from './packages.dto';

const PERM = 'POS_MANAGE';
const PAGE = 50;
/** "Süresi yaklaşan": son güne en çok bu kadar gün kalmış. */
export const SOON_DAYS = 5;

const grantView = (g: GrantUse) => ({
  id: g.id, packageId: g.packageId, name: g.name, member: g.memberId ? { id: g.memberId, name: g.memberName, code: g.memberCode } : null,
  state: stateOf(g), total: g.total, used: g.used, left: leftOf(g), dailyLimit: g.dailyLimit, usedToday: g.usedToday, leftToday: leftToday(g),
  expiresOn: g.expiresOn, daysLeft: daysLeft(g),
  soldAt: g.soldAt, ticketId: g.ticketId, ticketNumber: g.ticketNumber, branch: { id: g.branchId, name: g.branchName }, note: g.note,
});

@Injectable()
export class ItemPackagesService {
  constructor(private readonly db: PrismaService, private readonly events: PosEventsService) {}

  private assert(access: Access, businessId: string) {
    if (!access.coversBusiness(PERM, businessId)) throw new ForbiddenException('Bu işletmenin satış ekranı işlem kurallarını yönetme yetkiniz yok.');
  }

  private async packageOf(tx: Tx, access: Access, id: string) {
    const p = await tx.posItemPackage.findUnique({ where: { id } });
    if (!p || !access.coversBusiness(PERM, p.businessId)) throw new NotFoundException({ statusCode: 404, code: 'PACKAGE_NOT_FOUND', message: tmsg('Paket bulunamadı.') });
    return p;
  }

  private async notify(tx: Tx, businessId: string) {
    const ids = (await tx.branch.findMany({ where: { businessId }, select: { id: true } })).map((b) => b.id);
    if (ids.length) {
      this.events.publish(ids, { type: 'settings' });
      this.events.publish(ids, { type: 'menu' });
    }
  }

  list(access: Access, businessId: string) {
    this.assert(access, businessId);
    return this.db.run(access, async (tx) => ({ report: true, packages: await this.views(tx, await tx.posItemPackage.findMany({ where: { businessId }, orderBy: { createdAt: 'desc' } })) }));
  }

  private async views(tx: Tx, rows: PosItemPackage[]) {
    const items = new Map((await tx.posMenuItem.findMany({ where: { id: { in: [...new Set(rows.flatMap((p) => [p.menuItemId, ...p.itemIds]))] } }, select: { id: true, name: true, price: true, archivedAt: true, saleUnit: true, openPrice: true, imageKey: true } })).map((i) => [i.id, i]));
    const categories = new Map((await tx.posMenuCategory.findMany({ where: { id: { in: [...new Set(rows.flatMap((p) => p.categoryIds))] } }, select: { id: true, name: true } })).map((c) => [c.id, c]));
    const grants = rows.length ? await readGrants(tx, Prisma.sql`g.package_id = ANY(${rows.map((p) => p.id)}::uuid[])`) : [];
    return rows.map((p) => {
      const mine = grants.filter((g) => g.packageId === p.id);
      const active = mine.filter((g) => stateOf(g) === 'ACTIVE');
      const item = items.get(p.menuItemId);
      return {
        id: p.id, menuItemId: p.menuItemId, name: item?.name ?? '', imageUrl: imageUrlOf(item?.imageKey ?? null), price: item?.price ?? null, separately: separatePrice(p, item?.price, (id) => (items.get(id)?.archivedAt || items.get(id)?.saleUnit === 'KG' || items.get(id)?.openPrice ? null : items.get(id)?.price)), itemArchived: !item || !!item.archivedAt,
        items: p.itemIds.flatMap((id) => (items.has(id) ? { id, name: items.get(id)!.name } : [])), categories: p.categoryIds.flatMap((id) => categories.get(id) ?? []),
        quantity: p.quantity, dailyLimit: p.dailyLimit, validDays: p.validDays, archived: !!p.archivedAt, updatedByName: p.updatedByName, updatedAt: p.updatedAt,
        sold: mine.filter((g) => g.total > 0).length, activeCount: active.length, leftTotal: active.reduce((a, g) => a + leftOf(g), 0),
      };
    });
  }

  save(access: Access, dto: SavePackageDto, id?: string) {
    this.assert(access, dto.businessId);
    if (!dto.itemIds.length && !dto.categoryIds.length) throw new BadRequestException({ statusCode: 400, code: 'PACKAGE_SCOPE', message: tmsg('Paketle alınacak ürünü ya da kategoriyi seçin.') });
    if (dto.itemIds.includes(dto.menuItemId)) throw new BadRequestException({ statusCode: 400, code: 'PACKAGE_SELF', message: tmsg('Paket, kendi hakkıyla alınamaz. Paketle verilecek ürünü seçin.') });
    return this.db.run(access, async (tx) => {
      const old = id ? await this.packageOf(tx, access, id) : null;
      if (old && old.businessId !== dto.businessId) throw new NotFoundException({ statusCode: 404, code: 'PACKAGE_NOT_FOUND', message: tmsg('Paket bulunamadı.') });
      const item = await tx.posMenuItem.findFirst({ where: { id: dto.menuItemId, businessId: dto.businessId, archivedAt: null }, select: { name: true, saleUnit: true } });
      if (!item || item.saleUnit === 'KG') throw new BadRequestException({ statusCode: 400, code: 'PACKAGE_ITEM_INVALID', message: tmsg('Paketin satılacağı ürünü seçin. Tartıyla satılan ürün paket olamaz.') });
      const [items, categories] = await Promise.all([
        tx.posMenuItem.count({ where: { id: { in: dto.itemIds }, businessId: dto.businessId } }),
        tx.posMenuCategory.count({ where: { id: { in: dto.categoryIds }, businessId: dto.businessId } }),
      ]);
      if (items !== dto.itemIds.length || categories !== dto.categoryIds.length) throw new BadRequestException({ statusCode: 400, code: 'PACKAGE_SCOPE', message: tmsg('Seçilen ürün ya da kategori bu işletmede bulunamadı.') });
      const taken = await tx.posItemPackage.findUnique({ where: { businessId_menuItemId: { businessId: dto.businessId, menuItemId: dto.menuItemId } } });
      if (taken && taken.id !== id) throw new ConflictException({ statusCode: 409, code: 'PACKAGE_ITEM_TAKEN', message: tmsg('"{name}" ürününe bağlı bir paket var; onu düzenleyin.', { name: item.name }) });
      const by = await tx.user.findUnique({ where: { id: access.userId }, select: { fullName: true } });
      const data = { menuItemId: dto.menuItemId, itemIds: dto.itemIds, categoryIds: dto.categoryIds, quantity: dto.quantity, dailyLimit: dto.dailyLimit ?? null, validDays: dto.validDays ?? null, updatedByName: by?.fullName ?? '' };
      const p = old ? await tx.posItemPackage.update({ where: { id: old.id }, data }) : await tx.posItemPackage.create({ data: { ...data, accountId: access.accountId, businessId: dto.businessId } });
      await audit(tx, access, { action: 'pos.package_saved', entityType: 'PosItemPackage', entityId: p.id, meta: { name: item.name, businessId: dto.businessId, quantity: p.quantity, dailyLimit: p.dailyLimit, validDays: p.validDays, created: !old } });
      await this.notify(tx, dto.businessId);
      return (await this.views(tx, [p]))[0]!;
    });
  }

  /** Arşivdeki paket yeni hak doğurmaz; satılmış paketler süresine kadar kullanılır. */
  archive(access: Access, id: string, archived: boolean) {
    return this.db.run(access, async (tx) => {
      const old = await this.packageOf(tx, access, id);
      const p = await tx.posItemPackage.update({ where: { id: old.id }, data: { archivedAt: archived ? (old.archivedAt ?? new Date()) : null } });
      const [view] = await this.views(tx, [p]);
      if (archived !== !!old.archivedAt) await audit(tx, access, { action: 'pos.package_archived', entityType: 'PosItemPackage', entityId: id, meta: { name: view!.name, businessId: p.businessId, archived } });
      await this.notify(tx, p.businessId);
      return view!;
    });
  }

  grants(access: Access, q: GrantListQueryDto) {
    this.assert(access, q.businessId);
    return this.db.run(access, async (tx) => {
      const base = Prisma.sql`SELECT x.*, CASE WHEN x."memberId" IS NULL THEN 'UNASSIGNED' WHEN x.total = 0 THEN 'SUSPENDED' WHEN x.used >= x.total THEN 'USED' WHEN x."expiresOn" < x.today THEN 'EXPIRED' ELSE 'ACTIVE' END AS state,
          (x."expiresOn" IS NOT NULL AND x."expiresOn"::date - x.today::date BETWEEN 0 AND ${SOON_DAYS}) AS soon
        FROM (${grantRows(Prisma.sql`g.business_id = ${q.businessId}::uuid
          ${q.packageId ? Prisma.sql`AND g.package_id = ${q.packageId}::uuid` : Prisma.empty}
          ${q.memberId ? Prisma.sql`AND g.member_id = ${q.memberId}::uuid` : Prisma.empty}
          ${q.q ? Prisma.sql`AND (${trMatch(Prisma.sql`concat_ws(' ', m.name, m.code, g.name)`, q.q)} OR t.number::text = ${q.q})` : Prisma.empty}`)}) x`;
      const [counts] = await tx.$queryRaw<Record<string, number>[]>(Prisma.sql`SELECT count(*)::int AS "ALL", count(*) FILTER (WHERE s.state = 'ACTIVE')::int AS "ACTIVE", count(*) FILTER (WHERE s.state = 'ACTIVE' AND s.soon)::int AS "SOON",
          count(*) FILTER (WHERE s.state = 'USED')::int AS "USED", count(*) FILTER (WHERE s.state = 'EXPIRED')::int AS "EXPIRED", count(*) FILTER (WHERE s.state = 'SUSPENDED')::int AS "SUSPENDED", count(*) FILTER (WHERE s.state = 'UNASSIGNED')::int AS "UNASSIGNED" FROM (${base}) s`);
      const filter = !q.state ? Prisma.sql`true` : q.state === 'SOON' ? Prisma.sql`s.state = 'ACTIVE' AND s.soon` : Prisma.sql`s.state = ${q.state}`;
      const page = q.page ?? 0;
      const rows = await tx.$queryRaw<GrantUse[]>(Prisma.sql`SELECT * FROM (${base}) s WHERE ${filter} ORDER BY (s.state = 'ACTIVE') DESC, s."expiresOn" ASC NULLS LAST, s."soldAt" DESC, s.id LIMIT ${PAGE} OFFSET ${page * PAGE}`);
      return { soonDays: SOON_DAYS, counts: counts!, page, pageSize: PAGE, count: counts![q.state ?? 'ALL']!, grants: rows.map(grantView) };
    });
  }

  report(access: Access, q: PackageReportQueryDto) {
    this.assert(access, q.businessId);
    return this.db.run(access, (tx) => packageReport(tx, q.businessId, q.from, q.to), { snapshot: true });
  }

  updateGrant(access: Access, id: string, dto: UpdateGrantDto) {
    return this.db.run(access, async (tx) => {
      const row = await tx.posPackageGrant.findUnique({ where: { id } });
      if (!row || !access.coversBusiness(PERM, row.businessId)) throw new NotFoundException({ statusCode: 404, code: 'PACKAGE_NOT_FOUND', message: tmsg('Paket bulunamadı.') });
      if (dto.expiresOn === undefined && dto.memberId === undefined) throw new BadRequestException({ statusCode: 400, code: 'PACKAGE_NO_CHANGE', message: tmsg('Son günü ya da müşteriyi değiştirin.') });
      const day = dto.expiresOn ? new Date(`${dto.expiresOn}T00:00:00.000Z`) : null;
      if (day && day.toISOString().slice(0, 10) !== dto.expiresOn) throw new BadRequestException({ statusCode: 400, code: 'PACKAGE_DAY', message: tmsg('Böyle bir gün yok.') });
      const moves = dto.memberId !== undefined && dto.memberId !== row.memberId;
      if (moves) {
        for (const m of [row.memberId, dto.memberId!].filter((x): x is string => !!x).sort()) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`urun-paketi:${m}`}, 0))`;
        const member = await tx.loyaltyMember.findFirst({ where: { id: dto.memberId!, businessId: row.businessId, deletedAt: null } });
        if (!entitledMember(member)) throw new BadRequestException({ statusCode: 400, code: 'PACKAGE_MEMBER_INVALID', message: tmsg('Seçilen üye bu işletmede bulunamadı ya da kapalı.') });
        const [use] = await readGrants(tx, Prisma.sql`g.id = ${id}::uuid`);
        if (use?.used) throw new ConflictException({ statusCode: 409, code: 'PACKAGE_RIGHTS_USED', message: tmsg('Hakkı kullanılmış paket başka müşteriye geçirilemez.'), used: use.used });
      }
      const by = await tx.user.findUnique({ where: { id: access.userId }, select: { fullName: true } });
      await tx.posPackageGrant.update({ where: { id }, data: { ...(dto.expiresOn !== undefined ? { expiresOn: day } : {}), ...(moves ? { memberId: dto.memberId } : {}), note: dto.note, updatedByName: by?.fullName ?? null } });
      await audit(tx, access, {
        action: 'pos.package_grant_updated', entityType: 'PosPackageGrant', entityId: id,
        meta: { name: row.name, businessId: row.businessId, note: dto.note, ...(dto.expiresOn !== undefined ? { fromExpiresOn: row.expiresOn?.toISOString().slice(0, 10) ?? null, expiresOn: dto.expiresOn } : {}), ...(moves ? { memberChanged: true } : {}) },
      });
      return grantView((await readGrants(tx, Prisma.sql`g.id = ${id}::uuid`))[0]!);
    });
  }

  /** Kasa: adisyondaki müşterinin kullanabileceği paketler ve hangi kalemlerde geçtikleri. */
  terminal(ctx: StaffCtx, ticketId: string) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      await assertTicketsVisible(tx, ctx, [ticketId]);
      const t = await tx.posTicket.findFirst({ where: { id: ticketId, branchId: ctx.branchId }, select: { businessId: true, customerRef: true, customerErasedAt: true, lines: { where: { removedAt: null, parentLineId: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] } } });
      if (!t) throw new NotFoundException('Adisyon bulunamadı.');
      const member = await packageMember(tx, t);
      if (!member) return { member: null, packages: [] };
      const open = t.lines.filter((l) => !l.treat && !l.discountType && l.total > 0 && Number(l.paidQuantity) < Number(l.quantity));
      const rows = (await readGrants(tx, Prisma.sql`g.business_id = ${ctx.businessId}::uuid AND g.member_id = ${member.id}::uuid`)).filter((g) => stateOf(g) === 'ACTIVE');
      const packages = [];
      for (const g of rows) {
        const view = grantView(g);
        packages.push({ id: g.id, name: g.name, total: g.total, used: g.used, left: view.left, dailyLimit: g.dailyLimit, leftToday: view.leftToday, expiresOn: g.expiresOn, daysLeft: view.daysLeft, lineIds: (await coveredLines(tx, g, open)).map((l) => l.id) });
      }
      return { member: { id: member.id, blocked: !entitledMember(member) }, packages };
    });
  }
}
