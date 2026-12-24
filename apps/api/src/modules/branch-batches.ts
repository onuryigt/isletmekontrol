import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsObject, IsUUID, Max, Min, ValidateNested } from 'class-validator';
import type { Access } from '../access/access';
import type { Tx } from '../db/prisma.service';
import { t } from '../i18n/dictionary';
import { requestLanguage } from '../i18n/language';
import { unfinishedDays } from '../pos/drawer/days';
import { branchPolicy, expandBlocked } from './branch-policy';
import { loadModuleState } from './module-state';
import { mandatoryModules } from './franchise-rules';
import { MODULE_KEYS, type ModuleKey } from './modules';

class BatchChange {
  @IsIn(MODULE_KEYS) key!: ModuleKey;
  @IsBoolean() blocked!: boolean;
}

export class PreviewBranchBatch extends BatchChange {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(25) @IsUUID('all', { each: true })
  branchIds!: string[];
}

class Target {
  @IsUUID() branchId!: string;
  @IsInt() @Min(0) @Max(2147483646) revision!: number;
}

export class ApplyBranchBatch extends BatchChange {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(25) @IsObject({ each: true })
  @ValidateNested({ each: true }) @Type(() => Target)
  targets!: Target[];
}

type Policy = { branchId: string; revision: number; blocked: ModuleKey[] };
type Item = {
  branchId: string; name: string; businessName: string; revision: number; blocked: boolean;
  enabled: boolean; nextEnabled: boolean; affected: ModuleKey[]; issue: string | null;
};

async function openOperations(tx: Tx, accountId: string, ids: string[]) {
  if (!ids.length) return new Set<string>();
  const where = { accountId, branchId: { in: ids } };
  const [tickets, deliveries, drawers, days] = await Promise.all([
    tx.posTicket.groupBy({ by: ['branchId'], where: { ...where, status: 'OPEN' } }),
    tx.posDelivery.groupBy({
      by: ['branchId'], where: { ...where, status: { notIn: ['DELIVERED', 'FAILED', 'CANCELLED', 'REJECTED'] } },
    }),
    tx.posDrawerSession.groupBy({ by: ['branchId'], where: { ...where, closedAt: null } }),
    unfinishedDays(tx, accountId, ids),
  ]);
  return new Set([...tickets, ...deliveries, ...drawers, ...days].map(row => row.branchId));
}

export async function branchBatch(tx: Tx, access: Access, dto: PreviewBranchBatch | ApplyBranchBatch) {
  if (!access.has('ACCOUNT_MANAGE')) throw new ForbiddenException();
  const { accountId } = access;
  const { key, blocked } = dto;
  const revisions = 'targets' in dto
    ? new Map(dto.targets.map(t => [t.branchId.toLowerCase(), t.revision])) : null;
  const ids = ('targets' in dto ? dto.targets.map(t => t.branchId) : dto.branchIds).map(id => id.toLowerCase()).sort();
  if (new Set(ids).size !== ids.length) throw new BadRequestException('Her şubeyi yalnızca bir kez seçin.');

  const branches = await tx.branch.findMany({
    where: { accountId, id: { in: ids }, archivedAt: null, business: { archivedAt: null } },
    select: { id: true, name: true, business: { select: { name: true } } }, orderBy: { id: 'asc' },
  });
  if (branches.length !== ids.length) throw new NotFoundException('Seçilen şubelerden biri bulunamadı.');
  const { active } = await loadModuleState(tx, accountId);
  const disabled = MODULE_KEYS.filter(k => !active.includes(k));
  const saved = await tx.$queryRaw<Policy[]>`
    SELECT branch_id AS "branchId", revision, blocked FROM branch_module_policies
    WHERE account_id = ${accountId}::uuid AND branch_id = ANY(${ids}::uuid[])`;

  const plans = branches.map(({ id: branchId, name, business }) => {
    const record = saved.find(r => r.branchId === branchId);
    const revision = record?.revision ?? 0;
    if (revisions && revisions.get(branchId) !== revision) {
      throw new ConflictException('Şube ayarları değişti. Önizlemeyi yenileyip tekrar deneyin.');
    }
    const previous = record?.blocked ?? [];
    const next = MODULE_KEYS.filter(k => k === key ? blocked : previous.includes(k));
    const before = expandBlocked([...disabled, ...previous]);
    const after = expandBlocked([...disabled, ...next]);
    const item: Item = {
      branchId, name, businessName: business.name, revision, blocked: previous.includes(key),
      enabled: !before.includes(key), nextEnabled: !after.includes(key),
      affected: MODULE_KEYS.filter(k => before.includes(k) !== after.includes(k)), issue: null,
    };
    const closing = expandBlocked(next).filter(k => !expandBlocked(previous).includes(k));
    return { item, next, closing, closesPos: !before.includes('POS') && after.includes('POS') };
  });
  const pending = await openOperations(tx, accountId, plans.filter(p => p.closesPos).map(p => p.item.branchId));
  const mandatory = blocked ? await mandatoryModules(tx, accountId, ids) : new Map<string, ModuleKey[]>();
  const lang = await requestLanguage();
  for (const { item, closing } of plans) {
    if (closing.some(k => mandatory.get(item.branchId)?.includes(k))) item.issue = t(lang, 'Merkez bu modülü şubede zorunlu tutuyor.');
    if (pending.has(item.branchId)) item.issue = t(lang, 'Açık adisyon, paket siparişi veya kasa oturumu var.');
  }
  if (revisions) {
    if (pending.size) throw new ConflictException('Önce seçili şubelerde açık adisyon, paket siparişi ve kasa oturumlarını tamamlayın.');
    // Deterministic lock order. The one-branch path verifies the revision and
    // open operations again, and writes the audit in this same transaction.
    for (const { item, next } of plans) {
      if (item.blocked === blocked) continue;
      const result = await branchPolicy(tx, access, item.branchId, { revision: item.revision, blocked: next });
      const current = result.modules.find(m => m.key === key)!;
      item.revision = result.revision;
      item.blocked = current.blocked;
      item.enabled = item.nextEnabled = current.enabled;
      item.affected = [];
    }
  }
  return { items: plans.map(p => p.item) };
}
