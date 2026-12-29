import { normalizeBaseUrl, compatibleRequest } from './ai-compatible';
import { builtins, customIds, providers, isCustom, type AiProvider, textModelCode } from './ai-model';
import { BadRequestException, Body, ConflictException, Controller, Delete, Get, Header, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsObject, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsString, IsUUID, Length, Matches, Max, Min, ValidateIf, ValidateNested } from 'class-validator';
import { grantExtra, setupBalance } from '../ai/setup-wallet';
import { creditPeriod } from '../ai/credits';
import { BILLING_PRICING } from '../billing/branch-limit';
import { effectiveAccountState } from '../billing/account-state';
import type { PricingConfig } from '../billing/pricing';
import { RateLimit } from '../common/rate-limit';
import { PrismaService, type Tx } from '../db/prisma.service';
import { loadModuleState } from '../modules/module-state';
import { openConnectionSecret, sealConnectionSecret, secretHint } from '../pos-hub/secret';
import { envPlatformKey, onboardingPlatformKeys, panelChanged, type PanelKeys } from '../ai/platform-key';
import { OwnKeyClient, OwnKeyError } from '../ai/own-key/providers';
import { egressClosed } from '../common/demo-egress';
import { suggestedCredits } from './ai-prices';
import { CurrentPlatformAdmin, PlatformOnly, type PlatformActor } from './decorators';
import { platformAudit } from './platform-audit';

const context = 'platform:onboarding:v1';
type Feature = 'guide'|'extract'|'style'|'assistant';
const defaults = [
  ['guide','gpt-4.1-mini','GPT-4.1 mini',1], ['guide','gpt-4.1','GPT-4.1',3],
  ['extract','gpt-4.1-mini','GPT-4.1 mini',4], ['extract','gpt-4.1','GPT-4.1',10],
  ['style','gpt-image-1.5:low','GPT Image 1.5 · Taslak',8],
  ['style','gpt-image-1.5:medium','GPT Image 1.5 · Standart',24],
  ['style','gpt-image-1.5:high','GPT Image 1.5 · Yüksek kalite',60],
] as const;
export type {AiProvider} from './ai-model';
const keyPatterns: Record<typeof builtins[number], RegExp> = {
  openai: /^sk-(?!ant-)[a-zA-Z0-9_-]{20,240}$/,
  claude: /^sk-ant-[a-zA-Z0-9_-]{20,240}$/,
  gemini: /^(?:AIza|AQ\.)[a-zA-Z0-9_-]{20,240}$/,
};
const names: Record<typeof builtins[number], RegExp> = {
  openai: /^(?:gpt-(?!image-)[a-zA-Z0-9]|o[1-9])[a-zA-Z0-9_.-]*$/,
  claude: /^claude-[a-zA-Z0-9][a-zA-Z0-9_.-]*$/,
  gemini: /^gemini-[a-zA-Z0-9][a-zA-Z0-9_.-]*$/,
};
// Listede görünen ama metin sorusuna yanıt veremeyen modeller.
const notText = /(?:audio|realtime|transcribe|tts|image|instruct|search|embedding|codex|chat-latest)/;
const looksSecret = /(?:sk-|AIza|AQ\.)[\w-]{15,}/i;
class Price {
  @IsString() @Length(1,64) id!:string;
  @IsIn(['guide','extract','style','assistant']) feature!:Feature;
  // Asistanda kullanıma göre düşen kredinin çarpanı, ötekilerde işlem başına sabit kredi.
  @IsNumber({maxDecimalPlaces:1}) @Min(0.5) @Max(10000) credits!:number;
  @IsBoolean() enabled!:boolean;
  @ValidateIf((_,v)=>v!==undefined) @IsIn(providers) provider?:AiProvider;
  @ValidateIf((_,v)=>v!==undefined) @IsString() @Length(1,80) @Matches(/^[^<>\p{Cc}\p{Cf}]+$/u) label?:string;
}
type StoredPrice = Price & {serviceEnabled?:boolean;providerEnabled?:boolean;providerName?:string;providerRevision?:number};
type Row = { managed:boolean; sealed:string|null; enabled:boolean; offers:StoredPrice[]; revision:number };
class ProviderInput {
  @ValidateIf((_,v)=>v!==undefined) @IsString() @Length(1,48) name?:string;
  @ValidateIf((_,v)=>v!==undefined) @IsString() @Length(1,256) baseUrl?:string;
  @IsIn(providers) id!: AiProvider;
  @IsBoolean() enabled!: boolean;
  @ValidateIf((_,v)=>v!==undefined) @IsString() @Length(20,260) apiKey?: string;
  @ValidateIf((_,v)=>v!==undefined) @IsBoolean() remove?: boolean;
}
class Settings {
  @IsBoolean() enabled!:boolean;
  @IsInt() @Min(0) revision!:number;
  @IsArray() @ArrayMaxSize(50) @IsObject({each:true}) @ValidateNested({each:true}) @Type(()=>Price) models!:Price[];
  @ValidateIf((_,v)=>v!==undefined) @IsString() @Matches(keyPatterns.openai) apiKey?:string;
  @ValidateIf((_,v)=>v!==undefined)
  @IsArray() @ArrayMinSize(3) @ArrayMaxSize(providers.length) @IsObject({each:true}) @ValidateNested({each:true}) @Type(()=>ProviderInput)
  providers?:ProviderInput[];
}
class TestProvider {
  @ValidateIf((_,v)=>v!==undefined) @IsInt() @Min(0) revision?:number;
  @ValidateIf((_,v)=>v!==undefined) @IsIn(providers) provider?: AiProvider;
  @ValidateIf((_,v)=>v!==undefined) @IsString() @Length(1,64) model?: string;
}
class ListModels {
  @IsIn(builtins) provider!: typeof builtins[number];
}
class Grant {
  @IsUUID() requestId!:string;
  @IsInt() @Min(1) @Max(100000) amount!:number;
  @IsString() @Length(10,200) reason!:string;
}

function catalog(prices:StoredPrice[]) {
  const list: StoredPrice[] = prices.length ? prices : defaults.map(([feature,id,label,credits]) =>
    ({feature,id,label,credits,enabled:true}));
  return list.map(({id,feature,credits,enabled,provider='openai',label,providerEnabled=true,providerName,providerRevision}) => ({
    ...(providerName ? {providerName,providerRevision} : {}),
    id,feature,credits,enabled,provider,providerEnabled,
    label:label?.trim() ?? defaults.find(d => d[0]===feature && d[1]===id)?.[2] ?? id,
  }));
}

function validateModels(models:Price[]) {
  const offers = catalog(models);
  const seen = new Set<string>();
  if(!models.length || defaults.some(([feature,id])=>!offers.some(m=>m.feature===feature && m.id===id && m.provider==='openai')))
    throw new BadRequestException('Varsayılan modelleri koruyun. Kullanmadıklarınızı kapatabilirsiniz.');
  for(const m of offers) {
    if(m.feature==='assistant' ? m.credits>100 || !Number.isInteger(m.credits*2) || isCustom(m.provider) : !Number.isInteger(m.credits))
      throw new BadRequestException(m.feature==='assistant' ? 'Asistan için hazır sağlayıcılardan bir model ve en çok 100 kredi çarpanı seçin.' : 'Kredi tutarı tam sayı olmalı.');
    const valid = m.feature==='style'
      ? m.provider==='openai' && defaults.some(d=>d[0]==='style' && d[1]===m.id)
      : isCustom(m.provider) ? textModelCode.test(m.id) : names[m.provider].test(m.id);
    const identity=m.feature+':'+m.id.toLowerCase();
    if (!valid || seen.has(identity) || !m.label || looksSecret.test(m.label) || looksSecret.test(m.id))
      throw new BadRequestException('Model kodu, adı veya sağlayıcısı geçersiz ya da aynı işlemde tekrarlanıyor.');
    seen.add(identity);
  }
  return offers;
}

type Credentials = Partial<Record<AiProvider,{key:string;enabled:boolean;name?:string;baseUrl?:string}>>;
type Envelope = {version:2; keys:Partial<Record<AiProvider,string>>};
function pack(values:Credentials) {
  const keys:Envelope['keys']={};
  for(const id of providers) {
    if(values[id]) keys[id]=sealConnectionSecret(context+':'+id,values[id]);
  }
  return Object.keys(keys).length ? sealConnectionSecret(context,{version:2,keys}) : null;
}
function unpack(sealed:string|null): Credentials {
  if(!sealed) return {};
  const raw=openConnectionSecret<string|Envelope>(context,sealed);
  // Earlier rows held one encrypted OpenAI key. Never route it to other providers.
  if(typeof raw==='string') return {openai:{key:raw,enabled:true}};
  if(raw.version!==2) throw new Error('Yapay zekâ bağlantı biçimi geçersiz.');
  const result:Credentials={};
  for(const id of providers) {
    const token=raw.keys[id];
    if(token) result[id]=openConnectionSecret(context+':'+id,token);
  }
  return result;
}

// Keep the quoted credits and provider routing coherent through reservation.
// The lock ends at transaction commit, before the external model request.
export async function platformAiOffers(tx:Tx){
  await tx.$queryRaw`SELECT pg_advisory_xact_lock_shared(110725, 1)::text`;
  const [row]=await tx.$queryRaw<{prices:StoredPrice[]|null}[]>`SELECT onboarding_ai_prices() AS prices`;
  return row?.prices ? catalog(row.prices).filter(p=>p.enabled&&p.providerEnabled&&p.feature!=='assistant')
    .map(({providerEnabled:_,...offer})=>offer) : [];
}
// Omit provider only for readiness checks. A request for an explicit provider
// must never fall back to another provider's API credential.
export async function platformAiConnection(tx:Tx,branchId:string,provider?:AiProvider){
  const [row]=await tx.$queryRaw<Pick<Row,'managed'|'sealed'>[]>`SELECT * FROM onboarding_ai_config(${branchId}::uuid)`;
  if(!row) return;
  if(row.managed) {
    let values:Credentials;
    try {values=unpack(row.sealed)} catch {return}
    const id=provider ?? providers.find(p=>values[p]?.enabled);
    if(id && values[id]?.enabled) return values[id];
    return;
  }
  // k4-sadakat (5): panel yönetilmiyorsa ortam anahtarı, sürücüyle aynı kuraldan (ai/platform-key.ts).
  if(process.env.POS_ONBOARDING_AI_ENABLED!=='true') return;
  const id=provider ?? builtins.find(p=>envPlatformKey(p));
  const key=id && !isCustom(id) ? envPlatformKey(id) : undefined;
  return key ? {key,enabled:true} : undefined;
}
/**
 * k4-sadakat (5): sürücünün panel okuması. Mühür açılamazsa panel yok sayılır
 * (sürücü ortam anahtarına düşer); hata metnine anahtar yazılmaz.
 */
export async function platformPanelKeys(tx:Tx):Promise<PanelKeys|null>{
  const [row]=await tx.$queryRaw<Pick<Row,'managed'|'sealed'>[]>`SELECT * FROM platform_ai_key_sealed()`;
  if(!row) return null;
  if(!row.managed) return {managed:false,keys:{}};
  try {
    const values=unpack(row.sealed);
    return {managed:true,keys:Object.fromEntries(builtins.flatMap(id=>values[id]?[[id,{key:values[id]!.key,enabled:values[id]!.enabled}]]:[]))};
  } catch {return null}
}
/**
 * Müşterinin asistanda seçebileceği modeller: HQ'da açık, sağlayıcısı ve hizmeti
 * açık olanlar. Katalog bütün hesaplarda aynıdır; fiyat işlevi yalnız bir hesap
 * bağlamı ister, bu yüzden hiçbir hesaba ait olmayan sıfır kimlikle okunur.
 */
export const CATALOG_CONTEXT = {accountId:'00000000-0000-0000-0000-000000000000'};
export type AssistantOffer = {provider:typeof builtins[number];id:string;label:string;multiplier:number};
export async function platformAssistantOffers(tx:Tx):Promise<AssistantOffer[]>{
  const [row]=await tx.$queryRaw<{prices:StoredPrice[]|null}[]>`SELECT onboarding_ai_prices() AS prices`;
  const open=(row?.prices ?? []).filter(p=>p.feature==='assistant'&&p.serviceEnabled);
  if(!open.length) return [];
  return catalog(open).flatMap(p=>p.enabled&&p.providerEnabled&&!isCustom(p.provider)
    ? [{provider:p.provider,id:p.id,label:p.label,multiplier:p.credits}] : []);
}
export async function platformAiKey(tx:Tx,branchId:string,provider?:AiProvider){
  return (await platformAiConnection(tx,branchId,provider))?.key;
}
async function current(tx:Tx,lock=false){
  if(lock) await tx.$queryRaw`SELECT pg_advisory_xact_lock(110725, 1)::text`;
  const [row]=lock?await tx.$queryRaw<Row[]>`SELECT * FROM platform_ai_settings WHERE id=1 FOR UPDATE`
                  :await tx.$queryRaw<Row[]>`SELECT * FROM platform_ai_settings WHERE id=1`;
  let values:Credentials;
  try {
    // k4-sadakat (5): yönetilmeyen panelde ortam anahtarları sürücüyle aynı kuraldan gelir.
    values=row.managed ? unpack(row.sealed) : onboardingPlatformKeys(builtins,{managed:false,keys:{}}) as Credentials;
  } catch {
    throw new ConflictException('Kayıtlı anahtarlar açılamadı. Sunucunun şifreleme anahtarını kontrol edin.');
  }
  return {row,values};
}
async function describe(tx:Tx){
  const {row,values}=await current(tx);
  const details=providers.filter(id=>!isCustom(id)||values[id]).map(id=>{
    const item=values[id];
    return {id,...(isCustom(id)?{name:item?.name,baseUrl:item?.baseUrl}:{}),configured:!!item,enabled:!!item?.enabled,hint:secretHint(item?.key),
      source:item?(row.managed?'panel':'environment'):'none'};
  });
  const checks=await tx.platformAuditLog.findMany({
    where:{action:'ai.probe_result'},take:60,orderBy:{createdAt:'desc'},select:{meta:true,createdAt:true},
  });
  const recentChecks=checks.map(({meta,createdAt})=>{
    const {model,provider,revision,code}=meta as Record<string,unknown>;
    return {model,provider,revision,code,createdAt};
  });
  const primary=details.find(p=>p.enabled)??details.find(p=>p.configured);
  const models=catalog(row.offers);
  return {configured:!!primary,enabled:!!primary?.enabled&&(row.managed?row.enabled:process.env.POS_ONBOARDING_AI_ENABLED==='true'),
    source:primary?.source??'none',hint:primary?.hint??null,models:models.map(({providerEnabled:_,providerName,providerRevision,...m})=>m),
    // Ayrı alan: `models` olduğu gibi geri kaydedilebilmeli.
    suggestions:Object.fromEntries(models.flatMap(m=>{const s=m.provider==='openai'&&m.feature!=='style'?suggestedCredits(m.id):null;return s?[[m.id,s]]:[]})),
    providers:details,revision:row.revision,recentChecks};
}

function updateKeys(body: Settings, previous: Credentials): Credentials {
  if (!body.providers) {
    // A pre-upgrade editor must not remove other configured keys on save.
    if(customIds.some(id=>previous[id]) || previous.claude || previous.gemini || body.models.some(m=>m.provider && m.provider!=='openai'))
      throw new ConflictException('Sağlayıcı listesi değişti. Ayarları yenileyin.');
    const key=body.apiKey || previous.openai?.key;
    return key ? {openai:{key,enabled:true}} : {};
  }
  const ids=new Set(body.providers.map(p=>p.id));
  if(customIds.some(id=>previous[id]&&!ids.has(id)))
    throw new ConflictException('Özel bağlantılar değişti. Ayarları yenileyin.');
  if(body.apiKey || ids.size!==body.providers.length || builtins.some(id=>!ids.has(id)))
    throw new BadRequestException('Her sağlayıcı için bir ayar gönderin.');
  const result:Credentials={};
  for(const p of body.providers){
    if(p.remove){
      if(p.enabled || p.apiKey) throw new BadRequestException('Anahtarı kaldırmadan önce sağlayıcıyı kapatın.');
      continue;
    }
    if(isCustom(p.id)){
      const name=p.name?.trim();
      if(!name || /[\x00-\x1f\x7f]/.test(name) || looksSecret.test(name) || !p.baseUrl || looksSecret.test(p.baseUrl))
        throw new BadRequestException('Özel sağlayıcının adı ve HTTPS adresi gerekli.');
      const baseUrl=normalizeBaseUrl(p.baseUrl);
      const prior=previous[p.id];
      const key=p.apiKey ?? prior?.key;
      if(!key || !/^[!-~]{20,260}$/.test(key))
        throw new BadRequestException('Özel sağlayıcı için geçerli bir anahtar girin.');
      if(prior && prior.baseUrl!==baseUrl && key===prior.key)
        throw new BadRequestException('Adres değişti. Yeni sağlayıcı için farklı bir anahtar girin.');
      result[p.id]={name,baseUrl,key,enabled:p.enabled};
      continue;
    }
    if(p.name!==undefined || p.baseUrl!==undefined) throw new BadRequestException('Yerleşik sağlayıcının adresi değiştirilemez.');
    if(p.apiKey && !keyPatterns[p.id].test(p.apiKey)) throw new BadRequestException('Anahtar biçimi sağlayıcıyla uyuşmuyor.');
    const key=p.apiKey ?? previous[p.id]?.key;
    if(!key && p.enabled) throw new BadRequestException('Etkin sağlayıcı için anahtar gerekiyor.');
    if(key) result[p.id]={key,enabled:p.enabled};
  }
  const namesUsed=new Set<string>(builtins);
  for(const id of customIds){
    const name=result[id]?.name?.normalize('NFKC').toLowerCase();
    if(!name) continue;
    if(namesUsed.has(name)) throw new BadRequestException('Her bağlantıya ayrı bir ad verin.');
    namesUsed.add(name);
  }
  const visible=[...body.models.flatMap(m=>[m.id,m.label??'']),...Object.values(result).flatMap(p=>[p.name??'',p.baseUrl??''])];
  for(const [id,item] of Object.entries(result)){
    if(isCustom(id as AiProvider) && providers.some(other=>other!==id && (previous[other]?.key===item.key || result[other]?.key===item.key)))
      throw new BadRequestException('Her özel bağlantı için ayrı bir anahtar kullanın.');
  }
  if([...Object.values(previous),...Object.values(result)].some(item=>visible.some(v=>v.toLowerCase().includes(item.key.toLowerCase()))))
    throw new BadRequestException('Görünür alanlara anahtar yazmayın.');
  return result;
}

const hosts: Record<typeof builtins[number], string> = {
  openai:'api.openai.com', claude:'api.anthropic.com', gemini:'generativelanguage.googleapis.com',
};
async function checkProvider(id:AiProvider,key:string,model:string,baseUrl?:string) {
  // Dışarıya kapalı kurulumda doğru anahtar da yanıt alamaz: "anahtar yanlış" sanılmasın.
  if(isCustom(id) ? !!baseUrl && egressClosed(new URL(baseUrl).hostname) : egressClosed(hosts[id])) return 'CLOSED';
  if(isCustom(id)){
    if(!baseUrl) return 'MISSING_KEY';
    try{
      const {status,data}=await compatibleRequest(baseUrl,key,'/models/'+encodeURIComponent(model));
      if(status===401||status===403) return 'AUTH';
      if(status===404) return 'NOT_FOUND';
      if(status===429) return 'RATE_LIMIT';
      if(status!==200) return 'PROVIDER';
      return (data as {id?:string}|null)?.id===model?'OK':'INVALID_RESPONSE';
    } catch {return 'NETWORK';}
  }
  const code=encodeURIComponent(model.split(':')[0]);
  const headers: Record<string,string> = {};
  let url:string;
  if(id==='claude'){
    headers['x-api-key']=key;
    headers['anthropic-version']='2023-06-01';
    url='https://api.anthropic.com/v1/models/'+code;
  } else if(id==='gemini'){
    headers['x-goog-api-key']=key;
    url='https://generativelanguage.googleapis.com/v1beta/models/'+code;
  } else {
    headers.Authorization='Bearer '+key;
    url='https://api.openai.com/v1/models/'+code;
  }
  try {
    const res=await fetch(url,{headers,signal:AbortSignal.timeout(6000),redirect:'error'});
    if (!res.ok) {
      await res.body?.cancel();
      if (res.status===401 || res.status===403) return 'AUTH';
      if (res.status===404) return 'NOT_FOUND';
      return res.status===429 ? 'RATE_LIMIT' : 'PROVIDER';
    }
    // Never count an empty 200, proxy login page or another model as verified.
    const reader=res.body?.getReader();
    if (!reader) return 'INVALID_RESPONSE';
    const parts:Buffer[]=[];
    let size=0;
    for (;;) {
      const {done,value}=await reader.read();
      if(done) break;
      size+=value.byteLength;
      if(size>131072) {await reader.cancel();return 'INVALID_RESPONSE';}
      parts.push(Buffer.from(value));
    }
    let data;
    try {data=JSON.parse(Buffer.concat(parts).toString('utf8'));} catch {return 'INVALID_RESPONSE';}
    const expected=model.split(':')[0];
    const matches=id==='gemini'? data?.name==='models/'+expected : data?.id===expected;
    return matches?'OK':'INVALID_RESPONSE';
  } catch {return 'NETWORK'}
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
  async save(@CurrentPlatformAdmin() actor:PlatformActor,@Body() body:Settings){
    const saved=await this.db.run(actor,async tx=>{
      const {row,values}=await current(tx,true);
      if(row.revision!==body.revision)throw new ConflictException('Ayarlar değişti. Sayfayı yenileyin.');
      const next:Credentials=updateKeys(body,values);
      const prices=validateModels(body.models).map(m=>{
        const item=next[m.provider];
        if(isCustom(m.provider) && !item) throw new BadRequestException('Kaldırılan bağlantının modellerini de kaldırın.');
        return {...m,providerEnabled:!!item?.enabled,serviceEnabled:body.enabled,
          ...(isCustom(m.provider)?{providerName:item?.name,providerRevision:row.revision+1}:{})};
      });
      if(body.enabled&&!prices.some(m=>m.enabled&&m.providerEnabled))
        throw new BadRequestException('Etkinleştirmek için anahtar ve açık bir model gerekiyor.');
      const sealed=pack(next);
      const hint=secretHint(next.openai?.key);
      await tx.$executeRaw`UPDATE platform_ai_settings SET managed=true, enabled=${body.enabled},
        sealed=${sealed},hint=${hint},offers=${JSON.stringify(prices)}::jsonb,revision=revision+1 WHERE id=1`;
      await platformAudit(tx,actor.userId,{action:'ai.saved',meta:{
        enabled:body.enabled, prices,revision:row.revision+1,
        providers:providers.map(id=>({id,enabled:!!next[id]?.enabled,configured:!!next[id],keyChanged:values[id]?.key!==next[id]?.key})),
      }});
      return describe(tx);
    });
    await panelChanged();
    return saved;
  }
  @Delete('ai-settings') @PlatformOnly('ADMIN') @Header('Cache-Control','no-store')
  async remove(@CurrentPlatformAdmin() actor:PlatformActor){
    const saved=await this.db.run(actor,async tx=>{
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(110725, 1)::text`;
      await tx.$executeRaw`UPDATE platform_ai_settings SET managed=true,enabled=false,sealed=NULL,hint=NULL,
        offers=COALESCE((SELECT jsonb_agg(m||'{"serviceEnabled":false}'::jsonb) FROM jsonb_array_elements(offers) AS m
          WHERE coalesce(m->>'provider','openai') NOT LIKE 'custom%'),'[]'::jsonb),revision=revision+1 WHERE id=1`;
      await platformAudit(tx,actor.userId,{action:'ai.removed'});
      return describe(tx);
    });
    await panelChanged();
    return saved;
  }
  /** Kayıtlı anahtarın eriştiği güncel modeller; model kimliği elle aranmasın. */
  @Post('ai-settings/models') @HttpCode(200) @PlatformOnly('ADMIN') @Header('Cache-Control','no-store')
  @RateLimit({name:'platform-ai-models',limit:10,windowSec:60,by:['user']})
  async models(@CurrentPlatformAdmin() actor:PlatformActor,@Body() {provider}:ListModels){
    const key=await this.db.run(actor,async tx=>{
      const {values}=await current(tx);
      await platformAudit(tx,actor.userId,{action:'ai.models_listed',meta:{provider}});
      return values[provider]?.key;
    });
    const none=(code:string)=>({ok:false,code,models:[]});
    if(!key) return none('MISSING_KEY');
    if(egressClosed(hosts[provider])) return none('CLOSED');
    try {
      const ids=await new OwnKeyClient(provider,key,'').listModels();
      return {ok:true,code:'OK',models:ids.filter(id=>id.length<=64&&names[provider].test(id)&&!notText.test(id))
        .map(id=>({id,suggested:provider==='openai'?suggestedCredits(id):null}))};
    } catch(e) {
      const code=e instanceof OwnKeyError?e.code:'';
      return none(code==='INVALID_KEY'?'AUTH':code==='RATE_LIMITED'?'RATE_LIMIT':code==='UNREACHABLE'?'NETWORK':code==='EMPTY_RESPONSE'?'INVALID_RESPONSE':'PROVIDER');
    }
  }
  @Post('ai-settings/test') @HttpCode(200) @PlatformOnly('ADMIN') @Header('Cache-Control','no-store')
  @RateLimit({name:'platform-ai-test',limit:4,windowSec:60,by:['user']})
  async test(@CurrentPlatformAdmin() actor:PlatformActor,@Body() body:TestProvider){
    const id=body.provider??'openai';
    const result=await this.db.run(actor,async tx=>{
      const {row,values}=await current(tx);
      if(body.revision!==undefined && body.revision!==row.revision)
        throw new ConflictException('Bağlantı değişti. Ayarları yenileyin.');
      const models=catalog(row.offers).filter(m=>m.provider===id);
      const model=body.model===undefined ? (models.find(m=>m.enabled)??models[0]) : models.find(m=>m.id===body.model);
      if(!model) throw new BadRequestException('Bu sağlayıcı için kayıtlı bir model seçin.');
      await platformAudit(tx,actor.userId,{action:'ai.tested',meta:{provider:id,model:model.id,revision:row.revision}});
      return {key:values[id]?.key,baseUrl:values[id]?.baseUrl,model:model.id,revision:row.revision};
    });
    const code=result.key ? await checkProvider(id,result.key,result.model,result.baseUrl) : 'MISSING_KEY';
    const revision=result.revision;
    const changed=await this.db.run(actor,async tx=>{
      const {row,values}=await current(tx,true);
      const stale=row.revision!==revision || values[id]?.key!==result.key;
      await platformAudit(tx,actor.userId,{action:'ai.probe_result',meta:{
        provider:id,model:result.model,revision,code:stale?'STALE':code,
      }});
      return stale;
    });
    if(changed) throw new ConflictException('Test sırasında bağlantı değişti. Ayarları yenileyin.');
    return {ok:code==='OK',code};
  }
  @Get('accounts/:id/ai-credits') @PlatformOnly('ADMIN') @Header('Cache-Control','no-store')
  credits(@CurrentPlatformAdmin() actor:PlatformActor,@Param('id',ParseUUIDPipe) id:string){
    return this.summary(actor,id);
  }
  @Post('accounts/:id/ai-credits') @HttpCode(200) @PlatformOnly('ADMIN') @Header('Cache-Control','no-store')
  grant(@CurrentPlatformAdmin() actor:PlatformActor,@Param('id',ParseUUIDPipe) id:string,@Body() body:Grant){
    if(body.reason.trim().length<10 || looksSecret.test(body.reason)) throw new BadRequestException('Geçerli bir açıklama girin.');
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
      const usage=await tx.$queryRaw<{
        branchId:string;branchName:string|null;provider:string|null;providerName:string|null;providerRevision:number|null;
        feature:string;model:string;credits:number;operations:number
      }[]>`
        SELECT branch_id AS "branchId",branch_name AS "branchName",provider,
          provider_name AS "providerName",provider_revision AS "providerRevision",
          feature,model,SUM(credits)::float8 AS credits,count(*)::int AS operations
        FROM ai_setup_holds WHERE account_id=${accountId}::uuid AND period=${wallet.period} AND state='charged'
        GROUP BY branch_id,branch_name,provider,provider_name,provider_revision,feature,model
        ORDER BY credits DESC,branch_id,feature,model,provider,provider_revision,branch_name,provider_name`;
      return {active,monthlyCredits,balance:wallet.balance,period:wallet.period,reserved:wallet.reserved,usage,grants};
    });
  }
}
