import {expect,test} from 'vitest'
import {fetchDemo} from './simulation'
import sample from './sample.json'
const post=(path,body)=>fetchDemo('/api/pos/'+path,{method:'POST',body:JSON.stringify(body)})
const item=sample['menu/terminal'].items.find(i=>i.name==='Latte')!
const [cash,card]=['CASH','CARD'].map(kind=>sample['menu/terminal'].paymentMethods.find(p=>p.kind===kind)!.id)
async function start(){
  const op={clientOpId:crypto.randomUUID()}
  const {ticket}=await (await post('tickets',op)).json()
  expect((await (await post('tickets',op)).json()).duplicate).toBe(true)
  const path='tickets/'+ticket.id+'/commands'
  const run=(body)=>post(path,{clientOpId:crypto.randomUUID(),...body})
  const result=await (await run({version:1,type:'ADD_ITEM',menuItemId:item.id,quantity:2})).json()
  return {run,lineId:result.ticket.lines[0].id}
}
test('Ödenmiş kalem korunur, tekrar kart çekilmez, eksik nakit ve eski sürüm reddedilir',async()=>{
  const {run,lineId}=await start()
  const pay={type:'PAY',version:2,mode:'ITEMS',paymentMethodId:card,lines:[{lineId,quantity:1}],amount:item.price,tip:100,clientOpId:crypto.randomUUID()}
  const first=await (await run(pay)).json()
  expect(first.ticket).toMatchObject({paidTotal:item.price,remaining:item.price,tipTotal:100,payments:[{status:'SUCCESS',change:0,tendered:null}]})
  expect((await (await run(pay)).json()).duplicate).toBe(true)
  expect((await run({version:2,type:'REMOVE_LINE',lineId})).status).toBe(409)
  expect((await run({version:3,type:'REMOVE_LINE',lineId})).status).toBe(422)
  expect((await run({version:3,type:'PAY',paymentMethodId:cash,tendered:1})).status).toBe(422)
  const paid=await (await run({version:3,type:'PAY',paymentMethodId:cash,tendered:item.price+500})).json()
  expect(paid.ticket).toMatchObject({status:'PAID',remaining:0,changeGiven:500,paidTotal:2*item.price})
  const history=await (await fetchDemo('/api/pos/receipts?status=PAID')).json()
  expect(history.rows[0]).toMatchObject({paymentTotal:2*item.price,paymentDiff:0,items:[{name:item.name,quantity:2}]})
  expect((await run({version:4,type:'PAY',paymentMethodId:card})).status).toBe(409)
})
test('Pay hesabı son kuruşu son kişiye bırakır',async()=>{
  const {run}=await start()
  let {ticket}=await (await run({version:2,type:'SET_SPLIT',split:{mode:'EQUAL',parts:7}})).json()
  for(let i=0;i<7;i++){
    expect(ticket.split.nextShare).toBe(Math.floor(ticket.remaining/(7-i)))
    ticket=(await (await run({version:ticket.version,type:'PAY',mode:'SPLIT',amount:ticket.split.nextShare,paymentMethodId:card})).json()).ticket
  }
  expect(ticket).toMatchObject({paidTotal:item.price*2,status:'PAID'})
})
