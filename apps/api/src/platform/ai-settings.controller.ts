import { BadRequestException, Body, Controller, Delete, Get, Header, HttpCode, Post, Put } from '@nestjs/common';
import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsString, IsUUID, Matches, ValidateIf } from 'class-validator';
import { RateLimit } from '../common/rate-limit';
import { PrismaService, type Tx } from '../db/prisma.service';
import { openConnectionSecret, sealConnectionSecret, secretHint } from '../pos-hub/secret';
import { keyForBranch } from '../pos/onboarding/ai';
import { CurrentPlatformAdmin, PlatformOnly, type PlatformActor } from './decorators';
import { platformAudit } from './platform-audit';

const context = 'platform:onboarding:v1';
type Row = { managed:boolean; sealed:string|null; hint:string|null; enabled:boolean; branches:string[] };
type Branch = {id:string; name:string; accountName:string; businessName:string};
class Settings {
  @IsBoolean() enabled!:boolean;
  @IsArray() @ArrayUnique() @ArrayMaxSize(5000) @IsUUID('all',{each:true}) branchIds!:string[];
  @ValidateIf((_,v)=>v!==undefined) @IsString() @Matches(/^sk-[a-zA-Z0-9_-]{20,240}$/) apiKey?:string;
}

function unpack(sealed:string|null){
  if(!sealed) return;
  try {return openConnectionSecret<string>(context,sealed)} catch {return}
}

export async function platformAiKey(tx:Tx,branchId:string){
  const [row]=await tx.$queryRaw<Pick<Row,'managed'|'sealed'>[]>`SELECT * FROM onboarding_ai_config(${branchId}::uuid)`;
  if(!row) return;
  return row.managed ? unpack(row.sealed) : keyForBranch(branchId);
}

async function current(tx:Tx){
  const [row]=await tx.$queryRaw<Row[]>`SELECT * FROM platform_ai_settings WHERE id=1 FOR UPDATE`;
  const key=row.managed ? unpack(row.sealed) : process.env.POS_ONBOARDING_OPENAI_KEY?.trim();
  return {row,key};
}
async function describe(tx:Tx){
  const {row,key}=await current(tx);
  const branches=await tx.$queryRaw<Branch[]>`SELECT * FROM platform_ai_branches()`;
  const selected=new Set(row.branches);
  const branchIds=branches.filter(b=>row.managed?selected.has(b.id):!!keyForBranch(b.id)).map(b=>b.id);
  return {configured:!!key,enabled:!!key&&branchIds.length>0&&(!row.managed||row.enabled),
    source:key?(row.managed?'panel':'environment'):'none',hint:secretHint(key),branchIds,branches};
}

@Controller('platform/ai-settings')
export class PlatformAiController {
  constructor(private db: PrismaService){}
  @Get() @PlatformOnly('ADMIN') @Header('Cache-Control','no-store')
  read(@CurrentPlatformAdmin() actor:PlatformActor){
    return this.db.run(actor,async tx=>{
      await platformAudit(tx,actor.userId,{action:'ai.viewed'});
      return describe(tx);
    });
  }
  @Put() @PlatformOnly('ADMIN') @Header('Cache-Control','no-store')
  save(@CurrentPlatformAdmin() actor:PlatformActor,@Body() body:Settings){
    return this.db.run(actor,async tx=>{
      const {row,key}=await current(tx);
      const value=body.apiKey||key;
      if(!value||body.enabled&&!body.branchIds.length)
        throw new BadRequestException('Anahtarı girin ve etkinleştirmek için şube seçin.');
      const ids=body.branchIds.map(id=>id.toLowerCase());
      const valid=new Set((await tx.$queryRaw<Branch[]>`SELECT id FROM platform_ai_branches()`).map(b=>b.id));
      if(new Set(ids).size!==ids.length||ids.some(id=>!valid.has(id))) throw new BadRequestException('Şube seçimini kontrol edin.');
      const sealed=row.managed&&!body.apiKey?row.sealed:sealConnectionSecret(context,value);
      await tx.$executeRaw`UPDATE platform_ai_settings SET managed=true, enabled=${body.enabled},
        sealed=${sealed},hint=${secretHint(value)},branches=${ids}::uuid[] WHERE id=1`;
      await platformAudit(tx,actor.userId,{action:'ai.saved',meta:{enabled:body.enabled,branchIds:ids,keyChanged:!!body.apiKey}});
      return describe(tx);
    });
  }
  @Delete() @PlatformOnly('ADMIN') @Header('Cache-Control','no-store')
  remove(@CurrentPlatformAdmin() actor:PlatformActor){
    return this.db.run(actor,async tx=>{
      await tx.$executeRaw`UPDATE platform_ai_settings SET managed=true,enabled=false,sealed=NULL,hint=NULL,branches='{}' WHERE id=1`;
      await platformAudit(tx,actor.userId,{action:'ai.removed'});
      return describe(tx);
    });
  }
  @Post('test') @HttpCode(200) @PlatformOnly('ADMIN') @Header('Cache-Control','no-store')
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
}
