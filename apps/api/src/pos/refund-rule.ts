/**
 * Büyük iadede ve alınmış ödemeyi silmede ikinci onay: ayarların okunması,
 * aynı satıştan bugün çıkan para ve kuralı kimin gevşetebileceği. Kararın
 * kendisi `ops-policy.decide`dadır.
 */
import { ForbiddenException } from '@nestjs/common';

import type { Access } from '../access/access';
import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { loosens, resolveRule, type RuleRow } from './approvals';
import { NOT_COLLECTED } from './refund-quote';
import type { RemotePolicyDto } from './remote-policy';

type Override = Omit<RuleRow, 'branchId'>;

/** İade sınırı nerede ikinci onay ister (ikisi de varsayılan açık): müdürün iadesi, alınmış ödemenin silinmesi. */
export async function secondApprovals(tx: Tx, businessId: string) {
  const p = await tx.posOpsPolicy.findUnique({ where: { businessId }, select: { refundSecondApproval: true, paymentVoidApproval: true } });
  return { refundSecondApproval: p?.refundSecondApproval ?? true, paymentVoidApproval: p?.paymentVoidApproval ?? true };
}

/** Uygulama ödemesinin iadesi bu süre boyunca tek işlemdedir; yarıda kalırsa kilit kendiliğinden düşer. */
export const REFUND_LOCK_MS = 2 * 60_000;

/** Yeni alınan ödemenin yanlış girildiği bu süre içinde düzeltilirse iade sayılmaz. */
export const PAYMENT_FIX_MS = 15 * 60_000;

/**
 * Ödemeyi silmek alınmış parayı geri vermek midir. Kapanmış bir satışla alınan
 * ödemede her zaman; hiç kapanmamış adisyonda ödeme düzeltme süresini geçtiyse.
 * Tahsil edilmemiş kayıtlar (Ödenmez, personel puanı) para değildir.
 */
export function paidOut(p: { kind: string; createdAt: Date }, t: { reopenedAt: Date | null }, now: Date): boolean {
  if (NOT_COLLECTED.includes(p.kind)) return false;
  return (!!t.reopenedAt && p.createdAt <= t.reopenedAt) || now.getTime() - p.createdAt.getTime() >= PAYMENT_FIX_MS;
}

/**
 * Satışta `since`ten beri silinen alınmış ödemeler, bahşişleriyle. Silme anında olay kaydına
 * `paidOut` yazılır; uygulama ödemesinin iadesi için silinenler `refundedSince`
 * içindedir, burada yoktur. Cihazın reddettiği silme sayılmaz.
 */
export async function voidedSince(tx: Tx, ticketId: string, since: Date): Promise<number> {
  const events = await tx.posTicketEvent.findMany({ where: { ticketId, type: 'PAYMENT_VOID', createdAt: { gte: since }, payload: { path: ['paidOut'], equals: true } }, select: { payload: true } });
  if (!events.length) return 0;
  const ids = events.map((e) => (e.payload as { paymentId: string }).paymentId);
  const sum = await tx.posTicketPayment.aggregate({ where: { ticketId, id: { in: ids }, status: { in: ['VOIDED', 'PENDING_DEVICE_VOID'] } }, _sum: { amount: true, tip: true } });
  return (sum._sum.amount ?? 0) + (sum._sum.tip ?? 0);
}

/**
 * Satışta `since`ten beri iade edilen tutar: adisyon iadeleri (cihaz yanıtı
 * beklenen dahil), açık adisyonda iade edilen ödemeler ve uygulama ödemesinin
 * iadeleri. Uygulama iadesi için adisyondan çıkarılan ödeme (`appRefund`) yalnız
 * uygulama iadesinde sayılır. Belgesi olmayan puan iadesi olay kaydından okunur.
 * Süren uygulama iadesi (`own` dışında) kalanıyla sayılır: aynı anda başlayan
 * iadeler sınırı birlikte aşmasın.
 */
export async function refundedSince(tx: Tx, ticketId: string, since: Date, own?: string): Promise<number> {
  const createdAt = { gte: since };
  const [refunds, returns, parts, closed, busy] = await Promise.all([
    tx.posRefund.findMany({ where: { ticketId, createdAt }, select: { id: true, kind: true, amount: true, saleId: true, payments: true } }),
    tx.posTicketEvent.findMany({ where: { ticketId, type: 'PAYMENT_RETURN' }, select: { createdAt: true, payload: true } }),
    // Kapalı adisyonun kalem iadesi adisyon belgesinde sayılır.
    tx.mobilePaymentRefund.aggregate({ where: { payment: { ticketId }, createdAt, ticketAction: { not: 'TICKET_REFUND' } }, _sum: { amount: true } }),
    tx.mobilePayment.findMany({ where: { ticketId, status: { in: ['REFUNDED', 'CANCELLED'] }, closedAt: createdAt }, select: { amount: true, refunds: { select: { amount: true } } } }),
    tx.mobilePayment.findMany({ where: { ticketId, status: 'PAID', refundLockAt: { gt: new Date(Date.now() - REFUND_LOCK_MS) }, ...(own ? { id: { not: own } } : {}) }, select: { amount: true, refundedAmount: true } }),
  ]);
  const returned = returns.map((e) => ({ at: e.createdAt, ...(e.payload as { refundId?: string; kind: string; amount: number; appRefund?: boolean }) }));
  const viaApp = new Set(returned.filter((e) => e.appRefund).map((e) => e.refundId));
  const points = returned.filter((e) => !e.refundId && !e.appRefund && e.at >= since && !NOT_COLLECTED.includes(e.kind));
  const live = refunds.filter((r) => {
    const status = (r.payments as { status?: string }[]).map((p) => p.status);
    return !viaApp.has(r.id) && (r.saleId || status.includes('PENDING') || (r.kind === 'OPEN_RETURN' && status.every((s) => s === 'SUCCESS')));
  });
  return live.reduce((a, r) => a + r.amount, 0) + points.reduce((a, e) => a + e.amount, 0) + (parts._sum.amount ?? 0) + closed.reduce((a, p) => a + p.amount - p.refunds.reduce((x, r) => x + r.amount, 0), 0) + busy.reduce((a, p) => a + p.amount - p.refundedAmount, 0);
}

export const refundRuleOwnerOnly = (message = tmsg('İade onayını yalnız hesap sahibi gevşetebilir ya da kapatabilir.')) => new ForbiddenException({ statusCode: 403, code: 'POS_REFUND_RULE_OWNER', message });

/**
 * İkinci onaylardan biri açıkken kuralın bağladığı kişi onu kendisi gevşetemez: iade
 * kuralını kapatmak, eşiğini yükseltmek ya da daha gevşek şube kuralı yazmak
 * hesap sahibine kalır. Sıkılaştırma ve öteki işlemlerin kuralları serbesttir.
 */
export async function assertRefundRuleKept(tx: Tx, access: Access, businessId: string, change: { rules?: (rows: RuleRow[]) => RuleRow[]; branch?: { id: string }; overrides?: Override[] }) {
  if (access.isOwner) return;
  const second = await secondApprovals(tx, businessId);
  if (!second.refundSecondApproval && !second.paymentVoidApproval) return;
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
 * İade ya da ödeme silme onayı veren kişinin PIN'ini yalnız kendisi ya da hesap sahibi belirler.
 * Yoksa müdür başka onaycıya PIN yazıp kendi iadesini onun adına onaylar.
 * İkinci onay ya da kişinin şubelerindeki iade kuralı kapalıysa bugünkü gibidir.
 */
export async function assertApproverPinKept(tx: Tx, access: Access, target: Access, branches: { id: string; businessId: string }[]) {
  if (access.isOwner || access.membershipId === target.membershipId) return;
  const approves = (b: { id: string; businessId: string }, permission: string) => target.coversBranch('POS_APPROVE', b) && target.coversBranch(permission, b);
  const at = branches.filter((b) => approves(b, 'POS_REFUND') || approves(b, 'POS_PAYMENT_VOID'));
  if (!at.length) return;
  const businesses = [...new Set(at.map((b) => b.businessId))];
  const [policies, rows, remote] = await Promise.all([
    tx.posOpsPolicy.findMany({ where: { businessId: { in: businesses } }, select: { businessId: true, refundSecondApproval: true, paymentVoidApproval: true } }),
    tx.posApprovalRule.findMany({ where: { businessId: { in: businesses }, action: 'REFUND' }, select: { businessId: true, action: true, branchId: true, enabled: true, threshold: true } }),
    tx.posRemotePolicy.findMany({ where: { branchId: { in: at.map((b) => b.id) } }, select: { branchId: true, settings: true } }),
  ]);
  const own = new Map(remote.map((p) => [p.branchId, (p.settings as unknown as RemotePolicyDto).rules]));
  const second = (b: { id: string; businessId: string }) => {
    const p = policies.find((x) => x.businessId === b.businessId);
    return ((p?.refundSecondApproval ?? true) && approves(b, 'POS_REFUND')) || ((p?.paymentVoidApproval ?? true) && approves(b, 'POS_PAYMENT_VOID'));
  };
  const bound = at.some((b) => second(b) && resolveRule(rows.filter((r) => r.businessId === b.businessId), 'REFUND', b.id, own.get(b.id))?.enabled);
  if (bound) throw new ForbiddenException({ statusCode: 403, code: 'POS_APPROVER_PIN_OWNER', message: tmsg("Bu kişi iade ya da ödeme silme onayı veriyor. PIN'ini yalnız kendisi ya da hesap sahibi belirleyebilir.") });
}
