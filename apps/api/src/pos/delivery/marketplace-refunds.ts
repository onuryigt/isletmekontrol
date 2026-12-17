import { BadRequestException, ConflictException } from '@nestjs/common';
import { IsString, Length } from 'class-validator';
import { isDeepStrictEqual } from 'node:util';
import type { Tx } from '../../db/prisma.service';
import { bridgeMode, marketplaces, type BridgeRefund } from './bridge';
import { OrderReference, readOrderSnapshot } from './reconcile';
import { settings, type BranchScope } from './settings';

export class RefundQueryDto extends OrderReference {
  @IsString() @Length(1, 80) remoteBranch!: string;
}

export async function prepareRefunds(tx: Tx, scope: BranchScope, platform: string, dto: RefundQueryDto, lock = false) {
  if (!marketplaces.includes(platform)) throw new BadRequestException('Geçersiz yemek kanalı.');
  const { remoteBranch, externalId } = dto;
  const config = (await settings(tx, scope, lock)).platforms[platform];
  if (!bridgeMode() || !config?.secret || config.driver !== 'bridge' || !config.enabled ||
      config.platform !== platform || config.remoteBranch !== remoteBranch)
    throw new ConflictException('Etkin test bağlantısını ve mağaza kodunu kontrol edin.');
  const [order] = await readOrderSnapshot(tx, scope, platform, { remoteBranch, rows: [{ externalId }] });
  if (!order?.status || order.conflict || order.localTotal === null || order.localRefund === null ||
      order.localRefund < 0 || order.localRefund > order.localTotal)
    throw new ConflictException('Bu mağazada karşılaştırılabilir bir kasa siparişi bulunamadı.');
  return { scope, config, externalId, localTotal: order.localTotal, localRefund: order.localRefund };
}

// A complete snapshot replaces the previous view. Never add prior queries to this total.
export function refundTotals(localTotal: number, localRefund: number, refunds: BridgeRefund[]) {
  let succeeded = 0, pending = 0;
  for (const row of refunds) {
    if (row.state === 'SUCCEEDED') succeeded += row.amount;
    if (row.state === 'PENDING') pending += row.amount;
    if (succeeded + pending > localTotal)
      throw new ConflictException('Başarılı ve bekleyen iadeler sipariş tutarını aşıyor. Platform kayıtlarını kontrol edin.');
  }
  return { localTotal, localRefund, succeeded, pending, difference: succeeded - localRefund,
    refunds, fiscalVerified: false, bankVerified: false };
}

export async function compareRefunds(tx: Tx, scope: BranchScope, dto: RefundQueryDto,
  request: Awaited<ReturnType<typeof prepareRefunds>>, refunds: BridgeRefund[]) {
  const { platform, remoteBranch } = request.config;
  const current = await prepareRefunds(tx, scope, platform, dto, true);
  if (!isDeepStrictEqual(current, request))
    throw new ConflictException('Sorgu sırasında sipariş veya bağlantı değişti. Yeniden deneyin.');
  return { platform, remoteBranch, externalId: dto.externalId,
    ...refundTotals(current.localTotal, current.localRefund, refunds) };
}
