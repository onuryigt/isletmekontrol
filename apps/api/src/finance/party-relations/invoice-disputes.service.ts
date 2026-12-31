/**
 * Fatura itirazı (docs/sozlesme/merkez-faturasina-itiraz.md).
 *
 * Cari faturasında itirazı biz kaydederiz ve biz sonuçlandırırız. Karşı taraf
 * kendi şubemizse (merkezin ücret faturası, faturalı transfer) itirazı malı ya
 * da hizmeti alan şube açar, faturayı kesen taraf sonuçlandırır; kabulde fark
 * faturası iki tarafa birlikte kesilir ve şubenin merkeze borcu düşer.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { FinanceCaseFile, LedgerDisputeMessage, LedgerInvoiceDispute, Prisma } from '@prisma/client';

import { Access } from '../../access/access';
import type { PermissionKey } from '../../access/permissions';
import { assertPeriodOpen } from '../../accounting/period-lock';
import { audit } from '../../audit/audit';
import { PrismaService, Tx } from '../../db/prisma.service';
import { t, type Lang } from '../../i18n/dictionary';
import { tmsg } from '../../i18n/msg';
import { NotificationsService } from '../../notifications/notifications.service';
import { memberAccesses } from '../../notifications/recipients';
import { lockRows } from '../../stock/stock-locks';
import { dayIn } from '../../workforce/dates';
import { CaseFilesService, caseFiles, caseFileView, UploadedCaseFile } from '../case-files';
import { assertVatOpen } from '../controls/controls.service';
import { actorName, dbDate, requireAny } from '../finance-common';
import { InvoiceReturnsService } from '../invoice-returns.service';
import { InvoicesService, type InvoiceRow } from '../invoices.service';
import { clean, coversAnyBranch, dayOf, LEDGER_READERS, ledgerScope, PARTY_WRITERS } from '../ledger-common';
import { payableOf, planReturn } from '../invoice-returns';
import {
  DISPUTE_RAISED_BY_LABEL, DISPUTE_REASONS, DISPUTE_SETTLEMENT_LABEL, DISPUTE_STATUS_LABEL, disputeAmountError, DisputeLine, DisputeRaisedBy, disputeReason, DisputeSettlement, DisputeStatus,
} from './party-relations.calc';
import { CreateDisputeDto, DisputeListQueryDto, DisputeMessageDto, ResolveDisputeDto } from './party-relations.dto';
import { labelText, replyText } from '../../i18n/label-text';

/** İtirazı sonuçlandırabilenler (fatura onaylayan ya da finans yöneticisi). */
export const DISPUTE_RESOLVERS = ['INVOICE_APPROVE', 'FINANCE_MANAGE'] as const satisfies readonly PermissionKey[];
const TZ = 'Europe/Istanbul';
const isUniqueViolation = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
const conflict = (code: string, message: string) => new ConflictException({ statusCode: 409, code, message });
const covers = (access: Access, perms: readonly PermissionKey[], b: { id: string; businessId: string }) => perms.some((p) => access.coversBranch(p, b));

type InvoiceRef = { id: string; documentNo: string; documentDate: Date; kind: string; grandTotal: number; status: string };
interface Extras {
  invoice?: InvoiceRef | null;
  partyName?: string | null;
  files?: FinanceCaseFile[];
  messages?: LedgerDisputeMessage[];
}

const raiserBranch = (d: LedgerInvoiceDispute) => ({ id: d.branchId, businessId: d.businessId });
/** Faturayı kesen kendi şubemiz; cari faturasında yoktur. */
const issuerBranch = (d: LedgerInvoiceDispute) => (d.counterBranchId && d.counterBusinessId ? { id: d.counterBranchId, businessId: d.counterBusinessId } : null);
const linesOf = (d: LedgerInvoiceDispute) => (d.lines ?? []) as unknown as DisputeLine[];

function disputeView(d: LedgerInvoiceDispute, access: Access, x: Extras = {}) {
  const status = d.status as DisputeStatus;
  const reason = disputeReason(d.reasonCode);
  const internal = !!d.counterInvoiceId;
  const files = x.files ?? [];
  const inv = x.invoice;
  return {
    id: d.id,
    invoiceId: d.invoiceId,
    partyId: d.partyId,
    partyName: x.partyName ?? null,
    branchId: d.branchId,
    raisedBy: d.raisedBy as DisputeRaisedBy,
    raisedByLabel: labelText(DISPUTE_RAISED_BY_LABEL[d.raisedBy as DisputeRaisedBy]),
    reason: d.reason,
    reasonCode: d.reasonCode,
    reasonLabel: reason?.label ?? null,
    amount: d.amount,
    lines: linesOf(d),
    /** Karşı taraf kendi şubemiz: faturayı kesen taraf sonuçlandırır. */
    internal,
    counterInvoiceId: d.counterInvoiceId,
    counterBranchId: d.counterBranchId,
    status,
    statusLabel: labelText(DISPUTE_STATUS_LABEL[status]),
    resolutionNote: d.resolutionNote,
    resolvedAt: d.resolvedAt,
    resolvedByName: d.resolvedByName,
    settlement: d.settlement as DisputeSettlement | null,
    settlementLabel: d.settlement ? labelText(DISPUTE_SETTLEMENT_LABEL[d.settlement as DisputeSettlement]) : null,
    acceptedAmount: d.acceptedAmount,
    settlementInvoiceId: d.settlementInvoiceId,
    counterSettlementInvoiceId: d.counterSettlementInvoiceId,
    createdByName: d.createdByName,
    createdAt: d.createdAt,
    /** Belge açılmadan kabul edilen itirazda bakiye kendiliğinden değişmez: iade ya da fark belgesi gerekir. */
    followUp: status === 'ACCEPTED' && !d.settlementInvoiceId ? replyText('Kabul edilen tutar için iade faturası ya da fark belgesi düzenleyin; itiraz bakiyeyi kendiliğinden değiştirmez.') : null,
    needsFile: internal && !!reason?.needsFile,
    evidenceMissing: internal && !!reason?.needsFile && status === 'OPEN' && !files.length,
    files: files.map(caseFileView),
    messages: (x.messages ?? []).map((m) => ({ id: m.id, side: m.side as 'RAISER' | 'ISSUER', body: m.body, byName: m.createdByName, createdAt: m.createdAt })),
    canResolve: status === 'OPEN' && covers(access, DISPUTE_RESOLVERS, issuerBranch(d) ?? raiserBranch(d)),
    canReply: status === 'OPEN' && internal && !!sideOf(access, d),
    // u-muhasebe B15: tedarikçiye gönderim ve bağlantıdan gelen cevap.
    emailedAt: d.emailedAt,
    emailedTo: d.emailedTo,
    emailCount: d.emailCount,
    linkOpenedAt: d.linkOpenedAt,
    partyReply: d.partyReply as 'ACCEPTED' | 'REJECTED' | null,
    partyReplyNote: d.partyReplyNote,
    partyReplyName: d.partyReplyName,
    partyRepliedAt: d.partyRepliedAt,
    invoice: inv
      ? { documentNo: inv.documentNo, documentDate: dayOf(inv.documentDate), kind: inv.kind, kindLabel: labelText(inv.kind === 'PURCHASE' ? 'Alış faturası' : 'Satış faturası'), grandTotal: inv.grandTotal, status: inv.status }
      : null,
  };
}

/** Kişinin itirazdaki tarafı. İki tarafı da kapsayan kişi (hesap sahibi) faturayı kesen sayılır. */
function sideOf(access: Access, d: LedgerInvoiceDispute): 'RAISER' | 'ISSUER' | null {
  const issuer = issuerBranch(d);
  if (issuer && covers(access, DISPUTE_RESOLVERS, issuer)) return 'ISSUER';
  return covers(access, PARTY_WRITERS, raiserBranch(d)) ? 'RAISER' : null;
}

@Injectable()
export class InvoiceDisputesService {
  constructor(
    private readonly db: PrismaService,
    private readonly invoices: InvoicesService,
    private readonly returns: InvoiceReturnsService,
    private readonly files: CaseFilesService,
    private readonly notifications: NotificationsService,
  ) {}

  private now() {
    return new Date();
  }

  private async views(tx: Tx, access: Access, rows: LedgerInvoiceDispute[]) {
    const ids = rows.map((r) => r.id);
    const [invoices, parties, files, messages] = await Promise.all([
      tx.ledgerInvoice.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.invoiceId))] } }, select: { id: true, documentNo: true, documentDate: true, kind: true, grandTotal: true, status: true } }),
      tx.ledgerParty.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.partyId).filter((x): x is string => !!x))] } }, select: { id: true, name: true } }),
      caseFiles(tx, 'DISPUTE', ids),
      ids.length ? tx.ledgerDisputeMessage.findMany({ where: { disputeId: { in: ids } }, orderBy: { createdAt: 'asc' } }) : [],
    ]);
    const inv = new Map(invoices.map((i) => [i.id, i]));
    const names = new Map(parties.map((p) => [p.id, p.name]));
    return rows.map((r) => disputeView(r, access, { invoice: inv.get(r.invoiceId), partyName: r.partyId ? names.get(r.partyId) : null, files: files.get(r.id), messages: messages.filter((m) => m.disputeId === r.id) }));
  }

  private async oneView(tx: Tx, access: Access, id: string) {
    return (await this.views(tx, access, [await tx.ledgerInvoiceDispute.findUniqueOrThrow({ where: { id } })]))[0];
  }

  /** Faturanın karşı şubedeki eşi: ücret faturasında ya da transferde birlikte kesilen belge. */
  private async counterpart(tx: Tx, inv: InvoiceRow) {
    if (inv.partyType !== 'BRANCH' || !(inv.franchiseFeeBillId || inv.stockTransferId)) return null;
    return tx.ledgerInvoice.findFirst({
      where: { ...(inv.franchiseFeeBillId ? { franchiseFeeBillId: inv.franchiseFeeBillId } : { stockTransferId: inv.stockTransferId }), kind: inv.kind === 'PURCHASE' ? 'SALES' : 'PURCHASE', isReturn: false, deletedAt: null, branchId: inv.counterBranchId ?? undefined },
      select: { id: true, branchId: true, businessId: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  private async invoiceFor(tx: Tx, access: Access, id: string, perms: readonly PermissionKey[], lock = false) {
    const inv = await this.invoices.load(tx, id, lock);
    if (!covers(access, perms, { id: inv.branchId, businessId: inv.businessId })) throw new ForbiddenException('Bu fatura yetki alanınızda değil.');
    return inv;
  }

  /** Faturanın itirazları ve açık itiraz var mı (fatura ayrıntısında rozet için). Karşı şubenin belgesinde de görünür. */
  invoiceDisputes(access: Access, invoiceId: string) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      const inv = await this.invoiceFor(tx, access, invoiceId, LEDGER_READERS);
      const items = await this.views(tx, access, await tx.ledgerInvoiceDispute.findMany({ where: { OR: [{ invoiceId }, { counterInvoiceId: invoiceId }] }, orderBy: { createdAt: 'desc' } }));
      const own = { id: inv.branchId, businessId: inv.businessId };
      const counter = await this.counterpart(tx, inv);
      const issuer = !counter || inv.kind === 'SALES' ? own : { id: counter.branchId, businessId: counter.businessId };
      return {
        items,
        open: items.find((d) => d.status === 'OPEN') ?? null,
        canDispute: (inv.kind === 'PURCHASE' || (inv.kind === 'SALES' && !counter)) && covers(access, PARTY_WRITERS, own),
        canResolve: covers(access, DISPUTE_RESOLVERS, issuer),
        /** Kalem seçerek itiraz: kalemlerin kalan miktar ve tutarı `/finance/invoices/:id/returnable` içindedir. */
        acceptsLines: true,
        reasons: DISPUTE_REASONS,
      };
    });
  }

  /** İtiraz edilen kalemler; faturada kalandan fazlası istenemez. */
  private async disputedLines(tx: Tx, inv: InvoiceRow, dto: CreateDisputeDto): Promise<DisputeLine[]> {
    const { lines, source, remaining } = await this.returns.stateOf(tx, inv);
    if (new Set(dto.lines!.map((l) => l.lineId)).size !== dto.lines!.length) throw new BadRequestException('Aynı kalem iki kez yazılamaz.');
    return dto.lines!.map((w) => {
      const line = lines.find((l) => l.id === w.lineId);
      const left = remaining.lines.find((l) => l.lineId === w.lineId);
      if (!line || !left) throw new BadRequestException('Seçilen kalem bu faturada yok.');
      const max = payableOf(left.remaining);
      const quantity = w.quantity ?? (w.amount === undefined && left.remainingQuantity > 0 ? left.remainingQuantity : null);
      if (quantity !== null && quantity > left.remainingQuantity) throw new BadRequestException(tmsg('{product} kaleminde en çok {remaining} {unit} kaldı; daha fazlasına itiraz edilemez.', { product: line.productName, remaining: left.remainingQuantity.toLocaleString('tr-TR', { maximumFractionDigits: 3 }), unit: line.unit }));
      const worth = quantity === null ? max : payableOf(planReturn(source, remaining, [{ lineId: w.lineId, quantity }]).lines[0].amounts);
      const amount = w.amount ?? worth;
      if (amount > worth || amount <= 0) throw new BadRequestException(tmsg('{product} kaleminde itiraz edilen tutar kalan tutarı aşamaz.', { product: line.productName }));
      return { lineId: w.lineId, productName: line.productName, unit: line.unit, quantity, amount };
    });
  }

  createDispute(access: Access, invoiceId: string, dto: CreateDisputeDto) {
    requireAny(access, PARTY_WRITERS);
    return this.db.run(access, async (tx) => {
      const inv = await this.invoiceFor(tx, access, invoiceId, PARTY_WRITERS, true);
      if (inv.kind !== 'SALES' && inv.kind !== 'PURCHASE') throw new BadRequestException('Yalnız alış ve satış faturasına itiraz kaydedilir.');
      if (inv.status === 'CANCELLED' || inv.status === 'REJECTED') throw new BadRequestException('İptal edilmiş ya da reddedilmiş faturaya itiraz kaydedilmez.');
      const counter = await this.counterpart(tx, inv);
      if (counter && (inv.kind !== 'PURCHASE' || inv.isReturn)) throw conflict('DISPUTE_WRONG_SIDE', 'Şubeler arası faturaya itirazı, faturayı alan şube kendi alış faturasından açar.');
      const lines = dto.lines?.length ? await this.disputedLines(tx, inv, dto) : [];
      const left = counter && !lines.length ? (await this.returns.stateOf(tx, inv)).remaining.remainingTotal : inv.grandTotal;
      const amount = lines.length ? lines.reduce((a, l) => a + l.amount, 0) : (dto.amount ?? left);
      const error = disputeAmountError(amount, left);
      if (error) throw new BadRequestException(error);
      const reason = clean(dto.reason) ?? disputeReason(dto.reasonCode ?? null)?.label;
      if (!reason || reason.length < 3) throw new BadRequestException('Gerekçe en az 3 karakter olmalı.');
      const open = await tx.ledgerInvoiceDispute.count({ where: { invoiceId, status: 'OPEN' } });
      if (open) throw conflict('DISPUTE_OPEN', 'Bu faturada açık bir itiraz var; önce onu sonuçlandırın.');
      const byName = await actorName(tx, access);
      let row: LedgerInvoiceDispute;
      try {
        row = await tx.ledgerInvoiceDispute.create({
          data: {
            accountId: access.accountId,
            businessId: inv.businessId,
            branchId: inv.branchId,
            invoiceId,
            partyId: inv.partyId,
            raisedBy: counter ? 'US' : dto.raisedBy,
            reason,
            reasonCode: dto.reasonCode ?? null,
            lines: lines as unknown as Prisma.InputJsonValue,
            amount,
            counterInvoiceId: counter?.id,
            counterBranchId: counter?.branchId,
            counterBusinessId: counter?.businessId,
            createdById: access.membershipId,
            createdByName: byName,
          },
        });
      } catch (e) {
        if (isUniqueViolation(e)) throw conflict('DISPUTE_OPEN', 'Bu faturada açık bir itiraz var; önce onu sonuçlandırın.');
        throw e;
      }
      await audit(tx, access, {
        action: 'ledger.invoice_dispute_opened',
        entityType: 'LEDGER_INVOICE',
        entityId: invoiceId,
        meta: { disputeId: row.id, kind: inv.kind, documentNo: inv.documentNo, raisedBy: row.raisedBy, amount, invoiceTotal: inv.grandTotal, reasonCode: row.reasonCode, lines: lines.length },
      });
      if (counter) await this.tell(tx, access, row, 'ISSUER', 'FINANCE_INVOICE_DISPUTED', (l) => t(l, 'Faturaya itiraz edildi: {no}', { no: inv.documentNo }), `${byName}: ${reason}`);
      return this.oneView(tx, access, row.id);
    });
  }

  /** Karşı tarafa bildirim; herkes kendi tarafının faturasına gider. */
  private async tell(tx: Tx, access: Access, d: LedgerInvoiceDispute, to: 'RAISER' | 'ISSUER', kind: string, title: (l: Lang) => string, body: string) {
    const issuer = issuerBranch(d);
    if (!issuer) return;
    const people = (await memberAccesses(tx, access.accountId, true)).filter((a) => sideOf(a, d) === to).map((a) => a.membershipId);
    await this.notifications.notifyLocalized(tx, access.accountId, {
      kind,
      title,
      body: body.slice(0, 300),
      entityType: 'INVOICE',
      entityId: to === 'ISSUER' ? d.counterInvoiceId! : d.invoiceId,
      branchId: to === 'ISSUER' ? issuer.id : d.branchId,
      recipients: to === 'RAISER' ? [...people, d.createdById] : people,
      exclude: access.membershipId,
    });
  }

  /** İtirazı kilitleyip okur; açık değilse durur. */
  private async openDispute(tx: Tx, id: string) {
    await lockRows(tx, 'ledger_invoice_disputes', [id]);
    const d = await tx.ledgerInvoiceDispute.findUnique({ where: { id } });
    if (!d) throw new NotFoundException('İtiraz bulunamadı.');
    return d;
  }

  private assertOpen(d: LedgerInvoiceDispute) {
    if (d.status !== 'OPEN') throw conflict('DISPUTE_CLOSED', 'İtiraz zaten sonuçlanmış.');
  }

  resolveDispute(access: Access, id: string, dto: ResolveDisputeDto) {
    requireAny(access, DISPUTE_RESOLVERS);
    return this.db.run(access, async (tx) => {
      const d = await this.openDispute(tx, id);
      if (!covers(access, DISPUTE_RESOLVERS, issuerBranch(d) ?? raiserBranch(d))) throw new ForbiddenException(issuerBranch(d) ? 'Bu itirazı yalnız faturayı kesen taraf sonuçlandırır.' : 'Bu itiraz yetki alanınızda değil.');
      this.assertOpen(d);
      const note = clean(dto.note);
      if (!note || note.length < 3) throw new BadRequestException('Çözüm notu en az 3 karakter olmalı.');
      const accepted = dto.outcome === 'ACCEPTED' ? await this.settle(tx, access, d, dto) : {};
      const updated = await tx.ledgerInvoiceDispute.update({
        where: { id },
        data: { status: dto.outcome, resolutionNote: note, resolvedAt: this.now(), resolvedById: access.membershipId, resolvedByName: await actorName(tx, access), ...accepted },
      });
      const view = await this.oneView(tx, access, id);
      await audit(tx, access, {
        action: 'ledger.invoice_dispute_resolved',
        entityType: 'LEDGER_INVOICE',
        entityId: d.invoiceId,
        meta: { disputeId: id, kind: view.invoice?.kind, documentNo: view.invoice?.documentNo, outcome: dto.outcome, amount: d.amount, acceptedAmount: updated.acceptedAmount, settlement: updated.settlement },
      });
      const no = view.invoice?.documentNo ?? '';
      await this.tell(tx, access, updated, 'RAISER', 'FINANCE_INVOICE_DISPUTE_DECIDED', (l) => (dto.outcome === 'ACCEPTED' ? t(l, 'Fatura itirazınız kabul edildi: {no}', { no }) : t(l, 'Fatura itirazınız reddedildi: {no}', { no })), note);
      return view;
    });
  }

  /** Kabul edilen kısım: seçilen kalemler, toplam tutar ya da itirazın tamamı. */
  private acceptedPart(d: LedgerInvoiceDispute, dto: ResolveDisputeDto): { lines: { lineId: string; amount: number; quantity: number | null }[] } | { amount: number } {
    const lines = linesOf(d);
    if (!lines.length) {
      if (dto.lines?.length) throw new BadRequestException('Bu itirazda kalem seçilmemiş; kabul edilen tutarı yazın.');
      if ((dto.amount ?? 0) > d.amount) throw new BadRequestException('Kabul edilen tutar itiraz edilen tutarı aşamaz.');
      return { amount: dto.amount ?? d.amount };
    }
    if (dto.amount !== undefined) throw new BadRequestException('Kalem seçilmiş itirazda kabul edilen tutarı kalem kalem yazın.');
    if (!dto.lines?.length) return { lines };
    return {
      lines: dto.lines.map((w) => {
        const line = lines.find((l) => l.lineId === w.lineId);
        if (!line) throw new BadRequestException('Seçilen kalem bu itirazda yok.');
        if (w.amount > line.amount) throw new BadRequestException('Kabul edilen tutar itiraz edilen tutarı aşamaz.');
        return { lineId: w.lineId, amount: w.amount, quantity: w.amount === line.amount ? line.quantity : null };
      }),
    };
  }

  /** Kabulün belgesi. Dönen alanlar itiraz satırına yazılır. */
  private async settle(tx: Tx, access: Access, d: LedgerInvoiceDispute, dto: ResolveDisputeDto): Promise<Prisma.LedgerInvoiceDisputeUpdateInput> {
    const internal = !!d.counterInvoiceId;
    const part = this.acceptedPart(d, dto);
    const acceptedAmount = 'amount' in part ? part.amount : part.lines.reduce((a, l) => a + l.amount, 0);
    const settlement = dto.settlement ?? (internal ? 'PRICE_DIFFERENCE' : null);
    if (internal && disputeReason(d.reasonCode)?.needsFile && !(await tx.financeCaseFile.count({ where: { ownerType: 'DISPUTE', ownerId: d.id } }))) {
      throw conflict('DISPUTE_EVIDENCE_MISSING', 'Bu sebep için kanıt dosyası gerekir; şube dosyayı eklemeden itiraz kabul edilemez.');
    }
    if (!settlement || settlement === 'NONE') return { settlement, acceptedAmount };
    if (internal) {
      if (settlement === 'RETURN') throw conflict('DISPUTE_RETURN_BY_TRANSFER', 'Şubeler arasında mal transferle geri gönderilir; burada fark faturası kesilir.');
      return { settlement, acceptedAmount, ...(await this.settleInternal(tx, access, d, part)) };
    }
    if (!clean(dto.documentNo)) throw new BadRequestException('Belge numarasını yazın.');
    const doc = { documentNo: dto.documentNo!, documentDate: dto.documentDate ?? dayIn(this.now(), TZ), description: `Fatura itirazı kabulü: ${d.reason}`.slice(0, 500) };
    if (settlement === 'PRICE_DIFFERENCE') return { settlement, acceptedAmount, settlementInvoiceId: (await this.returns.differenceDraft(tx, access, d.invoiceId, part, doc)).id };
    const lines = 'lines' in part ? part.lines.map((l) => ({ lineId: l.lineId, quantity: l.quantity ?? 0 })) : [];
    if (!lines.length || lines.some((l) => !l.quantity)) throw new BadRequestException('İade için itirazda kalem ve miktar seçilmiş olmalı; yalnız tutarda fark faturasını seçin.');
    requireAny(access, ['INVOICE_CREATE']);
    return { settlement, acceptedAmount, settlementInvoiceId: (await this.returns.createIn(tx, access, d.invoiceId, { ...doc, lines })).id };
  }

  /** İki tarafın fark faturası ve ücret faturasında şubenin merkez carisinden düşüm: tek işlem. */
  private async settleInternal(tx: Tx, access: Access, d: LedgerInvoiceDispute, part: ReturnType<InvoiceDisputesService['acceptedPart']>) {
    const counterId = d.counterInvoiceId!;
    await lockRows(tx, 'ledger_invoices', [d.invoiceId, counterId]);
    const own = await this.invoices.load(tx, d.invoiceId);
    const counter = await this.invoices.load(tx, counterId);
    if (own.status !== 'APPROVED' || counter.status !== 'APPROVED') throw conflict('DISPUTE_INVOICE_CANCELLED', 'Fatura iptal edilmiş; itiraz kabul edilecek bir belge kalmadı.');
    // Dönem sonu tarihli faturada fark, faturadan önceye düşmez.
    const documentDate = [dayIn(this.now(), TZ), dayOf(own.documentDate)].sort()[1];
    for (const b of new Set([own.businessId, counter.businessId])) {
      await assertPeriodOpen(tx, b, documentDate);
      await assertVatOpen(tx, b, documentDate);
    }
    const pair = await this.returns.differencePair(tx, access, { invoiceId: own.id, counterId }, part, { documentDate, description: `${own.documentNo} numaralı faturaya itirazın kabulü: ${d.reason}`.slice(0, 500) });
    if (own.franchiseFeeBillId) {
      // Ücret faturasının hareketiyle aynı tür: yevmiyeye ayrıca yazılmaz, fatura iptal olunca birlikte kalkar.
      await tx.franchiseLedgerEntry.create({
        data: { accountId: access.accountId, branchId: own.branchId, entryDate: dbDate(documentDate), kind: 'FEE_BILL', amount: -pair.total, description: `Fark faturası ${pair.documentNo}: ${d.reason}`.slice(0, 300), reference: pair.documentNo, billId: own.franchiseFeeBillId, createdById: access.userId, createdByName: await actorName(tx, access) },
      });
    }
    return { settlementInvoiceId: pair.id, counterSettlementInvoiceId: pair.counterId };
  }

  // -------------------------------------------------------------------------
  // Yazışma ve kanıt dosyası (şubeler arası itiraz)
  // -------------------------------------------------------------------------

  private async mySide(tx: Tx, access: Access, id: string) {
    const d = await this.openDispute(tx, id);
    const side = sideOf(access, d);
    if (!side) throw new ForbiddenException('Bu itiraz yetki alanınızda değil.');
    return { d, side };
  }

  addMessage(access: Access, id: string, dto: DisputeMessageDto) {
    return this.db.run(access, async (tx) => {
      const { d, side } = await this.mySide(tx, access, id);
      this.assertOpen(d);
      if (!d.counterInvoiceId) throw conflict('DISPUTE_NOT_INTERNAL', 'Tedarikçiyle yazışma e-postayla yapılır.');
      const body = clean(dto.body);
      if (!body) throw new BadRequestException('Mesaj boş olamaz.');
      const byName = await actorName(tx, access);
      await tx.ledgerDisputeMessage.create({ data: { accountId: access.accountId, disputeId: id, side, body, createdById: access.membershipId, createdByName: byName } });
      const view = await this.oneView(tx, access, id);
      await this.tell(tx, access, d, side === 'RAISER' ? 'ISSUER' : 'RAISER', 'FINANCE_INVOICE_DISPUTE_MESSAGE', (l) => t(l, 'Fatura itirazında yeni mesaj: {no}', { no: view.invoice?.documentNo ?? '' }), `${byName}: ${body}`);
      return view;
    });
  }

  addFile(access: Access, id: string, file: UploadedCaseFile | undefined) {
    let invoiceId = '';
    return this.files.add(access, 'DISPUTE', file, async (tx) => {
      const { d } = await this.mySide(tx, access, id);
      this.assertOpen(d);
      invoiceId = d.invoiceId;
      return d.id;
    }, (tx, f) => audit(tx, access, { action: 'finance.document_added', entityType: 'LEDGER_INVOICE', entityId: invoiceId, meta: { disputeId: id, documentId: f.id, mimeType: f.mimeType, sizeBytes: f.sizeBytes } }));
  }

  async file(access: Access, id: string, fileId: string) {
    const f = await this.db.run(access, async (tx) => {
      const d = await tx.ledgerInvoiceDispute.findUnique({ where: { id } });
      if (!d) throw new NotFoundException('İtiraz bulunamadı.');
      if (![raiserBranch(d), issuerBranch(d)].some((b) => b && covers(access, LEDGER_READERS, b))) throw new ForbiddenException('Bu belgeyi görme yetkiniz yok.');
      return this.files.find(tx, 'DISPUTE', id, fileId);
    });
    return this.files.read(f);
  }

  async removeFile(access: Access, id: string, fileId: string) {
    const key = await this.db.run(access, async (tx) => {
      const { d } = await this.mySide(tx, access, id);
      this.assertOpen(d);
      const gone = await this.files.drop(tx, access, await this.files.find(tx, 'DISPUTE', id, fileId));
      await audit(tx, access, { action: 'finance.document_removed', entityType: 'LEDGER_INVOICE', entityId: d.invoiceId, meta: { disputeId: id, documentId: fileId } });
      return gone;
    });
    await this.files.remove(key);
  }

  // -------------------------------------------------------------------------
  // Listeler
  // -------------------------------------------------------------------------

  private async disputeRows(tx: Tx, access: Access, where: Prisma.LedgerInvoiceDisputeWhereInput) {
    return this.views(tx, access, await tx.ledgerInvoiceDispute.findMany({ where, orderBy: [{ status: 'asc' }, { createdAt: 'desc' }], take: 1000 }));
  }

  partyDisputes(access: Access, partyId: string) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      const p = await tx.ledgerParty.findUnique({ where: { id: partyId }, select: { id: true, businessId: true } });
      if (!p) throw new NotFoundException('Cari kart bulunamadı.');
      if (!(await coversAnyBranch(tx, access, p.businessId, LEDGER_READERS))) throw new ForbiddenException('Bu kart yetki alanınızda değil.');
      const scope = await ledgerScope(tx, access, LEDGER_READERS, { businessId: p.businessId });
      const items = await this.disputeRows(tx, access, { partyId: p.id, branchId: { in: scope.branchIds } });
      return { items, open: items.filter((i) => i.status === 'OPEN').length, openAmount: items.filter((i) => i.status === 'OPEN').reduce((a, i) => a + i.amount, 0) };
    });
  }

  /** İtirazlı fatura listesi (varsayılan: açık itirazlar): açtıklarımız ve kestiğimiz faturalara gelenler. */
  disputeList(access: Access, q: DisputeListQueryDto) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      const scope = await ledgerScope(tx, access, LEDGER_READERS, { businessId: q.businessId });
      const status = q.status ?? 'OPEN';
      const items = await this.disputeRows(tx, access, { OR: [{ branchId: { in: scope.branchIds } }, { counterBranchId: { in: scope.branchIds } }], ...(status === 'ALL' ? {} : { status }) });
      return { items, totals: { count: items.length, amount: items.reduce((a, i) => a + i.amount, 0) } };
    });
  }
}
