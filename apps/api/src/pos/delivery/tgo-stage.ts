import { BadGatewayException, ServiceUnavailableException } from '@nestjs/common';
import { IsIn, IsInt, IsString, Matches, Max, Min } from 'class-validator';
import type { Scope } from './drivers';
import { parseTgoPackage } from './tgo-package';

export class TgoRead {
  @IsIn(['TRENDYOL','GETIR']) platform!: 'TRENDYOL'|'GETIR';
  @IsInt() @Min(1) @Max(2147483646) revision!: number;
  @IsString() @Matches(/^[a-zA-Z0-9]{64}$/) packageId!: string;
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

// A supplier key alone can see sibling stores. Bind each test store to exactly one tenant branch.
function binding(scope:Scope, env:NodeJS.ProcessEnv) {
  if (env.TGO_STAGE_READ!=='1' || env.NODE_ENV==='production' || env.POS_DEMO==='local' || env.POS_MAC_DEMO==='1') return;
  try {
    const rows:Binding[] = JSON.parse(env.TGO_STAGE_BINDINGS ?? '[]');
    if (!Array.isArray(rows) || !rows.every(valid)) return;
    const matches = rows.filter(r=>r.accountId===scope.accountId && r.branchId===scope.branchId);
    if (matches.length!==1) return;
    const [selected] = matches;
    if (rows.some(r=>r!==selected && r.supplierId===selected.supplierId && r.storeId===selected.storeId)) return;
    return selected;
  } catch { return; }
}

export const hasTgoStage = (scope:Scope, env=process.env) => !!binding(scope,env);

async function readJson(res:Response) {
  if (res.status!==200 || !res.body || !/^application\/json(?:;|$)/i.test(res.headers.get('content-type')??'')) {
    await res.body?.cancel();
    throw Error();
  }
  const reader=res.body.getReader();
  const chunks:Uint8Array[]=[];
  let size=0;
  for (;;) {
    const {done,value}=await reader.read();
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
  try {
    if (!/^[a-zA-Z0-9]{64}$/.test(dto.packageId)) throw Error();
    const url='https://stageapi.tgoapis.com/integrator/order/meal/suppliers/'+b.supplierId+'/packages/'+dto.packageId;
    const res=await transport(url,{method:'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000),headers:{
      Accept:'application/json',Authorization:'Basic '+Buffer.from(b.key+':'+b.secret).toString('base64'),
      'User-Agent':b.supplierId+' - '+b.agent,'x-agentname':b.agent,'x-executor-user':b.executor,
    }});
    const raw=await readJson(res);
    const data=Array.isArray(raw?.content) && raw.content.length===1 && raw.totalCount===1 ? raw.content[0] : raw;
    if (data?.testPackage!==true || data.id!==dto.packageId || ![b.supplierId,Number(b.supplierId)].includes(data.supplierId) ||
        !(dto.platform==='GETIR' ? data.appName==='Galaxy' : dto.platform==='TRENDYOL' && ['TrendyolGo','Trendyol'].includes(data.appName))) throw Error();
    const parsed=parseTgoPackage(data,b.storeId);
    return {branchId:scope.branchId,platform:dto.platform,revision:dto.revision,status:parsed.status,
      units:parsed.lines.reduce((sum,l)=>sum+l.quantity,0),total:parsed.total,payment:parsed.payment,courier:parsed.courier};
  } catch {
    throw new BadGatewayException('Test paketi doğrulanamadı. Kanalı, mağazayı, paket kimliğini ve erişim yetkisini kontrol edin.');
  }
}
