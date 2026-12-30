import { moduleText } from './module-text';
import { lockPosPolicy } from './pos-operation-lock';
import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ArrayMaxSize, ArrayUnique, IsArray, IsIn, IsInt, Max, Min } from 'class-validator';
import { createHash } from 'node:crypto';
import type { Access } from '../access/access';
import { audit } from '../audit/audit';
import { effectiveAccountState } from '../billing/account-state';
import { loadFreeRights } from '../billing/free-grants';
import type { Tx } from '../db/prisma.service';
import { unfinishedDays } from '../pos/drawer/days';
import { assertNotMandatory } from './franchise-rules';
import { MODULE_KEYS, MODULES, type ModuleKey } from './modules';
import { loadModuleState } from './module-state';

export class SetBranchPolicy {
  @IsInt() @Min(0) @Max(2147483646) revision!:number;
  @IsArray() @ArrayUnique() @ArrayMaxSize(MODULE_KEYS.length) @IsIn(MODULE_KEYS,{each:true}) blocked!:ModuleKey[];
}
type Policy={revision:number;blocked:ModuleKey[]};
type BranchBlocks={branchId:string;blocked:ModuleKey[]};
export function expandBlocked(blocked:readonly string[]){
  const denied=new Set<string>(blocked);
  let size;
  do {
    size=denied.size;
    for(const m of MODULES) if((m.requires as readonly string[]).some(k=>denied.has(k))) denied.add(m.key);
  } while(denied.size!==size);
  return MODULE_KEYS.filter(k=>denied.has(k));
}
// Keep inheritance implicit. Only branches with an exception are loaded.
export async function branchBlocks(tx:Tx,accountId:string) {
  const rows=await tx.$queryRaw<BranchBlocks[]>`SELECT branch_id AS "branchId",blocked FROM branch_module_policies
    WHERE account_id=${accountId}::uuid AND cardinality(blocked)>0`;
  const free=await loadFreeRights(tx,accountId);
  if(!free)return rows.map(r=>({branchId:r.branchId,blocked:expandBlocked(r.blocked)}));
  // Ücretsiz süre yalnız bazı şubelerdeyse ötekilerde kapalı sayılır; kayıtlı şube ayarı değişmez.
  const ids=await tx.branch.findMany({where:{accountId},select:{id:true}});
  return ids.map(({id})=>({branchId:id,blocked:expandBlocked([...(rows.find(r=>r.branchId===id)?.blocked??[]),...free.blockedIn(id)])}))
    .filter(r=>r.blocked.length>0);
}
async function saved(tx:Tx,accountId:string,branchId:string):Promise<Policy>{
  const [row]=await tx.$queryRaw<Policy[]>`SELECT revision,blocked FROM branch_module_policies
    WHERE account_id=${accountId}::uuid AND branch_id=${branchId}::uuid`;
  return row??{revision:0,blocked:[]};
}
export async function branchModuleEnabled(tx:Tx,accountId:string,branchId:string,key:ModuleKey){
  if(expandBlocked((await saved(tx,accountId,branchId)).blocked).includes(key))return false;
  return !expandBlocked((await loadFreeRights(tx,accountId))?.blockedIn(branchId)??[]).includes(key);
}
async function load(tx:Tx,accountId:string,id:string){
  const branch=await tx.branch.findFirst({where:{id,accountId,archivedAt:null,business:{archivedAt:null}},select:{id:true,businessId:true}});
  if(!branch)throw new NotFoundException('Şube bulunamadı.');
  const {active}=await loadModuleState(tx,accountId);
  const {revision,blocked}=await saved(tx,accountId,id);
  const free=await loadFreeRights(tx,accountId);
  const denied=expandBlocked([...blocked,...(free?.blockedIn(id)??[]),...MODULE_KEYS.filter(k=>!active.includes(k))]);
  const modules=MODULES.map((m)=>({key:m.key,label:moduleText(m).label,requires:m.requires,accountEnabled:active.includes(m.key),
    enabled:!denied.includes(m.key),blocked:blocked.includes(m.key)}));
  return {branchId:id,businessId:branch.businessId,revision,modules};
}
export async function branchPolicy(tx:Tx,access:Access,id:string,body?:SetBranchPolicy){
  const accountId=access.accountId;
  if(!access.has('ACCOUNT_MANAGE'))throw new ForbiddenException();
  if (body) await lockPosPolicy(tx,accountId);
  const before=await load(tx,accountId,id);
  if(!body)return before;
  const conflict=()=>new ConflictException('Ayarlar değişti. Şubeyi yenileyip tekrar deneyin.');
  if(body.revision!==before.revision)throw conflict();
  const next=MODULE_KEYS.filter(k=>body.blocked.includes(k));
  // Kuraldan önce kapatılmış modül şubenin öteki ayarlarını kilitlemez; yalnız yeni kapananlara bakılır.
  const closed=expandBlocked(before.modules.filter(m=>m.blocked).map(m=>m.key));
  await assertNotMandatory(tx,accountId,[id],expandBlocked(next).filter(k=>!closed.includes(k)));
  if(expandBlocked(next).includes('POS')&&before.modules.some(m=>m.key==='POS'&&m.enabled)){
    const where={accountId,branchId:id};
    const open=await tx.posTicket.findFirst({where:{...where,status:'OPEN'},select:{id:true}});
    const delivery=await tx.posDelivery.findFirst({where:{...where,status:{notIn:['DELIVERED','FAILED','CANCELLED','REJECTED']}},select:{id:true}});
    const drawer=await tx.posDrawerSession.findFirst({where:{...where,closedAt:null},select:{id:true}});
    if(open||delivery||drawer)throw new ConflictException('Açık adisyon, paket siparişi veya kasa oturumu var. Önce işlemleri tamamlayın.');
    if((await unfinishedDays(tx,accountId,[id])).length)throw new ConflictException('Kasa sayıldı ama gün sonu alınmadı. Önce satış ekranında gün sonunu alın.');
  }
  const affected=body.revision===0
    ? await tx.$executeRaw`INSERT INTO branch_module_policies(account_id,branch_id,blocked,revision)
        VALUES(${accountId}::uuid,${id}::uuid,${next}::text[],1) ON CONFLICT DO NOTHING`
    : await tx.$executeRaw`UPDATE branch_module_policies SET blocked=${next}::text[],revision=revision+1,updated_at=clock_timestamp()
        WHERE account_id=${accountId}::uuid AND branch_id=${id}::uuid AND revision=${body.revision}`;
  if(affected!==1)throw conflict();
  await audit(tx,access,{action:'module.branch_policy',entityType:'branch',entityId:id,
    meta:{previous:before.modules.filter(m=>m.blocked).map(m=>m.key),blocked:next,revision:body.revision+1}});
  return load(tx,accountId,id);
}

export async function branchRuntime(tx:Tx,access:Access,id:string){
  const accountId=access.accountId;
  const policy=await load(tx,accountId,id);
  const branch={id,businessId:policy.businessId};
  const allows=(key:string)=>access.coversBranch(key,branch);
  const direct=access.directUnits();
  if(!access.has('ACCOUNT_MANAGE')&&!direct.branchIds.includes(id)&&!direct.businessIds.includes(branch.businessId)
    &&!['POS_SELL','POS_REPORTS_VIEW','POS_MANAGE','SALES_VIEW','BRANCH_VIEW'].some(allows))throw new ForbiddenException();
  const account=await tx.account.findUniqueOrThrow({where:{id:accountId}});
  const writable=['ACTIVE','TRIAL'].includes(effectiveAccountState(account).status);
  const modules=Object.fromEntries(policy.modules.map(m=>[m.key,m.enabled]));
  const sell=writable&&modules.POS&&allows('POS_SELL');
  const pay=sell&&allows('POS_TAKE_PAYMENT');
  const reports=(modules.POS&&allows('POS_REPORTS_VIEW'))||(modules.SALES&&allows('SALES_VIEW'));
  const manage=writable&&modules.POS&&allows('POS_MANAGE');
  const setupAi=manage&&modules.AI&&(allows('AI_USE')||allows('AI_MANAGE'));
  const cfg=sell?await tx.posDeliverySettings.findFirst({where:{branchId:id,accountId},select:{settings:true}}):null;
  const rules=(cfg?.settings as {branch?:{assign?:boolean;couriers?:string[]}}|null)?.branch;
  const deliver=sell&&rules?.assign===true&&Array.isArray(rules.couriers)&&rules.couriers.includes(access.membershipId);
  const capabilities={reports,sell,pay,deliver,manage,setupAi};
  const surfaces:string[]=[];
  if(reports||manage)surfaces.push('owner');
  if(sell)surfaces.push('waiter');
  if(pay)surfaces.push('cashier');
  if(deliver)surfaces.push('courier');
  const payload={schemaVersion:1,branchId:id,businessId:branch.businessId,accountId,modules,capabilities,surfaces};
  const revision=createHash('sha256').update(JSON.stringify([payload,policy.revision,access.membershipId])).digest('hex');
  return {...payload,revision,checkedAt:new Date()};
}
