import { localChannelLab } from '../delivery/channel-mode';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { IsIn, IsInt, Max, Min } from 'class-validator';
import type { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import type { Tx } from '../../db/prisma.service';
import { marketplaces } from '../delivery/bridge';
import { runChannelLab } from '../delivery/channel-lab';
import { adminScope, invalidateField, settings } from '../delivery/settings';
import { tgoAccess } from '../delivery/tgo-stage';
import { LABELS } from '../delivery/workflow';
import { fieldReport } from './field-report';

const actions = ['run','stagePassed','stageFailed','reset'] as const;
export class ChannelDecision {
  @IsIn(marketplaces) platform!: string;
  @IsIn(actions) action!: typeof actions[number];
  @IsInt() @Min(0) @Max(2147483646) revision!: number;
}
type Row = {
  platform:string; revision:number; checks:Awaited<ReturnType<typeof runChannelLab>>;
  localAt:Date|null; stage:'pending'|'passed'|'failed'; stageAt:Date|null;
};

export async function channelReport(tx:Tx, access:Access, id:string, decision?:ChannelDecision) {
  const localOnly = localChannelLab();
  const scope = await adminScope(tx,access,id);
  const {accountId,branchId} = scope;
  // Share the branch lock with connection changes and field approval.
  const cfg = await settings(tx,scope,true);
  const rows = await tx.$queryRaw<Row[]>`
    SELECT platform,revision,checks,local_at AS "localAt",stage,stage_at AS "stageAt"
    FROM pos_channel_labs WHERE account_id=${accountId}::uuid AND branch_id=${branchId}::uuid`;
  const saved = new Map(rows.map(r=>[r.platform,r]));
  if (decision) {
    const {platform,revision,action} = decision;
    const current = saved.get(platform);
    if ((current?.revision ?? 0) !== revision)
      throw new ConflictException('Test sonucu değişti. Son durumu yenileyin.');
    if (action==='stagePassed' && localOnly)
      throw new BadRequestException('Yerel deneme paketinde resmî test başarısı kaydedilemez.');
    const stage = action==='stagePassed' ? 'passed' : action==='stageFailed' ? 'failed' : 'pending';
    const checks = action==='run' ? await runChannelLab(platform) : action==='reset' ? [] : current?.checks ?? [];
    if (stage!=='pending' && ((['GETIR','TRENDYOL'].includes(platform) && !checks.some(c=>c.key==='tgo_package')) || !current?.localAt || !checks.length || !checks.every(c=>c.passed)))
      throw new BadRequestException('Önce bu kanalın yerel kontrollerini tamamlayın.');
    const localAt = action==='run' ? new Date() : action==='reset' ? null : current!.localAt;
    const stageAt = stage==='pending' ? null : new Date();
    const next = {platform,revision:revision+1,checks,localAt,stage,stageAt} as Row;
    await tx.$executeRaw`INSERT INTO pos_channel_labs(account_id,branch_id,platform,revision,checks,local_at,stage,stage_at)
      VALUES(${accountId}::uuid,${branchId}::uuid,${platform},${next.revision},${JSON.stringify(checks)}::jsonb,${localAt},${stage},${stageAt})
      ON CONFLICT (account_id,branch_id,platform) DO UPDATE SET revision=EXCLUDED.revision,checks=EXCLUDED.checks,
        local_at=EXCLUDED.local_at,stage=EXCLUDED.stage,stage_at=EXCLUDED.stage_at`;
    await invalidateField(tx,scope,platform);
    await audit(tx,access,{action:'pos.channel_test',entityType:'branch',entityId:branchId,
      meta:{platform,action,revision:next.revision,failed:checks.filter(c=>!c.passed).map(c=>c.key)}});
    saved.set(platform,next);
  }
  const accessState = tgoAccess(scope);
  const fields = await fieldReport(tx,accountId,branchId);
  return {branchId,channels:marketplaces.map(platform=>{
    const r = saved.get(platform);
    const f = fields.find(row=>row.key===platform);
    const isTgo = platform==='GETIR'||platform==='TRENDYOL';
    const hiddenPass = localOnly && r?.stage==='passed';
    return {platform,localOnly,tgoConfigured:isTgo && accessState==='READY',...(isTgo ? {tgoAccess:accessState} : {}),
      label:platform==='GETIR'?'GetirYemek':LABELS[platform],enabled:!!cfg.platforms[platform]?.enabled,
      revision:r?.revision??0,checks:r?.checks??[],localAt:r?.localAt??null,stage:hiddenPass?'pending':r?.stage??'pending',
      stageAt:hiddenPass?null:r?.stageAt??null,field:f?.status??'pending',fieldAt:f?.checkedAt??null};
  })};
}
