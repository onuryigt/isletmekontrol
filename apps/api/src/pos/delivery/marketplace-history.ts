import { BadRequestException, ConflictException } from '@nestjs/common';
import { IsString, Length, Matches } from 'class-validator';
import { isDeepStrictEqual } from 'node:util';
import { addDays, localClock, zonedInstant } from '../../common/clock';
import type { Tx } from '../../db/prisma.service';
import { bridgeMode, marketplaces } from './bridge';
import { reconcile, type StatementDto } from './reconcile';
import { settings, type BranchScope } from './settings';

export class HistoryDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/) day!: string;
  @IsString() @Length(1, 80) remoteBranch!: string;
}

export function historyWindow(day: string, zone: string, now = new Date()) {
  const invalid = () => new BadRequestException('Şubenin saat diliminde geçerli bir gün seçin.');
  const date = new Date(day + 'T00:00:00Z');
  if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== day ||
      day < '0001-01-01' || day > localClock(now, zone).day) throw invalid();
  // Compute boundaries independently. A clock change can give a 23 or 25 hour day.
  const from = zonedInstant(day, 0, zone);
  const until = zonedInstant(addDays(day, 1), 0, zone);
  if (localClock(from, zone).day !== day || localClock(new Date(+from - 1), zone).day === day ||
      localClock(new Date(+until - 1), zone).day !== day || localClock(until, zone).day === day) throw invalid();
  return { from, until };
}

export async function prepareHistory(tx: Tx, s: BranchScope, platform: string, dto: HistoryDto) {
  if (!marketplaces.includes(platform)) throw new BadRequestException('Geçersiz yemek kanalı.');
  const range = historyWindow(dto.day, s.timezone);
  const config = (await settings(tx, s)).platforms[platform];
  if (!bridgeMode() || !config?.secret || config.driver !== 'bridge' || !config.enabled ||
      config.platform !== platform || config.remoteBranch !== dto.remoteBranch)
    throw new ConflictException('Geçmişi okumak için etkin test bağlantısını ve mağaza kodunu kontrol edin.');
  return { scope: s, config, ...range };
}

export async function compareHistory(tx: Tx, s: BranchScope, dto: HistoryDto,
  request: Awaited<ReturnType<typeof prepareHistory>>, source: StatementDto['rows']) {
  const { config, scope, from, until } = request;
  const { platform, remoteBranch } = config;
  // Take the branch import lock only after all network reads have finished.
  const current = (await settings(tx, s, true)).platforms[platform];
  if (!bridgeMode() || !isDeepStrictEqual(scope, s) || !isDeepStrictEqual(current, config))
    throw new ConflictException('Sorgu sırasında şube veya bağlantı değişti. Yeniden deneyin.');
  const ids = source.map(row => row.externalId);
  const local = await tx.$queryRaw<{ id: string }[]>`
    SELECT external_id AS id FROM pos_external_orders
    WHERE account_id=${s.accountId}::uuid AND branch_id=${s.branchId}::uuid
      AND platform=${platform} AND raw->>'remoteBranch'=${remoteBranch} AND raw->>'source'='bridge-v1'
      AND created_at >= ${from}::timestamptz AT TIME ZONE 'UTC'
      AND created_at < ${until}::timestamptz AT TIME ZONE 'UTC'
      AND NOT (external_id=ANY(${ids}::text[]))
    ORDER BY created_at, external_id LIMIT 501`;
  if (local.length > 500) throw new ConflictException('Listede bulunmayan kasa siparişi sayısı 500 sınırını aşıyor. Rapor tamamlanamadı.');
  const { rows } = source.length ? await reconcile(tx, s, platform, { remoteBranch, rows: source }) : { rows: [] };
  return { day: dto.day, timezone: s.timezone, platform, remoteBranch, count: source.length, rows, localOnly: local.map(o => o.id) };
}
