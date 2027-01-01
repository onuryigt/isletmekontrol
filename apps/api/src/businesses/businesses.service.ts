import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { afterBranchAdded } from '../accounts/business-model';
import { assertBranchCapacity, BILLING_PRICING } from '../billing/branch-limit';
import type { PricingConfig } from '../billing/pricing';
import { followBusinessName } from '../accounts/account-name';
import { audit } from '../audit/audit';
import { PrismaService } from '../db/prisma.service';
import { countryRules, countryTimezone } from './countries';
import { closeRatesOnCurrencyChange } from '../pos/currency-rates.service';
import { assertCurrencyOpen } from '../sales/currency-lock';
import { PosEventsService } from '../pos/events.service';
import { unfinishedDays } from '../pos/drawer/days';
import { branchCards } from './branch-card';
import { CreateBranchDto, CreateBusinessDto, UpdateBranchDto, UpdateBusinessDto } from './dto';

/**
 * İşletme ve şubeler. Hesap ayrımını veritabanı ve otomatik filtre yapar;
 * bu servis hesabın İÇİNDEKİ kapsamı (hangi işletme/şube) denetler.
 * Görülemeyen kayıt için 404 döner, böylece varlığı bile belli olmaz.
 */
@Injectable()
export class BusinessesService {
  constructor(
    private readonly db: PrismaService,
    @Inject(BILLING_PRICING) private readonly pricing: PricingConfig,
    private readonly events: PosEventsService,
  ) {}

  async listBusinesses(access: Access) {
    const visible = access.visibleBusinessIds('BUSINESS_VIEW');
    if (!visible) return [];
    return this.db.run(access, (tx) =>
      tx.business.findMany({
        where: { archivedAt: null, ...(visible === 'ALL' ? {} : { id: { in: visible } }) },
        orderBy: { createdAt: 'asc' },
      }),
    );
  }

  async getBusiness(access: Access, id: string) {
    const visible = access.visibleBusinessIds('BUSINESS_VIEW');
    if (!visible || (visible !== 'ALL' && !visible.includes(id))) {
      throw new NotFoundException('İşletme bulunamadı.');
    }
    const business = await this.db.run(access, (tx) => tx.business.findUnique({ where: { id } }));
    if (!business) throw new NotFoundException('İşletme bulunamadı.');
    return business;
  }

  async createBusiness(access: Access, dto: CreateBusinessDto) {
    // BUSINESS_CREATE yalnızca hesap kapsamında verilebilir.
    if (access.scopeOf('BUSINESS_CREATE') !== 'ACCOUNT') throw new ForbiddenException();
    assertCurrencyOpen(dto.currency);
    return this.db.run(access, async (tx) => {
      const b = await tx.business.create({ data: { ...dto, timezone: dto.timezone ?? countryRules(dto.country).timezone, accountId: access.accountId } });
      await audit(tx, access, { action: 'business.created', entityType: 'Business', entityId: b.id, meta: { name: b.name } });
      return b;
    });
  }

  async updateBusiness(access: Access, id: string, dto: UpdateBusinessDto) {
    await this.getBusiness(access, id);
    if (!access.coversBusiness('BUSINESS_UPDATE', id)) {
      throw new ForbiddenException('Bu işletmeyi düzenleme yetkiniz yok.');
    }
    return this.db.run(access, async (tx) => {
      const before = await tx.business.findUniqueOrThrow({ where: { id }, select: { name: true, country: true, timezone: true } });
      await closeRatesOnCurrencyChange(tx, id, dto.currency, this.events);
      const b = await tx.business.update({ where: { id }, data: { ...dto, ...countryTimezone(before, dto) } });
      await audit(tx, access, { action: 'business.updated', entityType: 'Business', entityId: id, meta: { fields: Object.keys(dto) } });
      await followBusinessName(tx, access, before.name, b.name);
      return b;
    });
  }

  /** `summary`: son satış ve sonraki ödeme de gelir. Şube seçicileri istemez; onların isteği hafif kalır. */
  async listBranches(access: Access, businessId?: string, archived = false, summary = false) {
    const where = access.branchWhere('BRANCH_VIEW');
    if (!where) return [];
    return this.db.run(access, async (tx) => {
      const branches = await tx.branch.findMany({
        where: {
          AND: [where, archived ? { archivedAt: { not: null } } : { archivedAt: null }, businessId ? { businessId } : {}],
        },
        orderBy: { createdAt: 'asc' },
      });
      return summary ? branchCards(tx, access, branches) : branches;
    });
  }

  /** Şube ayrıntısı: şube, son satış ve hesap sahibine sonraki ödeme. */
  async branchCard(access: Access, id: string) {
    const branch = await this.getBranch(access, id);
    return this.db.run(access, async (tx) => (await branchCards(tx, access, [branch]))[0]);
  }

  async getBranch(access: Access, id: string) {
    const branch = await this.db.run(access, (tx) => tx.branch.findUnique({ where: { id } }));
    if (!branch || !access.coversBranch('BRANCH_VIEW', branch)) {
      throw new NotFoundException('Şube bulunamadı.');
    }
    return branch;
  }

  async createBranch(access: Access, dto: CreateBranchDto) {
    const business = await this.db.run(access, (tx) =>
      tx.business.findUnique({ where: { id: dto.businessId } }),
    );
    if (!business) throw new NotFoundException('İşletme bulunamadı.');
    if (!access.coversBusiness('BRANCH_CREATE', business.id)) {
      throw new ForbiddenException('Bu işletmeye şube ekleme yetkiniz yok.');
    }
    return this.db.run(access, async (tx) => {
      await assertBranchCapacity(tx, access.accountId, this.pricing);
      const b = await tx.branch.create({ data: { ...dto, accountId: access.accountId } });
      await audit(tx, access, { action: 'branch.created', entityType: 'Branch', entityId: b.id, meta: { name: b.name } });
      await afterBranchAdded(tx, access);
      return b;
    });
  }

  async updateBranch(access: Access, id: string, dto: UpdateBranchDto) {
    const branch = await this.getBranch(access, id);
    if (!access.coversBranch('BRANCH_UPDATE', branch)) {
      throw new ForbiddenException('Bu şubeyi düzenleme yetkiniz yok.');
    }
    return this.db.run(access, async (tx) => {
      const b = await tx.branch.update({ where: { id }, data: { ...dto } });
      await audit(tx, access, { action: 'branch.updated', entityType: 'Branch', entityId: id, meta: { fields: Object.keys(dto) } });
      return b;
    });
  }

  /**
   * Şubeyi arşivler: listelerden kalkar, şube sınırına sayılmaz, kayıtları
   * silinmez. Hesabın son etkin şubesi arşivlenemez.
   */
  async archiveBranch(access: Access, id: string) {
    const branch = await this.getBranch(access, id);
    if (!access.coversBranch('BRANCH_UPDATE', branch)) {
      throw new ForbiddenException('Bu şubeyi düzenleme yetkiniz yok.');
    }
    if (branch.archivedAt) return branch;
    return this.db.run(access, async (tx) => {
      await tx.$queryRaw`SELECT id FROM accounts WHERE id = ${access.accountId}::uuid FOR UPDATE`;
      const active = await tx.branch.count({ where: { archivedAt: null } });
      if (active <= 1) throw new ConflictException('Hesabın son etkin şubesi arşivlenemez.');
      if ((await unfinishedDays(tx, access.accountId, [id])).length) throw new ConflictException('Kasa sayıldı ama gün sonu alınmadı. Önce satış ekranında gün sonunu alın.');
      const b = await tx.branch.update({ where: { id }, data: { archivedAt: new Date() } });
      await audit(tx, access, { action: 'branch.archived', entityType: 'Branch', entityId: id, meta: { name: b.name } });
      return b;
    });
  }

  /** Arşivdeki şubeyi geri açar; abonelikteki şube sınırına bakılır. */
  async restoreBranch(access: Access, id: string) {
    const branch = await this.getBranch(access, id);
    if (!access.coversBranch('BRANCH_UPDATE', branch)) {
      throw new ForbiddenException('Bu şubeyi düzenleme yetkiniz yok.');
    }
    if (!branch.archivedAt) return branch;
    return this.db.run(access, async (tx) => {
      await assertBranchCapacity(tx, access.accountId, this.pricing);
      const b = await tx.branch.update({ where: { id }, data: { archivedAt: null } });
      await audit(tx, access, { action: 'branch.restored', entityType: 'Branch', entityId: id, meta: { name: b.name } });
      await afterBranchAdded(tx, access);
      return b;
    });
  }
}
