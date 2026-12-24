/**
 * Hesabın işletme türü (tek işletme, çok şubeli, franchise).
 *
 * Kim neyi değiştirir:
 * - Hesap sahibi SINGLE ile MULTI_BRANCH arasında geçer. MULTI_BRANCH'tan
 *   SINGLE'a dönüş yalnız tek etkin şube kaldığında olur.
 * - SINGLE hesap ikinci şubeyi açarsa (ya da arşivden geri alırsa) tür
 *   kendiliğinden MULTI_BRANCH olur; şube ekleme akışı kırılmaz.
 * - FRANCHISE'ı yalnız platform yöneticisi açar ve kapatır.
 *
 * Tür yalnız görünümü ve franchise uçlarının açıklığını belirler; modül hakkı
 * ve ödeme hesabı türe bakmaz.
 */
import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { audit, type AuditActor } from '../audit/audit';
import type { Tx } from '../db/prisma.service';

export const BUSINESS_MODELS = ['SINGLE', 'MULTI_BRANCH', 'FRANCHISE'] as const;
export type BusinessModel = (typeof BUSINESS_MODELS)[number];
/** Müşterinin kayıtta ve panelde seçebildiği türler. */
export const CUSTOMER_MODELS = ['SINGLE', 'MULTI_BRANCH'] as const;

export const MODEL_LABEL: Record<BusinessModel, string> = {
  SINGLE: 'Tek işletme',
  MULTI_BRANCH: 'Çok şubeli',
  FRANCHISE: 'Franchise',
};

export async function businessModelOf(tx: Tx, accountId: string): Promise<BusinessModel> {
  const account = await tx.account.findUnique({ where: { id: accountId }, select: { businessModel: true } });
  if (!account) throw new NotFoundException('Hesap bulunamadı.');
  return account.businessModel;
}

/** Franchise uçları yalnız franchise hesapta açıktır. */
export async function requireFranchise(tx: Tx, accountId: string) {
  if ((await businessModelOf(tx, accountId)) !== 'FRANCHISE') {
    throw new ForbiddenException('Franchise yönetimi bu hesapta açık değil.');
  }
}

/** Şubeye özel modül ayarları tek işletmeli hesapta kapalıdır. */
export async function requireBranches(tx: Tx, accountId: string) {
  if ((await businessModelOf(tx, accountId)) === 'SINGLE') {
    throw new ForbiddenException('Şube ayarları tek işletmeli hesapta kullanılmaz. Önce "Birden fazla şubem var" seçeneğine geçin.');
  }
}

export function activeBranchCount(tx: Tx, accountId: string) {
  return tx.branch.count({ where: { accountId, archivedAt: null } });
}

/** NO KEY: tür değişikliklerini sıraya koyar, hesaba bağlı satır yazan satışı bekletmez. */
function lockAccount(tx: Tx, accountId: string) {
  return tx.$queryRaw(Prisma.sql`SELECT id FROM accounts WHERE id = ${accountId}::uuid FOR NO KEY UPDATE`);
}

export interface ModelChange {
  from: BusinessModel;
  to: BusinessModel;
  changed: boolean;
}

/**
 * Türü değiştirir; hesap satırını kilitler. `expected` verilirse mevcut tür
 * o değilse 409 döner (eşzamanlı değişiklik). Kayıt çağıranın sorumluluğunda.
 */
export async function setBusinessModel(
  tx: Tx,
  accountId: string,
  to: BusinessModel,
  opts: { expected?: BusinessModel; by: 'customer' | 'platform' },
): Promise<ModelChange> {
  await lockAccount(tx, accountId);
  const from = await businessModelOf(tx, accountId);
  if (opts.expected && opts.expected !== from) {
    throw new ConflictException('İşletme türü bu arada değişti. Sayfayı yenileyip tekrar deneyin.');
  }
  if (from === to) return { from, to, changed: false };
  if (opts.by === 'customer' && (from === 'FRANCHISE' || to === 'FRANCHISE')) {
    throw new ForbiddenException('Franchise türünü yalnız destek ekibi değiştirebilir.');
  }
  if (to === 'SINGLE' && (await activeBranchCount(tx, accountId)) > 1) {
    throw new ConflictException('Birden fazla etkin şube varken tek işletmeye dönülemez. Önce fazla şubeleri arşivleyin.');
  }
  await tx.account.update({ where: { id: accountId }, data: { businessModel: to } });
  return { from, to, changed: true };
}

/**
 * Şube açıldıktan ya da arşivden döndükten sonra çağrılır: SINGLE hesapta
 * ikinci etkin şube varsa türü MULTI_BRANCH yapar ve işlem kaydına yazar.
 */
export async function afterBranchAdded(tx: Tx, actor: AuditActor) {
  const accountId = actor.accountId;
  if ((await businessModelOf(tx, accountId)) !== 'SINGLE') return;
  if ((await activeBranchCount(tx, accountId)) <= 1) return;
  const change = await setBusinessModel(tx, accountId, 'MULTI_BRANCH', { by: 'customer' });
  if (change.changed) {
    await audit(tx, actor, {
      action: 'account.business_model_changed', entityType: 'Account', entityId: accountId,
      meta: { from: change.from, to: change.to, reason: 'second_branch' },
    });
  }
}
