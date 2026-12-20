import { Body, ConflictException, Controller, Get, Header, NotFoundException, Param, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsObject, IsUUID, Max, Min, ValidateIf, ValidateNested } from 'class-validator';

import type { Access } from '../access/access';
import { requireFranchise } from '../accounts/business-model';
import { audit } from '../audit/audit';
import { effectiveAccountState } from '../billing/account-state';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { PrismaService, type Tx } from '../db/prisma.service';
import { branchPolicy, expandBlocked } from './branch-policy';
import { decideFranchise } from './franchise-policy';
import { isModuleKey, MODULE_KEYS, MODULES, type ModuleKey } from './modules';

class Scope {
  @ValidateIf((_, value) => value !== undefined) @IsUUID() branchId?: string;
}

export class Rule {
  @IsIn(['MASTER', 'BRANCH']) payer!: 'MASTER' | 'BRANCH';
  @IsBoolean() approvalRequired!: boolean;
  @IsBoolean() allowed!: boolean;
}

export class Edit extends Scope {
  @ValidateIf((_, value) => value !== undefined) @IsInt() @Min(0) @Max(2147483647) expectedDefaultRevision?: number;
  @IsInt() @Min(0) @Max(2147483646) revision!: number;
  @ValidateIf((_, value) => value !== null) @IsObject() @ValidateNested() @Type(() => Rule)
  rule!: Rule | null;
}

const initial: Rule = { payer: 'MASTER', approvalRequired: true, allowed: true };
interface Saved {
  key: string;
  branchId: string | null;
  revision: number;
  payer: Rule['payer'] | null;
  approvalRequired: boolean | null;
  allowed: boolean | null;
}

function readRule(row?: Saved): Rule | null {
  if (!row?.payer || row.approvalRequired === null || row.allowed === null) return null;
  return { payer: row.payer, approvalRequired: row.approvalRequired, allowed: row.allowed };
}

function readRows(tx: Tx, accountId: string, branchId: string | null) {
  return tx.$queryRaw<Saved[]>`SELECT branch_id AS "branchId", module AS "key", payer,
    approval_required AS "approvalRequired", allowed, revision FROM franchise_module_rules
    WHERE account_id=${accountId}::uuid AND (branch_id IS NULL OR branch_id=${branchId}::uuid)`;
}

/** Only pass branches the caller may view. Inherited preferences never grant paid access. */
export async function franchiseRulesBatch(tx: Tx, accountId: string, branchIds: readonly string[]): Promise<Map<string, Record<ModuleKey, Rule>>> {
  const ids = [...new Set(branchIds.map(id => id.toLowerCase()))];
  if (!ids.length) return new Map();
  const rows = await tx.$queryRaw<Saved[]>`SELECT branch_id AS "branchId", module AS "key", payer,
    approval_required AS "approvalRequired", allowed, revision FROM franchise_module_rules
    WHERE account_id=${accountId}::uuid AND (branch_id IS NULL OR branch_id=ANY(${ids}::uuid[]))`;
  const byScope = new Map(rows.map(r => [(r.branchId ?? '') + '/' + r.key, readRule(r)]));
  return new Map(ids.map(id => {
    const rules = Object.fromEntries(MODULE_KEYS.map(key => [key,
      byScope.get(id + '/' + key) ?? byScope.get('/' + key) ?? { ...initial },
    ])) as Record<ModuleKey, Rule>;
    return [id, rules];
  }));
}

export async function franchiseRules(tx: Tx, accountId: string, branchId: string): Promise<Record<ModuleKey, Rule>> {
  return (await franchiseRulesBatch(tx, accountId, [branchId])).get(branchId.toLowerCase())!;
}

export async function franchiseRule(tx: Tx, accountId: string, branchId: string, key: ModuleKey): Promise<Rule> {
  return (await franchiseRules(tx, accountId, branchId))[key];
}

async function overview(tx: Tx, access: Access, branchId: string | null) {
  const { accountId, isOwner } = access;
  // branchPolicy checks account ownership of the active branch and resolves module dependencies.
  const branch = branchId ? await branchPolicy(tx, access, branchId) : null;
  const account = await tx.account.findUniqueOrThrow({ where: { id: accountId }, select: {
    status: true, trialEndsAt: true, accessEndsAt: true, deletionScheduledFor: true,
  } });
  const now = new Date();
  const subscription = await tx.subscription.findUnique({
    where: { accountId }, select: { status: true, currentPeriodEnd: true, modules: true },
  });
  const paid = subscription?.status === 'ACTIVE' && subscription.currentPeriodEnd > now &&
    effectiveAccountState(account, now).status === 'ACTIVE';
  const off = branch ? branch.modules.filter(m => !m.enabled).map(m => m.key)
    : expandBlocked(MODULE_KEYS.filter(k => !access.moduleEnabled(k)));
  const rows = await readRows(tx, accountId, branchId);
  const items = MODULES.map(({ key, label }) => {
    const base = rows.find(row => row.branchId === null && row.key === key);
    const local = branchId ? rows.find(row => row.branchId === branchId && row.key === key) : undefined;
    const saved = readRule(base);
    const fallback = saved ?? initial;
    const override = readRule(local);
    const entitled = paid && subscription.modules.includes(key);
    const input = { accountId, branchId: branchId ?? undefined, module: key, ...(override ?? fallback), entitled, enabled: !off.includes(key), isOwner };
    const { decision, reason, payer, entitled: authorized } = decideFranchise(input);
    return {
      key, label, default: fallback, defaultConfigured: !!saved, override,
      revision: (branchId ? local : base)?.revision ?? 0, defaultRevision: base?.revision ?? 0,
      preview: { decision, reason, payer, entitled: authorized },
    };
  });
  return { branchId, simulation: true, canCheckout: isOwner, items };
}

function stale(): never {
  throw new ConflictException('Kural değişti. Güncel ayarları açıp tekrar deneyin.');
}

/** Serialize hierarchy changes with requests and approvals for this account and module. */
export async function lockFranchise(tx: Tx, accountId: string, key: ModuleKey) {
  const scope = 'franchise:' + accountId.toLowerCase() + ':' + key;
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${scope}, 0))`;
}

/** Caller must authorize, establish tenant context and record an audit event in the same transaction. */
export async function changeRule(tx: Tx, accountId: string, key: ModuleKey,
  branchId: string | null, revision: number, rule: Rule | null, expectedDefaultRevision?: number): Promise<number> {
  if (!isModuleKey(key)) throw new NotFoundException('Modül bulunamadı.');
  await lockFranchise(tx, accountId, key);
  if (branchId !== null && !(await tx.branch.findFirst({
    where: { id: branchId, accountId, archivedAt: null, business: { archivedAt: null } }, select: { id: true },
  }))) throw new NotFoundException('Şube bulunamadı.');
  if (branchId && expectedDefaultRevision !== undefined) {
    const base = (await readRows(tx, accountId, null)).find(row => row.key === key);
    if ((base?.revision ?? 0) !== expectedDefaultRevision) stale();
  }
  const payer = rule?.payer ?? null;
  const approval = rule?.approvalRequired ?? null;
  const allowed = rule?.allowed ?? null;
  // Keep a tombstone on reset. Reverting to revision zero would allow stale creates.
  const written = revision === 0
    ? await tx.$executeRaw`INSERT INTO franchise_module_rules
        (account_id, branch_id, module, payer, approval_required, allowed, revision)
        VALUES (${accountId}::uuid,${branchId}::uuid,${key},${payer},${approval},${allowed},1)
        ON CONFLICT DO NOTHING`
    : await tx.$executeRaw`UPDATE franchise_module_rules SET payer=${payer}, approval_required=${approval},
        allowed=${allowed}, revision=revision+1, updated_at=clock_timestamp()
        WHERE account_id=${accountId}::uuid AND branch_id IS NOT DISTINCT FROM ${branchId}::uuid
          AND module=${key} AND revision=${revision}`;
  if (written !== 1) stale();
  return revision + 1;
}

// No payment, subscription, accountModule or operational branch changes are possible here.
@Controller('modules/franchise')
@RequirePermission('ACCOUNT_MANAGE')
export class FranchiseController {
  constructor(private readonly db: PrismaService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@CurrentAccess() access: Access, @Query() scope: Scope) {
    return this.db.run(access, async tx => {
      await requireFranchise(tx, access.accountId);
      return overview(tx, access, scope.branchId?.toLowerCase() ?? null);
    });
  }

  @Put(':key')
  @Header('Cache-Control', 'no-store')
  change(@CurrentAccess() access: Access, @Param('key') key: string, @Body() dto: Edit) {
    if (!isModuleKey(key)) throw new NotFoundException('Modül bulunamadı.');
    const { accountId } = access;
    const { revision, rule } = dto;
    const branchId = dto.branchId?.toLowerCase() ?? null;
    return this.db.run(access, async tx => {
      await requireFranchise(tx, accountId);
      await lockFranchise(tx, accountId, key);
      const before = (await readRows(tx, accountId, branchId)).find(row => row.key === key && row.branchId === branchId);
      await changeRule(tx, accountId, key, branchId, revision, rule, dto.expectedDefaultRevision);
      await audit(tx, access, {
        action: 'module.franchise_policy', entityType: branchId ? 'branch' : 'account', entityId: branchId ?? accountId,
        meta: { key, branchId, revision: revision + 1, previous: readRule(before),
          rule, simulation: true },
      });
      return overview(tx, access, branchId);
    });
  }
}
