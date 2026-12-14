import { pos5Setup, Pos5 } from './pos5-kit';
import { Kit, setup, root, device } from './pos9-kit';
import { deliveryKit } from './pos-delivery-kit';
import { PrismaService } from '../src/db/prisma.service';

jest.setTimeout(120000);
describe('Cihaz sağlığı ve hesap sınırı',()=>{
  let k:Pos5,f:Kit;
  beforeAll(async()=>{k=await pos5Setup('Deneme cihaz');f=await setup(k);});
  afterAll(async()=>k?.close());
  it('sinyal, sicil, sürüm ve hata kodu görünür, PIN hiçbir yanıta çıkmaz',async()=>{
    const beat=()=>k.M().post(root+'heartbeat').send({}).expect(201);
    expect((await beat()).body.online).toBe(true);
    for (const command of ['PAIR','LAST','X']) {
      const row=await f.api.post(f.url+'/device/'+f.id).send({command}).expect(201);
      expect(row.body.ok).toBe(true);
    }
    const panel=await f.api.get(f.url).expect(200);
    expect(panel.body.devices[0]).toMatchObject({version:'Deneme 1.0',registration:device.registration});
    expect(panel.body.devices[0]).not.toHaveProperty('pinSealed');
    expect(panel.body.devices[0]).not.toHaveProperty('pin');
    expect((await k.db.query('SELECT pin_sealed FROM pos_fiscal_devices WHERE id=$1',[f.id])).rows[0].pin_sealed).toMatch(/^p1\./);
    await f.set('PAPER');
    expect((await beat()).body).toMatchObject({online:false,error:expect.stringMatching(/Kâğıt/)});
    await f.set('OK');
  });
  it('USB köprüsü seri numarasını bildirmeden işlem göndermez',async()=>{
    await f.api.put(f.url+'/device').send({...device,id:f.id,connection:'USB'}).expect(200);
    const hello=(ecr:string[])=>k.M().post('/pos/bridge/hello').send({version:'TEST',capabilities:{ecr}}).expect(200);
    const beat=()=>k.M().post(root+'heartbeat').send({}).expect(201);
    await hello([]);
    expect((await beat()).body).toMatchObject({online:false,error:expect.stringMatching(/desteklemiyor/)});
    await hello([device.serial]);
    expect((await beat()).body.online).toBe(true);
    await f.set('OK');
  });
  it('başka hesap şubeyi, ürünü, cihazı, grubu ve adisyonu okuyamaz veya bağlayamaz',async()=>{
    const p=await deliveryKit(k.app,'Deneme yalıtım');
    const url='/pos/fiscal/'+p.branchId;
    const t=await f.sale();
    await f.pay(t);
    await p.api.get(f.url).expect(403);
    await p.api.put(url+'/device').send({...device,id:f.id}).expect(404);
    await p.api.post(url+'/device/'+f.id).send({command:'PAIR'}).expect(404);
    await p.api.put(url+'/item/'+p.item).send({groupId:f.group}).expect(404);
    await p.api.put(url+'/item/'+k.items.cay).send({}).expect(404);
    await p.api.delete(url+'/group/'+f.group).expect(404);
    await f.api.put(f.url+'/device').send({...device,id:f.id,terminalId:p.terminal.id}).expect(404);
    await p.t.get(root+t.id).expect(404);
    await p.t.post(root+'action/'+t.id).send({action:'CHECK'}).expect(404);
    expect((await p.api.get(url)).body.documents).toEqual([]);
    const data=await k.app.get(PrismaService).run(p.owner,tx=>tx.$queryRaw`SELECT id FROM pos_fiscal_documents WHERE ticket_id=${t.id}::uuid`);
    expect(data).toEqual([]);
  });
});
