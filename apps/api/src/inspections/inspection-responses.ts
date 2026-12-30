/**
 * Şubenin denetime yanıtı ve imza: kurallar ve gösterim.
 *
 * - Tamamlanan denetimin maddesine şube not ve fotoğraf ekler. Bunlar puanı,
 *   denetçinin notunu ve fotoğraflarını değiştirmez.
 * - Sonucu şube ve denetimi yapan ayrı ayrı imzalar. Şube imzalayınca şubenin
 *   yanıtı kilitlenir.
 * - Denetim yeniden açılıp bitirilirse sonuç yenidir: eski imza ona sayılmaz,
 *   şubenin notları ve fotoğrafları kalır.
 */
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import type { InspectionSignature } from '@prisma/client';

import type { Access, BranchRef } from '../access/access';
import type { Tx } from '../db/prisma.service';
import { canAppealAt, isAuditor, isAuditorOf } from './inspection-appeals';
import { canManageBranch } from './inspection-common';

/** İmza alanı: x 0-600, y 0-200. */
export const SIGNATURE_BOX = { width: 600, height: 200 };
const MAX_STROKES = 80;
const MAX_NUMBERS = 8000;

export type SignatureRole = 'AUDITOR' | 'BRANCH';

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

const refOf = (i: Audited): BranchRef => ({ id: i.branchId, businessId: i.branch.businessId });
const conflict = (code: string, message: string) => new ConflictException({ statusCode: 409, code, message });

/** Bugünkü sonucun imzaları (yeniden açılmadan öncekiler değil). */
export async function currentSignatures(tx: Tx, insp: Audited): Promise<InspectionSignature[]> {
  if (insp.status !== 'COMPLETED' || !insp.completedAt) return [];
  return tx.inspectionSignature.findMany({ where: { inspectionId: insp.id, signedAt: { gte: insp.completedAt } }, orderBy: { signedAt: 'asc' } });
}

function requireCompleted(insp: Audited) {
  if (insp.status !== 'COMPLETED' || insp.archivedAt) throw conflict('RESPONSE_NOT_COMPLETED', 'Yalnız tamamlanan ve arşivlenmemiş denetime yanıt verilir.');
}

/** Şube adına not ya da fotoğraf ekleyebilir, kaldırabilir mi? Denetim satırı kilitli olmalı. */
export async function requireResponder(tx: Tx, access: Access, insp: Audited) {
  if (!canAppealAt(access, refOf(insp))) throw new ForbiddenException('Bu denetime şube adına yanıt verme yetkiniz yok.');
  requireCompleted(insp);
  if (await isAuditorOf(tx, access, insp)) throw new ForbiddenException({ statusCode: 403, code: 'RESPONSE_OWN_AUDIT', message: 'Kendi yaptığınız denetime şube adına yanıt veremezsiniz.' });
  if ((await currentSignatures(tx, insp)).some((s) => s.role === 'BRANCH')) throw conflict('RESPONSE_SIGNED', 'Şube bu sonucu imzaladı; notlar ve fotoğraflar artık değişmez.');
}

/** Başkasının yazdığını yalnız şubeyi yöneten değiştirir. */
export function requireOwnResponse(access: Access, insp: Audited, authorId: string) {
  if (authorId !== access.userId && !canManageBranch(access, refOf(insp))) throw new ForbiddenException('Bunu yalnız ekleyen kişi ya da şubeyi yöneten değiştirebilir.');
}

/** Kişi bu sonucu hangi sıfatla imzalar? */
export async function requireSigner(tx: Tx, access: Access, insp: Audited): Promise<SignatureRole> {
  const role: SignatureRole = (await isAuditorOf(tx, access, insp)) ? 'AUDITOR' : 'BRANCH';
  if (role === 'BRANCH' && !canAppealAt(access, refOf(insp))) throw new ForbiddenException('Bu denetimi imzalama yetkiniz yok.');
  requireCompleted(insp);
  if ((await currentSignatures(tx, insp)).some((s) => s.role === role)) throw conflict('SIGNATURE_EXISTS', 'Bu sonuç zaten imzalandı.');
  return role;
}

/** Çizgileri denetler: tam sayılar, alan içinde, sınırlı uzunlukta. */
export function checkStrokes(strokes: unknown[]): number[][] {
  const { width, height } = SIGNATURE_BOX;
  let total = 0;
  const ok =
    strokes.length <= MAX_STROKES &&
    strokes.every((s) => {
      if (!Array.isArray(s) || s.length < 2 || s.length % 2) return false;
      total += s.length;
      return total <= MAX_NUMBERS && s.every((n, i) => Number.isInteger(n) && n >= 0 && n <= (i % 2 ? height : width));
    });
  if (!ok) throw new BadRequestException({ statusCode: 400, code: 'SIGNATURE_INVALID', message: 'İmza okunamadı. Temizleyip yeniden çizin.' });
  return strokes as number[][];
}

/** Denetim ayrıntısına eklenen yanıtlar, imzalar ve kişinin yapabilecekleri. */
export async function responseState(tx: Tx, access: Access, insp: Audited, answererIds: (string | null)[]) {
  const [rows, signatures] = [await tx.inspectionResponse.findMany({ where: { inspectionId: insp.id } }), await currentSignatures(tx, insp)];
  const live = insp.status === 'COMPLETED' && !insp.archivedAt;
  const auditor = isAuditor(access, insp, answererIds);
  const branch = canAppealAt(access, refOf(insp));
  const signed = (role: SignatureRole) => signatures.some((s) => s.role === role);
  const canRespond = live && !auditor && branch && !signed('BRANCH');
  const mayEdit = (authorId: string) => canRespond && (authorId === access.userId || canManageBranch(access, refOf(insp)));
  const byAnswer = new Map(rows.map((r) => [r.answerId, { note: r.note, byName: r.createdByName, updatedAt: r.updatedAt, canEdit: mayEdit(r.createdById) }]));
  return {
    byAnswer,
    mayEdit,
    view: {
      canRespond,
      canSignAs: !live ? null : auditor ? (signed('AUDITOR') ? null : 'AUDITOR') : branch && !signed('BRANCH') ? 'BRANCH' : null,
      signatures: signatures.map((s) => ({ id: s.id, role: s.role, name: s.signedByName, strokes: s.strokes as unknown as number[][], signedAt: s.signedAt, scorePct: s.scorePct, passed: s.passed })),
    },
  };
}
