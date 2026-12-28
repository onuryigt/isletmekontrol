import {
  Body, ConflictException, Controller, ForbiddenException, Get, Header, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Query,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsIn, IsString, IsUUID, Length, ValidateIf } from 'class-validator';
import { randomUUID } from 'node:crypto';
import type { Access } from '../access/access';
import { requireFranchise } from '../accounts/business-model';
import { audit } from '../audit/audit';
import { effectiveAccountState } from '../billing/account-state';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { RateLimit } from '../common/rate-limit';
import { PrismaService, type Tx } from '../db/prisma.service';
import { branchBlocks } from './branch-policy';
import { franchiseRulesBatch, lockFranchise } from './franchise-rules';
import { authorizeFranchise, type FranchisePayer } from './franchise-policy';
import { getModule, MODULE_KEYS, MODULES, type ModuleKey, isStandardModule } from './modules';

const trim = ({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value;
class Filter {
  @ValidateIf((_, value) => value !== undefined) @IsUUID() branchId?: string;
}
class CreateRequest {
  @IsUUID() branchId!: string;
  @IsIn(MODULE_KEYS) module!: ModuleKey;
  @ValidateIf((_, value) => value !== undefined) @IsIn(['MASTER', 'BRANCH']) expectedPayer?: FranchisePayer;
  @Transform(trim) @IsString() @Length(4, 400) reason!: string;
}
class Decision {
  @IsIn(['APPROVED', 'REJECTED']) decision!: 'APPROVED' | 'REJECTED';
  @Transform(trim) @IsString() @Length(4, 400) note!: string;
}

type Row = {
  id: string; branchId: string; module: ModuleKey; payer: FranchisePayer;
  reason: string; status: 'PENDING' | 'APPROVED' | 'REJECTED';
  createdAt: Date; decidedAt: Date | null; decisionNote: string | null;
  mine: boolean; branchName: string; businessName: string; archived: boolean;
};

async function checkBranch(tx: Tx, access: Access, branchId: string) {
  const branch = await tx.branch.findFirst({
    where: { accountId: access.accountId, id: branchId, archivedAt: null, business: { archivedAt: null } },
    select: { id: true, businessId: true },
  });
  if (!branch) throw new NotFoundException('Etkin şube bulunamadı.');
  if (!access.has('ACCOUNT_MANAGE') && !access.coversBranch('POS_MANAGE', branch)) throw new ForbiddenException();
}

async function requests(tx: Tx, access: Access, branchId: string | null, id: string | null = null) {
  const rows = await tx.$queryRaw<Row[]>`
    SELECT r.id,r.branch_id AS "branchId",r.module,r.payer,r.reason,r.status,r.created_at AS "createdAt",
      r.decided_at AS "decidedAt",r.decision_note AS "decisionNote",r.requested_by=${access.userId}::uuid AS mine,
      b.name AS "branchName",x.name AS "businessName",(b.archived_at IS NOT NULL OR x.archived_at IS NOT NULL) AS archived
    FROM franchise_module_requests r
    JOIN branches b ON b.account_id=r.account_id AND b.id=r.branch_id
    JOIN businesses x ON x.account_id=b.account_id AND x.id=b.business_id
    WHERE r.account_id=${access.accountId}::uuid AND (${branchId}::uuid IS NULL OR r.branch_id=${branchId}::uuid)
      AND (${id}::uuid IS NULL OR r.id=${id}::uuid)
    ORDER BY (r.status='PENDING') DESC,r.created_at DESC,r.id`;
  return rows.map(row => ({ ...row, moduleLabel: getModule(row.module)?.label ?? row.module,
    canApprove: false, canDecide: row.status === 'PENDING' && !row.mine && access.has('ACCOUNT_MANAGE') }));
}

// Even the master may file a request on behalf of one branch. This action never
// grants entitlement, and the requester cannot then act as the deciding master.
async function requestPolicy(tx: Tx, access: Access, branchIds: string[]) {
  const { accountId, userId } = access;
  const rules = await franchiseRulesBatch(tx, accountId, branchIds);
  const account = await tx.account.findUniqueOrThrow({
    where: { id: accountId }, select: { status: true, trialEndsAt: true, accessEndsAt: true, deletionScheduledFor: true },
  });
  const sub = await tx.subscription.findUnique({
    where: { accountId }, select: { status: true, currentPeriodEnd: true, modules: true },
  });
  const now = new Date();
  const paid = sub?.status === 'ACTIVE' && sub.currentPeriodEnd > now && effectiveAccountState(account, now).status === 'ACTIVE';
  const blocks = new Map((await branchBlocks(tx, accountId)).map(b => [b.branchId, b.blocked]));
  return (branchId: string, key: ModuleKey) => {
    const rule = rules.get(branchId)?.[key];
    if (!rule) throw new ConflictException('Şube kuralı bulunamadı.');
    const policy = { ...rule, enabled: access.moduleEnabled(key) && !blocks.get(branchId)?.includes(key), entitled: paid && (isStandardModule(key) || sub.modules.includes(key)) };
    return authorizeFranchise({
      actor: { accountId, userId, branchIds: [branchId], role: 'BRANCH' }, action: 'REQUEST',
      target: { accountId, branchId, module: key }, policy, nowMs: now.getTime(),
    });
  };
}

@Controller('modules/franchise-requests')
export class FranchiseRequestsController {
  constructor(private readonly db: PrismaService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@CurrentAccess() access: Access, @Query() query: Filter) {
    const branchId = query.branchId?.toLowerCase() ?? null;
    return this.db.run(access, async tx => {
      await requireFranchise(tx, access.accountId);
      if (!branchId && !access.has('ACCOUNT_MANAGE')) throw new ForbiddenException();
      if (branchId) await checkBranch(tx, access, branchId);
      const items = await requests(tx, access, branchId);
      const targets = new Set(items.filter(i => i.canDecide && !i.archived).map(i => i.branchId));
      if (branchId) targets.add(branchId);
      if (!targets.size) return { items, modules: [] };
      const check = await requestPolicy(tx, access, [...targets]);
      for (const row of items) {
        if (!row.canDecide || row.archived) continue;
        const latest = check(row.branchId, row.module);
        row.canApprove = latest.allowed && latest.audit.payer === row.payer;
      }
      if (!branchId) return { items, modules: [] };
      const pending = new Set(items.filter(i => i.status === 'PENDING').map(i => i.module));
      const modules = MODULES.flatMap(({ key, label }) => {
        const result = check(branchId, key);
        return result.allowed && !pending.has(key) ? [{ key, label, payer: result.audit.payer }] : [];
      });
      return { items, modules };
    });
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  @RateLimit({ name: 'franchise-request', limit: 30, windowSec: 60, by: ['user'] })
  create(@CurrentAccess() access: Access, @Body() dto: CreateRequest) {
    const { accountId, userId } = access;
    const branchId = dto.branchId.toLowerCase();
    return this.db.run(access, async tx => {
      await requireFranchise(tx, access.accountId);
      await checkBranch(tx, access, branchId);
      await lockFranchise(tx, accountId, dto.module);
      const verdict = (await requestPolicy(tx, access, [branchId]))(branchId, dto.module);
      if (!verdict.allowed) throw new ForbiddenException('Bu modül için merkez onayı talep edilemiyor.');
      if (dto.expectedPayer !== undefined && dto.expectedPayer !== verdict.audit.payer) {
        throw new ConflictException('Ödemeyi yapacak taraf değişti. Listeyi yenileyip talebi tekrar kontrol edin.');
      }
      const id = randomUUID();
      const created = await tx.$executeRaw`
        INSERT INTO franchise_module_requests(id,account_id,branch_id,module,payer,requested_by,reason)
        VALUES(${id}::uuid,${accountId}::uuid,${branchId}::uuid,${dto.module},${verdict.audit.payer},${userId}::uuid,${dto.reason})
        ON CONFLICT DO NOTHING`;
      if (!created) throw new ConflictException('Bu şube ve modül için bekleyen bir talep var.');
      await audit(tx, access, { action: 'module.franchise_requested', entityType: 'franchise_request', entityId: id,
        meta: { branchId, module: dto.module, payer: verdict.audit.payer } });
      const [item] = await requests(tx, access, branchId, id);
      return { item };
    });
  }

  @Post(':id/decision')
  @RequirePermission('ACCOUNT_MANAGE')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  decide(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Body() dto: Decision) {
    if (!access.has('ACCOUNT_MANAGE')) throw new ForbiddenException();
    const { accountId, userId } = access;
    return this.db.run(access, async tx => {
      await requireFranchise(tx, access.accountId);
      const [row] = await requests(tx, access, null, id);
      if (!row) throw new NotFoundException('Talep bulunamadı.');
      if (row.status !== 'PENDING') throw new ConflictException('Bu talep karara bağlanmış.');
      if (row.mine) throw new ForbiddenException('Kendi talebiniz hakkında karar veremezsiniz.');
      const { branchId, module, payer } = row;
      await lockFranchise(tx, accountId, module);
      const approval = dto.decision === 'APPROVED';
      // Allow rejection of a stale request so a changed policy never locks the queue.
      if (approval) {
        await checkBranch(tx, access, branchId);
        const latest = (await requestPolicy(tx, access, [branchId]))(branchId, module);
        if (!latest.allowed || latest.audit.payer !== payer) {
          throw new ConflictException('Şube kuralı değişti. Talebi reddedip güncel kuralla yeni talep oluşturun.');
        }
      }
      const updated = await tx.$executeRaw`
        UPDATE franchise_module_requests SET status=${dto.decision},decided_at=clock_timestamp(),
          decided_by=${userId}::uuid,decision_note=${dto.note}
        WHERE account_id=${accountId}::uuid AND id=${id}::uuid AND branch_id=${branchId}::uuid
          AND status='PENDING' AND requested_by<>${userId}::uuid`;
      if (updated !== 1) throw new ConflictException('Talep değişti. Listeyi yenileyin.');
      await audit(tx, access, { action: approval ? 'module.franchise_approved' : 'module.franchise_rejected',
        entityType: 'franchise_request', entityId: id, meta: { branchId, module, payer } });
      const [item] = await requests(tx, access, branchId, id);
      return { item };
    });
  }
}
