import { Test } from '@nestjs/testing';
import { POS_PROVIDERS } from '../pos.parts';
import { PosTicketsService } from '../tickets.service';
import { OrdersService } from '../delivery/orders.service';
import { PosPrintQueueService } from '../printing/print-queue.service';
import { FiscalOrders, FiscalPrintQueue } from './fiscal-links';
import { FiscalTickets } from './fiscal-tickets';
import { HttpException } from '@nestjs/common';
import { FakeCardTerminal } from '../card-terminal-drivers';
import { fiscalLines, linesOf, paymentMap, Ticket, windowStart } from './documents';
import { FiscalLine, health, MemoryFiscal, MemoryOutgoing, portion, reconcile, sum } from './drivers';
import { Actor, FiscalService, locked } from './fiscal.service';
import { retryDeclined } from './fiscal-tickets';

const line = (id:string,amount:number,tax:number):FiscalLine => ({id,name:id,rateBp:1000,amount,tax,department:1});
const rows = [line('a',100,9),line('b',11,1)];
const now = new Date('2030-01-02T12:30:00Z');
describe('Mali belge hesapları',()=>{
  it('üç parçanın kuruşları, her satırın tutarı ve KDV toplamı aynen korunur',()=>{
    const issued:FiscalLine[] = [];
    for (const amount of [1,39,71]) {
      const p = portion(rows,issued,amount);
      expect(sum(p)).toBe(amount);
      issued.push(...p);
    }
    for (const row of rows) {
      const parts = issued.filter(p=>p.id===row.id);
      expect(sum(parts)).toBe(row.amount);
      expect(parts.reduce((s,p)=>s+p.tax,0)).toBe(row.tax);
    }
    expect(()=>portion(rows,issued,1)).toThrow(HttpException);
    expect(()=>portion(rows,[], -1)).toThrow(HttpException);
  });
  it('ikram ve sıfır bedel fişi, para üstü ve bahşişten bağımsız ödeme denetimi',()=>{
    const d = new MemoryFiscal();
    d.openReceipt();
    d.addLine(line('a',0,0));
    expect(d.close()).toMatch(/^F-/);
    d.openReceipt();
    rows.forEach(l=>d.addLine(l));
    expect(()=>d.close()).toThrow(HttpException);
    d.pay({id:'p',amount:111,source:'TSM',kind:'CASH',method:'m'});
    expect(d.cancel(d.close())).toBe(true);
    expect(d.capabilities).toContain('VOID');
  });
  it('kupon ve elle indirimden sonraki kuver iki KDV oranına dağılır',()=>{
    const item = (id:string,rate:number) => ({id,taxRateBp:rate,parentLineId:null,quantity:1,unitPrice:1000,removedAt:null,promoDiscount:100});
    const t = {lines:[item('a',1000),item('b',2000)],discountType:'AMOUNT',discountValue:200,promoDiscount:200,
      serviceChargeType:'PERCENT',serviceChargeValue:1000,total:1540} as unknown as Ticket;
    const result = linesOf(t);
    expect(result.map(l=>l.amount)).toEqual([700,700,70,70]);
    expect(result.map(l=>l.tax)).toEqual([64,117,6,12]);
    expect(()=>linesOf({...t,total:1541})).toThrow();
  });
  it('Z tutarından iade düşer, fark işaretlidir',()=>{
    const z = reconcile([{amount:1100,kind:'RECEIPT'},{amount:200,kind:'REFUND'}],901);
    expect(z).toEqual({amount:900,expected:901,difference:-1});
    expect(new MemoryFiscal().zReport(z.amount).total).toBe(900);
  });
  it('kurye ve platform tahsilatını aynı tutarlı kasa ödemesiyle karıştırmaz',()=>{
    const payments = ['CASH','CARD','ONLINE'].map(kind=>({kind,source:'DELIVERY',paymentMethodId:null,amount:100}));
    const mapped = paymentMap({payments} as Ticket, payments.map(p=>({id:'delivery-'+p.kind,type:p.kind,account:p.kind+'-1'})));
    expect(mapped.map(p=>[p.amount,p.account])).toEqual([[100,'CASH-1'],[100,'CARD-1'],[100,'ONLINE-1']]);
  });
  it('48 saatlik pencere UTC gün sınırını aşar ve banka eşlemesi tahsilatı değiştirmez',()=>{
    expect(windowStart(now).toISOString()).toBe('2029-12-31T12:30:00.000Z');
    expect(paymentMap({payments:[{amount:100,tip:50,change:10,paymentMethodId:'k'}]} as Ticket,
      [{id:'k',type:'Banka',account:'Deneme'}])[0]).toMatchObject({amount:100,type:'Banka',account:'Deneme'});
  });
});

describe('Cihaz ve bağlantı',()=>{
  it('altı saniye sınırı ve kâğıt uyarısı',()=>{
    expect(health({lastSeenAt:now,error:null},+now+5999)).toBe(true);
    expect(health({lastSeenAt:now,error:null},+now+6000)).toBe(false);
    expect(health({lastSeenAt:now,error:'PAPER'},+now)).toBe(false);
  });
  it('işlemde ödeme de engellenir, gönderilen adisyon ödenebilir, belgeli satış iade edilebilir',()=>{
    expect(locked('BUSY','PAY')).toBe(true);
    expect(locked('SENT','PAY')).toBe(false);
    expect(locked('SENT','TREAT')).toBe(true);
    expect(locked('PARTIAL','MOVE')).toBe(true);
    expect(locked('ISSUED','REOPEN')).toBe(true);
    expect(locked('ISSUED','REFUND')).toBe(false);
  });
  it('kart iadesinde kesin ret bir kez tekrarlanır, zaman aşımında durur',async()=>{
    const card = new FakeCardTerminal().queue('DECLINED','APPROVED','TIMEOUT');
    expect((await retryDeclined(card).refund('a','x',210)).outcome).toBe('APPROVED');
    expect((await retryDeclined(card).refund('b','y',220)).outcome).toBe('TIMEOUT');
    expect(card.calls.map(c=>c.amount)).toEqual([210,210,220]);
  });
  it('giden deneme belgesi ve belgesiz aktarım farklı işlerdir',()=>{
    const driver = new MemoryOutgoing();
    const data = {key:'a',kind:'ARCHIVE',provider:'FAKE',amount:100,detail:[]};
    expect(driver.issue(data)).toHaveProperty('ettn');
    expect(driver.issue({...data,provider:'BILINMIYOR'})).toBeNull();
    for (const provider of ['PARASUT','WEFACT','WEGS']) expect(driver.transfer({...data,provider})).toBe(true);
  });
});

it('satış, paket ve yazdırma servislerini mali belge bağlantılarıyla açar',async()=>{
  const providers = POS_PROVIDERS.filter(p=>typeof p==='object' && 'useClass' in p);
  const module = await Test.createTestingModule({providers}).useMocker(()=>({})).compile();
  try {
    expect(module.get(PosTicketsService)).toBeInstanceOf(FiscalTickets);
    expect(module.get(OrdersService)).toBeInstanceOf(FiscalOrders);
    expect(module.get(PosPrintQueueService)).toBeInstanceOf(FiscalPrintQueue);
  } finally { await module.close(); }
});

it('paket satırında seçilen departman ve KDV ile hesaplar, brüt tutarı korur',async()=>{
  const tx = {
    posTaxGroup:{findMany:async()=>[{id:'g',rateBp:2000,fiscalDepartment:2}]},
    posMenuItem:{findMany:async()=>[]},
  };
  const t={lines:[{id:'l',name:'Örnek',taxRateBp:1000,quantity:1,unitPrice:1200,parentLineId:null,removedAt:null}],total:1200} as unknown as Ticket;
  await expect(fiscalLines(tx as never,t,{})).rejects.toMatchObject({response:{code:'FISCAL_DEPARTMENT'}});
  expect(await fiscalLines(tx as never,t,{l:'g'})).toEqual([{id:'l',name:'Örnek',amount:1200,tax:200,rateBp:2000,department:2}]);
});

it('teslimat ücreti aynı KDV oranındaki en küçük departmana yazılır; o oranda departman yoksa eşleme istenir',async()=>{
  const groups=[{id:'g',rateBp:2000,fiscalDepartment:5},{id:'h',rateBp:2000,fiscalDepartment:3},{id:'x',rateBp:1000,fiscalDepartment:1}];
  const tx={posTaxGroup:{findMany:async()=>groups},posMenuItem:{findMany:async()=>[]}};
  const fee=(taxRateBp:number)=>({lines:[{id:'f',kind:'FEE',name:'Teslimat ücreti',taxRateBp,quantity:1,unitPrice:2990,parentLineId:null,removedAt:null}],total:2990}) as unknown as Ticket;
  expect(await fiscalLines(tx as never,fee(2000),{})).toEqual([{id:'f',name:'Teslimat ücreti',amount:2990,tax:498,rateBp:2000,department:3}]);
  await expect(fiscalLines(tx as never,fee(100),{})).rejects.toMatchObject({response:{code:'FISCAL_DEPARTMENT'}});
});

it('menüde olmayan ürün ve ona dağılan servis, KDV oranının departmanına yazılır',async()=>{
  const groups=[{id:'g',rateBp:2000,fiscalDepartment:5},{id:'x',rateBp:1000,fiscalDepartment:1}];
  const tx={posTaxGroup:{findMany:async()=>groups},posMenuItem:{findMany:async()=>[]}};
  const t={lines:[{id:'c',kind:'ITEM',menuItemId:null,productKey:'pos:custom:tabak',name:'Tabak',taxRateBp:1000,quantity:1,unitPrice:10000,parentLineId:null,removedAt:null}],
    serviceChargeType:'PERCENT',serviceChargeValue:1000,total:11000} as unknown as Ticket;
  const rows=await fiscalLines(tx as never,t,{});
  expect(rows.every(r=>r.department===1&&r.rateBp===1000)).toBe(true);
  expect(rows.reduce((a,r)=>a+r.amount,0)).toBe(11000);
});

it('kapanış bağlantısı cihaz ve zaman aralığıyla sınırlıdır, aynı Z ikinci kez kesilmez',async()=>{
  const service=new FiscalService({} as never,{} as never,{} as never,{} as never,{} as never);
  const record=jest.spyOn(service,'record').mockResolvedValue(undefined);
  const actor={accountId:'a',branchId:'b',access:{coversBranch:()=>true}} as unknown as Actor;
  const from=new Date('2030-01-01T12:30:00.000Z');
  const create=jest.fn(({data})=>data);
  const findMany=jest.fn(async()=>[{kind:'RECEIPT',amount:750},{kind:'REFUND',amount:100}]);
  const tx={posTicketPayment:{count:async()=>0},posFiscalDevice:{findFirst:async()=>({id:'d',mode:'OK'}),update:jest.fn()},
    posFiscalConfig:{findUnique:async()=>({})},posFiscalDocument:{findUnique:()=>create.mock.calls[0]?.[0].data,findMany,create}};
  const run=()=>service.zReport(tx as never,actor,'d',from,now,650);
  const z=await run();
  expect(z.payload).toMatchObject({amount:650,expected:650,difference:0});
  expect(findMany).toHaveBeenCalledWith({where:expect.objectContaining({branchId:'b',deviceId:'d',createdAt:{gte:from,lt:now}})});
  expect(await run()).toEqual(z);
  expect(record).toHaveBeenCalledTimes(1);
  expect(create).toHaveBeenCalledTimes(1);
});
