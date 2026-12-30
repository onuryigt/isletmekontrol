import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { PAYMENT_METHOD_LABEL } from './finance';
import { coveredBusiness, requireAny } from './finance-common';
import {
  DUE_SOON_DAYS,
  INVOICE_KIND_LABEL,
  INVOICE_KINDS,
  INVOICE_STATUS_LABEL,
  INVOICE_STATUSES,
  MAX_TAGS,
  MAX_VAT_GROUPS,
  PARTY_TYPE_LABEL,
  PARTY_TYPES_OF,
  TAG_COLORS,
  TAG_DIRECTION_LABEL,
  UNIT_SUGGESTIONS,
} from './ledger';
import { clean, DEFINITION_READERS, ensureVatGroups, ledgerScope, nameKey } from './ledger-common';
import { CreateTagDto, CreateVatGroupDto, LedgerBusinessQueryDto, UpdateTagDto, UpdateVatGroupDto } from './ledger.dto';
import { tmsg } from '../i18n/msg';
import { labelText } from '../i18n/label-text';

type TagRow = Prisma.LedgerTagGetPayload<object>;
type VatRow = Prisma.VatGroupGetPayload<object>;

/** Cari ve fatura tanımları: etiketler ve ürün KDV grupları. */
@Injectable()
export class LedgerSetupService {
  constructor(private readonly db: PrismaService) {}

  /** Sabit listeler: arayüz etiketleri buradan alır. */
  meta() {
    return {
      kinds: INVOICE_KINDS.map((key) => ({ key, label: labelText(INVOICE_KIND_LABEL[key]), partyTypes: PARTY_TYPES_OF[key] })),
      statuses: INVOICE_STATUSES.map((key) => ({ key, label: labelText(INVOICE_STATUS_LABEL[key]) })),
      partyTypes: Object.entries(PARTY_TYPE_LABEL).map(([key, label]) => ({ key, label })),
      tagDirections: Object.entries(TAG_DIRECTION_LABEL).map(([key, label]) => ({ key, label })),
      tagColors: TAG_COLORS,
      units: UNIT_SUGGESTIONS,
      paymentMethods: Object.entries(PAYMENT_METHOD_LABEL)
        .filter(([key]) => key !== 'CASH_REGISTER')
        .map(([key, label]) => ({ key, label })),
      dueSoonDays: DUE_SOON_DAYS,
    };
  }

  /**
   * Kişinin cari ve fatura ekranlarında kullanabildiği şubeler ve her birinde
   * ne yapabildiği. Menü ve formlar bunu kullanır; asıl denetim her uçtadır.
   */
  scope(access: Access) {
    requireAny(access, DEFINITION_READERS);
    return this.db.run(access, async (tx) => {
      const { branches } = await ledgerScope(tx, access, DEFINITION_READERS);
      const can = (perm: 'FINANCE_VIEW' | 'FINANCE_MANAGE' | 'INVOICE_CREATE' | 'INVOICE_APPROVE' | 'INVOICE_DELETE', b: { id: string; businessId: string }) =>
        access.coversBranch(perm, b);
      const items = branches
        .filter((b) => !b.archived)
        .map((b) => ({
          branchId: b.id,
          branchName: b.name,
          businessId: b.businessId,
          businessName: b.businessName,
          canView: can('FINANCE_VIEW', b),
          canCreate: can('INVOICE_CREATE', b),
          canApprove: can('INVOICE_APPROVE', b),
          canDelete: can('INVOICE_DELETE', b),
          canManage: can('FINANCE_MANAGE', b),
        }));
      const currencies = new Map((await tx.business.findMany({ where: { id: { in: [...new Set(items.map((b) => b.businessId))] } }, select: { id: true, currency: true } })).map((b) => [b.id, b.currency]));
      const businesses = [...new Map(items.map((b) => [b.businessId, { id: b.businessId, name: b.businessName, currency: currencies.get(b.businessId)!, canManageDefinitions: access.coversBusiness('FINANCE_MANAGE', b.businessId) }])).values()];
      return { items, businesses };
    });
  }

  // --- Etiketler ---

  private tagView(t: TagRow, usage: number, access: Access) {
    return {
      id: t.id,
      businessId: t.businessId,
      name: t.name,
      direction: t.direction,
      directionLabel: labelText(TAG_DIRECTION_LABEL[t.direction]),
      color: t.color,
      archived: !!t.archivedAt,
      usage,
      canManage: access.coversBusiness('FINANCE_MANAGE', t.businessId),
    };
  }

  tags(access: Access, q: LedgerBusinessQueryDto) {
    requireAny(access, DEFINITION_READERS);
    return this.db.run(access, async (tx) => {
      const scope = await ledgerScope(tx, access, DEFINITION_READERS, { businessId: q.businessId });
      const rows = await tx.ledgerTag.findMany({
        where: { businessId: { in: scope.businessIds }, ...(q.includeArchived ? {} : { archivedAt: null }) },
        orderBy: [{ name: 'asc' }],
      });
      const usage = rows.length ? await tx.ledgerTagLink.groupBy({ by: ['tagId'], where: { tagId: { in: rows.map((r) => r.id) } }, _count: { _all: true } }) : [];
      const usageOf = new Map(usage.map((u) => [u.tagId, u._count._all]));
      return {
        items: rows.map((t) => this.tagView(t, usageOf.get(t.id) ?? 0, access)),
        canManage: scope.businessIds.some((id) => access.coversBusiness('FINANCE_MANAGE', id)),
      };
    });
  }

  private async assertTagNameFree(tx: Tx, businessId: string, name: string, exceptId?: string) {
    const others = await tx.ledgerTag.findMany({ where: { businessId, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { name: true, archivedAt: true } });
    const clash = others.find((o) => nameKey(o.name) === nameKey(name));
    if (clash) throw new ConflictException(clash.archivedAt ? tmsg('"{name}" adlı etiket arşivde duruyor. Arşivden geri alabilirsiniz.', { name: clash.name }) : 'Bu adla bir etiket zaten var.');
  }

  createTag(access: Access, dto: CreateTagDto) {
    return this.db.run(access, async (tx) => {
      await coveredBusiness(tx, access, dto.businessId, 'FINANCE_MANAGE');
      const name = clean(dto.name);
      if (!name) throw new BadRequestException('Etiket adı boş olamaz.');
      const active = await tx.ledgerTag.count({ where: { businessId: dto.businessId, archivedAt: null } });
      if (active >= MAX_TAGS) throw new BadRequestException(tmsg('Bir işletmede en fazla {max} etiket olabilir.', { max: MAX_TAGS }));
      await this.assertTagNameFree(tx, dto.businessId, name);
      const row = await tx.ledgerTag.create({
        data: { accountId: access.accountId, businessId: dto.businessId, name, direction: dto.direction ?? 'BOTH', color: dto.color ?? 'green' },
      });
      await audit(tx, access, { action: 'ledger.tag_saved', entityType: 'LEDGER_TAG', entityId: row.id, meta: { name, direction: row.direction, color: row.color, created: true } });
      return this.tagView(row, 0, access);
    });
  }

  updateTag(access: Access, id: string, dto: UpdateTagDto) {
    return this.db.run(access, async (tx) => {
      const row = await tx.ledgerTag.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Etiket bulunamadı.');
      await coveredBusiness(tx, access, row.businessId, 'FINANCE_MANAGE');
      const data: Prisma.LedgerTagUpdateInput = {};
      if (dto.name !== undefined) {
        const name = clean(dto.name);
        if (!name) throw new BadRequestException('Etiket adı boş olamaz.');
        await this.assertTagNameFree(tx, row.businessId, name, id);
        data.name = name;
      }
      if (dto.color !== undefined) data.color = dto.color;
      const usage = await tx.ledgerTagLink.count({ where: { tagId: id } });
      if (dto.direction !== undefined && dto.direction !== row.direction) {
        // Kullanılan etiketin yönü daraltılamaz: eski kayıtlar yönüne uymaz hale gelirdi.
        if (usage && dto.direction !== 'BOTH') throw new ConflictException(tmsg('Bu etiket {count} kayıtta kullanılıyor; yönü yalnızca "Her ikisi" yapılabilir.', { count: usage }));
        data.direction = dto.direction;
      }
      const updated = await tx.ledgerTag.update({ where: { id }, data });
      await audit(tx, access, {
        action: 'ledger.tag_saved',
        entityType: 'LEDGER_TAG',
        entityId: id,
        meta: { name: updated.name, previousName: row.name, direction: updated.direction, color: updated.color },
      });
      return this.tagView(updated, usage, access);
    });
  }

  /** Arşivler ya da geri alır. Etiket silinmez: takıldığı kayıtlarda görünmeye devam eder. */
  setTagArchived(access: Access, id: string, archived: boolean) {
    return this.db.run(access, async (tx) => {
      const row = await tx.ledgerTag.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Etiket bulunamadı.');
      await coveredBusiness(tx, access, row.businessId, 'FINANCE_MANAGE');
      const updated = await tx.ledgerTag.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
      const usage = await tx.ledgerTagLink.count({ where: { tagId: id } });
      await audit(tx, access, { action: 'ledger.tag_archived', entityType: 'LEDGER_TAG', entityId: id, meta: { name: row.name, archived, usage } });
      return this.tagView(updated, usage, access);
    });
  }

  // --- Ürün KDV grupları ---

  private vatView(g: VatRow, usage: number, access: Access) {
    return {
      id: g.id,
      businessId: g.businessId,
      name: g.name,
      rate: g.rate,
      sortOrder: g.sortOrder,
      system: !!g.systemKey,
      archived: !!g.archivedAt,
      usage,
      canManage: access.coversBusiness('FINANCE_MANAGE', g.businessId),
    };
  }

  vatGroups(access: Access, q: LedgerBusinessQueryDto) {
    requireAny(access, DEFINITION_READERS);
    return this.db.run(access, async (tx) => {
      const scope = await ledgerScope(tx, access, DEFINITION_READERS, { businessId: q.businessId });
      for (const id of scope.businessIds) await ensureVatGroups(tx, access.accountId, id);
      const rows = await tx.vatGroup.findMany({
        where: { businessId: { in: scope.businessIds }, ...(q.includeArchived ? {} : { archivedAt: null }) },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      });
      const usage = rows.length
        ? await tx.ledgerInvoiceLine.groupBy({ by: ['vatGroupId'], where: { vatGroupId: { in: rows.map((r) => r.id) } }, _count: { _all: true } })
        : [];
      const usageOf = new Map(usage.map((u) => [u.vatGroupId, u._count._all]));
      return {
        items: rows.map((g) => this.vatView(g, usageOf.get(g.id) ?? 0, access)),
        canManage: scope.businessIds.some((id) => access.coversBusiness('FINANCE_MANAGE', id)),
      };
    });
  }

  private async assertVatNameFree(tx: Tx, businessId: string, name: string, exceptId?: string) {
    const others = await tx.vatGroup.findMany({ where: { businessId, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { name: true, archivedAt: true } });
    const clash = others.find((o) => nameKey(o.name) === nameKey(name));
    if (clash) throw new ConflictException(clash.archivedAt ? tmsg('"{name}" adlı KDV grubu arşivde duruyor. Arşivden geri alabilirsiniz.', { name: clash.name }) : 'Bu adla bir KDV grubu zaten var.');
  }

  createVatGroup(access: Access, dto: CreateVatGroupDto) {
    return this.db.run(access, async (tx) => {
      await coveredBusiness(tx, access, dto.businessId, 'FINANCE_MANAGE');
      await ensureVatGroups(tx, access.accountId, dto.businessId);
      const name = clean(dto.name);
      if (!name) throw new BadRequestException('Grup adı boş olamaz.');
      const existing = await tx.vatGroup.findMany({ where: { businessId: dto.businessId }, select: { sortOrder: true, archivedAt: true } });
      if (existing.filter((g) => !g.archivedAt).length >= MAX_VAT_GROUPS) throw new BadRequestException(tmsg('Bir işletmede en fazla {max} KDV grubu olabilir.', { max: MAX_VAT_GROUPS }));
      await this.assertVatNameFree(tx, dto.businessId, name);
      const row = await tx.vatGroup.create({
        data: {
          accountId: access.accountId,
          businessId: dto.businessId,
          name,
          rate: dto.rate,
          sortOrder: dto.sortOrder ?? Math.max(0, ...existing.map((g) => g.sortOrder)) + 1,
        },
      });
      await audit(tx, access, { action: 'ledger.vat_group_saved', entityType: 'VAT_GROUP', entityId: row.id, meta: { name, rate: row.rate, created: true } });
      return this.vatView(row, 0, access);
    });
  }

  /**
   * Grubu günceller. Oran değişikliği yalnızca bundan sonra girilen kalemleri
   * etkiler: her kalem oranını kendi satırında saklar. Eski oran denetim
   * kaydına yazılır.
   */
  updateVatGroup(access: Access, id: string, dto: UpdateVatGroupDto) {
    return this.db.run(access, async (tx) => {
      const row = await tx.vatGroup.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('KDV grubu bulunamadı.');
      await coveredBusiness(tx, access, row.businessId, 'FINANCE_MANAGE');
      const data: Prisma.VatGroupUpdateInput = {};
      if (dto.name !== undefined) {
        const name = clean(dto.name);
        if (!name) throw new BadRequestException('Grup adı boş olamaz.');
        await this.assertVatNameFree(tx, row.businessId, name, id);
        data.name = name;
      }
      if (dto.rate !== undefined) data.rate = dto.rate;
      if (dto.sortOrder !== undefined) data.sortOrder = dto.sortOrder;
      const updated = await tx.vatGroup.update({ where: { id }, data });
      const usage = await tx.ledgerInvoiceLine.count({ where: { vatGroupId: id } });
      await audit(tx, access, {
        action: 'ledger.vat_group_saved',
        entityType: 'VAT_GROUP',
        entityId: id,
        meta: { name: updated.name, previousName: row.name, rate: updated.rate, previousRate: row.rate, usage },
      });
      return this.vatView(updated, usage, access);
    });
  }

  /** Arşivler ya da geri alır. Grup silinmez: kullanıldığı kalemler adını korur. */
  setVatGroupArchived(access: Access, id: string, archived: boolean) {
    return this.db.run(access, async (tx) => {
      const row = await tx.vatGroup.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('KDV grubu bulunamadı.');
      await coveredBusiness(tx, access, row.businessId, 'FINANCE_MANAGE');
      if (archived) {
        const active = await tx.vatGroup.count({ where: { businessId: row.businessId, archivedAt: null, id: { not: id } } });
        if (!active) throw new BadRequestException('En az bir KDV grubu açık kalmalı.');
      }
      const updated = await tx.vatGroup.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
      const usage = await tx.ledgerInvoiceLine.count({ where: { vatGroupId: id } });
      await audit(tx, access, { action: 'ledger.vat_group_archived', entityType: 'VAT_GROUP', entityId: id, meta: { name: row.name, rate: row.rate, archived, usage } });
      return this.vatView(updated, usage, access);
    });
  }
}
