import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access, anyBranchWhere } from '../access/access';
import { seesMember } from '../access/member-visibility';
import { PrismaService, Tx } from '../db/prisma.service';
import { digitsOf, normalizeQuery, PER_TYPE, rankHits, SearchHit, SearchType, TYPE_LABEL } from './search';
import { escapeLike, foldTr, NEAR_MIN, trContains, trNear, trNearKey } from '../db/tr-search';

type NearIds = { id: { in: string[] } };

/** Adı yakın yazımla aranan türler. Belge numaraları tam yazılır. */
const NAMES = {
  person: Prisma.sql`SELECT m.id, u.full_name AS name FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.status = 'ACTIVE' AND m.account_id`,
  business: Prisma.sql`SELECT id, name FROM businesses WHERE archived_at IS NULL AND account_id`,
  branch: Prisma.sql`SELECT id, name FROM branches WHERE archived_at IS NULL AND account_id`,
  task: Prisma.sql`SELECT id, title AS name FROM tasks WHERE account_id`,
  party: Prisma.sql`SELECT id, name FROM ledger_parties WHERE archived_at IS NULL AND account_id`,
  product: Prisma.sql`SELECT id, name FROM stock_products WHERE archived_at IS NULL AND account_id`,
};
/** Yakın yazımla bulunup izin süzgecine giren en çok kayıt. */
const NEAR_LIMIT = 1000;

const LEDGER_READERS = ['FINANCE_VIEW', 'INVOICE_CREATE', 'INVOICE_APPROVE', 'INVOICE_DELETE'];

/**
 * Komut paletinin kayıt araması. Her tür kendi izniyle ve kişinin şube
 * kapsamıyla süzülür; izni olmayan tür hiç sorgulanmaz. Arama ortak
 * kurala uyar (db/tr-search). Modülü kapalı türler (cari, fatura, stok)
 * izin haritasında olmadığından kendiliğinden düşer.
 */
@Injectable()
export class SearchService {
  constructor(private readonly db: PrismaService) {}

  async search(access: Access, raw: string | undefined) {
    const q = normalizeQuery(raw);
    if (!q) return { q: raw ?? '', groups: [], total: 0 };
    return this.db.run(access, async (tx) => {
      const near = (type: keyof typeof NAMES) => async () => ({ id: { in: await this.nearIds(tx, access, type, q) } });
      const results = await Promise.all([
        this.orNear(q, near('person'), (loose) => this.people(tx, access, q, loose)),
        this.orNear(q, near('business'), (loose) => this.businesses(tx, access, q, loose)),
        this.orNear(q, near('branch'), (loose) => this.branches(tx, access, q, loose)),
        this.orNear(q, near('task'), (loose) => this.tasks(tx, access, q, loose)),
        this.receipts(tx, access, q),
        this.orNear(q, near('party'), (loose) => this.parties(tx, access, q, loose)),
        this.invoices(tx, access, q),
        this.orNear(q, near('product'), (loose) => this.products(tx, access, q, loose)),
      ]);
      const groups = results
        .filter((g) => g.length > 0)
        .map((hits) => ({ type: hits[0]!.type, label: TYPE_LABEL[hits[0]!.type], items: rankHits(hits, q).slice(0, PER_TYPE) }));
      return { q, groups, total: groups.reduce((a, g) => a + g.items.length, 0) };
    });
  }

  /** Yazıldığı gibi bulunmayan tür, tek harf yanlışıyla bir kez daha aranır; izin ve şube süzgeci aynıdır. */
  private async orNear(q: string, near: () => Promise<NearIds>, find: (near?: NearIds) => Promise<SearchHit[]>): Promise<SearchHit[]> {
    const hits = await find();
    if (hits.length || [...foldTr(q)].length < NEAR_MIN || !/\p{L}/u.test(q)) return hits;
    const found = await near();
    return found.id.in.length ? find(found) : hits;
  }

  private async nearIds(tx: Tx, access: Access, type: keyof typeof NAMES, q: string): Promise<string[]> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM (SELECT id, ${trNearKey(Prisma.sql`name`)} AS key FROM (${NAMES[type]} = ${access.accountId}::uuid) n OFFSET 0) k
      WHERE ${trNear(Prisma.sql`key`, q)} LIMIT ${NEAR_LIMIT}`;
    return rows.map((r) => r.id);
  }

  private async coveredBranches(tx: Tx, access: Access, permissions: string[]) {
    const wheres = permissions.map((p) => access.branchWhere(p)).filter((w): w is Record<string, unknown> => !!w);
    if (!wheres.length) return [];
    return tx.branch.findMany({
      where: { AND: [anyBranchWhere(wheres), { archivedAt: null }] },
      select: { id: true, name: true, businessId: true, business: { select: { name: true } } },
    });
  }

  private async people(tx: Tx, access: Access, q: string, near?: NearIds): Promise<SearchHit[]> {
    if (!access.has('MEMBER_VIEW')) return [];
    const digits = digitsOf(q);
    const rows = await tx.membership.findMany({
      where: {
        status: 'ACTIVE',
        ...(near ?? { user: { OR: [trContains('fullName', q), trContains('email', q), ...(digits ? [{ phone: { contains: digits } }] : [])] } }),
      },
      include: {
        user: { select: { fullName: true, email: true } },
        role: { select: { name: true } },
        units: { include: { branch: { select: { businessId: true, name: true } } } },
      },
      take: 60,
    });
    return rows
      .filter((m) => seesMember(access, m))
      .map((m) => ({
        type: 'person' as SearchType,
        id: m.id,
        title: m.user.fullName,
        subtitle: [m.role.name, m.units.find((u) => u.branch)?.branch?.name].filter(Boolean).join(' · ') || null,
        link: `/panel/kisiler/${m.id}`,
      }));
  }

  private async businesses(tx: Tx, access: Access, q: string, near?: NearIds): Promise<SearchHit[]> {
    const vis = access.visibleBusinessIds('BUSINESS_VIEW');
    if (!vis) return [];
    const rows = await tx.business.findMany({ where: { AND: [near ?? trContains('name', q), vis === 'ALL' ? {} : { id: { in: vis } }], archivedAt: null }, select: { id: true, name: true }, take: 20 });
    return rows.map((b) => ({ type: 'business' as SearchType, id: b.id, title: b.name, subtitle: null, link: '/panel/isletmeler' }));
  }

  private async branches(tx: Tx, access: Access, q: string, near?: NearIds): Promise<SearchHit[]> {
    const where = access.branchWhere('BRANCH_VIEW');
    if (!where) return [];
    const rows = await tx.branch.findMany({
      where: { AND: [where, { archivedAt: null }, near ?? trContains('name', q)] },
      select: { id: true, name: true, business: { select: { name: true } } },
      take: 20,
    });
    return rows.map((b) => ({ type: 'branch' as SearchType, id: b.id, title: b.name, subtitle: b.business.name, link: '/panel/subeler' }));
  }

  private async tasks(tx: Tx, access: Access, q: string, near?: NearIds): Promise<SearchHit[]> {
    if (!access.has('TASK_VIEW') && !access.has('TASK_MANAGE')) return [];
    const branches = await this.coveredBranches(tx, access, ['TASK_VIEW', 'TASK_MANAGE']);
    const covered = branches.filter((b) => access.coversBranch('TASK_VIEW', b) || access.coversBranch('TASK_MANAGE', b));
    const rows = await tx.task.findMany({
      where: { ...(near ?? trContains('title', q)), OR: [{ branchId: { in: covered.map((b) => b.id) } }, { assigneeId: access.membershipId }] },
      select: { id: true, title: true, status: true, submittedAt: true, branch: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
    const status: Record<string, string> = { OPEN: 'Açık', DONE: 'Tamamlandı' };
    return rows.map((t) => ({
      type: 'task' as SearchType,
      id: t.id,
      title: t.title,
      subtitle: [t.branch.name, t.status === 'OPEN' && t.submittedAt ? 'Onay bekliyor' : (status[t.status] ?? null)].filter(Boolean).join(' · '),
      link: `/panel/gorevler?ara=${encodeURIComponent(t.title)}`,
    }));
  }

  private async receipts(tx: Tx, access: Access, q: string): Promise<SearchHit[]> {
    if (!access.has('SALES_VIEW')) return [];
    const where = access.branchWhere('SALES_VIEW');
    if (!where) return [];
    const scope = access.scopeOf('SALES_VIEW');
    if (scope === 'OWN') return [];
    const rows = await tx.sale.findMany({
      where: { ...trContains('receiptNo', q), branch: where },
      select: { id: true, receiptNo: true, soldAt: true, businessDate: true, total: true, type: true, branch: { select: { name: true } } },
      orderBy: { soldAt: 'desc' },
      take: 20,
    });
    return rows.map((s) => {
      const day = (s.businessDate ?? s.soldAt).toISOString().slice(0, 10);
      return {
        type: 'receipt' as SearchType,
        id: s.id,
        title: `Fiş ${s.receiptNo}`,
        subtitle: `${s.branch.name} · ${day}${s.type === 'RETURN' ? ' · iade' : ''}`,
        link: `/panel/fisler?bas=${day}&bit=${day}&fis=${s.id}`,
      };
    });
  }

  private async parties(tx: Tx, access: Access, q: string, near?: NearIds): Promise<SearchHit[]> {
    if (!LEDGER_READERS.some((p) => access.has(p))) return [];
    const ids = new Set<string>();
    let all = false;
    for (const p of LEDGER_READERS) {
      const v = access.visibleBusinessIds(p);
      if (v === 'ALL') all = true;
      else v?.forEach((id) => ids.add(id));
    }
    const rows = await tx.ledgerParty.findMany({
      where: { archivedAt: null, ...(near ?? { OR: [trContains('name', q), { taxId: { contains: escapeLike(q) } }] }), ...(all ? {} : { businessId: { in: [...ids] } }) },
      select: { id: true, name: true, isSupplier: true, isCustomer: true, business: { select: { name: true } } },
      take: 20,
    });
    return rows.map((r) => ({
      type: 'party' as SearchType,
      id: r.id,
      title: r.name,
      subtitle: [r.isSupplier ? 'Tedarikçi' : null, r.isCustomer ? 'Müşteri' : null, r.business.name].filter(Boolean).join(' · '),
      link: `/panel/finans/cariler/${r.id}`,
    }));
  }

  private async invoices(tx: Tx, access: Access, q: string): Promise<SearchHit[]> {
    if (!LEDGER_READERS.some((p) => access.has(p))) return [];
    const branches = await this.coveredBranches(tx, access, LEDGER_READERS);
    const ids = branches.filter((b) => LEDGER_READERS.some((p) => access.coversBranch(p, b))).map((b) => b.id);
    if (!ids.length) return [];
    const rows = await tx.ledgerInvoice.findMany({
      where: { branchId: { in: ids }, deletedAt: null, ...trContains('documentNo', q) },
      select: { id: true, documentNo: true, documentDate: true, party: { select: { name: true } }, branch: { select: { name: true } } },
      orderBy: { documentDate: 'desc' },
      take: 20,
    });
    return rows.map((r) => ({
      type: 'invoice' as SearchType,
      id: r.id,
      title: r.documentNo,
      subtitle: [r.party?.name, r.branch.name, r.documentDate.toISOString().slice(0, 10)].filter(Boolean).join(' · '),
      link: `/panel/finans/faturalar?belge=${r.id}`,
    }));
  }

  private async products(tx: Tx, access: Access, q: string, near?: NearIds): Promise<SearchHit[]> {
    const vis = access.visibleBusinessIds('STOCK_VIEW');
    if (!vis) return [];
    const rows = await tx.stockProduct.findMany({
      where: { archivedAt: null, ...(near ?? { OR: [trContains('name', q), trContains('code', q)] }), ...(vis === 'ALL' ? {} : { businessId: { in: vis } }) },
      select: { id: true, name: true, code: true, business: { select: { name: true } } },
      take: 20,
    });
    return rows.map((r) => ({ type: 'product' as SearchType, id: r.id, title: r.name, subtitle: [r.code, r.business.name].filter(Boolean).join(' · '), link: `/panel/stok/urunler/${r.id}` }));
  }
}
