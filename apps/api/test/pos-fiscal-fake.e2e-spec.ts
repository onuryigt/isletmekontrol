import { randomUUID } from 'node:crypto';
import { PrismaService } from '../src/db/prisma.service';
import { PosAuthService } from '../src/pos/pos-auth.service';
import { PosEventsService } from '../src/pos/events.service';
import { FiscalService } from '../src/pos/edocument/fiscal.service';
import { pos5Setup, Pos5 } from './pos5-kit';
import { Kit, setup, root, config, device } from './pos9-kit';
import { deliveryKit } from './pos-delivery-kit';

jest.setTimeout(120000);
describe('ÖKC · satış ve tahsilat',()=>{
  let k:Pos5, f:Kit;
  beforeAll(async()=>{k=await pos5Setup('Mali deneme');f=await setup(k);});
  afterAll(async()=>k?.close());
  beforeEach(async()=>{k.fake.reset();await f.set('OK');await f.cfg();});
  const add = (t:{id:string;version:number},status:number)=>k.kit.cmd(k.M(),t,{type:'ADD_ITEM',menuItemId:k.items.cay,quantity:1},status);
  const z = async (expected:number) => {
    const c = await k.app.get(PosAuthService).staff('Bearer '+k.deviceToken,k.sessions.M);
    return k.app.get(PrismaService).run(c,tx=>k.app.get(FiscalService).zReport(tx,c,f.id,new Date('2000-01-01T00:00:00Z'),new Date('2200-01-01T00:00:00Z'),expected));
  };

  it('üç ödeme tek fiş, sunucuda 423 ve POS toplamı ile mutabık tek Z',async()=>{
    let t = await f.sale();
    expect((await f.detail(t.id)).state.state).toBe('SKIPPED');
    for (const amount of [500,600]) {
      t=(await f.pay(t,{mode:'AMOUNT',amount})).ticket;
      expect((await f.detail(t.id)).documents).toHaveLength(0);
    }
    t=(await f.pay(t)).ticket;
    expect(t.payments).toHaveLength(3);
    expect((await f.detail(t.id)).documents).toEqual([expect.objectContaining({kind:'RECEIPT',amount:2000})]);
    expect((await add(t,423)).code).toBe('TICKET_FISCAL_LOCKED');
    const report = await z(t.total);
    expect(report.payload).toMatchObject({difference:0,expected:2000});
    expect((await z(t.total)).id).toBe(report.id);
  });
  it('tek fiş kapalıyken iki fiş ve ödemeyi tekrar oynatmada yeni belge yok',async()=>{
    const t=await f.sale();
    await f.act(t.id,'OPTIONS',{single:false});
    const dto={clientOpId:randomUUID(),mode:'AMOUNT',amount:701};
    const part=await f.pay(t,dto);
    expect((await f.pay(t,dto)).duplicate).toBe(true);
    await f.pay(part.ticket);
    expect((await f.detail(t.id)).documents.map((x:{amount:number})=>x.amount).sort((a:number,b:number)=>a-b)).toEqual([701,1299]);
  });
  it('işletme ayarı "Tek mali fiş" kapalıyken her ödeme kendi fişini alır; adisyondaki seçim ayarı ezer',async()=>{
    const setting=(singleFiscalReceipt:boolean)=>f.api.put('/pos/settings').send({businessId:k.A.businessId,settings:{singleFiscalReceipt}}).expect(200);
    const amounts=async(id:string)=>(await f.detail(id)).documents.map((x:{amount:number})=>x.amount).sort((a:number,b:number)=>a-b);
    const twice=async(t:{id:string;version:number})=>{const part=(await f.pay(t,{mode:'AMOUNT',amount:701})).ticket;const first=await amounts(t.id);await f.pay(part);return [first,await amounts(t.id)];};
    await setting(false);
    try {
      expect(await twice(await f.sale())).toEqual([[701],[701,1299]]);
      const t=await f.sale();
      await f.act(t.id,'OPTIONS',{single:true});
      expect(await twice(t)).toEqual([[],[2000]]);
    } finally {await setting(true);}
    expect(await twice(await f.sale())).toEqual([[],[2000]]);
  });
  it('otomatik TSM gönderimi, cihaz meşgulken kilit, geri çekme ve canlı olay',async()=>{
    await f.api.put(f.url+'/tsm').send({code:'TEST'}).expect(200);
    await f.set('BUSY','TSM');await f.cfg({fiscalOnSend:'auto'});
    const events:string[]=[];
    const off=k.app.get(PosEventsService).subscribe(k.A.branchId,e=>events.push(e.type));
    try {
      const t=await f.sale();
      expect((await f.detail(t.id)).state).toMatchObject({state:'BUSY',owner:'Deneme ÖKC'});
      expect((await add(t,423)).code).toBe('TICKET_FISCAL_LOCKED');
      await f.act(t.id,'CANCEL',{},423);
      await f.set('OK','TSM');
      await f.act(t.id,'CHECK');
      await add(t,423);
      await f.act(t.id,'CANCEL');
      await add(t,200);
      expect(events).toContain('pos_device_command');
    } finally {off();}
  });
  it('sor kipi kararsız kayda izin vermez, istemciden doğrulama atlanamaz',async()=>{
    await f.cfg({fiscalOnSend:'ask'});
    const t=await k.ticketWith(k.M(),[[k.items.cay,1]],false);
    const save=()=>k.M().post('/pos/tickets/'+t.id+'/unlock');
    await save().expect(409);
    await f.act(t.id,'OPTIONS',{decision:'send'});
    await save().expect(200);
    expect((await f.detail(t.id)).state.state).toBe('SENT');
    await f.pay(t,{skipDeviceValidation:true},400);
    await f.act(t.id,'CANCEL');
  });
  it('eksik departman gönderimi durdurur, kullanımdaki grup silinmez, geçmiş oran korunur',async()=>{
    const t=await k.ticketWith(k.M(),[[k.items.tatli,1]]);
    const group={name:'İkinci',rateBp:1000};
    const id=(await f.api.put(f.url+'/group').send(group).expect(200)).body.id;
    await f.api.put(f.url+'/item/'+k.items.tatli).send({groupId:id}).expect(200);
    expect((await f.act(t.id,'SEND',{},422)).body.code).toBe('FISCAL_DEPARTMENT');
    await f.api.delete(f.url+'/group/'+id).expect(409);
    await f.api.put(f.url+'/group').send({...group,id,fiscalDepartment:2}).expect(200);
    await f.pay(t);
    const updated=await f.api.put(f.url+'/group').send({...group,id,rateBp:2000,fiscalDepartment:2}).expect(200);
    expect(updated.body.history).toHaveLength(3);
    const r=await k.db.query("SELECT payload FROM pos_fiscal_documents WHERE ticket_id=$1 AND kind='RECEIPT'",[t.id]);
    expect(r.rows[0].payload.lines[0].rateBp).toBe(1000);
  });
  it('bayrak ve yetki ile gerekçe zorunlu, hata açık bırakır, sonradan eşlenir',async()=>{
    const t=await f.sale();
    await f.set('OFFLINE');
    const flag=(v:boolean)=>f.api.patch('/pos/payment-methods/'+k.methods.cash.id).send({allowCloseWithoutIntegration:v}).expect(200);
    await flag(false);
    expect((await f.pay(t,{},503)).code).toBe('FISCAL_UNAVAILABLE');
    await flag(true);
    await f.pay(t,{},503);
    await k.W().post(root+'action/'+t.id).send({action:'EXCEPTION',reason:'Kesinti'}).expect(403);
    await f.act(t.id,'EXCEPTION',{},422);
    await f.act(t.id,'EXCEPTION',{reason:'Deneme kesintisi'});
    expect((await f.pay(t)).ticket.status).toBe('PAID');
    expect((await f.detail(t.id)).state.state).toBe('UNMATCHED');
    const unmatched = async () => (await k.M().get('/pos/day-end').expect(200)).body.unmatched;
    expect(await unmatched()).toContainEqual({ id: t.id, number: t.number, reason: 'Deneme kesintisi' });
    await f.set('OK');
    await f.act(t.id,'MATCH');
    await f.act(t.id,'MATCH',{},409);
    expect(await unmatched()).not.toContainEqual(expect.objectContaining({ id: t.id }));
    expect((await f.detail(t.id)).state.state).toBe('ISSUED');
  });
  it('kâğıt hatasından sonra yeniden dene, fiş iptalinde belge izi kalır',async()=>{
    const t=await f.sale();
    await f.set('PAPER');await f.pay(t,{},503);
    expect((await k.M().get('/pos/tickets/'+t.id)).body.status).toBe('OPEN');
    await f.set('OK');await f.pay(t);await f.act(t.id,'VOID');
    expect((await f.detail(t.id)).documents[0].status).toBe('VOID');
  });
  it('uzak onay talebinden sonra ÖKC kilitlenirse karar kalemi değiştiremez',async()=>{
    const t=await k.ticketWith(k.W(),[[k.items.cay,1]]);
    const body={type:'TREAT',version:t.version,clientOpId:randomUUID(),lineId:t.lines[0].id,reason:'İşletme ikramı'};
    const req=await k.W().post('/pos/terminal/approvals/ticket/'+t.id).send(body).expect(201);
    await f.act(t.id,'SEND');
    const result=await k.kit.api(k.manager).post('/pos/approvals/'+req.body.id+'/decision').send({decision:'APPROVED'}).expect(200);
    expect(result.body.result).toBe('FAILED');
    const row=await k.db.query('SELECT failure_code FROM pos_approval_requests WHERE id=$1',[req.body.id]);
    expect(row.rows[0].failure_code).toBe('receipt_locked');
    await f.act(t.id,'CANCEL');
  });
  it('kartta bekleyen tahsilat Z raporunu engeller',async()=>{
    const t=await f.sale();
    k.fake.queue('TIMEOUT');
    const result=await f.pay(t,{paymentMethodId:k.methods.card.id});
    expect(result.ticket.pendingTotal).toBe(t.total);
    await expect(z(t.total)).rejects.toMatchObject({response:{code:'PENDING_PAYMENTS'}});
  });
  it('kart iadesinde mali iade kaydı ve kesin ret sonrası tek tekrar',async()=>{
    const t=await f.sale();
    const paid=(await f.pay(t,{paymentMethodId:k.methods.card.id})).ticket;
    k.fake.queue('DECLINED','APPROVED');
    await k.kit.cmd(k.M(),paid,{type:'REFUND',reason:'Hatalı tahsilat',restock:false});
    expect(k.fake.calls.filter(c=>c.op==='refund')).toHaveLength(2);
    expect((await f.detail(t.id)).documents).toContainEqual(expect.objectContaining({kind:'REFUND',amount:2000}));
  });
  it('TSM kesintisinde paket onayı korunur, yeniden gönderimden sonra tek kurye tahsilatı aktarılır',async()=>{
    const p=await deliveryKit(k.app,'Paket kesinti');
    const url='/pos/fiscal/'+p.branchId;
    const d={...device,mode:'OFFLINE',protocol:'TSM'};
    const deviceId=(await p.api.put(url+'/device').send(d).expect(200)).body.id;
    await p.api.put(url+'/tsm').send({code:'TEST'}).expect(200);
    await p.api.put(url+'/config').send({...config,fiscalOnSend:'auto',accounting:'WEGS',
      mappings:[{id:'delivery-CASH',type:'Nakit',account:'Kurye'}]}).expect(200);
    const groupId=(await p.api.put(url+'/group').send({name:'Paket',rateBp:1000,fiscalDepartment:1})).body.id;
    await p.api.put(url+'/item/'+p.item).send({groupId}).expect(200);
    const {id,ticketId}=(await p.post('/orders',p.order())).body;
    await p.act(id,'approve',{minutes:10});
    expect((await p.t.get(root+ticketId)).body.state.state).toBe('RETRY');
    await p.api.put(url+'/device').send({...d,id:deviceId,mode:'OK'}).expect(200);
    await p.t.post(root+'action/'+ticketId).send({action:'SEND'}).expect(201);
    await p.act(id,'prepared');
    await p.act(id,'deliver');
    expect((await p.api.get(url)).body.documents).toEqual(expect.arrayContaining([
      expect.objectContaining({kind:'TRANSFER',status:'OK',amount:10000}),
      expect.objectContaining({kind:'RECEIPT',status:'OK',amount:10000})]));
  });
  it('paket tesliminde tahsilat ve ÖKC aynı işlemde, hata sonrası tekrar tek fiş',async()=>{
    const p=await deliveryKit(k.app,'Deneme teslimat');
    const url='/pos/fiscal/'+p.branchId;
    await p.api.put(url+'/device').send({name:'Deneme',brand:'Pavo',deviceModel:'Test',serial:'TEST-S',registration:'TEST',mode:'OK',connection:'CLOUD',protocol:'GMP-3'}).expect(200);
    const {id,ticketId}=(await p.post('/orders',p.order())).body;
    await p.act(id,'approve',{minutes:10});await p.act(id,'prepared');
    await p.act(id,'deliver',{},422);
    const groupId=(await p.api.put(url+'/group').send({name:'Paket',rateBp:1000,fiscalDepartment:1})).body.id;
    await p.api.put(url+'/item/'+p.item).send({groupId}).expect(200);
    await p.act(id,'deliver');
    expect((await p.t.get(root+ticketId)).body.documents).toEqual([expect.objectContaining({amount:10000})]);
    await k.M().get(root+ticketId).expect(404);
  });
  it('menüde olmayan ürün, kendi KDV oranındaki departmanla yazarkasaya gider',async()=>{
    await k.putSettings({customItems:true});
    let t=await k.ticketWith(k.M(),[[k.items.cay,1]]);
    t=(await k.kit.cmd(k.M(),t,{type:'ADD_ITEM',customItem:{name:'Özel tabak',price:4000,taxRateBp:1000}})).ticket;
    t=(await k.M().post('/pos/tickets/'+t.id+'/unlock').expect(200)).body.ticket;
    t=(await f.pay(t)).ticket;
    expect((await f.detail(t.id)).documents).toEqual([expect.objectContaining({kind:'RECEIPT',status:'OK',amount:6000})]);
  });
});
