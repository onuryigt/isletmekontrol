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

export async function fieldReport(tx:Tx,accountId:string,branchId:string) {
  const rows=await tx.$queryRaw<Result[]>`
    SELECT f.task AS key,f.status,f.revision,f.checked_at AS "checkedAt",l.stage FROM pos_field_checks f
    LEFT JOIN pos_channel_labs l ON (l.account_id,l.branch_id,l.platform)=(f.account_id,f.branch_id,f.task)
    WHERE f.account_id=${accountId}::uuid AND f.branch_id=${branchId}::uuid`;
  return applyFieldScope(renderReport(rows), await settings(tx, {accountId,branchId}));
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
  return new Map(branchIds.map(id => [id, renderReport(grouped.get(id) ?? [])]));
}

function renderReport(rows:Result[]) {
  return tasks.map(([key,title,required])=>{
    const r=rows.find(row=>row.key===key);
    const channel=marketplaces.includes(key);
    const status=channel && r?.status==='passed' && !acceptsStagePass(r.stage) ? 'pending' as const : r?.status??'pending';
    return {key,title,required,status,revision:r?.revision??0,checkedAt:status==='pending'?null:r?.checkedAt??null,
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
