import { moduleText } from './module-text';
import { Body, Controller, Get, Header, NotFoundException, Param, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsInt, IsObject, IsUUID, Max, Min, ValidateIf, ValidateNested } from 'class-validator';

import type { Access } from '../access/access';
import { requireFranchise } from '../accounts/business-model';
import { audit } from '../audit/audit';
import { effectiveAccountState } from '../billing/account-state';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { PrismaService, type Tx } from '../db/prisma.service';
import { branchPolicy, expandBlocked } from './branch-policy';
import { decideFranchise } from './franchise-policy';
import { changeRule, INITIAL_RULE, lockFranchise, readRows, readRule, Rule } from './franchise-rules';
import { isModuleKey, MODULE_KEYS, MODULES, isStandardModule } from './modules';

class Scope {
  @ValidateIf((_, value) => value !== undefined) @IsUUID() branchId?: string;
}

export { franchiseRule, franchiseRules, franchiseRulesBatch } from './franchise-rules';

export class Edit extends Scope {
  @ValidateIf((_, value) => value !== undefined) @IsInt() @Min(0) @Max(2147483647) expectedDefaultRevision?: number;
  @IsInt() @Min(0) @Max(2147483646) revision!: number;
  @ValidateIf((_, value) => value !== null) @IsObject() @ValidateNested() @Type(() => Rule)
  rule!: Rule | null;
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
  const items = MODULES.map((m) => {
    const { key } = m;
    const { label } = moduleText(m);
    const base = rows.find(row => row.branchId === null && row.key === key);
    const local = branchId ? rows.find(row => row.branchId === branchId && row.key === key) : undefined;
    const saved = readRule(base);
    const fallback = saved ?? INITIAL_RULE;
    const override = readRule(local);
    const entitled = paid && (isStandardModule(key) || subscription.modules.includes(key));
    const input = { accountId, branchId: branchId ?? undefined, module: key, ...(override ?? fallback), entitled, enabled: !off.includes(key), isOwner };
    const { decision, reason, payer, entitled: authorized } = decideFranchise(input);
    return {
      key, label, default: fallback, defaultConfigured: !!saved, override,
      /** Geçerli kural zorunlu mu ve modül şu an çalışıyor mu (zorunlu olması çalıştığını göstermez). */
      mandatory: !!(override ?? fallback).mandatory, enabled: !off.includes(key),
      revision: (branchId ? local : base)?.revision ?? 0, defaultRevision: base?.revision ?? 0,
      preview: { decision, reason, payer, entitled: authorized },
    };
  });
  return { branchId, simulation: true, canCheckout: isOwner, items };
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
      const after = (await readRows(tx, accountId, branchId)).find(row => row.key === key && row.branchId === branchId);
      await audit(tx, access, {
        action: 'module.franchise_policy', entityType: branchId ? 'branch' : 'account', entityId: branchId ?? accountId,
        meta: { key, branchId, revision: revision + 1, previous: readRule(before),
          rule: readRule(after), simulation: true },
      });
      return overview(tx, access, branchId);
    });
  }
}
