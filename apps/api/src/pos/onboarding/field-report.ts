import { acceptsStagePass } from '../delivery/channel-mode';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { IsIn, IsInt, Max, Min } from 'class-validator';
import type { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import type { Tx } from '../../db/prisma.service';
import { marketplaces } from '../delivery/bridge';
import { adminScope, settings, type Settings } from '../delivery/settings';

const tasks = [
  ['login','Kasayı yeniden açınca doğru şube geldi ve personel kendi PIN’iyle girdi.',true],
  ['price','Fiyat, porsiyon, ekstra malzeme ve KDV menüyle eşleşti.',true],
  ['kitchen','Ürün notu ve iptal doğru mutfak istasyonuna bir kez ulaştı.',false],
  ['printer','Yazıcı kesintisi sonrası bekleyen çıktı doğru cihaza bir kez gitti.',false],
  ['payment','Deneme tahsilatı bir kez kaydedildi. İade sonrası net tutar doğru.',true],
  ['recovery','Kesintiden sonra ödeme sonucu kontrol edildi. Çift tahsilat oluşmadı.',true],
  ['fiscal','Yetkili test cihazında ÖKC fişi ve banka sonucu eşleşti.',false],
  ['history','Önceki POS ile kapanmış günün satış, iade ve fiş sayıları eşleşti.',false],
  ['customers','Aktarılan müşteri ve adresler karşılaştırıldı. Tekrar yükleme mükerrer kayıt açmadı.',false],
  ['caller','İzinli deneme araması doğru kasada bir kez göründü.',false],
  ['courier','Kurye atama, geri alma, teslimat ve tahsilat tutarları doğrulandı.',false],
  ['YEMEKSEPETI','Yemeksepeti test siparişi, durum bildirimi ve iptal doğrulandı.',false],
  ['GETIR','GetirYemek test siparişi, durum bildirimi ve iptal doğrulandı.',false],
  ['MIGROS','Migros Yemek test siparişi, durum bildirimi ve iptal doğrulandı.',false],
  ['TRENDYOL','Trendyol Yemek test siparişi, durum bildirimi ve iptal doğrulandı.',false],
  ['closing','Gün sonu kasa sayımı, iade ve tahsilat toplamları kuruşuna eşleşti.',true],
  ['fallback','Bekleyen işlemler uzlaştırıldı ve eski sisteme dönüş provası tamamlandı.',true],
] as const;
const states=['passed','failed','pending','unused'] as const;
type Result={key:string;status:typeof states[number];revision:number;checkedAt:Date;stage?:string};
export class FieldDecision {
  @IsIn(tasks.map(t=>t[0])) key!:string;
  @IsIn(states) status!:Result['status'];
  @IsInt() @Min(0) @Max(2147483646) revision!:number;
}

// Device replacement invalidates the old operator's pass. Never discard a failure
// or its revision. Batch the same scope for the branch and the support console.
async function hardwareScope(tx: Tx, accountId: string, branchIds: string[]) {
  const data = await tx.$queryRaw<{ branchId: string; task: string; since: Date | null }[]>`
    SELECT branch_id AS "branchId", task, max(since) AS since FROM (
      SELECT branch_id, 'printer' AS task, created_at AS since FROM pos_printers
      WHERE account_id=${accountId}::uuid AND branch_id=ANY(${branchIds}::uuid[]) AND archived_at IS NULL AND kind='PRINTER'
      UNION ALL
      SELECT branch_id, 'kitchen', created_at FROM pos_printers
      WHERE account_id=${accountId}::uuid AND branch_id=ANY(${branchIds}::uuid[]) AND archived_at IS NULL
        AND (kind='KDS' OR station_id IS NOT NULL)
      UNION ALL
      SELECT branch_id, 'caller', paired_at FROM pos_caller_devices
      WHERE account_id=${accountId}::uuid AND branch_id=ANY(${branchIds}::uuid[]) AND revoked_at IS NULL
        AND token_hash IS NOT NULL AND paired_at IS NOT NULL
      UNION ALL
      SELECT branch_id, 'fiscal', NULL FROM pos_fiscal_devices
      WHERE account_id=${accountId}::uuid AND branch_id=ANY(${branchIds}::uuid[])
      UNION ALL
      SELECT branch_id, 'login', paired_at FROM pos_terminals
      WHERE account_id=${accountId}::uuid AND branch_id=ANY(${branchIds}::uuid[]) AND revoked_at IS NULL
        AND token_hash IS NOT NULL AND paired_at IS NOT NULL
    ) equipment GROUP BY branch_id,task`;
  const result = new Map<string,Map<string,Date|null>>();
  for (const { branchId,task,since } of data) {
    const group = result.get(branchId) ?? new Map<string,Date|null>();
    group.set(task,since);
    result.set(branchId,group);
  }
  return result;
}

export async function fieldReport(tx:Tx,accountId:string,branchId:string) {
  const reports = await fieldReports(tx,accountId,[branchId]);
  return applyFieldScope(reports.get(branchId) ?? [], await settings(tx,{accountId,branchId}));
}

export async function fieldReports(tx:Tx,accountId:string,branchIds:string[]) {
  const rows=await tx.$queryRaw<(Result & {branchId:string})[]>`
    SELECT f.branch_id AS "branchId",f.task AS key,f.status,f.revision,f.checked_at AS "checkedAt",l.stage FROM pos_field_checks f
    LEFT JOIN pos_channel_labs l ON (l.account_id,l.branch_id,l.platform)=(f.account_id,f.branch_id,f.task)
    WHERE f.account_id=${accountId}::uuid AND f.branch_id=ANY(${branchIds}::uuid[])`;
  const grouped = new Map<string, Result[]>();
  for (const row of rows) {
    const group = grouped.get(row.branchId) ?? [];
    group.push(row);
    grouped.set(row.branchId, group);
  }
  const hardware = await hardwareScope(tx,accountId,branchIds);
  return new Map(branchIds.map(id => [id, renderReport(grouped.get(id) ?? [], hardware.get(id))]));
}

function renderReport(rows:Result[], hardware?: Map<string,Date|null>) {
  return tasks.map(([key,title,required])=>{
    const r=rows.find(row=>row.key===key);
    const channel=marketplaces.includes(key);
    const since = hardware?.get(key);
    const replaced = since && r?.status==='passed' && (!r.checkedAt || r.checkedAt < since);
    const skipped = hardware?.has(key) && r?.status==='unused';
    const unverified = channel && r?.status==='passed' && !acceptsStagePass(r.stage);
    const status = replaced || skipped || unverified ? 'pending' as const : r?.status??'pending';
    return {key,title,required:required || !!hardware?.has(key),status,revision:r?.revision??0,checkedAt:status==='pending'?null:r?.checkedAt??null,
      ...(channel?{stagePassed:acceptsStagePass(r?.stage)}:{})};
  });
}

function activeTask(key:string, cfg:Settings) {
  return key==='courier' ? cfg.branch?.assign===true : marketplaces.includes(key) && cfg.platforms?.[key]?.enabled===true;
}

export function applyFieldScope(rows:ReturnType<typeof renderReport>,cfg:Settings) {
  return rows.map(row=>{
    if (!activeTask(row.key,cfg)) return row;
    return {...row,required:true,...(row.status==='unused'?{status:'pending' as const,checkedAt:null}:{})};
  });
}

export async function recordField(tx:Tx,access:Access,id:string,dto:FieldDecision){
  const {accountId,branchId}=await adminScope(tx,access,id);
  const {key,status,revision}=dto;
  if (marketplaces.includes(key)) {
    const cfg=await settings(tx,{accountId,branchId},true);
    if (status==='passed') {
      const [row]=await tx.$queryRaw<{revision:number;stage:string|null}[]>`
        SELECT f.revision, l.stage FROM pos_field_checks f LEFT JOIN pos_channel_labs l
          ON (l.account_id,l.branch_id,l.platform)=(f.account_id,f.branch_id,f.task)
        WHERE f.account_id=${accountId}::uuid AND f.branch_id=${branchId}::uuid AND f.task=${key}`;
      if ((row?.revision??0)!==revision) throw new ConflictException('Saha sonucu değişti. Listeyi yenileyin.');
      if (!activeTask(key,cfg) || !acceptsStagePass(row?.stage))
        throw new BadRequestException('Önce kanalı açın ve entegrasyon test merkezinde yerel ve resmî testleri tamamlayın.');
    }
  }
  if(status==='unused'&&tasks.some(([k,,required])=>k===key&&required))
    throw new BadRequestException('Temel kontroller kapsam dışında bırakılamaz.');
  if (status==='unused' && (await hardwareScope(tx,accountId,[branchId])).get(branchId)?.has(key))
    throw new BadRequestException('Şubede tanımlı cihazın saha testi kapsam dışında bırakılamaz.');
  if (status==='unused' && activeTask(key,await settings(tx,{accountId,branchId},true)))
    throw new BadRequestException('Etkin kanal veya kurye ataması kapsam dışında bırakılamaz.');
  // A delayed first write must never overwrite a newer observation from another station.
  const changed=revision===0
    ? await tx.$executeRaw`INSERT INTO pos_field_checks(account_id,branch_id,task,status,revision)
        VALUES(${accountId}::uuid,${branchId}::uuid,${key},${status},1) ON CONFLICT DO NOTHING`
    : await tx.$executeRaw`UPDATE pos_field_checks SET status=${status},revision=revision+1,checked_at=clock_timestamp()
        WHERE account_id=${accountId}::uuid AND branch_id=${branchId}::uuid AND task=${key} AND revision=${revision}`;
  if(changed!==1) throw new ConflictException('Sonuç değişti. Listeyi yenileyip tekrar kontrol edin.');
  await audit(tx,access,{action:'pos.field_checked',entityType:'branch',entityId:branchId,meta:{key,status,revision:revision+1}});
  return {branchId,items:await fieldReport(tx,accountId,branchId)};
}
