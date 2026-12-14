import { Pos5 } from './pos5-kit';

export const device = {name:'Deneme ÖKC',brand:'Beko',deviceModel:'Deneme',serial:'TEST-S',registration:'TEST-R',connection:'CLOUD',protocol:'GMP-3',mode:'OK'};
export const config = {integration:'AUTO',fiscalOnSend:'skip',profiles:[],threshold:0,accounting:'NONE',mappings:[]};
export const root = '/pos/terminal/fiscal/';
export async function setup(k:Pos5) {
  const api = k.kit.api(k.A);
  const url = '/pos/fiscal/'+k.A.branchId;
  const id = (await api.put(url+'/device').send({...device,pin:'8642'}).expect(200)).body.id as string;
  const group = (await api.put(url+'/group').send({name:'Deneme',rateBp:1000,fiscalDepartment:1}).expect(200)).body.id as string;
  await api.put(url+'/item/'+k.items.cay).send({groupId:group}).expect(200);
  return {
    id,group,api,url,
    set:(mode:string,protocol='GMP-3')=>api.put(url+'/device').send({...device,id,mode,protocol}).expect(200),
    cfg:(extra:object={})=>api.put(url+'/config').send({...config,...extra}).expect(200),
    act:(ticket:string,action:string,other:object={},status=201)=>k.M().post(root+'action/'+ticket).send({action,...other}).expect(status),
    detail:async (ticket:string)=>(await k.M().get(root+ticket).expect(200)).body,
    pay:(ticket:{id:string;version:number},extra:object={},status=200)=>k.kit.cmd(k.M(),ticket,{type:'PAY',paymentMethodId:k.methods.cash.id,...extra},status),
    sale:()=>k.ticketWith(k.M(),[[k.items.cay,1]]),
  };
}
export type Kit = Awaited<ReturnType<typeof setup>>;
