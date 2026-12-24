import { BadRequestException, ConflictException } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsInt, IsObject, IsString, Length, Matches, Max, Min, ValidateNested } from 'class-validator';
import type { Tx } from '../../db/prisma.service';
import { bridgeMode, marketplaces, orderReferencePattern } from './bridge';
import { ORDER_RATE } from './commission';
import { deliveryDemoEnabled } from './drivers';
import { type BranchScope, settings } from './settings';
import { GROUPS } from './workflow';

export class OrderReference {
  @IsString() @Length(1, 100) @Matches(orderReferencePattern) externalId!: string;
}
class StatementLine extends OrderReference {
  @IsInt() @Min(0) @Max(2147483647) total!: number;
  @IsBoolean() cancelled!: boolean;
}
export class StatementDto {
  @IsString() @Length(1, 80) remoteBranch!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @IsObject({ each: true })
  @ValidateNested({ each: true }) @Type(() => StatementLine) rows!: StatementLine[];
}
type Local = {
  externalId: string;
  localTotal: number | null;
  status: string | null;
  paid: boolean;
  stopped: boolean;
  waiting: boolean;
  conflict: boolean;
};

// No repair actions. In particular, an upstream cancellation is not proof of a refund.
export function compareStatement(line: StatementLine, local: Local) {
  const issues: string[] = [];
  const { localTotal, status, stopped } = local;
  const closed = status && GROUPS[status] === 'CANCELLED';
  if (local.conflict || (status && (!GROUPS[status] || localTotal === null))) issues.push('CONFLICT');
  if (localTotal !== null && line.total !== localTotal) issues.push('TOTAL');
  if (!status) {
    if (stopped) issues.push(line.cancelled ? 'STOP_ONLY' : 'LOCAL_CANCEL');
    else if (local.waiting) issues.push(line.cancelled ? 'MISSED_CANCEL' : 'WAITING');
    else issues.push('MISSING');
  } else {
    if (!line.cancelled && (closed || stopped)) issues.push('LOCAL_CANCEL');
    if (!closed && status !== 'DELIVERED' && stopped) issues.push('CANCEL_PENDING');
    if (line.cancelled && !closed && !stopped) issues.push('MISSED_CANCEL');
    if ((line.cancelled || stopped || closed) && (local.paid || status === 'DELIVERED')) issues.push('REVIEW_REFUND');
  }
  return { externalId: line.externalId, total: line.total, cancelled: line.cancelled, localTotal, issues };
}

export type FinancialSnapshot = Local & {
  localRefund: number | null;
  paymentChannel: string | null;
  commissionBp: number | null;
  ticketState: string | null;
};

export async function readOrderSnapshot(tx: Tx, s: BranchScope, platform: string,
  dto: { remoteBranch: string; rows: OrderReference[] }) {
  if (!marketplaces.includes(platform)) throw new BadRequestException('Geçersiz yemek kanalı.');
  const ids = dto.rows.map(row => row.externalId);
  if (ids.some(id => id.trim() !== id) || new Set(ids).size !== ids.length)
    throw new BadRequestException('Sipariş numaraları boşlukla başlayamaz veya bitemez ve yalnız bir kez yer almalıdır.');
  const c = (await settings(tx, s)).platforms[platform];
  const bridge = c?.driver === 'bridge';
  if (!c?.secret || c.platform !== platform || c.remoteBranch !== dto.remoteBranch ||
      !(bridge ? bridgeMode() : deliveryDemoEnabled())) {
    throw new ConflictException('Kanal veya mağaza değişmiş. Bağlantıyı ve seçtiğiniz şubeyi kontrol edin.');
  }
  // One snapshot for tickets, server observations and cancellation notices.
  // No upstream requests, customer fields, writes or unbounded history scans.
  const { accountId, branchId } = s;
  const store = dto.remoteBranch;
  return tx.$queryRaw<FinancialSnapshot[]>`
    SELECT i.id AS "externalId",t.total AS "localTotal",d.status,
      t.refunded_total AS "localRefund",d.payment_channel AS "paymentChannel",
      ${ORDER_RATE} AS "commissionBp",t.status::text AS "ticketState",
      coalesce(d.collected OR t.paid_total>0,false) AS paid,
      (x.external_id IS NOT NULL OR coalesce(o.raw @> '{"remoteCancelled":true}'::jsonb,false)) AS stopped,
      r.external_id IS NOT NULL AS waiting, coalesce(r.conflict,false) AS conflict
    FROM unnest(${ids}::text[]) WITH ORDINALITY AS i(id,seq)
    LEFT JOIN pos_external_orders o ON o.account_id=${accountId}::uuid AND o.branch_id=${branchId}::uuid
      AND o.platform=${platform} AND o.external_id=i.id AND o.raw->>'remoteBranch'=${store}
      AND coalesce(o.raw->>'source'='bridge-v1',false)=${bridge}
    LEFT JOIN pos_deliveries d ON (d.account_id,d.branch_id,d.id,d.channel)=(o.account_id,o.branch_id,o.delivery_id,o.platform)
    LEFT JOIN pos_tickets t ON (t.account_id,t.branch_id,t.id)=(d.account_id,d.branch_id,d.ticket_id)
    LEFT JOIN pos_marketplace_receipts r ON ${bridge} AND r.account_id=${accountId}::uuid
      AND r.branch_id=${branchId}::uuid AND r.platform=${platform} AND r.remote_branch=${store} AND r.external_id=i.id
    LEFT JOIN pos_marketplace_cancellations x ON ${bridge} AND x.account_id=${accountId}::uuid
      AND x.branch_id=${branchId}::uuid AND x.platform=${platform} AND x.remote_branch=${store} AND x.external_id=i.id
    ORDER BY i.seq`;
}

export async function reconcile(tx: Tx, s: BranchScope, platform: string, dto: StatementDto) {
  const rows = await readOrderSnapshot(tx, s, platform, dto);
  return { rows: rows.map((local, i) => compareStatement(dto.rows[i], local)) };
}
