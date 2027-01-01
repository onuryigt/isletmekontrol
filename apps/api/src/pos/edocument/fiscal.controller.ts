import { businessCountry } from '../../businesses/countries';
import { ticketBuyer, ticketBuyers } from '../delivery/customer-card';
import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, Headers, NotFoundException, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Access } from '../../access/access';
import { CurrentAccess, Public, RequirePermission } from '../../common/decorators';
import { PrismaService, Tx } from '../../db/prisma.service';
import { sealConnectionSecret } from '../../pos-hub/secret';
import { reopenDeviceChecks } from '../onboarding/device-check';
import { terminalSettings } from '../profiles.service';
import { PosAuthService } from '../pos-auth.service';
import { assertTicketsVisible } from '../ticket-visibility';
import type { PosHeaders } from '../remote-approval.controller';
import { deliveryMethods, ActionDto, BuyerDto, RecipientDto, CheckDto, ConfigDto, DeviceDto, DocumentDto, GroupDto, LinkDto, OfficeDto, TaxPreviewDto, TsmDto } from './fiscal.dto';
import { applyDueTaxChanges, taxChangePreview, todayTr } from './tax-change';
import { commands, errors, health, reconcile } from './drivers';
import { json, lockTicket, SalesDocuments, ticket } from './documents';
import { Actor, FiscalService, requireFiscal, saveState } from './fiscal.service';
import { CLOUD_LINK } from './hugin-cloud';
import { GMP3_BRANDS, GMP3_CONNECTIONS, GMP3_LOCAL } from './gmp3-local';
import { remote } from './fiscal.service';
import { currentRequestMeta } from '../../db/request-context';
import { ensurePaymentMethods } from '../payment-methods.service';

const Id = (name='id') => Param(name,new ParseUUIDPipe());
const business = (s:Actor) => {
  if (!s.access.coversBusiness('POS_MANAGE',s.businessId)) throw new ForbiddenException();
};
const hidden = () => new NotFoundException('Kayıt bulunamadı.');
const visible = {id:true,number:true,kind:true,ettn:true,ticketId:true,deviceId:true,amount:true,status:true,error:true,attempts:true,createdAt:true};
/** Belgenin tutarı hangi birimde: satışa dönmüş adisyonda satışın kaydı, ötekilerde işletmenin birimi. */
async function withCurrency<T extends {ticketId:string | null}>(tx:Tx,businessId:string,docs:T[]) {
  const ids = [...new Set(docs.flatMap(d => d.ticketId ?? []))];
  const tickets = await tx.posTicket.findMany({where:{id:{in:ids},saleId:{not:null}},select:{id:true,saleId:true}});
  const sales = new Map((await tx.sale.findMany({where:{id:{in:tickets.map(t => t.saleId!)}},select:{id:true,currency:true}})).map(x => [x.id,x.currency]));
  const of = new Map(tickets.map(t => [t.id,sales.get(t.saleId!) ?? null]));
  const {currency} = await tx.business.findUniqueOrThrow({where:{id:businessId},select:{currency:true}});
  return docs.map(d => ({...d,currency:d.ticketId && of.has(d.ticketId) ? of.get(d.ticketId) ?? null : currency}));
}
async function issue(tx:Tx,s:Actor,docs:SalesDocuments,id:string,dto:DocumentDto) {
  const doc = await docs.issue(tx,s,id,dto);
  if (doc.kind !== 'ADDITION' && doc.status === 'OK' && !await tx.posFiscalTicket.count({where:{ticketId:id,state:{in:['ISSUED','UNMATCHED']}}}))
    await saveState(tx,s,id,{state:'INVOICED',number:doc.number});
  const {payload,...out} = doc;
  return out;
}

@RequirePermission('POS_MANAGE')
@Controller('pos/fiscal')
export class FiscalPanel {
  constructor(private readonly db:PrismaService,private readonly service:FiscalService,private readonly docs:SalesDocuments) {}

  private run<T>(a:Access,branchId:string,fn:(tx:Tx,c:Actor)=>Promise<T>) {
    return this.db.run(a,async tx => {
      const b = await tx.branch.findFirst({where:{id:branchId,archivedAt:null}});
      if (!b || !a.coversBranch('POS_MANAGE',b)) throw new ForbiddenException();
      return fn(tx,{accountId:a.accountId,branchId,businessId:b.businessId,access:a,membershipId:a.membershipId});
    }).catch(e => {
      if (e.code === 'P2002') throw new ConflictException('Bu sıra, cihaz veya bağlantı zaten kayıtlı.');
      throw e;
    });
  }

  @Get(':branch')
  panel(@CurrentAccess() a:Access,@Id('branch') branchId:string) {
    return this.run(a,branchId,async (tx,c) => {
      const {businessId} = c;
      if (!currentRequestMeta().readOnly) await this.service.cloud.expire(tx,c);
      const config = await tx.posFiscalConfig.findUnique({where:{branchId}});
      const devices = (await tx.posFiscalDevice.findMany({where:{branchId}})).map(({pinSealed,...d}) => ({...d,online:health(d)}));
      const terminals = await tx.posTerminal.findMany({where:{branchId,revokedAt:null},select:{id:true,name:true,bridgeTerminalId:true,lastSeenAt:true}});
      const profiles = await tx.posTerminalProfile.findMany({where:{businessId,archivedAt:null},select:{id:true,name:true}});
      const groups = await tx.posTaxGroup.findMany({where:{businessId},orderBy:{fiscalDepartment:'asc'}});
      const items = await tx.posMenuItem.findMany({where:{businessId,archivedAt:null},select:{id:true,name:true,taxRateBp:true,fiscalTaxGroupId:true},orderBy:{name:'asc'}});
      await ensurePaymentMethods(tx,c.accountId,businessId);
      const methods = await tx.posPaymentMethod.findMany({where:{businessId,archivedAt:null},select:{id:true,name:true,allowCloseWithoutIntegration:true}});
      methods.push(...deliveryMethods.map(m=>({...m,allowCloseWithoutIntegration:false})));
      const tickets = await tx.posTicket.findMany({where:{branchId,status:{in:['OPEN','PAID']}},orderBy:{openedAt:'desc'},take:150,
        select:{id:true,number:true,status:true,total:true,channel:true,lines:{where:{removedAt:null},select:{id:true,name:true,taxRateBp:true}}}});
      const states = await tx.posFiscalTicket.findMany({where:{branchId,state:{in:['RETRY','SENT','BUSY','PARTIAL','UNMATCHED']}}});
      const documents = await withCurrency(tx,businessId,await tx.posFiscalDocument.findMany({where:{branchId},orderBy:{createdAt:'desc'},take:150,select:visible}));
      const failures = await withCurrency(tx,businessId,await tx.posFiscalDocument.findMany({where:{branchId,status:{in:['FAILED','UNMATCHED','MATCHED']}},orderBy:{createdAt:'desc'},
        select:{...visible,payload:true}}));
      const offices = await tx.posTaxOffice.findMany({orderBy:{version:'desc'}});
      const cloudKeys = await this.service.cloud.keys(tx,c);
      const cloudOrders = await this.service.cloud.orders(tx,c);
      const taxRates = (await businessCountry(tx,businessId)).rates;
      return {config,devices,terminals,profiles,groups,taxRates,items,methods,tickets,states,documents,offices,commands,cloudKeys,cloudOrders,
        failures:failures.map(({payload,...d}) => ({...d,reason:(payload as {reason?:string}).reason}))};
    });
  }

  @Put(':branch/device')
  device(@CurrentAccess() a:Access,@Id('branch') b:string,@Body() dto:DeviceDto) {
    return this.run(a,b,async (tx,c) => {
      const {accountId,branchId} = c;
      const {pin,id,terminalId,...fields} = dto;
      if (fields.connection === 'ETHERNET' && (!fields.host || !fields.port)) throw new BadRequestException('IP ve port girin.');
      if (fields.protocol === CLOUD_LINK && (fields.brand !== 'Hugin' || fields.connection !== 'CLOUD')) throw new BadRequestException('Cloud Link yalnız bulut bağlantılı Hugin cihazında seçilir.');
      if (fields.protocol === GMP3_LOCAL && (!GMP3_BRANDS.includes(fields.brand) || !GMP3_CONNECTIONS.includes(fields.connection)))
        throw new BadRequestException('Kasaya bağlı GMP3 yalnız USB ya da ağ bağlantılı Hugin ve Ingenico cihazında seçilir.');
      // Emri cihazın bağlı olduğu kasa çeker; kasa seçilmeden emir kimseye gitmez.
      if (fields.protocol === GMP3_LOCAL && !terminalId) throw new BadRequestException('Yazar kasanın bağlı olduğu kasayı seçin.');
      if (terminalId && !await tx.posTerminal.count({where:{branchId,id:terminalId,revokedAt:null}})) throw hidden();
      const previous = id ? await tx.posFiscalDevice.findFirst({where:{id,branchId}}) : null;
      if (id && !previous) throw hidden();
      const deviceId = id ?? randomUUID();
      const data = {...fields,terminalId:terminalId ?? null,host:dto.host ?? null,port:dto.port ?? null,
        pinSealed:pin ? sealConnectionSecret(accountId+':'+deviceId,pin):undefined, error:dto.mode === 'PAPER' || dto.mode === 'OFFLINE' ? errors[dto.mode]:null};
      const saved = id ? await tx.posFiscalDevice.update({where:{id,branchId},data})
        : await tx.posFiscalDevice.create({data:{...data,accountId,branchId,id:deviceId}});
      const identity = ['terminalId','brand','deviceModel','serial','registration','connection','host','port','protocol','pinSealed','mode'] as const;
      if (!previous || identity.some(key => previous[key] !== saved[key]))
        await reopenDeviceChecks(tx,accountId,branchId,['fiscal']);
      await tx.posFiscalConfig.upsert({where:{branchId},create:{accountId,branchId,integration:'AUTO'},update:{}});
      return {id:deviceId};
    });
  }

  @Put(':branch/config')
  config(@CurrentAccess() a:Access,@Id('branch') branchId:string,@Body() dto:ConfigDto) {
    return this.run(a,branchId,async (tx,c) => {
      const {businessId,accountId} = c;
      const methods = dto.mappings.filter(m=>!deliveryMethods.some(d=>d.id===m.id));
      if (new Set(dto.mappings.map(m=>m.id)).size !== dto.mappings.length) throw new BadRequestException('Bir yöntem iki kez eşlenemez.');
      if (dto.profiles.length !== await tx.posTerminalProfile.count({where:{businessId,id:{in:dto.profiles.map(p => p.id)}}}) ||
          methods.length !== await tx.posPaymentMethod.count({where:{businessId,id:{in:methods.map(m => m.id)}}})) throw hidden();
      if (dto.integration === 'NONE' && await tx.posFiscalTicket.count({where:{branchId,state:{in:['BUSY','SENT','PARTIAL']}}})) throw new ConflictException('Önce bekleyen fişleri tamamlayın.');
      const data = {...dto,profiles:Object.fromEntries(dto.profiles.map(p => [p.id,p.mode])),mappings:json(dto.mappings)};
      return tx.posFiscalConfig.upsert({where:{branchId},create:{accountId,branchId,...data},update:data});
    });
  }

  @Put(':branch/tsm')
  tsm(@CurrentAccess() a:Access,@Id('branch') branchId:string,@Body() dto:TsmDto) {
    return this.run(a,branchId,async (tx,c) => {
      const tsmCode = dto.code.trim() || null;
      return tx.posFiscalConfig.upsert({where:{branchId},create:{branchId,accountId:c.accountId,tsmCode},update:{tsmCode}});
    });
  }

  @Post(':branch/device/:id')
  check(@CurrentAccess() a:Access,@Id('branch') branchId:string,@Id() id:string,@Body() dto:CheckDto) {
    return this.run(a,branchId,async (tx,c) => {
      const d = await tx.posFiscalDevice.findFirst({where:{branchId,id}});
      const cfg = await tx.posFiscalConfig.findUnique({where:{branchId}});
      if (!d || !cfg) throw hidden();
      const error = this.service.problem(d,cfg);
      let message = 'Cihaza ulaşıldı. Sicil eşleşti · '+d.registration;
      if (dto.command === 'LAST') message = 'Son fiş · '+(d.lastReceipt ?? 'Henüz yok');
      if (dto.command === 'X') {
        const z = await tx.posFiscalDocument.findFirst({where:{branchId,deviceId:id,kind:'Z'},orderBy:{createdAt:'desc'}});
        const rows = await tx.posFiscalDocument.findMany({where:{branchId,deviceId:id,status:'OK',kind:{in:['RECEIPT','REFUND']},createdAt:{gt:z?.createdAt}}});
        message = 'X toplamı · '+reconcile(rows,0).amount+' kuruş';
      }
      await this.service.record(tx,c,d,dto.command,undefined,{message},error);
      return {message:error ? errors[error]:message,ok:!error};
    });
  }

  /** Hugin Cloud Link anahtarı. Düz metin yalnız bu yanıtta görünür; yenisi eskisini geçersiz kılar. */
  @Post(':branch/device/:id/cloud-key')
  cloudKey(@CurrentAccess() a:Access,@Id('branch') b:string,@Id() id:string) {
    return this.run(a,b,(tx,c) => this.service.cloud.createKey(tx,c,id));
  }
  @Delete(':branch/device/:id/cloud-key/:key')
  revokeCloudKey(@CurrentAccess() a:Access,@Id('branch') b:string,@Id() id:string,@Id('key') key:string) {
    return this.run(a,b,(tx,c) => this.service.cloud.revokeKey(tx,c,id,key));
  }

  @Put(':branch/group')
  group(@CurrentAccess() a:Access,@Id('branch') b:string,@Body() dto:GroupDto) {
    return this.run(a,b,async (tx,c) => {
      business(c);
      const {accountId,businessId} = c;
      const {id,effectiveFrom,...rest} = dto;
      const fields = {...rest,fiscalDepartment:dto.fiscalDepartment ?? null};
      const today = todayTr();
      // u-muhasebe A6: günü gelmiş bekleyen değişiklikler önce uygulanır; geçmiş tarih kabul edilmez.
      await applyDueTaxChanges(tx,today,businessId);
      if (effectiveFrom && effectiveFrom < today) throw new BadRequestException('Geçerlilik tarihi bugünden önce olamaz.');
      if (id) await tx.$queryRaw`SELECT id FROM pos_tax_groups WHERE id=${id}::uuid AND account_id=${accountId}::uuid AND business_id=${businessId}::uuid FOR UPDATE`;
      const old = id && await tx.posTaxGroup.findFirst({where:{id,businessId}});
      if (id && !old) throw hidden();
      if (old && effectiveFrom && effectiveFrom > today) {
        // Oran ileri tarihte değişir: ad ve departman hemen, oran o gün.
        if (fields.rateBp === old.rateBp) throw new BadRequestException('İleri tarihli değişiklik için yeni bir oran girin.');
        const history = json([...(old.history as unknown[]),{...fields,rateBp:old.rateBp,at:new Date(),scheduled:{rateBp:fields.rateBp,from:effectiveFrom}}]);
        return tx.posTaxGroup.update({where:{id,businessId},data:{name:fields.name,fiscalDepartment:fields.fiscalDepartment,history,
          pendingRateBp:fields.rateBp,pendingFrom:new Date(effectiveFrom+'T00:00:00.000Z')}});
      }
      const history = json([...(old ? old.history as unknown[] : []),{...fields,at:new Date()}]);
      if (!id) return tx.posTaxGroup.create({data:{accountId,businessId,...fields,history}});
      const row = await tx.posTaxGroup.update({where:{id,businessId},data:{...fields,history,pendingRateBp:null,pendingFrom:null}});
      await tx.posMenuItem.updateMany({where:{businessId,fiscalTaxGroupId:id},data:{taxRateBp:fields.rateBp}});
      return row;
    });
  }
  /** u-muhasebe A6: oran değişikliğinin etkileyeceği ürün ve açık adisyonlar (yazmaz). */
  @Post(':branch/group/:id/preview')
  preview(@CurrentAccess() a:Access,@Id('branch') b:string,@Id() id:string,@Body() dto:TaxPreviewDto) {
    return this.run(a,b,async (tx,c) => {
      business(c);
      const g = await tx.posTaxGroup.findFirst({where:{id,businessId:c.businessId}});
      if (!g) throw hidden();
      return taxChangePreview(tx,c.businessId,id,dto.rateBp,g.rateBp);
    });
  }
  /** Bekleyen ileri tarihli oran değişikliğini geri alır. */
  @Delete(':branch/group/:id/pending')
  cancelPending(@CurrentAccess() a:Access,@Id('branch') b:string,@Id() id:string) {
    return this.run(a,b,async (tx,c) => {
      business(c);
      const g = await tx.posTaxGroup.findFirst({where:{id,businessId:c.businessId}});
      if (!g) throw hidden();
      if (!g.pendingFrom) throw new ConflictException('Bekleyen oran değişikliği yok.');
      return tx.posTaxGroup.update({where:{id},data:{pendingRateBp:null,pendingFrom:null,
        history:json([...(g.history as unknown[]),{name:g.name,rateBp:g.rateBp,fiscalDepartment:g.fiscalDepartment,at:new Date(),cancelled:{rateBp:g.pendingRateBp,from:g.pendingFrom.toISOString().slice(0,10)}}])}});
    });
  }
  @Delete(':branch/group/:id')
  remove(@CurrentAccess() a:Access,@Id('branch') b:string,@Id() id:string) {
    return this.run(a,b,async (tx,c) => {
      business(c);
      await tx.$queryRaw`SELECT id FROM pos_tax_groups WHERE id=${id}::uuid AND account_id=${c.accountId}::uuid AND business_id=${c.businessId}::uuid FOR UPDATE`;
      if (await tx.posMenuItem.count({where:{businessId:c.businessId,fiscalTaxGroupId:id}})) throw new ConflictException('Kullanımdaki grup silinemez.');
      if (!(await tx.posTaxGroup.deleteMany({where:{businessId:c.businessId,id}})).count) throw hidden();
      return {deleted:true};
    });
  }
  @Put(':branch/item/:id')
  link(@CurrentAccess() a:Access,@Id('branch') b:string,@Id() id:string,@Body() dto:LinkDto) {
    return this.run(a,b,async (tx,c) => {
      business(c);
      const {businessId} = c;
      if (dto.groupId && !await tx.posTaxGroup.count({where:{id:dto.groupId,businessId}})) throw hidden();
      if (!(await tx.posMenuItem.updateMany({where:{id,businessId},data:{fiscalTaxGroupId:dto.groupId ?? null}})).count) throw hidden();
      return {id};
    });
  }
  @Post(':branch/office')
  office(@CurrentAccess() a:Access,@Id('branch') b:string,@Body() dto:OfficeDto) {
    return this.run(a,b,async (tx,c) => {
      business(c);
      return tx.posTaxOffice.create({data:{...dto,accountId:c.accountId}});
    });
  }
  @Post(':branch/buyer')
  lookup(@CurrentAccess() a:Access,@Id('branch') b:string,@Body() dto:BuyerDto) {
    return this.run(a,b,(tx,c) => this.docs.lookup(tx,c,dto.taxId));
  }
  @Post(':branch/buyer/save')
  saveBuyer(@CurrentAccess() a:Access,@Id('branch') b:string,@Body() dto:RecipientDto) {
    return this.run(a,b,(tx,c) => this.docs.saveBuyer(tx,c,dto));
  }
  @Post(':branch/document/:id')
  document(@CurrentAccess() a:Access,@Id('branch') b:string,@Id() id:string,@Body() dto:DocumentDto) {
    return this.run(a,b,(tx,c) => issue(tx,c,this.docs,id,dto));
  }
  @Post(':branch/action/:id')
  act(@CurrentAccess() a:Access,@Id('branch') b:string,@Id() id:string,@Body() dto:ActionDto) {
    return this.run(a,b,(tx,c) => this.service.action(tx,c,id,dto));
  }
  @Post(':branch/transfer/:id')
  transfer(@CurrentAccess() a:Access,@Id('branch') b:string,@Id() id:string) {
    return this.run(a,b,async (tx,c) => {
      const cfg = await tx.posFiscalConfig.findUnique({where:{branchId:b}});
      if (!cfg) throw hidden();
      await lockTicket(tx,c,id);
      const {status,error} = await this.docs.transfer(tx,await ticket(tx,c,id),cfg);
      return {status,error};
    });
  }
  @Post(':branch/batch')
  async batch(@CurrentAccess() a:Access,@Id('branch') b:string) {
    return this.docs.batch(await this.run(a,b,async (_tx,c) => c));
  }
}

@Public()
@Controller('pos/terminal/fiscal')
export class FiscalTerminal {
  constructor(private readonly auth:PosAuthService,private readonly db:PrismaService,private readonly service:FiscalService,private readonly docs:SalesDocuments) {}
  private async run<T>(h:PosHeaders,fn:(tx:Tx,c:Actor)=>Promise<T>) {
    const c = await this.auth.staff(h.authorization,h['x-pos-session'],{write:true});
    return this.db.run(c,tx => fn(tx,c));
  }
  @Post('heartbeat')
  beat(@Headers() h:PosHeaders) {
    return this.run(h,async (tx,c) => {
      const {branchId} = c;
      await this.service.cloud.expire(tx,c);
      const cfg = await tx.posFiscalConfig.findUnique({where:{branchId}});
      const route = cfg && cfg.integration !== 'NONE' ? await this.service.route(tx,c,cfg):null;
      const d = route?.device;
      const error = d && cfg ? this.service.problem(d,cfg,route?.terminalId) : 'OFFLINE';
      // Yerel GMP3 cihazının hatasını kasa yazar (köprü yoklaması); burada yalnız sunucu tarafı engel yazılır.
      if (d && !(d.protocol === GMP3_LOCAL && !error)) await tx.posFiscalDevice.update({where:{id:d.id,branchId},data:{
        error:error ? errors[error]:null,...(!error && !remote(d.protocol) ? {lastSeenAt:new Date(),version:'Deneme 1.0'}:{})}});
      const select = {ticketId:true,state:true,number:true,owner:true};
      const active = await tx.posFiscalTicket.findMany({where:{branchId,state:{in:['RETRY','SENT','BUSY','PARTIAL','SKIPPED','UNMATCHED']}},select});
      const recent = await tx.posFiscalTicket.findMany({where:{branchId,state:{in:['INVOICED','ISSUED']}},select,orderBy:{updatedAt:'desc'},take:100});
      const states = [...active,...recent];
      const signal = route ?? this.service.signal(c, c.terminalId ? (await terminalSettings(tx, c.terminalId)).bridge?.id : undefined);
      // Kabuk baskı köprüsünü de izler, ÖKC penceresi yalnız kendi köprüsünü gösterir.
      const bridgeMs = await this.service.bridgeStatus(tx,c);
      return {bridgeMs,bridgeOnline:signal.bridgeOnline,bridgeRemainingMs:signal.bridgeRemainingMs,
        enabled:!!route,online:!error && (!remote(d?.protocol) || health(d)),error:route && error ? errors[error]:null,brand:d?.brand,protocol:d?.protocol,
        mode:route?.mode,single:route?.single,states,manage:c.access.coversBranch('POS_MANAGE',{id:branchId,businessId:c.businessId})};
    });
  }

  @Get(':id')
  async details(@Headers() h:PosHeaders,@Id() id:string) {
    const c = await this.auth.staff(h.authorization,h['x-pos-session']);
    return this.db.run(c,async tx => {
      const {branchId} = c;
      if (!await tx.posTicket.count({where:{id,branchId}})) throw hidden();
      await assertTicketsVisible(tx,c,[id]);
      const state = await tx.posFiscalTicket.findFirst({where:{ticketId:id,branchId},select:{state:true,owner:true,number:true,single:true,copy:true,decision:true,reason:true}});
      const documents = await withCurrency(tx,c.businessId,await tx.posFiscalDocument.findMany({where:{ticketId:id,branchId,kind:{not:'TRANSFER'}},select:visible}));
      const offices = await tx.posTaxOffice.findMany({orderBy:{version:'desc'}});
      const groups = await tx.posTaxGroup.findMany({where:{businessId:c.businessId,fiscalDepartment:{not:null}},select:{id:true,name:true,rateBp:true}});
      const lines = await tx.posTicketLine.findMany({where:{ticketId:id,removedAt:null,ticket:{branchId,channel:{not:null}}},select:{id:true,name:true,taxRateBp:true}});
      const orders = await this.service.cloud.orders(tx,c,id);
      const {businessId} = c;
      const mayBill = c.access.coversBranch('POS_TAKE_PAYMENT',{id:branchId,businessId});
      return {state,documents,offices,groups,lines,orders,buyer:mayBill ? await ticketBuyer(tx,c,id) : null,buyers:mayBill ? await ticketBuyers(tx,c,id) : []};
    });
  }
  @Post('buyer')
  buyer(@Headers() h:PosHeaders,@Body() dto:BuyerDto) {
    return this.run(h,(tx,c) => { requireFiscal(c); return this.docs.lookup(tx,c,dto.taxId); });
  }
  @Post('buyer/save')
  saveBuyer(@Headers() h:PosHeaders,@Body() dto:RecipientDto) {
    return this.run(h,(tx,c) => { requireFiscal(c); return this.docs.saveBuyer(tx,c,dto); });
  }
  @Post('document/:id')
  document(@Headers() h:PosHeaders,@Id() id:string,@Body() dto:DocumentDto) {
    return this.run(h,(tx,c) => { requireFiscal(c); return assertTicketsVisible(tx,c,[id]).then(() => issue(tx,c,this.docs,id,dto)); });
  }
  @Post('action/:id')
  action(@Headers() h:PosHeaders,@Id() id:string,@Body() dto:ActionDto) {
    return this.run(h,async (tx,c) => { await assertTicketsVisible(tx,c,[id]); return this.service.action(tx,c,id,dto); });
  }
}
