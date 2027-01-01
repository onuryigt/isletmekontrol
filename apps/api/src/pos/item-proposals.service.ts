/**
 * Şubenin merkeze ürün önerisi (docs/sozlesme/merkez-degisiklik-bildirimi.md).
 *
 * - Öneri kataloğa yazılmaz; onaylanana kadar kasa, QR menü ve kiosk onu görmez.
 * - Şube yöneticisi kendi şubesi için önerir ve geri çeker; kararı işletmenin
 *   kataloğunu düzenleyebilen kişi verir.
 * - Onay ürünü kataloğun kendi kurallarıyla açar; aksi istenmedikçe yalnız
 *   öneren şubede satışta olur.
 * - Karar (retse sebebiyle) öneren kişiye ve o şubenin yöneticilerine bildirilir.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { businessCountry } from '../businesses/countries';
import { PrismaService, Tx } from '../db/prisma.service';
import { t } from '../i18n/dictionary';
import { tmsg } from '../i18n/msg';
import type { LocalizedNotification } from '../notices/localized-notify';
import { NotificationsService } from '../notifications/notifications.service';
import { currencyCode } from '../sales/currency';
import { productKeyOf } from '../sales/normalized';
import { actorName } from '../stock/stock-common';
import { PosCatalogService } from './catalog.service';
import { PosEventsService } from './events.service';
import { ApproveItemProposalDto, CreateItemProposalDto, ItemProposalQueryDto, RejectItemProposalDto } from './item-proposals.dto';
import { membersWithAccess } from './members';

const PERM = 'POS_MANAGE';
const PAGE = 50;
/** Bir şubenin karar bekleyen en çok önerisi. */
export const PENDING_LIMIT = 100;

type Branch = { id: string; name: string; businessId: string };
type Proposal = NonNullable<Awaited<ReturnType<Tx['posItemProposal']['findUnique']>>>;

@Injectable()
export class PosItemProposalsService {
  constructor(private readonly db: PrismaService, private readonly catalog: PosCatalogService, private readonly notifications: NotificationsService, private readonly events: PosEventsService) {}

  list(access: Access, q: ItemProposalQueryDto) {
    return this.db.run(access, async (tx) => {
      const business = await tx.business.findFirst({ where: { id: q.businessId, archivedAt: null }, select: { id: true } });
      if (!business) throw new NotFoundException('İşletme bulunamadı.');
      const canDecide = access.coversBusiness(PERM, q.businessId);
      const branches = (await tx.branch.findMany({ where: { businessId: q.businessId }, select: { id: true, name: true, businessId: true, archivedAt: true } })).filter((b) => canDecide || access.coversBranch(PERM, b));
      if (!branches.length || (q.branchId && !branches.some((b) => b.id === q.branchId))) throw new ForbiddenException('Bu şubenin ürün önerilerini görme yetkiniz yok.');
      const mine = { businessId: q.businessId, branchId: { in: q.branchId ? [q.branchId] : branches.map((b) => b.id) } };
      const where = { ...mine, ...(q.status ? { status: q.status } : {}) };
      const page = q.page ?? 1;
      const [rows, total, pending] = await Promise.all([
        tx.posItemProposal.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * PAGE, take: PAGE }),
        tx.posItemProposal.count({ where }),
        tx.posItemProposal.count({ where: { ...mine, status: 'PENDING' } }),
      ]);
      const names = new Map(branches.map((b) => [b.id, b.name]));
      return {
        canDecide,
        proposeBranchIds: branches.filter((b) => !b.archivedAt && access.coversBranch(PERM, b)).map((b) => b.id),
        pending, total, page, pageSize: PAGE,
        items: rows.map((r) => view(r, names.get(r.branchId)!)),
      };
    });
  }

  create(access: Access, dto: CreateItemProposalDto) {
    return this.db.run(access, async (tx) => {
      const branch = await this.branch(tx, access, dto.branchId, true);
      const { businessId } = branch;
      // Aynı şubenin önerileri sırayla yazılır; sınır eşzamanlı isteklerle aşılmaz.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-item-proposals:' + branch.id}, 0))`;
      await this.catalog.assertNewItem(tx, businessId, dto);
      if ((await tx.posItemProposal.count({ where: { branchId: branch.id, status: 'PENDING' } })) >= PENDING_LIMIT) {
        throw new BadRequestException({ statusCode: 400, code: 'POS_PROPOSAL_LIMIT', message: tmsg('Bu şubenin karar bekleyen {max} önerisi var; önce onların sonuçlanmasını bekleyin.', { max: PENDING_LIMIT }) });
      }
      const productKey = productKeyOf(dto.name, dto.code ?? null);
      const same = await tx.posItemProposal.findFirst({ where: { branchId: branch.id, status: 'PENDING', productKey }, select: { id: true } });
      if (same) throw new ConflictException({ statusCode: 409, code: 'POS_PROPOSAL_EXISTS', proposalId: same.id, message: tmsg('"{name}" için karar bekleyen bir öneri zaten var.', { name: dto.name }) });
      const name = await actorName(tx, access);
      const row = await tx.posItemProposal.create({
        data: {
          id: randomUUID(), accountId: access.accountId, businessId, branchId: branch.id, name: dto.name, productKey, price: dto.price, taxRateBp: dto.taxRateBp ?? (await businessCountry(tx, businessId)).defaultRate,
          menuCategoryId: dto.menuCategoryId ?? null, code: dto.code || null, barcode: dto.barcode || null, description: dto.description || null, note: dto.note || null,
          proposedById: access.membershipId, proposedByName: name,
        },
      });
      await audit(tx, access, { action: 'pos.item_proposed', entityType: 'PosItemProposal', entityId: row.id, meta: { name: row.name, price: row.price, branchId: branch.id } });
      const deciders = (await membersWithAccess(tx, access.accountId)).filter((m) => m.access.coversBusiness(PERM, businessId)).map((m) => m.membershipId);
      const price = await this.money(tx, businessId, row.price);
      await this.notify(tx, access, branch, deciders, {
        kind: 'CATALOG_PROPOSAL_NEW',
        title: (lang) => t(lang, 'Ürün önerisi: {ürün} · {şube}', { ürün: row.name, şube: branch.name }),
        body: (lang) => [t(lang, 'Önerilen fiyat {fiyat}.', { fiyat: price }), name ? t(lang, 'Öneren: {kişi}.', { kişi: name }) : '', row.note ?? ''].filter(Boolean).join(' '),
      });
      return view(row, branch.name);
    });
  }

  withdraw(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const { row, branch } = await this.load(tx, access, id);
      const done = await this.decide(tx, access, row, { status: 'WITHDRAWN' });
      await audit(tx, access, { action: 'pos.item_proposal_withdrawn', entityType: 'PosItemProposal', entityId: id, meta: { name: row.name, branchId: branch.id } });
      return view(done, branch.name);
    });
  }

  reject(access: Access, id: string, dto: RejectItemProposalDto) {
    return this.db.run(access, async (tx) => {
      const { row, branch } = await this.load(tx, access, id, true);
      const done = await this.decide(tx, access, row, { status: 'REJECTED', rejectReason: dto.reason });
      await audit(tx, access, { action: 'pos.item_proposal_rejected', entityType: 'PosItemProposal', entityId: id, meta: { name: row.name, branchId: branch.id, reason: dto.reason } });
      await this.notify(tx, access, branch, await this.branchPeople(tx, row, branch), {
        kind: 'CATALOG_PROPOSAL_REJECTED',
        title: (lang) => t(lang, 'Ürün önerisi reddedildi: {ürün}', { ürün: row.name }),
        body: (lang) => t(lang, 'Sebep: {sebep}', { sebep: dto.reason }),
      });
      return view(done, branch.name);
    });
  }

  async approve(access: Access, id: string, dto: ApproveItemProposalDto) {
    const { result, publish } = await this.db.run(access, async (tx) => {
      const { row, branch } = await this.load(tx, access, id, true);
      const open = await tx.branch.findMany({ where: { businessId: row.businessId, archivedAt: null }, select: { id: true } });
      if (!dto.allBranches && !open.some((b) => b.id === branch.id)) {
        throw new ConflictException({ statusCode: 409, code: 'POS_PROPOSAL_BRANCH_CLOSED', message: tmsg('Öneren şube kapalı. Ürünü bütün şubelerde açın ya da öneriyi reddedin.') });
      }
      // Önce durum: aynı anda iki onay gelirse ikincisi burada bekler ve ürün açmadan döner.
      await this.decide(tx, access, row, { status: 'APPROVED' });
      const { id: itemId } = await this.catalog.createItemIn(tx, access, {
        businessId: row.businessId, name: dto.name ?? row.name, price: dto.price ?? row.price, taxRateBp: dto.taxRateBp ?? row.taxRateBp,
        menuCategoryId: (dto.menuCategoryId !== undefined ? dto.menuCategoryId : row.menuCategoryId) ?? undefined,
        code: dto.code !== undefined ? dto.code : row.code, barcode: dto.barcode !== undefined ? dto.barcode : row.barcode, description: row.description,
      }, { branchId: branch.id, onlyProposer: !dto.allBranches });
      const done = await tx.posItemProposal.update({ where: { id }, data: { itemId } });
      const item = await tx.posMenuItem.findUniqueOrThrow({ where: { id: itemId }, select: { name: true, price: true } });
      await audit(tx, access, { action: 'pos.item_proposal_approved', entityType: 'PosItemProposal', entityId: id, meta: { name: item.name, price: item.price, branchId: branch.id, itemId, allBranches: !!dto.allBranches } });
      const price = await this.money(tx, row.businessId, item.price);
      await this.notify(tx, access, branch, await this.branchPeople(tx, row, branch), {
        kind: 'CATALOG_PROPOSAL_APPROVED',
        title: (lang) => t(lang, 'Ürün önerisi onaylandı: {ürün}', { ürün: item.name }),
        body: (lang) => t(lang, 'Ürün {fiyat} fiyatıyla satışa açıldı.', { fiyat: price }),
      });
      return { result: view(done, branch.name), publish: open.map((b) => b.id) };
    });
    this.events.publish(publish, { type: 'menu' });
    return result;
  }

  private async branch(tx: Tx, access: Access, id: string, open = false): Promise<Branch> {
    const b = await tx.branch.findUnique({ where: { id }, select: { id: true, name: true, businessId: true, archivedAt: true, business: { select: { archivedAt: true } } } });
    if (!b || (open && (b.archivedAt || b.business.archivedAt))) throw new NotFoundException('Şube bulunamadı.');
    if (!access.coversBranch(PERM, b) && !access.coversBusiness(PERM, b.businessId)) throw new ForbiddenException('Bu şube için ürün önerme yetkiniz yok.');
    return b;
  }

  private async load(tx: Tx, access: Access, id: string, deciding = false) {
    const row = await tx.posItemProposal.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Ürün önerisi bulunamadı.');
    const branch = await this.branch(tx, access, row.branchId);
    if (deciding && !access.coversBusiness(PERM, row.businessId)) throw new ForbiddenException('Ürün önerisine işletmenin kataloğunu düzenleyebilen kişi karar verir.');
    return { row, branch };
  }

  /** Yalnız bekleyen öneri sonuçlanır; ikinci karar 409 alır. */
  private async decide(tx: Tx, access: Access, row: Proposal, data: { status: 'APPROVED' | 'REJECTED' | 'WITHDRAWN'; rejectReason?: string }) {
    const { count } = await tx.posItemProposal.updateMany({ where: { id: row.id, status: 'PENDING' }, data: { ...data, decidedById: access.membershipId, decidedByName: await actorName(tx, access), decidedAt: new Date() } });
    const now = await tx.posItemProposal.findUniqueOrThrow({ where: { id: row.id } });
    if (!count) throw new ConflictException({ statusCode: 409, code: 'POS_PROPOSAL_DECIDED', status: now.status, message: tmsg('Bu öneri zaten sonuçlandı.') });
    return now;
  }

  /** Öneren kişi ve şubenin kendi yöneticileri; bütün işletmeyi yöneten merkez kişileri değil. */
  private async branchPeople(tx: Tx, row: Proposal, branch: Branch) {
    return (await membersWithAccess(tx, row.accountId))
      .filter((m) => m.access.coversBranch(PERM, branch) && (m.membershipId === row.proposedById || !m.access.coversBusiness(PERM, branch.businessId)))
      .map((m) => m.membershipId);
  }

  private async money(tx: Tx, businessId: string, price: number) {
    const b = await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { currency: true } });
    return new Intl.NumberFormat('tr-TR', { style: 'currency', currency: currencyCode(b.currency) }).format(price / 100);
  }

  /** Kararı ya da öneriyi yapan kişi kendi bildirimini almaz. */
  private async notify(tx: Tx, access: Access, branch: Branch, people: string[], n: Pick<LocalizedNotification, 'kind' | 'title' | 'body'>) {
    const recipients = people.filter((id) => id !== access.membershipId);
    if (!recipients.length) return;
    await this.notifications.notifyLocalized(tx, access.accountId, { ...n, entityType: 'BRANCH', entityId: branch.id, branchId: branch.id, link: `/panel/satis-ekrani/katalog?isletme=${branch.businessId}&sube=${branch.id}`, recipients });
  }
}

const view = (p: Proposal, branchName: string) => ({
  id: p.id, businessId: p.businessId, branchId: p.branchId, branchName, status: p.status,
  name: p.name, price: p.price, taxRateBp: p.taxRateBp, menuCategoryId: p.menuCategoryId, code: p.code, barcode: p.barcode, description: p.description, note: p.note,
  proposedByName: p.proposedByName, createdAt: p.createdAt, decidedByName: p.decidedByName, decidedAt: p.decidedAt, rejectReason: p.rejectReason, itemId: p.itemId,
});
