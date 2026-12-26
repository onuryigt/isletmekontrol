/**
 * Denetim itirazı: kurallar ve gösterim.
 *
 * - Tamamlanan denetime, sonucu gören ya da şubeyi yöneten kişi itiraz eder;
 *   denetimi yapan kendi sonucuna itiraz edemez.
 * - Kararı, denetimi yeniden açabilen düzeydeki (işletme ya da hesap) bir
 *   yönetici verir. Denetimi yapan, tamamlayan ya da bir sorusunu yanıtlayan
 *   kişi ile itiraz eden karar veremez.
 * - Bir sonuca bir kez karar verilir. Denetim yeniden açılıp bitirilirse sonuç
 *   yenidir; ona yeniden itiraz edilebilir.
 */
import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { InspectionAnswer, InspectionAppeal } from '@prisma/client';

import { Access, BranchRef } from '../access/access';
import type { Tx } from '../db/prisma.service';
import { canManageBranch, canOversee, VIEW } from './inspection-common';

export interface AppealItem {
  answerId: string;
  note: string | null;
}

export type AppealValue = { na: boolean; yes?: boolean | null; scale?: number | null; number?: number | null; textValue?: string | null };

export interface AppealChange {
  answerId: string;
  text: string;
  before: AppealValue;
  after: AppealValue;
}

interface Audited {
  id: string;
  status: string;
  archivedAt: Date | null;
  completedAt: Date | null;
  completedById: string | null;
  auditorId: string | null;
  branchId: string;
  branch: { businessId: string };
}

type Person = Pick<Access, 'membershipId' | 'userId'>;

/** İtiraz denetimin bugünkü sonucuna mı (yeniden açılmadan önceki sonuca değil)? */
export const ofThisResult = (a: { createdAt: Date }, insp: { completedAt: Date | null }) => !!insp.completedAt && a.createdAt >= insp.completedAt;

export const ownAudit = (message: string) => new ForbiddenException({ statusCode: 403, code: 'APPEAL_OWN_AUDIT', message });

/** Denetimi yapanlar: atanan denetçi, tamamlayan ve yanıt yazanlar. */
export function isAuditor(p: Person, insp: Pick<Audited, 'auditorId' | 'completedById'>, answererIds: Iterable<string | null>): boolean {
  return insp.auditorId === p.membershipId || insp.completedById === p.userId || [...answererIds].includes(p.userId);
}

export async function answererIds(tx: Tx, inspectionId: string): Promise<string[]> {
  const rows = await tx.inspectionAnswer.findMany({ where: { inspectionId, answeredById: { not: null } }, select: { answeredById: true }, distinct: ['answeredById'] });
  return rows.map((r) => r.answeredById!);
}

export async function isAuditorOf(tx: Tx, access: Access, insp: Pick<Audited, 'id' | 'auditorId' | 'completedById'>): Promise<boolean> {
  return isAuditor(access, insp, await answererIds(tx, insp.id));
}

/** Şube adına itiraz edebilecek kişi. */
export const canAppealAt = (access: Access, b: BranchRef) => canManageBranch(access, b) || access.coversBranch(VIEW, b);

/** Karar bekleyen itiraz varken sonuç değişmez, denetim arşivlenmez. Döner: denetimin itirazları. */
export async function requireNoPending(tx: Tx, inspectionId: string) {
  const appeals = await tx.inspectionAppeal.findMany({ where: { inspectionId }, select: { status: true, createdAt: true } });
  if (appeals.some((a) => a.status === 'PENDING')) throw new ConflictException({ statusCode: 409, code: 'APPEAL_PENDING', message: 'Denetimin karar bekleyen itirazı var. Önce itiraz karara bağlanmalı.' });
  return appeals;
}

/** Yanıtın itiraz kaydında saklanan değeri (yalnız sorunun türündeki alan). */
export function appealValue(a: Pick<InspectionAnswer, 'answerType' | 'na' | 'yes' | 'scale' | 'number' | 'textValue'>): AppealValue {
  if (a.answerType === 'YES_NO') return { na: a.na, yes: a.yes };
  if (a.answerType === 'SCALE') return { na: a.na, scale: a.scale };
  if (a.answerType === 'NUMBER') return { na: a.na, number: a.number };
  return { na: a.na, textValue: a.textValue };
}

function appealView(a: InspectionAppeal, textOf: Map<string, string>, access: Access) {
  return {
    id: a.id,
    status: a.status,
    reason: a.reason,
    items: (a.items as unknown as AppealItem[]).map((i) => ({ ...i, text: textOf.get(i.answerId) ?? null })),
    createdByName: a.createdByName,
    createdAt: a.createdAt,
    mine: a.createdById === access.userId,
    decidedByName: a.decidedByName,
    decisionNote: a.decisionNote,
    decidedAt: a.decidedAt,
    scoreBefore: a.scoreBefore,
    scoreAfter: a.scoreAfter,
    passedBefore: a.passedBefore,
    passedAfter: a.passedAfter,
    changes: a.changes as unknown as AppealChange[],
  };
}

/** Denetim ayrıntısındaki itirazlar (yeniden eskiye) ve kişinin yapabilecekleri. */
export async function appealState(tx: Tx, access: Access, insp: Audited, answers: { id: string; text: string; answeredById: string | null }[]) {
  const rows = await tx.inspectionAppeal.findMany({ where: { inspectionId: insp.id }, orderBy: { createdAt: 'desc' } });
  const ref = { id: insp.branchId, businessId: insp.branch.businessId };
  const auditor = isAuditor(access, insp, answers.map((a) => a.answeredById));
  const pending = rows.find((r) => r.status === 'PENDING');
  const settled = rows.some((r) => r.status !== 'WITHDRAWN' && ofThisResult(r, insp));
  const textOf = new Map(answers.map((a) => [a.id, a.text]));
  return {
    appeals: rows.map((r) => appealView(r, textOf, access)),
    canAppeal: insp.status === 'COMPLETED' && !insp.archivedAt && !pending && !settled && !auditor && canAppealAt(access, ref),
    canDecideAppeal: !!pending && !auditor && pending.createdById !== access.userId && canOversee(access, ref),
  };
}
