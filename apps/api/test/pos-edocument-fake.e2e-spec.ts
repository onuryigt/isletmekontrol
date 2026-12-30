import { PrismaService } from '../src/db/prisma.service';
import { MemoryOutgoing } from '../src/pos/edocument/drivers';
import { SalesDocuments } from '../src/pos/edocument/documents';
import { deliveryKit } from './pos-delivery-kit';
import { pos5Setup, Pos5 } from './pos5-kit';
import { Kit, setup, root } from './pos9-kit';

jest.setTimeout(120000);
describe('Satış belgesi · alıcı, aktarım ve hesap sınırı',()=>{
  let k:Pos5,f:Kit;
  const taxId='0123456789';
  const invalid={taxId:'0123456780'};
  const body={kind:'ARCHIVE',name:'Deneme alıcısı',taxId:'1234567808'};
  beforeAll(async()=>{
    k=await pos5Setup('Belge deneme',['FINANCE']); f=await setup(k);
    await f.api.post('/pos/printers').send({branchId:k.A.branchId,name:'Deneme yazıcı',connection:'CLOUD',isDefault:true,columns:42}).expect(201);
  });
  afterAll(async()=>k?.close());
  afterEach(()=>jest.restoreAllMocks());

  it('panel ve terminal her belgede VKN ve TCKN sağlamasını zorunlu tutar',async()=>{
    const t=await f.sale();
    for (const input of [invalid,{taxId:'00000000000'}]) {
      const b={kind:'ARCHIVE',...input};
      expect((await f.api.post(f.url+'/document/'+t.id).send(b).expect(422)).body.code).toBe('TAX_ID_INVALID');
      expect((await k.M().post(root+'document/'+t.id).send(b).expect(422)).body.code).toBe('TAX_ID_INVALID');
    }
  });

  it('cari müşterinin VKN ile bulunması, e-Adisyon ve tahsilattan sonra tek e-Fatura',async()=>{
    const {businessId,accountId}=k.A;
    await f.api.put('/pos/ops/policy').send({businessId,serviceChargeType:'NONE',serviceChargeValue:0,serviceChargeAuto:false,
      serviceChargeOrderTypes:['DINE_IN'],allowedDiscountRates:[],onlyDefinedDiscounts:false,accountsEnabled:true}).expect(200);
    const method=(await f.api.post('/pos/payment-methods').send({businessId,kind:'ACCOUNT',name:'Deneme cari'}).expect(201)).body;
    const party=await k.app.get(PrismaService).run({accountId},tx=>tx.ledgerParty.create({data:{businessId,accountId,name:'Deneme cari',isCustomer:true,
      taxId,posAccount:true,allowNegative:true,creditLimit:50000,city:'Deneme',taxOffice:'Örnek',createdByName:'Deneme'}}));
    const office=(await f.api.post(f.url+'/office').send({city:'Deneme',name:'Örnek',version:1}).expect(201)).body;
    const who=(await k.M().post(root+'buyer').send({taxId}).expect(201)).body;
    expect(who).toMatchObject({party:{id:party.id,name:party.name},taxpayer:true});
    const t=await f.sale();
    const url=root+'document/'+t.id;
    await k.M().post(url).send({kind:'ADDITION',taxId}).expect(201);
    await f.pay(t,{paymentMethodId:method.id,partyId:party.id});
    const dto={kind:'INVOICE',taxId,officeId:office.id};
    const doc=(await k.M().post(url).send(dto).expect(201)).body;
    expect(doc).toMatchObject({status:'OK',amount:t.total,ettn:expect.any(String)});
    expect((await f.api.post(f.url+'/document/'+t.id).send(dto).expect(201)).body.id).toBe(doc.id);
    const prints=await k.db.query('SELECT document FROM pos_print_jobs WHERE ticket_id=$1',[t.id]);
    expect(JSON.stringify(prints.rows)).toContain(doc.ettn);
    expect(JSON.stringify(prints.rows)).toContain(doc.number);

    const p=await deliveryKit(k.app,'Belge yalıtım');
    const other='/pos/fiscal/'+p.branchId;
    expect((await p.t.post(root+'buyer').send({taxId}).expect(201)).body.party).toBeNull();
    await p.api.post(other+'/document/'+t.id).send(dto).expect(404);
    await p.t.post(url).send(dto).expect(404);
    expect((await p.api.get(other)).body.offices).toEqual([]);
  });

  it('belge kayıtlı satışın para birimini taşır; açık adisyonda işletmeninkini',async()=>{
    const paid=await f.sale(),open=await f.sale();
    await f.pay(paid);
    await k.M().post(root+'document/'+paid.id).send(body).expect(201);
    await k.M().post(root+'document/'+open.id).send({...body,kind:'ADDITION'}).expect(201);
    const seen=async(id:string)=>[(await f.detail(id)).documents.map((d:{currency:string})=>d.currency),
      (await f.api.get(f.url).expect(200)).body.documents.filter((d:{ticketId:string})=>d.ticketId===id).map((d:{currency:string})=>d.currency)];
    const once=(await seen(paid.id))[0].length;
    expect(once).toBeGreaterThan(0);
    await k.db.query("UPDATE sales SET currency='EUR' WHERE id=(SELECT sale_id FROM pos_tickets WHERE id=$1)",[paid.id]);
    expect((await seen(paid.id))[0]).toEqual(Array(once).fill('EUR'));
    expect(new Set((await seen(paid.id))[1])).toEqual(new Set(['EUR']));
    expect(await seen(open.id)).toEqual([['TRY'],['TRY']]);
  });

  it('kesilmiş belgeye başka alıcı gelirse çakışma döner, belge ve ilk alıcı açılmaz; aynı istek önceki sonuçtur',async()=>{
    const paid=await f.sale(),open=await f.sale();
    await f.pay(paid);
    const other={taxId:'10000000146',firstName:'Başka',lastName:'Alıcı'};
    for (const [id,kind] of [[paid.id,'ARCHIVE'],[open.id,'ADDITION']]) {
      const url=root+'document/'+id;
      const doc=(await k.M().post(url).send({...body,kind}).expect(201)).body;
      const clash=(await f.api.post(f.url+'/document/'+id).send({...other,kind}).expect(409)).body;
      expect(clash).toMatchObject({code:'POS_DOCUMENT_BUYER'});
      expect(JSON.stringify(clash)).not.toMatch(new RegExp([body.taxId,body.name,doc.number,doc.ettn].join('|')));
      expect((await k.M().post(url).send({...body,kind}).expect(201)).body).toMatchObject({id:doc.id,number:doc.number,attempts:1});
    }
  });

  it('aynı vergi numarasıyla başka adres seçilirse belge o adresle kesilmiş gibi dönmez',async()=>{
    const paid=await f.sale();
    await f.pay(paid);
    const url=root+'document/'+paid.id;
    const first={...body,city:'Örnek',address:'Merkez sokak 1',phone:'05000000001'};
    const doc=(await k.M().post(url).send(first).expect(201)).body;
    const clash=(await k.M().post(url).send({...first,address:'Yazlık sokak 9'}).expect(409)).body;
    expect(clash).toMatchObject({code:'POS_DOCUMENT_BUYER',message:expect.stringContaining('başka alıcı bilgileriyle')});
    expect(JSON.stringify(clash)).not.toContain('Merkez');
    await k.M().post(url).send({...first,address:undefined}).expect(409);
    expect((await k.M().post(url).send({...first,address:' Merkez sokak 1 '}).expect(201)).body).toMatchObject({id:doc.id,number:doc.number,attempts:1});
  });

  it('e-Arşiv hatası kılavuzla saklanır ve tekrar aynı belge numarasıyla tekilleşir',async()=>{
    const t=await f.sale();await f.pay(t);
    const url=f.url+'/document/'+t.id;
    jest.spyOn(k.app.get(MemoryOutgoing),'issue').mockReturnValueOnce(null);
    const failed=(await f.api.post(url).send(body).expect(201)).body;
    expect(failed.error).toContain('Ne yapmalı');
    const doc=(await f.api.post(url).send(body).expect(201)).body;
    expect(doc).toMatchObject({status:'OK',attempts:2,id:failed.id});
    expect((await f.api.post(url).send(body).expect(201)).body.number).toBe(doc.number);
  });

  it('A10 · ad ve soyad ayrı zorunlu, iletişim ve adres belge olmadan saklanır, başka hesap görmez', async () => {
    const identity = { taxId: '19090909018' };
    const office = (await f.api.post(f.url + '/office').send({ city: 'Örnek', name: 'Deneme', code: '000115', version: 2 }).expect(201)).body;
    const data = { ...identity, firstName: 'Deneme', middleName: 'İkinci', lastName: 'Alıcı',
      city: 'Örnek', district: 'Deneme', country: 'Türkiye', address: 'Örnek sokak', officeId: office.id,
      phone: '05000000000', email: 'deneme@example.invalid' };
    const save = (body: object) => k.M().post(root + 'buyer/save').send(body);
    await save({ ...data, lastName: ' ' }).expect(422);
    await save({ ...data, firstName: undefined }).expect(422);
    await save({ ...data, email: 'hatalı' }).expect(400);
    await save({ ...data, phone: '555' }).expect(400);
    const saved = (await save(data).expect(201)).body.saved;
    expect(saved).toMatchObject({ ...data, officeCode: '000115', name: 'Deneme İkinci Alıcı' });
    expect((await f.api.post(f.url + '/buyer').send(identity).expect(201)).body.saved).toEqual(saved);
    const foreign = await deliveryKit(k.app, 'Başka belge hesabı');
    expect((await foreign.t.post(root + 'buyer').send(identity).expect(201)).body.saved).toBeNull();
    await foreign.t.post(root + 'buyer/save').send(data).expect(404);
    await foreign.api.post(f.url + '/buyer/save').send(data).expect(403);
    await foreign.api.post('/pos/fiscal/' + foreign.branchId + '/buyer/save').send({ ...data, officeId: undefined, firstName: 'Farklı' }).expect(201);
    expect((await k.M().post(root + 'buyer').send(identity).expect(201)).body.saved).toEqual(saved);
    const t = await f.sale();
    await k.M().post(root + 'document/' + t.id).send({ ...identity, name: 'Tek kutu', kind: 'ADDITION' }).expect(422);
    await k.M().post(root + 'document/' + t.id).send({ ...data, kind: 'ADDITION' }).expect(201);
    const result = await k.db.query('SELECT payload FROM pos_fiscal_documents WHERE account_id=$1 AND ticket_id=$2 AND kind=$3', [k.A.accountId, t.id, 'ADDITION']);
    expect(result.rows[0].payload.buyer).toEqual(saved);
  });

  it('anlık aktarım eksik eşlemede kuyruğa girer, 48 saatlik toplu deneme belge kesmez',async()=>{
    await f.cfg({accounting:'WEGS'});
    const t=await f.sale();await f.pay(t);
    const transfer=async()=> (await k.db.query("SELECT * FROM pos_fiscal_documents WHERE ticket_id=$1 AND kind='TRANSFER'",[t.id])).rows;
    expect((await transfer())[0].status).toBe('FAILED');
    await f.cfg({accounting:'WEGS',mappings:[{id:k.methods.cash.id,type:'Nakit',account:'Kasa'}]});
    const docs=k.app.get(SalesDocuments);
    const now=new Date('2030-05-10T12:00:00.000Z');
    await k.db.query("UPDATE pos_tickets SET closed_at=timestamp '2030-05-08 12:00:00' WHERE id=$1",[t.id]);
    await docs.batch(k.A,now);
    await docs.batch(k.A,now);
    expect(await transfer()).toEqual([expect.objectContaining({status:'OK',attempts:2,ettn:null,number:null})]);
    expect((await f.detail(t.id)).documents.map((d:{kind:string})=>d.kind)).toEqual(['RECEIPT']);
  });
});
