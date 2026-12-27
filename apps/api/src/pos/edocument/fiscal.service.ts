import { ConflictException, ForbiddenException, Injectable, NotFoundException, OnApplicationBootstrap } from '@nestjs/common';
import { PosFiscalConfig, PosFiscalDevice, PosFiscalTicket, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { Tx } from '../../db/prisma.service';
import { onCommit } from '../../db/request-context';
import { NotificationsService } from '../../notifications/notifications.service';
import { t as translate } from '../../i18n/dictionary';
import type { Lang } from '../../i18n/language';
import { recipientsByLanguage } from '../../sales/notify-language';
import { PosEventsService, PosEventType } from '../events.service';
import { KitchenHookArgs, setKitchenHook } from '../kitchen/kitchen-hook';
import { PosKitchenService } from '../kitchen/kitchen.service';
import { membersWithAccess } from '../members';
import { StaffCtx } from '../pos-auth.service';
import { bridgeStatus } from '../bridge-status';
import { PosBridgeRegistry } from '../printing/bridge-registry';
import { terminalSettings } from '../profiles.service';
import { undoPeer } from '../ticket-ops';
import { ActionDto } from './fiscal.dto';
import { Command, errors, fail, FiscalLine, fiscalDriver, fiscalEnabled, portion, reconcile, sum, Tender, unavailable } from './drivers';
import { fiscalLines, json, lockTicket, SalesDocuments, Scope, ticket, Ticket } from './documents';
import { CLOUD_LINK, cloudLinkEnabled, HuginCloud } from './hugin-cloud';
import { GMP3_LOCAL, gmp3Enabled, Gmp3Local } from './gmp3-local';
import { tmsg } from '../../i18n/msg';

/** Emirle çalışan cihaz: sonuç sunucuya sonradan gelir (Cloud Link, yerel GMP3). */
export const remote = (protocol?: string|null) => protocol === CLOUD_LINK || protocol === GMP3_LOCAL;

export type Actor = Scope & { membershipId:string; terminalId?:string; access:StaffCtx['access'] };
type SendContext = Scope & { membershipId?:string; terminalId?:string|null };
/** ÖKC eşleme sınırı bildirimi (alıcının dilinde; Türkçede eski metinle aynı). */
export function fiscalLimitNotice(lang: Lang, count: number) {
  return { title: translate(lang, 'ÖKC eşleme sınırı aşıldı'), body: translate(lang, '{sayi} adisyon eşlenmeyi bekliyor.', { sayi: count }) };
}
const allowed = (c:Actor, perm:string) => c.access.coversBranch(perm,{id:c.branchId,businessId:c.businessId});
export function requireFiscal(c:Actor, perm = 'POS_TAKE_PAYMENT') {
  if (!allowed(c,perm)) throw new ForbiddenException('Bu işlem için yetkiniz yok.');
}
export function locked(state:string, type:string) {
  if (state === 'BUSY' || state === 'UNMATCHED' && type === 'REFUND') return true;
  if (state === 'SENT' || state === 'PARTIAL') return !['PAY','CLOSE','SET_STAGE','SET_SPLIT','PAYMENT_RESULT','DELIVERY_DELIVER','UNLOCK'].includes(type);
  return ['ISSUED','UNMATCHED','INVOICED'].includes(state) && !['REFUND','UNLOCK'].includes(type);
}
export async function guard(tx:Tx, s:Scope, id:string, type:string, target?:string, remote=false) {
  const rows = await tx.posFiscalTicket.findMany({where:{branchId:s.branchId,ticketId:{in:target ? [id,target] : [id]}}});
  const row = rows.find(r => locked(r.state,r.ticketId === id ? type : 'MOVE'));
  if (row) fail(423,remote ? 'receipt_locked':'TICKET_FISCAL_LOCKED',
    row.state === 'UNMATCHED' ? tmsg('Önce adisyonu ÖKC ile eşleyin.') : row.state === 'BUSY' ? tmsg('Cihaz işlem yapıyor.') : 'ÖKC kilidi · ' + (row.owner ?? 'Satış belgesi') + ' ' + (row.number ?? ''));
}
type State = PosFiscalTicket | null;
export async function saveState(tx:Tx, s:Scope, ticketId:string, data:Prisma.PosFiscalTicketUncheckedUpdateInput) {
  const {accountId,branchId} = s;
  const row = await tx.posFiscalTicket.upsert({where:{ticketId},create:{accountId,branchId,ticketId},update:{}});
  if (row.branchId !== branchId) throw new NotFoundException();
  return tx.posFiscalTicket.update({where:{ticketId,branchId},data});
}

@Injectable()
export class FiscalService implements OnApplicationBootstrap {
  constructor(private readonly kitchen:PosKitchenService, private readonly docs:SalesDocuments,
    private readonly events:PosEventsService, private readonly bridges:PosBridgeRegistry,
    private readonly notices:NotificationsService, readonly cloud:HuginCloud = new HuginCloud(events),
    readonly gmp3:Gmp3Local = new Gmp3Local(events,bridges)) {}

  // POS-6 kancasının sözleşmesini koru. Hata olursa ikisi de geri alınır.
  onApplicationBootstrap() {
    setKitchenHook(async a => { await this.onTicket(a); await this.kitchen.hook(a); });
  }

  bridgeStatus(tx: Tx, c: Actor) {
    return bridgeStatus(tx, this.bridges, c);
  }

  async route(tx:Tx, c:SendContext, cfg:PosFiscalConfig, state:State = null) {
    const settings = c.terminalId ? await terminalSettings(tx,c.terminalId) : null;
    const terminalId = settings?.bridge?.id ?? c.terminalId ?? null;
    const devices = await tx.posFiscalDevice.findMany({where:{accountId:c.accountId,branchId:c.branchId}});
    const device = state?.deviceId && ['SENT','BUSY','PARTIAL','ISSUED','UNMATCHED','RETRY'].includes(state.state)
      ? devices.find(d => d.id === state.deviceId)
      : devices.find(d => d.terminalId === terminalId) ?? devices.find(d => !d.terminalId);
    const mode = (cfg.profiles as Record<string,string>)[settings?.profile?.id ?? ''] ?? cfg.fiscalOnSend;
    const active = device && (cfg.integration === 'AUTO' || cfg.integration === device.brand || state?.deviceId === device.id);
    const signal = this.signal(c, settings?.bridge?.id);
    return {...signal, device:active ? device : undefined, mode, single:state?.single ?? settings?.settings.singleFiscalReceipt ?? true, terminalId};
  }

  signal(c: SendContext, id?: string) {
    const bridgeRemainingMs = id ? this.bridges.signalRemaining(c, id) : null;
    return { bridgeRemainingMs, bridgeOnline: bridgeRemainingMs == null ? null : bridgeRemainingMs > 0 };
  }

  problem(d:PosFiscalDevice, cfg:PosFiscalConfig, terminalId?:string|null):keyof typeof errors|null {
    // Bulut bağlantısında cihaz bize gelir; yoklama kesilirse emir süre aşımıyla görünür olur.
    if (d.protocol === CLOUD_LINK) return !cloudLinkEnabled() ? 'DRIVER' : d.mode === 'OFFLINE' || d.mode === 'PAPER' ? d.mode : null;
    // Yerel GMP3: emir kasanın köprüsünü bekler; köprü kapalıyken emir süre aşımıyla görünür olur.
    if (d.protocol === GMP3_LOCAL) return !gmp3Enabled() ? 'DRIVER' : d.mode === 'OFFLINE' || d.mode === 'PAPER' ? d.mode : null;
    if (!fiscalEnabled()) return 'DRIVER';
    if (d.protocol === 'TSM' && !cfg.tsmCode) return 'TSM';
    if (d.connection === 'USB') {
      const b = this.bridges.get(d.terminalId ?? terminalId ?? '');
      if (!b || b.accountId !== d.accountId || b.branchId !== d.branchId || !this.bridges.isOnline(b)) return 'OFFLINE';
      if (!b.capabilities.ecr.some(v => v === d.serial || (v as {serial?:string})?.serial === d.serial)) return 'UNSUPPORTED';
    }
    return d.mode === 'OFFLINE' || d.mode === 'PAPER' ? d.mode : null;
  }

  async record(tx:Tx,c:SendContext,d:PosFiscalDevice,cmd:Command,ticketId?:string,result?:unknown,error?:keyof typeof errors|null) {
    const {accountId,branchId} = c;
    const now = new Date();
    const row = await tx.posDeviceCommand.create({ data:{accountId,branchId,type:'FISCAL_' + cmd,ticketId,
      requestedByMembershipId:c.membershipId, requestedTerminalId:c.terminalId || null, bridgeTerminalId:d.terminalId,
      status:error ? 'FAILED':'OK', sentAt:now, respondedAt:now, payload:{deviceId:d.id,protocol:d.protocol},
      errorCode:error,error:error ? errors[error] : null,result:json(result ?? {})} });
    await tx.posFiscalDevice.update({ where:{id:d.id,branchId}, data:{lastActionAt:now,error:error ? errors[error]:null,
      ...(!error && !remote(d.protocol) ? {lastSeenAt:now,version:'Deneme 1.0'}:{})} });
    if (!error && d.protocol === 'TSM') await tx.posFiscalConfig.update({where:{branchId},data:{lastSyncAt:now}});
    onCommit(() => this.events.publish(branchId,{type:'pos_device_command' as PosEventType,requestId:row.id,state:cmd,ticketId}));
  }

  async onTicket(a:KitchenHookArgs) {
    const {tx,ctx:c,ticketId:id,type,dto,payload} = a;
    // The scheduler may only confirm preparation. Payments and refunds require staff.
    if (!('access' in c) && type !== 'DELIVERY_CONFIRM') throw new ForbiddenException();
    const {branchId} = c;
    const target = dto?.targetTicketId as string|undefined ?? (type === 'UNDO_MOVE' ? await undoPeer(tx,id,dto?.eventId as string) : undefined);
    await guard(tx,c,id,type,target ?? undefined);
    const save = type === 'SEND' || type === 'DELIVERY_CONFIRM' || (type === 'UNLOCK' && !!(payload?.lineIds as string[])?.length);
    const payment = ['PAY','PAYMENT_RESULT','PAYMENT_RESTORE','CLOSE','DELIVERY_DELIVER'].includes(type);
    if (!save && !payment && type !== 'REFUND') return;
    const cfg = await tx.posFiscalConfig.findUnique({where:{branchId}});
    if (!cfg) return;
    const t = await ticket(tx,c,id);
    const state = await tx.posFiscalTicket.findUnique({where:{ticketId:id}});
    if ((cfg.integration !== 'NONE' || type === 'REFUND' && state?.state === 'ISSUED') && t.lines.length) {
      const route = await this.route(tx,c,cfg,state);
      if (save && !['SENT','PARTIAL'].includes(state?.state ?? '')) {
        // Otomatik kabulde kasiyer beklenemez. Karar yoksa adisyonu beklemeye al.
        const mode = route.mode === 'ask' ? state?.decision : route.mode;
        if (!mode && type === 'DELIVERY_CONFIRM') {
          await saveState(tx,c,id,{state:'SKIPPED'});
          return;
        }
        if (!mode) fail(409,'FISCAL_DECISION',tmsg('Kaydetmeden önce ÖKC gönderim tercihini seçin.'));
        if (mode === 'skip') await saveState(tx,c,id,{state:'SKIPPED',decision:null});
        else if (type === 'DELIVERY_CONFIRM' && route.device?.protocol === 'TSM' && this.problem(route.device,cfg,route.terminalId)) {
          // Platform onayını geri alma. Cihaz düzeldiğinde aynı adisyon yeniden gönderilir.
          const d = route.device;
          await this.record(tx,c,d,'SEND',id,undefined,this.problem(d,cfg,route.terminalId));
          await saveState(tx,c,id,{state:'RETRY',deviceId:d.id,owner:d.name});
        } else await this.send(tx,c,t,cfg,state,route.device,route.terminalId);
      }
      if (payment && 'access' in c) await this.pay(tx,c,t,cfg,state,route.device,route.single,type,route.terminalId,payload);
      if (type === 'REFUND' && state?.state === 'ISSUED') {
        const d = route.device;
        if (!d) return unavailable('OFFLINE');
        const error = this.problem(d,cfg,route.terminalId);
        if (error) return unavailable(error);
        if (payload?.pendingDeviceRefund) return;
        const refund = t.refunds.find(r => r.id === payload?.refundId && r.saleId);
        if (!refund) return;
        await tx.posFiscalDocument.create({data:{accountId:c.accountId,branchId,ticketId:id,deviceId:d.id,key:'refund:'+refund.id,
          number:'I-'+refund.id.slice(0,13),kind:'REFUND',amount:refund.amount,status:'OK',payload:json({lines:refund.lines,payments:refund.payments})}});
        await this.record(tx,c,d,'REFUND',id,{amount:refund.amount});
      }
    }
    if (payment && t.status === 'PAID' && cfg.accounting !== 'NONE') await this.docs.transfer(tx,t,cfg);
  }

  private async send(tx:Tx,c:SendContext,t:Ticket,cfg:PosFiscalConfig,state:State,d?:PosFiscalDevice,terminalId?:string|null) {
    if (t.status !== 'OPEN' || !t.lines.length || state && locked(state.state,'SEND')) throw new ConflictException('Adisyon gönderime uygun değil.');
    // Bulut bağlantısında ödeme öncesi kilit yok: emir tahsilat tamamlanınca açılır.
    if (remote(d?.protocol)) return {state:state?.state ?? 'READY',cloud:true};
    if (!d) return unavailable('OFFLINE');
    const error = this.problem(d,cfg,terminalId);
    if (error) return unavailable(error);
    const lines = await fiscalLines(tx,t,(state?.exceptions ?? {}) as Record<string,string>);
    const driver = fiscalDriver();
    driver.openReceipt();
    lines.forEach(l => driver.addLine(l));
    const number = 'S-' + randomUUID().slice(0,13);
    await this.record(tx,c,d,'SEND',t.id,{number,lines});
    return saveState(tx,c,t.id,{state:d.mode === 'BUSY' ? 'BUSY':'SENT',deviceId:d.id,owner:d.name,number,decision:null});
  }

  private async pay(tx:Tx,c:Actor,t:Ticket,cfg:PosFiscalConfig,state:State,d:PosFiscalDevice|undefined,single:boolean,type:string,terminalId:string|null,payload?:Record<string,unknown>) {
    const {accountId,branchId} = c;
    const id = t.id;
    const lines = await fiscalLines(tx,t,(state?.exceptions ?? {}) as Record<string,string>);
    if (d?.mode === 'BUSY') fail(423,'TICKET_FISCAL_LOCKED',tmsg('Cihaz işlem yapıyor.'));
    const error = d ? this.problem(d,cfg,terminalId) : 'OFFLINE';
    const pending = type === 'PAY' && payload?.status === 'PENDING';
    if (error || !d) {
      const methods = new Set([...t.payments.map(p => p.paymentMethodId), ...(pending ? [payload?.paymentMethodId as string]:[])]);
      const permitted = !methods.has(null) && methods.size && await tx.posPaymentMethod.count({where:{businessId:c.businessId,
        id:{in:[...methods] as string[]},allowCloseWithoutIntegration:true}}) === methods.size;
      if (!permitted || !state?.reason || state.actorId !== c.membershipId || !allowed(c,'POS_MANAGE') ||
          (state.version !== t.version-1 && !(type === 'PAYMENT_RESULT' && state.version === t.version-2))) {
        // Panelin kasası yoktur: kasaya bağlı cihaz oradan bulunamaz, bozuk değildir.
        if (!d && !c.terminalId && type === 'PAYMENT_RESTORE' && await tx.posFiscalDevice.count({where:{branchId,terminalId:{not:null}}}))
          fail(503,'FISCAL_UNAVAILABLE',tmsg('Yazarkasa kasaya bağlı. Bu ödemeyi kasadan geri alın.'));
        return unavailable(error ?? 'OFFLINE');
      }
      if (t.status === 'PAID') {
        await saveState(tx,c,id,{state:'UNMATCHED',deviceId:d?.id,owner:d?.name});
        await tx.posFiscalDocument.create({data:{accountId,branchId,ticketId:id,deviceId:d?.id,key:'escape:'+id,kind:'BYPASS',
          status:'UNMATCHED',amount:t.total,payload:json({reason:state.reason,actor:c.membershipId,methods:[...methods]})}});
        const count = await tx.posFiscalTicket.count({where:{branchId,state:'UNMATCHED'}});
        if (count > cfg.threshold) {
          const managers = (await membersWithAccess(tx,accountId)).filter(m => m.access.coversBranch('POS_MANAGE',{id:branchId,businessId:c.businessId}));
          // Alıcılar dillerine göre gruplanır; Türkçede metin eskisiyle aynı.
          for (const [lang, ids] of await recipientsByLanguage(tx,accountId,managers.map(m => m.membershipId))) {
            await this.notices.notify(tx,accountId,{branchId,kind:'POS_FISCAL',inAppOnly:true,recipients:ids,
              ...fiscalLimitNotice(lang,count),link:'/panel/satis-ekrani/mali'});
          }
        }
      }
      return;
    }
    // Hugin Cloud Link: tek fiş, tam tahsilatta emir. Cihaz çekip sonucu bildirir.
    if (d.protocol === CLOUD_LINK) {
      if (!pending && t.status === 'PAID') await this.cloud.order(tx,c,t,d,lines);
      return;
    }
    // Yerel GMP3: aynı emir modeli, emri kasanın köprüsü çeker.
    if (d.protocol === GMP3_LOCAL) {
      if (!pending && t.status === 'PAID') await this.gmp3.order(tx,c,t,d,lines);
      return;
    }
    if (pending || single && t.status !== 'PAID') return;
    const prior = await tx.posFiscalDocument.findMany({where:{branchId,ticketId:id,kind:'RECEIPT',status:'OK'}});
    const used = prior.map(p => p.payload as unknown as {lines:FiscalLine[];payments:Tender[]});
    const paid = new Set(used.flatMap(p => p.payments.map(x => x.id)));
    const payments = t.payments.filter(p => !paid.has(p.id)).map(p => ({ id:p.id,kind:p.kind,amount:p.amount,method:p.paymentMethodId,
      source:d.protocol === 'TSM' ? 'TSM' : p.source }));
    if (payments.length || !prior.length && t.total === 0) {
      const amount = sum(payments);
      const driver = fiscalDriver();
      driver.openReceipt();
      const issued = portion(lines,used.flatMap(p => p.lines),amount);
      issued.forEach(l => driver.addLine(l));
      payments.forEach(p => driver.pay(p));
      const number = driver.close();
      const key = 'receipt:'+id+':'+t.version;
      await tx.posFiscalDocument.create({data:{accountId,branchId,ticketId:id,deviceId:d.id,key,kind:'RECEIPT',status:'OK',number,amount,
        payload:json({lines:issued,payments})}});
      if (d.protocol === 'TSM') await tx.posTicketPayment.updateMany({where:{ticketId:id,id:{in:payments.map(p => p.id)},source:'MANUAL'},data:{source:'TSM'}});
      await tx.posFiscalDevice.update({where:{id:d.id},data:{lastReceipt:number}});
      await this.record(tx,c,d,'CLOSE',id,{number,amount});
      await saveState(tx,c,id,{state:t.status === 'PAID'?'ISSUED':'PARTIAL',number,deviceId:d.id,owner:d.name,reason:null});
      if (state?.copy) await this.docs.print(tx,c,id);
    } else if (t.status === 'PAID') await saveState(tx,c,id,{state:'ISSUED'});
    if (t.status === 'PAID' && sum(prior)+sum(payments) !== t.total) fail(409,'FISCAL_TOTAL',tmsg('Fiş toplamı adisyonla uyuşmuyor.'));
  }

  async action(tx:Tx,c:Actor,id:string,dto:ActionDto) {
    const {branchId} = c;
    await lockTicket(tx,c,id);
    const t = await ticket(tx,c,id);
    const state = await tx.posFiscalTicket.findUnique({where:{ticketId:id}});
    const cfg = await tx.posFiscalConfig.findUnique({where:{branchId}});
    if (!cfg) throw new ConflictException('ÖKC ayarlarını tamamlayın.');
    const {device:d,terminalId} = await this.route(tx,c,cfg,state);
    const cmd = dto.action;
    if (['OPTIONS','EXCEPTION','SEND'].includes(cmd) && t.lockMembershipId && t.lockMembershipId !== c.membershipId &&
        t.lockExpiresAt && t.lockExpiresAt > new Date() && !allowed(c,'POS_MANAGE')) fail(409,'TICKET_LOCKED',tmsg('Adisyon başka bir kasada düzenleniyor.'));
    if (state?.state === 'BUSY' && cmd !== 'CHECK') fail(423,'TICKET_FISCAL_LOCKED',tmsg('Cihaz işlem yapıyor.'));
    if (remote(d?.protocol)) {
      if (cmd === 'CHECK') return this.cloud.check(tx,c,id);
      if (cmd === 'CANCEL' || cmd === 'VOID') throw new ConflictException(d?.protocol === CLOUD_LINK
        ? 'Bulut bağlantılı yazar kasada fiş iptali cihazdan yapılır.' : 'Kasaya bağlı yazar kasada kesilmiş fişin iptali cihazdan yapılır.');
    }
    if (cmd === 'OPTIONS' || cmd === 'EXCEPTION') {
      if (t.status !== 'OPEN') throw new ConflictException('Adisyon kapandı.');
      const reason = dto.reason?.trim();
      if (reason || cmd === 'EXCEPTION' || dto.lines) requireFiscal(c,'POS_MANAGE');
      if (cmd === 'EXCEPTION' && !reason) fail(422,'FISCAL_REASON',tmsg('Kesinti nedenini yazın.'));
      if (dto.lines && (!t.channel || state && locked(state.state,'SEND') || dto.lines.some(l => !t.lines.some(x => x.id === l.id)))) throw new NotFoundException();
      const exceptions = dto.lines && Object.fromEntries(dto.lines.map(l => [l.id,l.groupId]));
      if (exceptions) await fiscalLines(tx,t,exceptions);
      return saveState(tx,c,id,{single:dto.single,copy:dto.copy,decision:dto.decision,exceptions,
        ...(reason ? {reason,actorId:c.membershipId,version:t.version}:{})});
    }
    if (cmd === 'PRINT') {
      requireFiscal(c);
      await this.docs.print(tx,c,id,true);
      if (d) await this.record(tx,c,d,'PRINT',id);
      return {printed:true};
    }
    if (cmd === 'SEND') return this.send(tx,c,t,cfg,state,d,terminalId);
    if (!d) return unavailable('OFFLINE');
    const error = this.problem(d,cfg,terminalId);
    if (error) return unavailable(error);
    if (cmd === 'CHECK') {
      await this.record(tx,c,d,cmd,id,{brand:d.brand,number:state?.number});
      if (state?.state === 'BUSY' && d.mode !== 'BUSY') return saveState(tx,c,id,{state:'SENT'});
      return {state:state?.state ?? 'READY',number:state?.number};
    }
    requireFiscal(c,'POS_MANAGE');
    if (cmd === 'MATCH') {
      if (state?.state !== 'UNMATCHED') throw new ConflictException('Eşleme bekleyen fiş yok.');
      await this.pay(tx,c,t,cfg,state,d,true,'MATCH',terminalId);
      await tx.posFiscalDocument.updateMany({where:{branchId,ticketId:id,status:'UNMATCHED'},data:{status:'MATCHED'}});
      return {matched:true};
    }
    if (d.mode === 'BUSY') fail(423,'TICKET_FISCAL_LOCKED',tmsg('Cihaz işlem yapıyor.'));
    if (await tx.posTicketPayment.count({where:{ticketId:id,status:{in:['PENDING','PENDING_DEVICE_VOID']}}}))
      fail(409,'PENDING_PAYMENTS',tmsg('Önce bekleyen cihaz işlemini tamamlayın.'));
    if (!state?.number || (cmd === 'CANCEL' ? state.state !== 'SENT' : !['ISSUED','PARTIAL'].includes(state.state)) ||
      t.refunds.some(r => r.kind !== 'OPEN_RETURN') || !fiscalDriver().cancel(state.number)) throw new ConflictException('Belge iptal edilemiyor.');
    await this.record(tx,c,d,cmd,id,{number:state.number});
    if (cmd === 'VOID') await tx.posFiscalDocument.updateMany({where:{ticketId:id,branchId,kind:'RECEIPT',status:'OK'},data:{status:'VOID'}});
    const invoice = await tx.posFiscalDocument.count({where:{branchId,ticketId:id,kind:{in:['INVOICE','ARCHIVE']},status:'OK'}});
    return saveState(tx,c,id,{state:invoice?'INVOICED':'READY',number:null,deviceId:null,owner:null});
  }

  // Kasa kapanışı ve yeniden deneme aynı cihaz ve iş günü için tek belge kullanır.
  async zReport(tx:Tx,c:Actor,deviceId:string,from:Date,to:Date,expected:number) {
    requireFiscal(c,'POS_MANAGE');
    const {accountId,branchId} = c;
    if (await tx.posTicketPayment.count({where:{accountId,ticket:{branchId},status:{in:['PENDING','PENDING_DEVICE_VOID']}}}))
      fail(409,'PENDING_PAYMENTS',tmsg('Bekleyen cihaz işlemlerini tamamlayın.'));
    const d = await tx.posFiscalDevice.findFirst({where:{accountId,id:deviceId,branchId}});
    const cfg = await tx.posFiscalConfig.findUnique({where:{accountId,branchId}});
    if (!d || !cfg) throw new NotFoundException();
    const key = 'z:'+deviceId+':'+from.toISOString()+':'+to.toISOString();
    const prior = await tx.posFiscalDocument.findUnique({where:{accountId_key:{accountId,key},branchId,deviceId,kind:'Z'}});
    if (prior) return prior;
    const error = this.problem(d,cfg,c.terminalId);
    if (error) {
      await this.record(tx,c,d,'Z',undefined,undefined,error);
      return unavailable(error);
    }
    if (d.mode === 'BUSY') fail(423,'FISCAL_BUSY',tmsg('ÖKC işlem yapıyor. İşlem bitince yeniden deneyin.'));
    const rows = await tx.posFiscalDocument.findMany({where:{accountId,branchId,deviceId,status:'OK',kind:{in:['RECEIPT','REFUND']},createdAt:{gte:from,lt:to}}});
    const result = reconcile(rows,expected);
    const z = fiscalDriver().zReport(result.amount);
    await this.record(tx,c,d,'Z',undefined,z);
    await tx.posFiscalDevice.update({where:{id:deviceId,accountId,branchId},data:{lastZ:z.number}});
    return tx.posFiscalDocument.create({data:{accountId,branchId,deviceId,key,kind:'Z',status:'OK',number:z.number,amount:z.total,payload:json({...result,from,to})}});
  }
}
