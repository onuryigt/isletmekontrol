/** Fişteki karekodla açılan dijital fiş: basılı fişteki tutarlar, adisyonun güncel hâliyle. */
import type { PrismaService, Tx } from '../../db/prisma.service';
import { branchModuleEnabled } from '../../modules/branch-policy';
import { PosReceiptsService } from '../printing/receipts.service';
import { allocate } from '../money';
import { joinToken } from '../loyalty-join.controller';
import { claimable, claimOpen } from '../../mobile-app/receipt-claim';
import { readReceiptToken, unavailable } from './receipt-tracking';

const receipts = new PosReceiptsService();

/** Müşteri ve personel adı, notlar ve kablosuz ağ şifresi yazılmaz: karekodu gören herkes açabilir. */
export function digitalReceipt(db: PrismaService, token: unknown) {
  const { accountId, branchId, ticketId } = readReceiptToken(token, Date.now(), 'receipt');
  return db.run({ accountId }, async (tx) => {
    if (!(await branchModuleEnabled(tx, accountId, branchId, 'POS'))) throw unavailable();
    const t = await tx.posTicket.findFirst({
      where: { id: ticketId, accountId, branchId, status: { in: ['OPEN', 'PAID'] }, branch: { archivedAt: null, business: { archivedAt: null } } },
      select: { status: true, businessId: true, refundedTotal: true, total: true, channel: true, customerRef: true, customerErasedAt: true, closedAt: true, payments: { select: { kind: true, status: true } } },
    });
    if (!t) throw unavailable();
    const d = await receipts.billData(tx, { accountId, businessId: t.businessId, branchId }, ticketId, t.status === 'PAID' ? 'RECEIPT' : 'BILL');
    const { name, legalName, address, phone, taxOffice, taxNumber } = d.business;
    return {
      status: t.status,
      business: { name, legalName, address, phone, taxOffice, taxNumber },
      branchName: d.branchName, ticketNumber: d.ticketNumber, tableName: d.tableName, orderType: d.orderType,
      openedAt: d.openedAt, closedAt: d.closedAt, timezone: d.timezone, currency: d.currency,
      lines: d.lines.map((l) => ({ name: l.name, quantity: l.quantity, unit: l.unit ?? (l.weighed ? 'kg' : null), unitPrice: l.unitPrice, total: l.total, discount: l.discount ?? 0, treat: !!l.treat, detail: l.printAsSingleLine ? [] : l.detail })),
      subtotal: d.subtotal, discountTotal: d.discountTotal, treatTotal: d.treatTotal, serviceCharge: d.serviceCharge, total: d.total,
      taxes: d.taxes,
      payments: d.payments.map((p) => ({ name: p.name, amount: p.amount, tip: p.tip ?? 0 })),
      paidTotal: d.paidTotal, refundedTotal: t.refundedTotal,
      footer: d.footer ?? null,
      /** Puanı daha alınmamış fiş: müşteri uygulamasının belirteci (`/uye#<belirteç>`). Alınamıyorsa null. */
      claim: claimable(t) && (await claimOpen(tx, t.businessId, branchId, t.total)) ? { appToken: joinToken(accountId, t.businessId) } : null,
      /** Bilgi amaçlıdır; mali belge değildir. */
      fiscal: false,
    };
  });
}

/** Masadaki misafirin telefonunda gördüğü hesap: hesap fişindeki tutarlar. Ad ve not yazılmaz. */
export async function guestBill(tx: Tx, s: { accountId: string; businessId: string; branchId: string }, ticketId: string) {
  const d = await receipts.billData(tx, s, ticketId, 'BILL');
  // Satırların ödenecek tutarları hesabın toplamını tutar: servis ücreti kalemlere tutarıyla orantılı dağılır.
  const net = d.lines.map((l) => l.due ?? l.total);
  const service = d.serviceCharge > 0 ? allocate(d.serviceCharge, net) : net.map(() => 0);
  return {
    ticketNumber: d.ticketNumber, currency: d.currency,
    lines: d.lines.map((l, i) => ({ name: l.name, quantity: l.quantity, unit: l.unit ?? (l.weighed ? 'kg' : null), total: l.total, due: net[i] + service[i] })),
    discountTotal: d.discountTotal, treatTotal: d.treatTotal, serviceCharge: d.serviceCharge, total: d.total,
    paidTotal: d.paidTotal, remaining: Math.max(0, d.total - d.paidTotal),
  };
}
