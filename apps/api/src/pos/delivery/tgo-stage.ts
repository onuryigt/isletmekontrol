import { selectTestOrder } from './tgo-window';
import { localChannelLab } from './channel-mode';
import { BadGatewayException, BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { IsIn, IsInt, IsString, Matches, Max, Min, ValidateIf } from 'class-validator';
import type { Scope } from './drivers';
import { parseTgoPackage } from './tgo-package';
import { tmsg } from '../../i18n/msg';

export class TgoRead {
  @IsIn(['TRENDYOL','GETIR']) platform!: 'TRENDYOL'|'GETIR';
  @IsInt() @Min(1) @Max(2147483646) revision!: number;
  @ValidateIf(o=>o.orderNumber===undefined || o.packageId!==undefined)
  @IsString() @Matches(/^[a-zA-Z0-9]{64}$/) packageId?: string;
  @ValidateIf(o=>o.packageId===undefined || o.orderNumber!==undefined)
  @IsString() @Matches(/^[0-9]{1,20}$/) orderNumber?: string;
}

type Binding = Scope & {
  supplierId:string; storeId:string; agent:string; executor:string; key:string; secret:string;
};
const digits = (s:unknown) => typeof s==='string' && /^[1-9][0-9]{0,14}$/.test(s);
const credential = (s:unknown) => typeof s==='string' && /^[!-~]{1,256}$/.test(s);
function valid(b:Binding) {
  return !!b && typeof b.accountId==='string' && typeof b.branchId==='string' &&
    digits(b.storeId) && digits(b.supplierId) && credential(b.key) && !b.key.includes(':') &&
    credential(b.secret) && credential(b.agent) && /^[a-zA-Z0-9]{1,30}$/.test(b.agent) &&
    credential(b.executor) && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(b.executor);
}

type AccessCheck = { state:'READY'; selected:Binding } |
  { state:'LOCAL_ONLY'|'DISABLED'|'INVALID'|'UNBOUND'|'CONFLICT' };

// Do not export bindings or details about other tenants to the setup panel.
function inspectBinding(scope:Scope, env:NodeJS.ProcessEnv):AccessCheck {
  if (localChannelLab(env)) return {state:'LOCAL_ONLY'};
  if (env.NODE_ENV==='production' || env.TGO_STAGE_READ!=='1') return {state:'DISABLED'};
  try {
    const rows:Binding[] = JSON.parse(env.TGO_STAGE_BINDINGS ?? '[]');
    if (!Array.isArray(rows) || !rows.every(valid)) return {state:'INVALID'};
    const matches = rows.filter(r=>r.accountId.toLowerCase()===scope.accountId.toLowerCase() &&
      r.branchId.toLowerCase()===scope.branchId.toLowerCase());
    if (!matches.length) return {state:'UNBOUND'};
    const [selected] = matches;
    if (matches.length!==1 || rows.some(r=>r!==selected && r.supplierId===selected.supplierId && r.storeId===selected.storeId))
      return {state:'CONFLICT'};
    return {state:'READY',selected};
  } catch { return {state:'INVALID'}; }
}

export const tgoAccess = (scope:Scope, env=process.env) => inspectBinding(scope,env).state;
export const hasTgoStage = (scope:Scope, env=process.env) => tgoAccess(scope,env)==='READY';

function binding(scope:Scope, env:NodeJS.ProcessEnv) {
  const check=inspectBinding(scope,env);
  return check.state==='READY' ? check.selected : undefined;
}

const stageErrors = {
  TGO_WINDOW: 'Liste eksik veya tek sayfaya sığmıyor. Paket kimliğiyle sorgulayın.',
  TGO_STAGE_IP: 'Test sunucusunun ağ çıkış IP adresi için sağlayıcı yetkisini kontrol edin.',
  TGO_AUTH: 'Test mağazası erişimini ve çıkış IP yetkisini kontrol edin.',
  TGO_NOT_FOUND: 'Test paketi bulunamadı. Paket kimliğini ve seçili mağazayı kontrol edin.',
  TGO_LIMIT: 'Sorgu sınırına ulaşıldı. Bir süre bekleyip tekrar deneyin.',
  TGO_UNAVAILABLE: 'Test servisine ulaşılamadı. Bağlantıyı kontrol edip tekrar deneyin.',
  TGO_MISMATCH: 'Kanalı, mağazayı ve test paketinin içeriğini kontrol edin.',
} as const;
const stageFailure = (code: keyof typeof stageErrors) =>
  new BadGatewayException({ code, message: tmsg('Test paketi doğrulanamadı. {neden}', { neden: stageErrors[code] }) });

// Distinguish a connection interrupted while reading from malformed JSON.
// Do not forward an exception supplied by the upstream transport.
class InterruptedRead extends Error {}

async function readJson(res:Response) {
  if (!res.body || !/^application\/json(?:;|$)/i.test(res.headers.get('content-type')??'')) {
    await res.body?.cancel();
    throw Error();
  }
  const reader=res.body.getReader();
  const chunks:Uint8Array[]=[];
  let size=0;
  for (;;) {
    const {done,value}=await reader.read().catch(() => { throw new InterruptedRead(); });
    if (done) break;
    size+=value.length;
    if (size>512*1024) { await reader.cancel(); throw Error(); }
    chunks.push(value);
  }
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
}

export async function readTgoStage(scope:Scope,dto:TgoRead,env=process.env,transport=fetch) {
  const b=binding(scope,env);
  if (!b) throw new ServiceUnavailableException('Test mağazası bağlantısı tanımlanmadı.');
  const { orderNumber, packageId } = dto;
  if ((orderNumber===undefined)===(packageId===undefined) ||
      (orderNumber!==undefined && (typeof orderNumber!=='string' || !/^[0-9]{1,20}$/.test(orderNumber))) ||
      (packageId!==undefined && (typeof packageId!=='string' || !/^[a-zA-Z0-9]{64}$/.test(packageId))))
    throw new BadRequestException('Yalnız bir test paket kimliği veya sipariş numarası girin.');
  const until=Date.now(), from=until-15*60_000;
  const path=orderNumber===undefined ? '/'+packageId : '?'+new URLSearchParams({
    storeId:b.storeId, packageModificationStartDate:String(from), packageModificationEndDate:String(until),
    page:'0', size:'50',
  });
  let res: Response;
  try {
    const url='https://stageapi.tgoapis.com/integrator/order/meal/suppliers/'+b.supplierId+'/packages'+path;
    res=await transport(url,{method:'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000),headers:{
      Accept:'application/json',Authorization:'Basic '+Buffer.from(b.key+':'+b.secret).toString('base64'),
      'User-Agent':b.supplierId+' - '+b.agent,'x-agentname':b.agent,'x-executor-user':b.executor,
    }});
  } catch {
    throw stageFailure('TGO_UNAVAILABLE');
  }
  if (res.status !== 200) {
    void res.body?.cancel().catch(() => {});
    if (res.status === 401 || res.status === 403) throw stageFailure('TGO_AUTH');
    if (res.status === 404) throw stageFailure('TGO_NOT_FOUND');
    if (res.status === 429) throw stageFailure('TGO_LIMIT');
    if (res.status === 503) throw stageFailure('TGO_STAGE_IP');
    if (res.status === 408 || res.status >= 500) throw stageFailure('TGO_UNAVAILABLE');
    throw stageFailure('TGO_MISMATCH');
  }
  let raw;
  try { raw=await readJson(res); }
  catch (error) { throw stageFailure(error instanceof InterruptedRead ? 'TGO_UNAVAILABLE' : 'TGO_MISMATCH'); }
  try {
    let data: unknown;
    if (orderNumber!==undefined) {
      try {
        data=selectTestOrder(raw,{supplierId:b.supplierId,storeId:b.storeId,orderNumber,from,until});
      } catch (error) {
        if (error instanceof Error && (error.message==='TGO_WINDOW' || error.message==='TGO_NOT_FOUND'))
          throw stageFailure(error.message);
        throw error;
      }
    } else {
      data=Array.isArray(raw?.content) && raw.content.length===1 && raw.totalCount===1 ? raw.content[0] : raw;
    }
    const item=data as Record<string, unknown> | null;
    if (item?.testPackage!==true || (packageId!==undefined && item.id!==packageId) || (item.supplierId!==b.supplierId && item.supplierId!==Number(b.supplierId)) ||
        !(dto.platform==='GETIR' ? item.appName==='Galaxy' : dto.platform==='TRENDYOL' && (item.appName==='TrendyolGo'||item.appName==='Trendyol'))) throw Error();
    const parsed=parseTgoPackage(data,b.storeId);
    return {branchId:scope.branchId,platform:dto.platform,revision:dto.revision,status:parsed.status,
      units:parsed.lines.reduce((sum,l)=>sum+l.quantity,0),total:parsed.total,payment:parsed.payment,courier:parsed.courier};
  } catch (error) {
    if (error instanceof BadGatewayException) throw error;
    throw stageFailure('TGO_MISMATCH');
  }
}
