/** Sadakat kademeleri ve şubenin kendi programı. docs/sozlesme/sadakat-kademeleri.md, sube-sadakat-programi.md */
import { ApiError } from '../api/client';
import { financeQs } from './finance';
import { type Frequency, type LoyaltyProgram, type ProgramType, useLoyaltyQuery } from './loyalty';

export const MAX_TIERS = 10;

export interface LoyaltyTiers {
  businessId: string;
  branchId?: string | null;
  programType: ProgramType | null;
  /** Damgada ya da program yokken kademe kurulamaz. */
  supported: boolean;
  enabled: boolean;
  /** Son kaç ayın harcaması sayılır; boş: hepsi. */
  resetMonths: number | null;
  items: { name: string; threshold: number; rateBp: number; minSpend: number | null; cap: number | null; members: number | null }[];
  updatedByName: string | null;
  updatedAt: string | null;
  canEdit: boolean;
  /** Kademesi değişmek üzere olan üyeler okunabilir; eski sunucuda gelmez. */
  moves?: boolean;
}

export interface PoolCount {
  cards: number;
  balance: number;
}

type Rules = Pick<LoyaltyProgram, 'name' | 'active' | 'stampThreshold' | 'stampReward' | 'earnRateBp' | 'minSpend' | 'discountRateBp' | 'discountCap' | 'expiryDays'> & { discountFrequency: Frequency };

export interface OwnProgram extends Rules, PoolCount {
  startedAt: string;
  updatedByName: string | null;
  updatedAt: string | null;
}

export interface BranchPrograms {
  businessId: string;
  programType: ProgramType;
  programName: string;
  programActive: boolean;
  /** Ayırma ve geri döndürme işletmenin tamamında yetki ister. */
  canMove: boolean;
  items: { branchId: string; branchName: string; archived: boolean; own: OwnProgram | null }[];
}

export interface MovePreview {
  branchId: string;
  branchName: string;
  action: 'SPLIT' | 'JOIN';
  moving: PoolCount;
  staying: PoolCount | null;
  blocked: { code?: string; message: string } | null;
}

/** `amount`: kademede kalmak ya da yükselmek için gereken harcama (kuruş). `on`: alt kademeye düşeceği gün. */
export interface TierMove { id: string; name: string; code: string; tier: string; to: string; amount: number; on?: string }
export interface TierMoves { days: number; fallingTotal: number; nearTotal: number; falling: TierMove[]; near: TierMove[] }

export const useLoyaltyTiers = (businessId: string, branchId?: string) => useLoyaltyQuery<LoyaltyTiers>('loyalty-tiers', `/loyalty/tiers${financeQs({ businessId, branchId })}`);
export const useTierMoves = (businessId: string, branchId?: string) => useLoyaltyQuery<TierMoves>('loyalty-tiers', `/loyalty/tiers/moves${financeQs({ businessId, branchId })}`);
export const useBranchPrograms = (businessId: string) => useLoyaltyQuery<BranchPrograms>('loyalty-branches', `/loyalty/branch-programs${financeQs({ businessId })}`);

/** Ön izlemeden sonra değişen kart ve bakiye; onay yeni değerle istenir. */
export function changedMove(error: unknown): PoolCount | null {
  if (!(error instanceof ApiError) || error.code !== 'LOYALTY_MOVE_CHANGED') return null;
  const m = (error.details as { moving?: PoolCount } | undefined)?.moving;
  return m && Number.isInteger(m.cards) && Number.isInteger(m.balance) ? m : null;
}
