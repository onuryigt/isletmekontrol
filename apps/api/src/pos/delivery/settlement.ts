import { BadRequestException } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsObject, IsString, Length, Max, Min, ValidateNested } from 'class-validator';
import type { Tx } from '../../db/prisma.service';
import { type FinancialSnapshot, OrderReference, readOrderSnapshot } from './reconcile';
import type { BranchScope } from './settings';
import { GROUPS } from './workflow';

const limit = 2147483647;
class SettlementLine extends OrderReference {
  @IsInt() @Min(0) @Max(limit) gross!: number;
  @IsInt() @Min(0) @Max(limit) refund!: number;
  @IsInt() @Min(0) @Max(limit) commission!: number;
  @IsInt() @Min(0) @Max(limit) deductions!: number;
  @IsInt() @Min(-limit) @Max(limit) net!: number;
}

export class SettlementDto {
  @IsString() @Length(1, 80) remoteBranch!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @IsObject({ each: true })
  @ValidateNested({ each: true }) @Type(() => SettlementLine) rows!: SettlementLine[];
}

// One cumulative row per order. Compare the statement's arithmetic separately
// from the rate captured at sale time. Neither verifies a bank transfer.
export function checkSettlement(row: SettlementLine, local: FinancialSnapshot) {
  const { gross, refund, commission, deductions, net, externalId } = row;
  const { localTotal: localGross, localRefund, commissionBp: rate, status, ticketState } = local;
  const calculatedNet = gross - refund - commission - deductions;
  let estimatedCommission: number | null = null;
  const issues: string[] = [];
  // Oran eksikliğinden ayrı: sipariş kaydının kendisi çelişkili mi?
  let receiptConflict = local.conflict;
  if (local.conflict) issues.push('CONFLICT');
  if (localGross === null || !status) issues.push('MISSING');
  else {
    if (local.paymentChannel !== 'ONLINE') issues.push('NOT_ONLINE');
    if (status !== 'DELIVERED' && GROUPS[status] !== 'CANCELLED') issues.push('OPEN');
    if (localGross !== gross) issues.push('GROSS');
    if (localRefund !== refund) issues.push('REFUND');
    const broken = localRefund === null || localRefund < 0 || localRefund > localGross || (rate !== null && (rate < 0 || rate > 10000)) ||
        !GROUPS[status] || (status === 'DELIVERED' && (ticketState !== 'PAID' || !local.paid));
    if (broken) receiptConflict = true;
    if (broken || rate === null) {
      if (!local.conflict) issues.push('CONFLICT');
    } else {
      // Nonnegative kuruş, half-up once per order. Maximum product < 2^53.
      estimatedCommission = Math.floor(((localGross - localRefund) * rate + 5000) / 10000);
      if (estimatedCommission !== commission) issues.push('COMMISSION');
    }
  }
  if (local.stopped || ticketState === 'CANCELLED' || (status && GROUPS[status] === 'CANCELLED')) issues.push('CANCELLED');
  if (calculatedNet !== net) issues.push('NET');
  return { externalId, gross, refund, commission, deductions, net, localGross, localRefund, estimatedCommission, calculatedNet, issues,
    // Oran girilmemiş sipariş: tahmin yapılamaz, yüzde 0 sayılmaz.
    ...(localGross !== null && rate === null ? { rateMissing: true } : {}),
    ...(receiptConflict ? { receiptConflict: true } : {}) };
}

export async function settlement(tx: Tx, s: BranchScope, platform: string, dto: SettlementDto) {
  if (dto.rows.some(row => row.refund > row.gross)) throw new BadRequestException('İade brüt sipariş tutarını aşamaz.');
  const local = await readOrderSnapshot(tx, s, platform, dto);
  return { rows: local.map((snapshot, index) => checkSettlement(dto.rows[index], snapshot)) };
}
