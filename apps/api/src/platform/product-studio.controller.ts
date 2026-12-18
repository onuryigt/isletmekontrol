import { Body, ConflictException, Controller, Get, Header, HttpCode, Inject, NotFoundException, Param, Post, Put } from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsObject, IsString, Length, Max, Min, ValidateNested } from 'class-validator';
import { BILLING_PRICING } from '../billing/branch-limit';
import { purchaseTariff } from '../billing/market-tariff';
import type { PricingConfig } from '../billing/pricing';
import { PrismaService } from '../db/prisma.service';
import { MARKET_INTEGRATIONS } from '../modules/market';
import { MODULE_KEYS } from '../modules/modules';
import { CurrentPlatformAdmin, PlatformOnly, type PlatformActor } from './decorators';
import { platformAudit } from './platform-audit';
import { assertProductFiles, defaultProductFiles, runProductChecks } from './product-checks';
import { getProductWorkspace, listProductStates, publishProductDraft, recordProductRun, restoreProductDraft, saveProductDraft } from './product-files.store';

const catalog = new Set<string>([...MODULE_KEYS, ...MARKET_INTEGRATIONS.map(i => i.key)]);
class Version {
  @IsInt() @Min(0) @Max(2147483646) revision!: number;
}
class Change extends Version {
  @Transform(({value}) => typeof value === 'string' ? value.trim() : value)
  @IsString() @Length(12,300) reason!: string;
}
class FileEntry {
  @IsString() @Length(1,120) name!: string;
  @IsString() @Length(0,16384) content!: string;
}
class Draft extends Change {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(16) @IsObject({each:true})
  @Type(() => FileEntry) @ValidateNested({each:true}) files!: FileEntry[];
}
class Restore extends Change {
  @IsInt() @Min(0) @Max(2147483646) sourceRevision!: number;
}
type Action = 'view'|'save'|'test'|'publish'|'restore';

@Controller('platform/product-studio')
export class ProductStudioController {
  constructor(private db: PrismaService, @Inject(BILLING_PRICING) private base: PricingConfig) {}

  @Get() @PlatformOnly('ADMIN') @Header('Cache-Control','no-store')
  list(@CurrentPlatformAdmin() actor: PlatformActor) {
    return this.db.run({userId:actor.userId}, async tx => {
      const states = new Map((await listProductStates(tx)).map(s => [s.key,s]));
      await platformAudit(tx,actor.userId,{action:'market.studio.view',targetType:'catalog'});
      return {items:[...catalog].map(key => states.get(key) ?? {key,revision:0,publishedRevision:null,lastRun:null})};
    });
  }

  @Get(':key') @PlatformOnly('ADMIN') @Header('Cache-Control','no-store')
  read(@CurrentPlatformAdmin() a: PlatformActor, @Param('key') key:string) {
    return this.apply(a,key,'view');
  }
  @Put(':key') @PlatformOnly('ADMIN') @Header('Cache-Control','no-store')
  save(@CurrentPlatformAdmin() a: PlatformActor, @Param('key') key:string,@Body() b: Draft) {
    return this.apply(a,key,'save',b);
  }
  @Post(':key/test') @PlatformOnly('ADMIN') @HttpCode(200) @Header('Cache-Control','no-store')
  test(@CurrentPlatformAdmin() a: PlatformActor, @Param('key') key:string,@Body() b: Version) {
    return this.apply(a,key,'test',b);
  }
  @Post(':key/publish') @PlatformOnly('ADMIN') @HttpCode(200) @Header('Cache-Control','no-store')
  publish(@CurrentPlatformAdmin() a: PlatformActor, @Param('key') key:string,@Body() b: Change) {
    return this.apply(a,key,'publish',b);
  }
  @Post(':key/restore') @PlatformOnly('ADMIN') @HttpCode(200) @Header('Cache-Control','no-store')
  restore(@CurrentPlatformAdmin() a: PlatformActor, @Param('key') key:string,@Body() b: Restore) {
    return this.apply(a,key,'restore',b);
  }

  private apply(actor:PlatformActor,key:string,action:Action,body?:Version) {
    if (!catalog.has(key)) throw new NotFoundException('Market ürünü bulunamadı.');
    const defaults = defaultProductFiles(key);
    if (action==='save' || action==='publish' || action==='restore') assertProductFiles([{name:'reason.txt',content:(body as Change).reason}]);
    return this.db.run({userId:actor.userId},async tx => {
      if (action==='save') {
        const {revision,files,reason}=body as Draft;
        assertProductFiles(files);
        await saveProductDraft(tx,key,revision,files,reason);
      } else if (action==='test') {
        const tariff = await purchaseTariff(tx,this.base);
        const current = await getProductWorkspace(tx,key,defaults);
        if (current.revision !== body!.revision) throw new ConflictException('Taslak değişti. Yenileyin.');
        const report = runProductChecks(key,current.files,tariff);
        await recordProductRun(tx,key,current.revision,defaults,report,tariff.revision);
      } else if (action==='publish') {
        const {revision,reason}=body as Change;
        await publishProductDraft(tx,key,revision,defaults,reason);
      } else if (action==='restore') {
        const {revision,sourceRevision,reason}=body as Restore;
        await restoreProductDraft(tx,key,revision,sourceRevision,reason);
      }
      const result = await getProductWorkspace(tx,key,defaults);
      await platformAudit(tx,actor.userId,{action:`market.studio.${action}`,targetType:'market_product',
        meta:{key,revision:result.revision,ok:result.lastRun?.ok ?? null}});
      return result;
    });
  }
}
