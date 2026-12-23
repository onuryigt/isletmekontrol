/**
 * Büyük iadede ikinci onay: ayarın okunması, aynı satışın bugünkü iadeleri ve
 * kuralı kimin gevşetebileceği. Kararın kendisi `ops-policy.decide`dadır.
 */
import { ForbiddenException } from '@nestjs/common';

import type { Access } from '../access/access';
import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { loosens, resolveRule, type RuleRow } from './approvals';
import type { RemotePolicyDto } from './remote-policy';

type Override = Omit<RuleRow, 'branchId'>;

/** İade kuralı onay yetkisi olan kişiye de uygulanıyor mu (varsayılan açık). */
export async function refundSecondApproval(tx: Tx, businessId: string): Promise<boolean> {
  return (await tx.posOpsPolicy.findUnique({ where: { businessId }, select: { refundSecondApproval: true } }))?.refundSecondApproval ?? true;
}

/** Satışta `since`ten beri iade edilen tutar: adisyon iadeleri (cihaz yanıtı beklenen dahil) ve uygulama ödemesinin iadeleri. */
export async function refundedSince(tx: Tx, ticketId: string, since: Date): Promise<number> {
  const createdAt = { gte: since };
  const [refunds, parts, closed] = await Promise.all([
    tx.posRefund.findMany({ where: { ticketId, createdAt }, select: { amount: true, saleId: true, payments: true } }),
    // Kapalı adisyonun kalem iadesi adisyon belgesinde sayılır.
    tx.mobilePaymentRefund.aggregate({ where: { payment: { ticketId }, createdAt, ticketAction: { not: 'TICKET_REFUND' } }, _sum: { amount: true } }),
    tx.mobilePayment.findMany({ where: { ticketId, status: { in: ['REFUNDED', 'CANCELLED'] }, closedAt: createdAt }, select: { amount: true, refunds: { select: { amount: true } } } }),
  ]);
  const live = refunds.filter((r) => r.saleId || (r.payments as { status?: string }[]).some((p) => p.status === 'PENDING'));
  return live.reduce((a, r) => a + r.amount, 0) + (parts._sum.amount ?? 0) + closed.reduce((a, p) => a + p.amount - p.refunds.reduce((x, r) => x + r.amount, 0), 0);
}

export const refundRuleOwnerOnly = () => new ForbiddenException({ statusCode: 403, code: 'POS_REFUND_RULE_OWNER', message: tmsg('İade onayını yalnız hesap sahibi gevşetebilir ya da kapatabilir.') });

/**
 * İkinci onay açıkken kuralın bağladığı kişi onu kendisi gevşetemez: iade
 * kuralını kapatmak, eşiğini yükseltmek ya da daha gevşek şube kuralı yazmak
 * hesap sahibine kalır. Sıkılaştırma ve öteki işlemlerin kuralları serbesttir.
 */
export async function assertRefundRuleKept(tx: Tx, access: Access, businessId: string, change: { rules?: (rows: RuleRow[]) => RuleRow[]; branch?: { id: string }; overrides?: Override[] }) {
  if (access.isOwner || !(await refundSecondApproval(tx, businessId))) return;
  const rows = await tx.posApprovalRule.findMany({ where: { businessId, action: 'REFUND' }, select: { action: true, branchId: true, enabled: true, threshold: true } });
  const branches = await tx.branch.findMany({ where: { businessId, archivedAt: null, ...(change.branch ? { id: change.branch.id } : {}) }, select: { id: true } });
  const remote = new Map((await tx.posRemotePolicy.findMany({ where: { branchId: { in: branches.map((b) => b.id) } } })).map((p) => [p.branchId, (p.settings as unknown as RemotePolicyDto).rules]));
  const next = change.rules?.(rows) ?? rows;
  // Şubesiz bakış işletme kuralının kendisidir (bugün her şubenin kendi kuralı olsa da).
  for (const id of [...(change.branch ? [] : ['']), ...branches.map((b) => b.id)]) {
    const own = remote.get(id);
    if (loosens(resolveRule(rows, 'REFUND', id, own), resolveRule(next, 'REFUND', id, change.overrides ?? own))) throw refundRuleOwnerOnly();
  }
}

/**
 * İade onayı veren kişinin PIN'ini yalnız kendisi ya da hesap sahibi belirler.
 * Yoksa müdür başka onaycıya PIN yazıp kendi iadesini onun adına onaylar.
 * İkinci onay ya da kişinin şubelerindeki iade kuralı kapalıysa bugünkü gibidir.
 */
export async function assertApproverPinKept(tx: Tx, access: Access, target: Access, branches: { id: string; businessId: string }[]) {
  if (access.isOwner || access.membershipId === target.membershipId) return;
  const at = branches.filter((b) => target.coversBranch('POS_APPROVE', b) && target.coversBranch('POS_REFUND', b));
  if (!at.length) return;
  const businesses = [...new Set(at.map((b) => b.businessId))];
  const [off, rows, remote] = await Promise.all([
    tx.posOpsPolicy.findMany({ where: { businessId: { in: businesses }, refundSecondApproval: false }, select: { businessId: true } }),
    tx.posApprovalRule.findMany({ where: { businessId: { in: businesses }, action: 'REFUND' }, select: { businessId: true, action: true, branchId: true, enabled: true, threshold: true } }),
    tx.posRemotePolicy.findMany({ where: { branchId: { in: at.map((b) => b.id) } }, select: { branchId: true, settings: true } }),
  ]);
  const own = new Map(remote.map((p) => [p.branchId, (p.settings as unknown as RemotePolicyDto).rules]));
  const bound = at.some((b) => !off.some((o) => o.businessId === b.businessId) && resolveRule(rows.filter((r) => r.businessId === b.businessId), 'REFUND', b.id, own.get(b.id))?.enabled);
  if (bound) throw new ForbiddenException({ statusCode: 403, code: 'POS_APPROVER_PIN_OWNER', message: tmsg("Bu kişi iade onayı veriyor. PIN'ini yalnız kendisi ya da hesap sahibi belirleyebilir.") });
}
