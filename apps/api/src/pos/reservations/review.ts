/** Misafirin ziyaret sonrası puanı ve yorumu (docs/sozlesme/rezervasyon.md bölüm 8). */
import type { PosReservation } from '@prisma/client';

const REVIEW_DAYS = 30;

type Visit = Pick<PosReservation, 'status' | 'seatedAt' | 'reviewStars' | 'reviewComment' | 'reviewedAt'>;

/** Oturan misafir bir kez yazar; ziyaretin üstünden otuz gün geçince kapanır. */
export const canReview = (r: Visit, now = new Date()) =>
  r.status === 'SEATED' && !r.reviewedAt && !!r.seatedAt && now.getTime() - r.seatedAt.getTime() < REVIEW_DAYS * 86_400_000;
export const reviewOf = (r: Visit) => (r.reviewStars && r.reviewedAt ? { stars: r.reviewStars, comment: r.reviewComment, at: r.reviewedAt } : null);
