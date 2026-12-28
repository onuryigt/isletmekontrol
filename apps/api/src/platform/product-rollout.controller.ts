import {
  Body, ConflictException, Controller, ForbiddenException, Get, Header, HttpCode,
  NotFoundException, Param, Post, Query,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsString, IsUUID, Length, Max, Min, ValidateIf } from 'class-validator';
import { effectiveAccountState } from '../billing/account-state';
import { PrismaService, type Tx } from '../db/prisma.service';
import { currentDbContext, dbContextStorage } from '../db/request-context';
import { branchBlocks } from '../modules/branch-policy';
import { MARKET_INTEGRATIONS, marketRequirements } from '../modules/market';
import { loadModuleState } from '../modules/module-state';
import { CurrentPlatformAdmin, PlatformOnly, type PlatformActor } from './decorators';
import { platformAudit } from './platform-audit';
import { assertProductFiles, defaultProductFiles } from './product-checks';
import { getProductWorkspace } from './product-files.store';

class Target {
  @IsUUID() accountId!: string;
}
class Change extends Target {
  @IsUUID() branchId!: string;
  @IsIn(['activate', 'rollback', 'reset']) action!: 'activate'|'rollback'|'reset';
  @IsInt() @Min(0) @Max(2147483646) revision!: number;
  @ValidateIf((_,v) => v !== null) @IsInt() @Min(0) @Max(2147483647) publishedRevision!: number | null;
  @Transform(({value}) => typeof value === 'string' ? value.trim() : value)
  @IsString() @Length(12,300) reason!: string;
}
interface State {
  branchId: string;
  revision: number;
  activeRevision: number|null;
  previousRevision: number|null;
  description: string|null;
  previousDescription: string|null;
  updatedAt: Date|null;
}
const conflict = () => new ConflictException('Şube veya onaylı sürüm değişti. Dağıtımı yenileyin.');

async function targets(tx: Tx, accountId: string, key: string) {
  const account = await tx.account.findUnique({where:{id:accountId},select:{
    status:true,trialEndsAt:true,accessEndsAt:true,freeAccessFrom:true, freeAccessUntil:true,deletionScheduledFor:true,
  }});
  if (!account) throw new NotFoundException('Hesap bulunamadı.');
  const branches = await tx.branch.findMany({
    where:{accountId,archivedAt:null,business:{archivedAt:null}},
    select:{id:true,name:true,business:{ select:{name:true} }},orderBy:[{name:'asc'},{id:'asc'}],
  });
  const {active} = await loadModuleState(tx,accountId);
  const required = marketRequirements(key)!;
  const allowed = ['TRIAL','ACTIVE'].includes(effectiveAccountState(account).status)
    && MARKET_INTEGRATIONS.find(i=>i.key===key)?.status !== 'unverified'
    && required.every(k=>active.includes(k));
  const blocked = new Map((await branchBlocks(tx,accountId)).map(r=>[r.branchId,r.blocked]));
  const rows = await tx.$queryRaw<State[]>`
    SELECT branch_id AS "branchId",revision,active_revision AS "activeRevision",
      previous_revision AS "previousRevision",description,previous_description AS "previousDescription",
      updated_at AS "updatedAt" FROM platform_product_rollouts
    WHERE account_id=${accountId}::uuid AND product_key=${key}`;
  const map = new Map(rows.map(row=>[row.branchId,row]));
  return branches.map(b=>({
    name:b.business.name+' / '+b.name,
    eligible:allowed && !required.some(k=>blocked.get(b.id)?.includes(k)),
    ...(map.get(b.id) ?? {branchId:b.id,revision:0,activeRevision:null,previousRevision:null,
      description:null,previousDescription:null,updatedAt:null}),
  }));
}

async function update(tx:Tx, accountId:string, key:string, state:State, action:Change['action'],
  publishedRevision:number|null, publishedDescription:string|null) {
  const previousRevision = action==='activate' ? state.activeRevision : null;
  const previousDescription = action==='activate' ? state.description : null;
  const activeRevision = action==='activate' ? publishedRevision : action==='rollback' ? state.previousRevision : null;
  const description = action==='activate' ? publishedDescription : action==='rollback' ? state.previousDescription : null;
  if (activeRevision===state.activeRevision || (action!=='reset' && activeRevision===null)) throw conflict();
  const changed = await tx.$executeRaw`
    INSERT INTO platform_product_rollouts AS r
      (account_id,branch_id,product_key,revision,active_revision,description,previous_revision,previous_description)
    VALUES (${accountId}::uuid,${state.branchId}::uuid,${key},${state.revision+1},
            ${activeRevision},${description},${previousRevision},${previousDescription})
    ON CONFLICT (account_id,branch_id,product_key) DO UPDATE SET
      revision=EXCLUDED.revision,active_revision=EXCLUDED.active_revision,description=EXCLUDED.description,
      previous_revision=EXCLUDED.previous_revision,previous_description=EXCLUDED.previous_description,
      updated_at=clock_timestamp() WHERE r.revision=${state.revision}`;
  if (changed!==1) throw conflict();
  return activeRevision;
}

@Controller('platform/product-rollout')
export class ProductRolloutController {
  constructor(private readonly db: PrismaService) {}

  @Get(':key') @PlatformOnly('ADMIN') @Header('Cache-Control','no-store')
  list(@CurrentPlatformAdmin() actor:PlatformActor, @Param('key') key:string, @Query() query:Target) {
    return this.apply(actor,key,query.accountId.toLowerCase());
  }

  @Post(':key') @PlatformOnly('ADMIN') @HttpCode(200) @Header('Cache-Control','no-store')
  change(@CurrentPlatformAdmin() actor:PlatformActor, @Param('key') key:string, @Body() body:Change) {
    assertProductFiles([{name:'reason.txt',content:body.reason}]);
    return this.apply(actor,key,body.accountId.toLowerCase(),body);
  }

  private apply(actor:PlatformActor,key:string,accountId:string,change?:Change) {
    if (!marketRequirements(key)) throw new NotFoundException('Ürün bulunamadı.');
    return this.db.run({userId:actor.userId}, async tx=>{
      // The studio locks the tariff and SKU until the rollout and its audit commit.
      const ws = await getProductWorkspace(tx,key,defaultProductFiles(key));
      const {publishedRevision,lastRun} = ws;
      const manifest = ws.publishedFiles?.find(f=>f.name==='product.json');
      const description: string|null = manifest ? JSON.parse(manifest.content).description : null;
      const ready = !!description && publishedRevision!==null && publishedRevision===ws.revision &&
        !!lastRun?.ok && !lastRun.stale;
      // Enter only the selected tenant after reading the platform projection.
      // Keep both tenant filters synchronized, transaction-local, and never
      // switch back to platform scope while handling tenant records.
      await tx.$executeRaw`SELECT set_config('app.account_id',${accountId},true)`;
      return dbContextStorage.run({...currentDbContext(),accountId}, async ()=>{
        let items=await targets(tx,accountId,key);
        if (change) {
          const row=items.find(i=>i.branchId===change.branchId.toLowerCase());
          if (!row) throw new NotFoundException('Şube bulunamadı.');
          if (row.revision!==change.revision || change.publishedRevision!==publishedRevision) throw conflict();
          if (change.action!=='reset' && !row.eligible) throw new ForbiddenException('Ürün bu şubeye dağıtılamıyor.');
          if (change.action==='activate' && !ready)
            throw new ConflictException('Güncel, onaylı sürüm ve başarılı bir test gerekli.');
          const activeRevision=await update(tx,accountId,key,row,change.action,publishedRevision,description);
          await platformAudit(tx,actor.userId,{action:'market.rollout.change',accountId,targetType:'branch',
            targetId:row.branchId,reason:change.reason,meta:{key,action:change.action,revision:row.revision+1,
              fromRevision:row.activeRevision,activeRevision}});
          items=await targets(tx,accountId,key);
        } else await platformAudit(tx,actor.userId,{action:'market.rollout.view',accountId,meta:{key}});
        const history=await tx.$queryRaw`
          SELECT target_id AS "branchId",actor_user_id AS actor,created_at AS "createdAt",reason,
            meta->>'action' AS action, (meta->>'revision')::int AS revision,
            (meta->>'activeRevision')::int AS "activeRevision"
          FROM platform_audit_logs WHERE account_id=${accountId}::uuid AND action='market.rollout.change'
            AND meta->>'key'=${key} ORDER BY created_at DESC,id DESC LIMIT 50`;
        return {key,publishedRevision,description,ready,items,history};
      });
    });
  }
}
