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

const getTicket=async id=>(await fetchDemo('/api/pos/tickets/'+id)).json()
const send=(id,cmd)=>post('tickets/'+id+'/commands',{clientOpId:crypto.randomUUID(),...cmd})
const tables=sample.floor.areas.flatMap(a=>a.tables)

test('Kişilere aynı ürünü dağıtır, hatalı payı ve tekrar tahsilatı reddeder',async()=>{
  const {run,lineId}=await start()
  const lines=[{lineId,quantity:1}]
  const groups=['Ada','Efe'].map(label=>({label,lines}))
  expect((await run({version:2,type:'SET_SPLIT',split:{mode:'ITEMS',groups:[...groups,{label:'Can',lines}]}})).status).toBe(422)
  const split=await (await run({version:2,type:'SET_SPLIT',split:{mode:'ITEMS',groups}})).json()
  expect(split.ticket.split.groups.map(g=>g.amount)).toEqual([item.price,item.price])
  const pay={type:'PAY',paymentMethodId:card,mode:'SPLIT',lines,amount:item.price}
  expect((await run({...pay,version:3,amount:item.price+1})).status).toBe(422)
  const first=await (await run({...pay,version:3})).json()
  expect(first.ticket.split.groups.map(g=>g.paid)).toEqual([true,false])
  expect((await run({...pay,version:3})).status).toBe(409)
  const last=await (await run({...pay,version:4})).json()
  expect(last.ticket).toMatchObject({status:'PAID',remaining:0,payments:[{splitLabel:'Ada'},{splitLabel:'Efe'}]})
})

test('Hızlı satış masaya taşınır, geri döner. Dolu masalar birleştirilip ayrılabilir',async()=>{
  const a=await start(),b=await start()
  const first=await (await a.run({version:2,type:'MOVE_TABLE',tableId:tables[0].id})).json()
  expect(first.ticket.orderType).toBe('DINE_IN')
  const undone=await (await a.run({version:3,type:'UNDO_MOVE',eventId:first.undo.eventId})).json()
  expect(undone.ticket.orderType).toBe('TAKEAWAY')
  expect(undone.ticket.tableId).toBeFalsy()
  const second=await (await b.run({version:2,type:'MOVE_TABLE',tableId:tables[1].id})).json()
  const dest=second.ticket.id
  const conflict=await (await a.run({version:4,type:'MOVE_TABLE',tableId:tables[1].id})).json()
  expect(conflict).toMatchObject({code:'TABLE_OCCUPIED',tickets:[{id:dest}]})
  const merged=await (await a.run({version:4,type:'MERGE',targetTicketId:dest})).json()
  expect(merged.ticket).toMatchObject({status:'MERGED',mergedIntoId:dest,total:0})
  expect(await getTicket(dest)).toMatchObject({total:4*item.price,guestCount:2})
  const separated=await (await b.run({version:4,type:'UNDO_MERGE',targetTicketId:first.ticket.id})).json()
  expect(separated.ticket).toMatchObject({total:2*item.price,guestCount:1})
  expect(await getTicket(first.ticket.id)).toMatchObject({status:'OPEN',total:2*item.price})
})

test('Kısmi taşıma geri alınır, hedefte yeni sipariş varsa eski kayıt geri yüklenmez',async()=>{
  const {run,lineId}=await start()
  const cmd={type:'MOVE_LINES',lines:[{lineId,quantity:1}],tableId:tables[2].id}
  const one=await (await run({...cmd,version:2})).json()
  expect(one.ticket.total).toBe(item.price)
  expect((await getTicket(one.result.to.ticketId)).total).toBe(item.price)
  const undo=await (await run({version:3,type:'UNDO_MOVE',eventId:one.undo.eventId})).json()
  expect(undo.ticket.total).toBe(item.price*2)
  const two=await (await run({...cmd,version:4})).json()
  const target=two.result.to.ticketId
  const added=await send(target,{version:2,type:'ADD_ITEM',menuItemId:item.id})
  expect(added.ok).toBe(true)
  expect((await run({version:5,type:'UNDO_MOVE',eventId:two.undo.eventId})).status).toBe(409)
  expect((await getTicket(target)).total).toBe(item.price*2)
})
