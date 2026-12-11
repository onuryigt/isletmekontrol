import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { PrismaService } from '../db/prisma.service';
import { CreateBranchDto, CreateBusinessDto, UpdateBranchDto, UpdateBusinessDto } from './dto';

/**
 * İşletme ve şubeler. Hesap ayrımını veritabanı ve otomatik filtre yapar;
 * bu servis hesabın İÇİNDEKİ kapsamı (hangi işletme/şube) denetler.
 * Görülemeyen kayıt için 404 döner, böylece varlığı bile belli olmaz.
 */
@Injectable()
export class BusinessesService {
  constructor(private readonly db: PrismaService) {}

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
    return this.db.run(access, (tx) => tx.business.create({ data: { ...dto, accountId: access.accountId } }));
  }

  async updateBusiness(access: Access, id: string, dto: UpdateBusinessDto) {
    await this.getBusiness(access, id);
    if (!access.coversBusiness('BUSINESS_UPDATE', id)) {
      throw new ForbiddenException('Bu işletmeyi düzenleme yetkiniz yok.');
    }
    return this.db.run(access, (tx) => tx.business.update({ where: { id }, data: { ...dto } }));
  }

  async listBranches(access: Access, businessId?: string) {
    const where = access.branchWhere('BRANCH_VIEW');
    if (!where) return [];
    return this.db.run(access, (tx) =>
      tx.branch.findMany({
        where: { AND: [where, { archivedAt: null }, businessId ? { businessId } : {}] },
        orderBy: { createdAt: 'asc' },
      }),
    );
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
    return this.db.run(access, (tx) => tx.branch.create({ data: { ...dto, accountId: access.accountId } }));
  }

  async updateBranch(access: Access, id: string, dto: UpdateBranchDto) {
    const branch = await this.getBranch(access, id);
    if (!access.coversBranch('BRANCH_UPDATE', branch)) {
      throw new ForbiddenException('Bu şubeyi düzenleme yetkiniz yok.');
    }
    return this.db.run(access, (tx) => tx.branch.update({ where: { id }, data: { ...dto } }));
  }
}
