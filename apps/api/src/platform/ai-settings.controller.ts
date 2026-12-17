import { BadRequestException, Body, ConflictException, Controller, Delete, Get, Header, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsString, IsUUID, Length, Matches, Max, Min, ValidateIf, ValidateNested } from 'class-validator';
import { grantExtra, setupBalance } from '../ai/setup-wallet';
import { creditPeriod } from '../ai/credits';
import { BILLING_PRICING } from '../billing/branch-limit';
import { effectiveAccountState } from '../billing/account-state';
import type { PricingConfig } from '../billing/pricing';
import { RateLimit } from '../common/rate-limit';
import { PrismaService, type Tx } from '../db/prisma.service';
import { loadModuleState } from '../modules/module-state';
import { openConnectionSecret, sealConnectionSecret, secretHint } from '../pos-hub/secret';
import { CurrentPlatformAdmin, PlatformOnly, type PlatformActor } from './decorators';
import { platformAudit } from './platform-audit';

const context = 'platform:onboarding:v1';
type Feature = 'guide'|'extract'|'style';
const defaults = [
  ['guide','gpt-4.1-mini','GPT-4.1 mini',1], ['guide','gpt-4.1','GPT-4.1',3],
  ['extract','gpt-4.1-mini','GPT-4.1 mini',4], ['extract','gpt-4.1','GPT-4.1',10],
  ['style','gpt-image-1.5:low','GPT Image 1.5 · Taslak',8],
  ['style','gpt-image-1.5:medium','GPT Image 1.5 · Standart',24],
  ['style','gpt-image-1.5:high','GPT Image 1.5 · Yüksek kalite',60],
] as const;
class Price {
  @IsString() id!:string;
  @IsIn(['guide','extract','style']) feature!:Feature;
  @IsInt() @Min(1) @Max(10000) credits!:number;
  @IsBoolean() enabled!:boolean;
}
type Row = { managed:boolean; sealed:string|null; enabled:boolean; offers:Price[]; revision:number };
class Settings {
  @IsBoolean() enabled!:boolean;
  @IsInt() @Min(0) revision!:number;
  @IsArray() @ArrayMaxSize(defaults.length) @ValidateNested({each:true}) @Type(()=>Price) models!:Price[];
  @ValidateIf((_,v)=>v!==undefined) @IsString() @Matches(/^sk-[a-zA-Z0-9_-]{20,240}$/) apiKey?:string;
}
class Grant {
  @IsUUID() requestId!:string;
  @IsInt() @Min(1) @Max(100000) amount!:number;
  @IsString() @Length(10,200) reason!:string;
}
function catalog(prices:Price[]) {
  return defaults.map(([feature,id,label,cost])=>{
    const saved=prices.find(p=>p.feature===feature&&p.id===id);
    return {id,label,feature,credits:saved?.credits??cost,enabled:saved?.enabled??!prices.length};
  });
}
function unpack(sealed:string|null){
  if(!sealed) return;
  try {return openConnectionSecret<string>(context,sealed)} catch {return}
}
export async function platformAiOffers(tx:Tx){
  const [row]=await tx.$queryRaw<{prices:Price[]|null}[]>`SELECT onboarding_ai_prices() AS prices`;
  return row?.prices ? catalog(row.prices).filter(p=>p.enabled) : [];
}
// Called exclusively after checking the subscription, POS management and AI permission.
export async function platformAiKey(tx:Tx,branchId:string){
  const [row]=await tx.$queryRaw<Pick<Row,'managed'|'sealed'>[]>`SELECT * FROM onboarding_ai_config(${branchId}::uuid)`;
  if(!row) return;
  if(row.managed) return unpack(row.sealed);
  if(process.env.POS_ONBOARDING_AI_ENABLED==='true') return process.env.POS_ONBOARDING_OPENAI_KEY?.trim() || undefined;
}
async function current(tx:Tx,lock=false){
  const [row]=lock?await tx.$queryRaw<Row[]>`SELECT * FROM platform_ai_settings WHERE id=1 FOR UPDATE`
                  :await tx.$queryRaw<Row[]>`SELECT * FROM platform_ai_settings WHERE id=1`;
  const key=row.managed ? unpack(row.sealed) : process.env.POS_ONBOARDING_OPENAI_KEY?.trim();
  return {row,key};
}
async function describe(tx:Tx){
  const {row,key}=await current(tx);
  return {configured:!!key,enabled:!!key&&(row.managed?row.enabled:process.env.POS_ONBOARDING_AI_ENABLED==='true'),
    source:key?(row.managed?'panel':'environment'):'none',hint:secretHint(key),models:catalog(row.offers),revision:row.revision};
}
@Controller('platform')
export class PlatformAiController {
  constructor(private db: PrismaService,@Inject(BILLING_PRICING) private pricing:PricingConfig){}
  @Get('ai-settings') @PlatformOnly('ADMIN') @Header('Cache-Control','no-store')
  read(@CurrentPlatformAdmin() actor:PlatformActor){
    return this.db.run(actor,async tx=>{
      await platformAudit(tx,actor.userId,{action:'ai.viewed'});
      return describe(tx);
    });
  }
  @Put('ai-settings') @PlatformOnly('ADMIN') @Header('Cache-Control','no-store')
  save(@CurrentPlatformAdmin() actor:PlatformActor,@Body() body:Settings){
    return this.db.run(actor,async tx=>{
      const {row,key}=await current(tx,true);
      if(row.revision!==body.revision)throw new ConflictException('Ayarlar değişti. Sayfayı yenileyin.');
      const value=body.apiKey||key;
      if(body.enabled&&(!value||!body.models.some(m=>m.enabled)))
        throw new BadRequestException('Etkinleştirmek için anahtar ve açık bir model gerekiyor.');
      if(body.models.length!==defaults.length||defaults.some(([feature,id])=>!body.models.some(p=>p.feature===feature&&p.id===id)))
        throw new BadRequestException('Model listesini yenileyin.');
      const sealed=value?(row.managed&&!body.apiKey?row.sealed:sealConnectionSecret(context,value)):null;
      const prices=body.models.map(({id,feature,credits,enabled})=>({id,feature,credits,enabled}));
      await tx.$executeRaw`UPDATE platform_ai_settings SET managed=true, enabled=${body.enabled},
        sealed=${sealed},hint=${secretHint(value)},offers=${JSON.stringify(prices)}::jsonb,revision=revision+1 WHERE id=1`;
      await platformAudit(tx,actor.userId,{action:'ai.saved',meta:{enabled:body.enabled,prices,keyChanged:!!body.apiKey,revision:row.revision+1}});
      return describe(tx);
    });
  }
  @Delete('ai-settings') @PlatformOnly('ADMIN') @Header('Cache-Control','no-store')
  remove(@CurrentPlatformAdmin() actor:PlatformActor){
    return this.db.run(actor,async tx=>{
      await tx.$executeRaw`UPDATE platform_ai_settings SET managed=true,enabled=false,sealed=NULL,hint=NULL,revision=revision+1 WHERE id=1`;
      await platformAudit(tx,actor.userId,{action:'ai.removed'});
      return describe(tx);
    });
  }
  @Post('ai-settings/test') @HttpCode(200) @PlatformOnly('ADMIN') @Header('Cache-Control','no-store')
  @RateLimit({name:'platform-ai-test',limit:4,windowSec:60,by:['user']})
  async test(@CurrentPlatformAdmin() actor:PlatformActor){
    const key=await this.db.run(actor,async tx=>{
      await platformAudit(tx,actor.userId,{action:'ai.tested'});
      return (await current(tx)).key;
    });
    if(!key) return {ok:false};
    try {
      const res=await fetch('https://api.openai.com/v1/models/gpt-4.1-mini',{
        headers:{Authorization:'Bearer '+key},signal:AbortSignal.timeout(6000),redirect:'error'});
      await res.body?.cancel();
      return {ok:res.ok};
    } catch {return {ok:false}}
  }
  @Get('accounts/:id/ai-credits') @PlatformOnly('ADMIN') @Header('Cache-Control','no-store')
  credits(@CurrentPlatformAdmin() actor:PlatformActor,@Param('id',ParseUUIDPipe) id:string){
    return this.summary(actor,id);
  }
  @Post('accounts/:id/ai-credits') @HttpCode(200) @PlatformOnly('ADMIN') @Header('Cache-Control','no-store')
  grant(@CurrentPlatformAdmin() actor:PlatformActor,@Param('id',ParseUUIDPipe) id:string,@Body() body:Grant){
    if(body.reason.trim().length<10 || /sk-[\w-]{15}/i.test(body.reason)) throw new BadRequestException('Geçerli bir açıklama girin.');
    return this.summary(actor,id,body);
  }
  private summary(actor:PlatformActor,accountId:string,grant?:Grant){
    return this.db.run({userId:actor.userId,accountId},async tx=>{
      const account=await tx.account.findUnique({where:{id:accountId}});
      if(!account) throw new NotFoundException('Hesap bulunamadı.');
      const state=await loadModuleState(tx,accountId);
      const active=state.active.includes('AI')&&['TRIAL','ACTIVE'].includes(effectiveAccountState(account).status);
      if(grant&&!active)throw new BadRequestException('Önce hesapta yapay zekâ modülünü etkinleştirin.');
      const monthlyCredits=this.pricing.aiMonthlyCredits;
      if(grant){
        const {applied}=await grantExtra(tx,accountId,grant.amount,grant.requestId.toLowerCase());
        if(applied)await platformAudit(tx,actor.userId,{action:'ai.credits_granted',accountId,reason:grant.reason.trim(),
          meta:{amount:grant.amount,requestId:grant.requestId}});
      }else await platformAudit(tx,actor.userId,{action:'ai.credits_viewed',accountId});
      const wallet=active?await setupBalance(tx,{accountId},monthlyCredits):{balance:0,reserved:0,period:creditPeriod(new Date())};
      const grants=await tx.aiCreditEntry.findMany({where:{accountId,kind:'ADJUSTMENT',amount:{gt:0}},
        orderBy:{createdAt:'desc'},take:15,select:{amount:true,createdAt:true}});
      const usage=await tx.$queryRaw<{feature:string;model:string;credits:number;operations:number}[]>`
        SELECT feature,model,SUM(credits)::float8 AS credits,count(*)::int AS operations
        FROM ai_setup_holds WHERE account_id=${accountId}::uuid AND period=${wallet.period} AND state='charged'
        GROUP BY feature,model ORDER BY credits DESC`;
      return {active,monthlyCredits,balance:wallet.balance,period:wallet.period,reserved:wallet.reserved,usage,grants};
    });
  }
}
