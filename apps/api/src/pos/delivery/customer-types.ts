/**
 * İşletmenin tanımlı müşteri türleri (docs/sozlesme/musteri-karti.md).
 *
 * Müşterideki `kind` metni kalır: tür bağlıysa türün adıdır, bağlı değilse eski
 * serbest metindir. Yeni tür, aynı adı taşıyan serbest metinli müşterilere
 * kendiliğinden bağlanır; başka metinler olduğu gibi korunur ve sayılarıyla listelenir.
 */
import { Body, ConflictException, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, BadRequestException } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min } from 'class-validator';
import type { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import { CurrentAccess, RequirePermission } from '../../common/decorators';
import { PrismaService, type Tx } from '../../db/prisma.service';
import { foldTr } from '../../db/tr-search';
import { tmsg } from '../../i18n/msg';
import { typeResults } from './customer-type-results';

const MAX_TYPES = 100;
const spaces = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value);

export class CustomerTypeQuery {
  @IsUUID() businessId!: string;
}
export class CustomerTypeDto {
  @Transform(spaces) @IsString() @Length(1, 35) @Matches(/[\p{L}\p{N}]/u) name!: string;
  @IsOptional() @IsInt() @Min(0) @Max(10_000) sortOrder?: number;
}
export class CreateCustomerTypeDto extends CustomerTypeDto {
  @IsUUID() businessId!: string;
}

/** Tür değişikliği ile türü kullanan kampanya kaydı sıraya girer; arşivlenen tür kampanyada kalmaz. */
export const lockTypes = (tx: Tx, businessId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`pos-customer-types:${businessId}`}, 0))`;
/** Müşteri kaydı türü okurken tür kaldırılmaz, adı değişmez; kayıtlar birbirini beklemez. */
export const holdTypes = (tx: Tx, businessId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${`pos-customer-types:${businessId}`}, 0))`;

/** `branchId` verilirse sayılar yalnız o şubenin müşterileridir. */
export async function listTypes(tx: Tx, s: { businessId: string; branchId?: string }) {
  const at = s.branchId ? { branchId: s.branchId } : { branch: { businessId: s.businessId } };
  const rows = await tx.posCustomerType.findMany({ where: { businessId: s.businessId, archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
  const linked = rows.length ? await tx.posCustomer.groupBy({ by: ['typeId'], where: { ...at, typeId: { in: rows.map(r => r.id) } }, _count: true }) : [];
  const free = await tx.posCustomer.groupBy({ by: ['kind'], where: { ...at, typeId: null }, _count: true, orderBy: { kind: 'asc' } });
  return {
    types: rows.map(r => ({ id: r.id, name: r.name, sortOrder: r.sortOrder, customers: linked.find(l => l.typeId === r.id)?._count ?? 0 })),
    /** Türe bağlanmamış eski metinler. */
    freeTexts: free.map(f => ({ name: f.kind, customers: f._count })),
  };
}

async function linkMatching(tx: Tx, businessId: string, type: { id: string; name: string; nameKey: string }) {
  const free = await tx.posCustomer.groupBy({ by: ['kind'], where: { branch: { businessId }, typeId: null } });
  const kinds = free.map(f => f.kind).filter(k => foldTr(k) === type.nameKey);
  if (!kinds.length) return 0;
  return (await tx.posCustomer.updateMany({ where: { branch: { businessId }, typeId: null, kind: { in: kinds } }, data: { typeId: type.id, kind: type.name } })).count;
}

@Controller('pos/customer-types')
@RequirePermission('POS_MANAGE')
export class CustomerTypesController {
  constructor(private db: PrismaService) { }

  private async business(tx: Tx, access: Access, businessId: string) {
    if (!await tx.business.count({ where: { id: businessId, accountId: access.accountId, archivedAt: null } })) throw new NotFoundException('İşletme bulunamadı.');
    if (!access.coversBusiness('POS_MANAGE', businessId)) throw new ForbiddenException('Bu işlem için yetkiniz yok.');
  }
  private async type(tx: Tx, access: Access, id: string) {
    const row = await tx.posCustomerType.findFirst({ where: { id, accountId: access.accountId, archivedAt: null } });
    if (!row) throw new NotFoundException(tmsg('Müşteri türü bulunamadı.'));
    await this.business(tx, access, row.businessId);
    await lockTypes(tx, row.businessId);
    // Kilit beklenirken arşivlenmiş ya da adı değişmiş olabilir.
    const now = await tx.posCustomerType.findFirst({ where: { id, archivedAt: null } });
    if (!now) throw new NotFoundException(tmsg('Müşteri türü bulunamadı.'));
    return now;
  }
  private async nameFree(tx: Tx, businessId: string, nameKey: string, id?: string) {
    if (await tx.posCustomerType.count({ where: { businessId, nameKey, archivedAt: null, ...(id ? { id: { not: id } } : {}) } })) {
      throw new ConflictException({ statusCode: 409, code: 'CUSTOMER_TYPE_NAME', message: tmsg('Bu adda bir müşteri türü var.') });
    }
  }

  @Get()
  list(@CurrentAccess() a: Access, @Query() q: CustomerTypeQuery) {
    return this.db.run(a, async tx => {
      await this.business(tx, a, q.businessId);
      // `results`: türlerin sonucu sorulabilir; harcama gösterdiği için rapor izni ister.
      return { ...await listTypes(tx, { businessId: q.businessId }), results: a.coversBusiness('POS_REPORTS_VIEW', q.businessId) };
    });
  }
  @Get('results')
  results(@CurrentAccess() a: Access, @Query() q: CustomerTypeQuery) {
    return this.db.run(a, async tx => {
      await this.business(tx, a, q.businessId);
      if (!a.coversBusiness('POS_REPORTS_VIEW', q.businessId)) throw new ForbiddenException('Bu işlem için yetkiniz yok.');
      return typeResults(tx, { accountId: a.accountId, businessId: q.businessId });
    }, { timeoutMs: 20_000 });
  }
  @Post()
  create(@CurrentAccess() a: Access, @Body() dto: CreateCustomerTypeDto) {
    return this.db.run(a, async tx => {
      const { businessId, name } = dto;
      await this.business(tx, a, businessId);
      await lockTypes(tx, businessId);
      const nameKey = foldTr(name);
      await this.nameFree(tx, businessId, nameKey);
      const count = await tx.posCustomerType.count({ where: { businessId, archivedAt: null } });
      if (count >= MAX_TYPES) throw new BadRequestException(tmsg('Bir işletmeye en çok 100 müşteri türü eklenir.'));
      const row = await tx.posCustomerType.create({ data: { accountId: a.accountId, businessId, name, nameKey, sortOrder: dto.sortOrder ?? count } });
      const linked = await linkMatching(tx, businessId, row);
      await audit(tx, a, { action: 'pos.customer_type_saved', entityType: 'PosCustomerType', entityId: row.id, meta: { businessId, name, linked } });
      return { id: row.id, name, sortOrder: row.sortOrder, customers: linked };
    });
  }
  @Put(':id')
  rename(@CurrentAccess() a: Access, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: CustomerTypeDto) {
    return this.db.run(a, async tx => {
      const old = await this.type(tx, a, id);
      const { businessId } = old, { name } = dto, nameKey = foldTr(name);
      await this.nameFree(tx, businessId, nameKey, id);
      const row = await tx.posCustomerType.update({ where: { id }, data: { name, nameKey, sortOrder: dto.sortOrder ?? old.sortOrder } });
      if (name !== old.name) await tx.posCustomer.updateMany({ where: { branch: { businessId }, typeId: id }, data: { kind: name } });
      await linkMatching(tx, businessId, row);
      await audit(tx, a, { action: 'pos.customer_type_saved', entityType: 'PosCustomerType', entityId: id, meta: { businessId, name, previousName: old.name } });
      return { id, name, sortOrder: row.sortOrder, customers: await tx.posCustomer.count({ where: { typeId: id } }) };
    });
  }
  /** Tür kalkar, müşterilerdeki adı serbest metin olarak kalır. */
  @Delete(':id')
  archive(@CurrentAccess() a: Access, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.db.run(a, async tx => {
      const { businessId, name } = await this.type(tx, a, id);
      const used = await tx.posPromotion.findFirst({ where: { businessId, archivedAt: null, customerTypeIds: { has: id } }, select: { name: true } });
      if (used) throw new ConflictException({ statusCode: 409, code: 'CUSTOMER_TYPE_IN_USE', promotionName: used.name,
        message: tmsg('Bu tür "{kampanya}" kampanyasında kullanılıyor. Önce kampanyadan çıkarın.', { kampanya: used.name }) });
      const { count } = await tx.posCustomer.updateMany({ where: { branch: { businessId }, typeId: id }, data: { typeId: null } });
      await tx.posCustomerType.update({ where: { id }, data: { archivedAt: new Date() } });
      await audit(tx, a, { action: 'pos.customer_type_archived', entityType: 'PosCustomerType', entityId: id, meta: { businessId, name, customers: count } });
      return { id, archived: true, customers: count };
    });
  }
}
