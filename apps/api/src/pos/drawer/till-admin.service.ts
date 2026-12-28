/** Şubenin kasalarını yönetmek (docs/sozlesme/cok-kasa.md): ekleme, ad, sıra, kaldırma ve cihazın kasası. */
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { PosDrawer } from '@prisma/client';

import type { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import { PrismaService, type Tx } from '../../db/prisma.service';
import { coveredBranch } from '../../finance/finance-common';
import { tmsg } from '../../i18n/msg';
import { PosEventsService } from '../events.service';
import type { TillInput, TillUpdate } from './drawer.dto';
import { conflict } from './rules';
import { listTills, mainTill, tillName } from './tills';

const MAX_TILLS = 20;
const fold = (name: string) => name.trim().toLocaleLowerCase('tr');
// Kasa listesi, kasa açılışı ve tahsilat aynı kilitle sıralanır: kaldırılan kasaya para yazılmaz.
const lock = (tx: Tx, branchId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-kasa:' + branchId},0))`;
const tillOpen = (message: string): never => conflict('TILL_OPEN', message);

/**
 * Cihazın yeni kasası. Açık kasada para almış ya da gönderilmemiş ödemesi olan cihaz taşınmaz:
 * çekmecesindeki para o kasanın sayımındadır. Henüz para almamış yeni cihaz gün içinde de bağlanır.
 */
export async function moveTerminal(tx: Tx, terminal: { id: string; queuePayments: number | null; accountId: string; branchId: string; drawerId: string | null }, drawerId: string | null) {
  const { accountId, branchId } = terminal;
  await lock(tx, branchId);
  const main = await mainTill(tx, { accountId, branchId });
  const tills = await listTills(tx, branchId);
  const known = (id: string | null) => tills.find(t => t.id === id);
  if (drawerId && !known(drawerId)) throw new BadRequestException({ statusCode: 400, code: 'POS_TILL_INVALID', message: tmsg('Kasa bu şubede bulunamadı.') });
  const from = known(terminal.drawerId) ?? main, to = known(drawerId) ?? main;
  const session = from.id !== to.id && await tx.posDrawerSession.findFirst({ where: { branchId, drawerId: from.id, closedAt: null }, select: { id: true } });
  if (session) {
    const money = { terminalId: terminal.id, drawerSessionId: session.id };
    if (terminal.queuePayments || await tx.posTicketPayment.count({ where: money }) || await tx.posRefund.count({ where: money }) || await tx.posAccountEntry.count({ where: money }))
      tillOpen(tmsg('Cihazın kasası açık. Önce kasayı kapatın.'));
  }
  return to.main ? null : to.id;
}

@Injectable()
export class TillAdminService {
  constructor(private readonly db: PrismaService, private readonly events: PosEventsService) {}

  list(access: Access, branchId: string) {
    return this.db.run(access, async tx => {
      await coveredBranch(tx, access, branchId, ['POS_REPORTS_VIEW']);
      await mainTill(tx, { accountId: access.accountId, branchId });
      return { tills: await this.views(tx, branchId), limit: MAX_TILLS };
    });
  }

  create(access: Access, branchId: string, input: TillInput) {
    return this.change(access, branchId, async (tx, tills) => {
      this.freeName(tills, input.name);
      if (tills.length >= MAX_TILLS) conflict('TILL_LIMIT', tmsg('Bir şubede en çok {sayi} kasa olabilir.', { sayi: MAX_TILLS }));
      const row = await tx.posDrawer.create({ data: { accountId: access.accountId, branchId, main: false, name: input.name, sortOrder: Math.max(...tills.map(t => t.sortOrder)) + 1 } });
      await audit(tx, access, { action: 'pos.till_created', entityType: 'BRANCH', entityId: branchId, meta: { drawerId: row.id, name: input.name } });
      return this.one(tx, branchId, row.id);
    });
  }

  update(access: Access, branchId: string, id: string, input: TillUpdate) {
    return this.change(access, branchId, async (tx, tills) => {
      const till = this.find(tills, id);
      if (input.name !== undefined) this.freeName(tills.filter(t => t.id !== id), input.name);
      await tx.posDrawer.update({ where: { id }, data: { name: input.name, sortOrder: input.sortOrder } });
      if (input.name !== undefined && input.name !== tillName(till))
        await audit(tx, access, { action: 'pos.till_updated', entityType: 'BRANCH', entityId: branchId, meta: { drawerId: id, before: tillName(till), after: input.name } });
      return this.one(tx, branchId, id);
    });
  }

  /** Kasa silinmez: eski sayımları adıyla kalır, cihazları Ana kasaya döner. */
  archive(access: Access, branchId: string, id: string) {
    return this.change(access, branchId, async (tx, tills) => {
      const till = this.find(tills, id);
      if (till.main) conflict('MAIN_TILL', tmsg('Ana kasa kaldırılamaz.'));
      if (await tx.posDrawerSession.count({ where: { branchId, drawerId: id, closedAt: null } })) tillOpen(tmsg('Önce kasayı kapatın.'));
      const main = tills.find(t => t.main)!;
      const devices = { branchId, revokedAt: null, drawerId: id };
      // Ana kasa açıkken ona yeni cihaz bağlanabilir; bekleyen paraları da o kasa üstlenir.
      const moved = await tx.posTerminal.findMany({ where: devices, select: { name: true } });
      await tx.posTerminal.updateMany({ where: { branchId, drawerId: id }, data: { drawerId: null } });
      await tx.posDrawer.update({ where: { id }, data: { archivedAt: new Date() } });
      await audit(tx, access, { action: 'pos.till_archived', entityType: 'BRANCH', entityId: branchId,
        meta: { drawerId: id, name: tillName(till), movedTo: tillName(main), terminals: moved.map(t => t.name) } });
      return { ok: true };
    });
  }

  private async change<T>(access: Access, branchId: string, work: (tx: Tx, tills: PosDrawer[]) => Promise<T>) {
    const result = await this.db.run(access, async tx => {
      await coveredBranch(tx, access, branchId, ['POS_MANAGE']);
      await lock(tx, branchId);
      await mainTill(tx, { accountId: access.accountId, branchId });
      return work(tx, await listTills(tx, branchId));
    });
    this.events.publish(branchId, { type: 'settings' });
    return result;
  }

  private find(tills: PosDrawer[], id: string) {
    const till = tills.find(t => t.id === id);
    if (!till) throw new NotFoundException({ statusCode: 404, code: 'TILL_NOT_FOUND', message: tmsg('Kasa bu şubede bulunamadı.') });
    return till;
  }

  private freeName(others: PosDrawer[], name: string) {
    if (others.some(t => fold(tillName(t)) === fold(name))) conflict('TILL_NAME_TAKEN', tmsg('Bu adda bir kasa var.'));
  }

  private async one(tx: Tx, branchId: string, id: string) {
    return (await this.views(tx, branchId)).find(t => t.id === id)!;
  }

  private async views(tx: Tx, branchId: string) {
    const tills = await listTills(tx, branchId);
    const open = await tx.posDrawerSession.findMany({ where: { branchId, closedAt: null }, select: { drawerId: true } });
    const terminals = await tx.posTerminal.findMany({ where: { branchId, revokedAt: null }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true, drawerId: true } });
    const known = new Set(tills.map(t => t.id));
    return tills.map(t => ({ id: t.id, name: tillName(t), main: t.main, sortOrder: t.sortOrder, open: open.some(s => s.drawerId === t.id),
      terminals: terminals.filter(d => d.drawerId && known.has(d.drawerId) ? d.drawerId === t.id : t.main).map(({ id, name }) => ({ id, name })) }));
  }
}
