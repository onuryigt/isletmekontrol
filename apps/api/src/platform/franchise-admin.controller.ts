import { Body, Controller, Get, Header, HttpCode, NotFoundException, Param, ParseUUIDPipe, Put } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsIn, IsString, Length } from 'class-validator';
import { audit } from '../audit/audit';
import { BUSINESS_MODELS, setBusinessModel, type BusinessModel } from '../accounts/business-model';
import { PrismaService } from '../db/prisma.service';
import { Edit } from '../modules/franchise.controller';
import { changeRule, lockFranchise } from '../modules/franchise-rules';
import { MODULES, isModuleKey } from '../modules/modules';
import { CurrentPlatformAdmin, PlatformOnly, type PlatformActor } from './decorators';
import { platformAudit } from './platform-audit';

class AdminChange extends Edit {
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @Length(12, 300) reason!: string;
}

class ModelChange {
  @IsIn(BUSINESS_MODELS) businessModel!: BusinessModel;
  /** Ekranda görülen tür; arada değiştiyse 409 döner. */
  @IsIn(BUSINESS_MODELS) expected!: BusinessModel;
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @Length(12, 300) reason!: string;
}

@Controller('platform/accounts/:accountId/franchise')
@PlatformOnly('ADMIN')
export class FranchiseAdminController {
  constructor(private readonly db: PrismaService) {}

  @Get()
  @Header('Cache-Control','no-store')
  list(@CurrentPlatformAdmin() actor: PlatformActor, @Param('accountId', ParseUUIDPipe) accountId: string) {
    return this.db.run({ accountId, userId: actor.userId }, async tx => {
      const account = await tx.account.findUnique({ where: { id: accountId }, select: { id: true, businessModel: true } });
      if (!account) throw new NotFoundException('Hesap bulunamadı.');
      const branches = await tx.branch.findMany({ where: { accountId, archivedAt: null, business: { archivedAt: null } },
        select: { id: true, name: true, business: { select: { name: true } } }, orderBy: [{ name:'asc' }, { id:'asc' }] });
      const rules = await tx.$queryRaw`SELECT branch_id AS "branchId", module, payer, approval_required AS "approvalRequired",
        allowed, mandatory, revision FROM franchise_module_rules WHERE account_id=${accountId}::uuid`;
      await platformAudit(tx,actor.userId,{action:'franchise.viewed',accountId});
      return { businessModel: account.businessModel, branches: branches.map(b=>({id:b.id,label:b.business.name+' / '+b.name})),
        modules: MODULES.map(({key,label})=>({key,label})), rules };
    });
  }

  /**
   * İşletme türünü çevirir: franchise'a geçirir ya da geri alır (çok şubeli
   * ya da yalnız tek etkin şubede tek işletme). Platform kaydına ve hesabın
   * kendi işlem geçmişine düşer.
   */
  // Sabit yol ':key'den önce tanımlanır; yoksa 'business-model' modül anahtarı sanılır.
  @Put('business-model')
  @HttpCode(200)
  @Header('Cache-Control','no-store')
  changeModel(@CurrentPlatformAdmin() actor: PlatformActor, @Param('accountId', ParseUUIDPipe) accountId: string,
    @Body() body: ModelChange) {
    return this.db.run({ accountId, userId: actor.userId }, async tx => {
      if (!await tx.account.findUnique({ where: { id: accountId }, select: { id: true } }))
        throw new NotFoundException('Hesap bulunamadı.');
      const change = await setBusinessModel(tx, accountId, body.businessModel, { expected: body.expected, by: 'platform' });
      if (change.changed) {
        await platformAudit(tx,actor.userId,{action:'account.business_model_changed',accountId,reason:body.reason,
          targetType:'account',targetId:accountId,meta:{from:change.from,to:change.to}});
        await audit(tx, { accountId, userId: null }, { action: 'platform.business_model_changed', entityType: 'account',
          entityId: accountId, meta: { from: change.from, to: change.to, platform: true } });
      }
      return { businessModel: change.to, changed: change.changed };
    });
  }

  @Put(':key')
  @Header('Cache-Control','no-store')
  update(@CurrentPlatformAdmin() actor: PlatformActor, @Param('accountId', ParseUUIDPipe) accountId: string,
    @Param('key') key: string, @Body() body: AdminChange) {
    if (!isModuleKey(key)) throw new NotFoundException('Modül bulunamadı.');
    const branchId = body.branchId?.toLowerCase() ?? null;
    return this.db.run({ accountId, userId: actor.userId }, async tx => {
      if (!await tx.account.findUnique({ where: { id: accountId }, select: { id: true } }))
        throw new NotFoundException('Hesap bulunamadı.');
      if (branchId && !await tx.branch.findFirst({ where:{ id: branchId, accountId, archivedAt:null, business:{archivedAt:null} }, select:{id:true} }))
        throw new NotFoundException('Şube bulunamadı.');
      await lockFranchise(tx, accountId, key);
      const [previous] = await tx.$queryRaw<object[]>`SELECT payer, approval_required, allowed, mandatory FROM franchise_module_rules
        WHERE account_id=${accountId}::uuid AND module=${key} AND branch_id IS NOT DISTINCT FROM ${branchId}::uuid`;
      await changeRule(tx, accountId, key, branchId, body.revision, body.rule, body.expectedDefaultRevision);
      await platformAudit(tx,actor.userId,{action:'franchise.updated',accountId,reason:body.reason,
        targetType:branchId?'branch':'account',targetId:branchId??accountId,
        meta:{key,previous:previous??null,rule:body.rule,revision:body.revision+1}});
      return { revision:body.revision+1 };
    });
  }

}
