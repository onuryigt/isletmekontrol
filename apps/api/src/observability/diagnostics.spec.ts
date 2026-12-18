import { Diagnostics } from './diagnostics';

describe('Süreli tanılama', () => {
  const event = {id:'a',at:0,status:200,code:'HTTP_200',ms:12,method:'GET',route:'/sales/:id',accountId:'A'};
  it('kayıt başarısızsa başlamaz, yalnızca doğru hesabı ve zaman aralığını izler',async()=>{
    const d = new Diagnostics();
    await expect(d.toggle('A',5,undefined,async()=>{throw new Error('audit');})).rejects.toThrow('audit');
    expect(d.snapshot().windows).toEqual([]);
    await d.toggle('A',5,undefined,async()=>{});
    const {start,until} = d.snapshot().windows[0];
    d.record({...event,at:start},start-1);
    d.record({...event,at:start,accountId:'B'},start);
    d.record({...event,at:start},start);
    d.record({...event,at:until},until-1);
    expect(d.snapshot(until)).toMatchObject({windows:[],events:[{debug:true}],counts:{requests:4}});
  });
  it('eski oturum yeni izlemeyi kapatamaz ve tanı olayları hacimle sınırlıdır',async()=>{
    const d = new Diagnostics();
    const audit = jest.fn().mockResolvedValue(undefined);
    await d.toggle('A',5,undefined,audit);
    const {start,id} = d.snapshot().windows[0];
    await expect(d.toggle('A',5,undefined,audit)).rejects.toThrow();
    await expect(d.toggle('A',0,'stale',audit)).rejects.toThrow();
    expect(audit).toHaveBeenCalledTimes(1);
    d.record({...event,at:start,status:503,accountId:null},start);
    for(let i=0;i<300;i++) d.record({...event,at:start},start);
    await d.toggle('A',0,id,audit);
    const snap = d.snapshot(start);
    expect(snap.events).toHaveLength(snap.maxEvents+1);
    expect(snap.events.some(e=>e.status===503)).toBe(true);
    expect(d.snapshot(start+60*60_000)).toMatchObject({events:[],windows:[],counts:{requests:0}});
  });
});
