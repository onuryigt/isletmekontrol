/** Ara sayımın görünümü ve ayrı yetkilinin kararı (docs/pos-8.md "Ara sayım"). */
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { Prisma, PosSpotCountDecision } from '@prisma/client';

import type { Access } from '../../access/access';
import type { Tx } from '../../db/prisma.service';
import { tmsg } from '../../i18n/msg';
import type { ForeignLine } from '../foreign-cash';
import type { SpotCountDecision } from './drawer.dto';
import { COUNT_KINDS, conflict, reason, type KindCount } from './rules';
import { ensurePaymentMethods } from '../payment-methods.service';

/** Sayım satırının `detail` alanı. `counts` yalnız nakit dışı türler de sayıldıysa, `cashierId` yeni kayıtlarda bulunur. */
export type CountDetail = { expected: number; diff: number; courierOutside: number; cashierId?: string; counts?: KindCount[]; totalDiff?: number; foreign?: ForeignLine[] };

/**
 * Tür satırları. Rapor yetkisi olmayana yalnız kendi yazdığı sayılar döner (`own`): farkı gören
 * yetkilinin saydığı tutar beklenen tutara yakındır. Sayılmayan türün adı da dönmez, çünkü o
 * türde para beklendiğini söyler.
 */
export const countLines = ({ counts, totalDiff, foreign }: CountDetail, reports: boolean, own: boolean) => !(reports || own) ? {} : reports
  ? { ...(counts ? { counts, totalDiff } : {}), ...(foreign ? { foreign } : {}) }
  : { ...(counts ? { counts: counts.flatMap(({ kind, counted }) => counted === null ? [] : [{ kind, counted }]) } : {}),
    ...(foreign?.some(f => f.counted !== null) ? { foreign: foreign.flatMap(({ code, counted }) => counted === null ? [] : [{ code, counted }]) } : {}) };

/** Kararın görünümü; not tutar içerebilir, yalnız rapor yetkisi olana verilir. */
const decisionView = (d: PosSpotCountDecision, reports: boolean) => ({ decision: d.decision, byName: d.byName, at: d.createdAt, ...(reports && d.note ? { note: d.note } : {}) });

type Branch = { id: string; businessId: string };
/** Farkı görmeyen kişi onu onaylayamaz: onay yetkisi yanında rapor yetkisi de gerekir. */
const canDecide = (access: Access, branch: Branch) => access.coversBranch('POS_APPROVE', branch) && access.coversBranch('POS_REPORTS_VIEW', branch);

/** Ara sayımlar. Beklenen tutar ve fark yalnız rapor yetkisi olana verilir. `toDecide`: bu kişinin karar verebileceği sayımlar. */
export async function spotCounts(tx: Tx, access: Access, branch: Branch, sessions: { id: string; cashierId: string }[]) {
  const reports = access.coversBranch('POS_REPORTS_VIEW', branch);
  const where = { branchId: branch.id };
  const rows = sessions.length ? await tx.posCashMovement.findMany({ where: { ...where, sessionId: { in: sessions.map(s => s.id) }, kind: 'COUNT' }, orderBy: { createdAt: 'asc' } }) : [];
  const decided = new Map((rows.length ? await tx.posSpotCountDecision.findMany({ where: { ...where, countId: { in: rows.map(r => r.id) } } }) : []).map(d => [d.countId, d]));
  const cashiers = new Map(sessions.map(s => [s.id, s.cashierId]));
  const decides = canDecide(access, branch);
  return {
    counts: rows.map(r => {
      const detail = r.detail as unknown as CountDetail;
      const decision = decided.get(r.id);
      return { sessionId: r.sessionId, note: r.reason, view: { id: r.id, actor: r.actor, cash: r.amount, createdAt: r.createdAt,
        ...(reports ? { expected: detail.expected, diff: detail.diff } : {}), ...countLines(detail, reports, r.memberId === access.membershipId), ...(decision ? { approval: decisionView(decision, reports) } : {}) } };
    }),
    toDecide: decides ? rows.filter(r => !decided.has(r.id) && !involved(access.membershipId, r, cashiers.get(r.sessionId ?? ''))).map(r => r.id) : [],
  };
}

/** Sayan kişi ya da sayım anındaki kasiyer kendi sayımına karar veremez. Kasiyeri yazılmamış eski kayıtta oturumun kasiyerine bakılır. */
const involved = (memberId: string, row: { memberId: string; detail: Prisma.JsonValue }, sessionCashier?: string) =>
  memberId === row.memberId || memberId === ((row.detail as unknown as CountDetail).cashierId ?? sessionCashier);

/** Şubenin kasa kilidi altında çağrılır. Kasa ve gün kapanmış olsa da karar verilebilir; hiçbir tutarı değiştirmez. */
export async function decideSpotCount(tx: Tx, access: Access, branch: Branch, countId: string, body: SpotCountDecision, name: () => Promise<string>) {
  if (!canDecide(access, branch)) throw new ForbiddenException({ statusCode: 403, code: 'SPOT_COUNT_DECISION_NOT_ALLOWED',
    message: tmsg('Ara sayımı yalnız onay ve kasa raporu yetkisi olan kişi onaylayabilir.') });
  const { accountId, membershipId: byMemberId } = access;
  const scope = { accountId, branchId: branch.id };
  const count = await tx.posCashMovement.findFirst({ where: { ...scope, id: countId, kind: 'COUNT' } });
  if (!count) throw new NotFoundException({ statusCode: 404, code: 'SPOT_COUNT_NOT_FOUND', message: tmsg('Ara sayım bulunamadı.') });
  const earlier = await tx.posSpotCountDecision.findUnique({ where: { countId } });
  if (earlier) {
    // Yanıtı kaybolan aynı istek ilk kararı alır.
    if (earlier.byMemberId === byMemberId && earlier.decision === body.decision) return { id: countId, approval: decisionView(earlier, true), duplicate: true };
    conflict('SPOT_COUNT_DECIDED', tmsg('Bu ara sayıma daha önce karar verilmiş.'), { decision: earlier.decision, byName: earlier.byName, at: earlier.createdAt });
  }
  const session = count.sessionId && await tx.posDrawerSession.findFirst({ where: { ...scope, id: count.sessionId }, select: { cashierId: true } });
  if (involved(byMemberId, count, session ? session.cashierId : undefined)) throw new ForbiddenException({ statusCode: 403, code: 'SPOT_COUNT_SAME_PERSON',
    message: tmsg('Sayımı yapan kişi ya da kasanın kasiyeri onaylayamaz. Başka bir yetkili onaylamalı.') });
  const note = body.decision === 'REJECTED' ? reason(body.note) : body.note?.trim() || null;
  const saved = await tx.posSpotCountDecision.create({ data: { countId, ...scope, decision: body.decision, note, byMemberId, byName: await name() } });
  return { id: countId, approval: decisionView(saved, true) };
}

/** Sayılabilecek türler: nakit ve işletmenin kullandığı ödeme yöntemlerinin türleri. */
export async function countKinds(tx: Tx, accountId: string, businessId: string) {
  await ensurePaymentMethods(tx, accountId, businessId);
  const methods = await tx.posPaymentMethod.findMany({ where: { businessId, archivedAt: null }, distinct: ['kind'], select: { kind: true } });
  return COUNT_KINDS.filter(kind => kind === 'CASH' || methods.some(m => m.kind === kind));
}
