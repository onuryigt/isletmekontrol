/**
 * Şube sınırı: hesapta aynı anda en fazla kaç etkin (arşivlenmemiş) şube
 * olabileceği. Denemede `trialBranchLimit`, ücretli abonelikte satın alınan
 * şube sayısı. Elle etkinleştirilmiş (aboneliği olmayan) hesaplarda sınır
 * yoktur.
 */
import { HttpException, HttpStatus } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import type { PricingConfig } from './pricing';
import { tmsg } from '../i18n/msg';

export const BILLING_PRICING = Symbol('BILLING_PRICING');

export async function countActiveBranches(tx: Tx): Promise<number> {
  return tx.branch.count({ where: { archivedAt: null } });
}

export async function branchLimitOf(tx: Tx, accountId: string, pricing: PricingConfig): Promise<number | null> {
  const account = await tx.account.findUnique({
    where: { id: accountId },
    select: { status: true, subscription: { select: { branchLimit: true } } },
  });
  if (!account) return 0;
  if (account.subscription) return account.subscription.branchLimit;
  if (account.status === 'TRIAL') return pricing.trialBranchLimit;
  return null;
}

/**
 * Bir şube daha açılabilir mi? Aynı anda iki şube açma isteği sınırı
 * aşmasın diye hesap satırı işlem sonuna kadar kilitlenir. Kilit NO KEY: hesaba
 * bağlı satır yazan satış ve yerleşim kaydı beklemez, karşılıklı kilitlenme olmaz.
 */
export async function assertBranchCapacity(tx: Tx, accountId: string, pricing: PricingConfig, adding = 1) {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM accounts WHERE id = ${accountId}::uuid FOR NO KEY UPDATE`);
  const limit = await branchLimitOf(tx, accountId, pricing);
  if (limit === null) return;
  const active = await countActiveBranches(tx);
  if (active + adding > limit) {
    throw new HttpException(
      {
        statusCode: HttpStatus.PAYMENT_REQUIRED,
        code: 'BRANCH_LIMIT',
        message: tmsg('Aboneliğiniz en fazla {limit} etkin şubeye izin veriyor. Yeni şube için hesap sahibi abonelikten şube sayısını artırabilir ya da bir şubeyi arşivleyebilirsiniz.', { limit }),
        limit,
        active,
      },
      HttpStatus.PAYMENT_REQUIRED,
    );
  }
}
