import {expect, test, vi} from 'vitest'
import {fetchDemo,session} from './simulation'
import sample from './sample.json'

const request=(path='',payload?:object)=>fetchDemo('/api/pos/terminal/delivery'+path,
  payload?{method:'POST',body:JSON.stringify(payload)}:{})
async function read(path='',payload?:object){
  const response=await request(path,payload)
  expect(response.ok).toBe(true)
  return response.json()
}
const latte=sample['menu/terminal'].items.find(i=>i.name==='Latte')!
const item={menuItemId:latte.id,quantity:2}
const order={orderType:'DELIVERY',paymentChannel:'CASH',items:[item]}
const member={membershipId:session.staff.membershipId}

test('Telefon siparişi, kurye, nakit devir ve mükerrer işlem kontrolü',async()=>{
  await read('/demo-settings',{assign:true,requireMinutes:true})
  const contact=await read('/customer',{phone:'05550000002',name:'Deneme',address:'Örnek sokak 1',label:'Ev',note:'Zili çalma'})
  const payload={...order,clientOpId:'one',customerId:contact.id,addressId:contact.addresses[0].id}
  const {id}=await read('/orders',payload)
  expect(await read('/orders',payload)).toEqual({id,duplicate:true})
  const path='/orders/'+id
  const act=(action:string,other={})=>read(path,{action,...other})
  const current=await read()
  expect(current.orders[0]).toMatchObject({id,total:2*latte.price,addressNote:'Zili çalma',addressLabel:'Ev',group:'PENDING',collected:false})
  expect((await read('?mine=1')).orders).toHaveLength(0)
  expect((await request(path,{action:'deliver'})).status).toBe(400)
  expect((await request(path,{action:'approve'})).status).toBe(400)
  expect((await act('approve',{minutes:15})).nextActions).toContain('prepared')
  expect((await act('prepared')).nextActions).toContain('call')
  const shiftId=current.couriers.find(c=>!c.closedAt).id
  await act('call',{shiftId})
  expect((await request('/demo-settings',{assign:false})).status).toBe(400)
  expect((await request('/shift/close',member)).status).toBe(400)
  expect((await read('?mine=1')).orders[0].id).toBe(id)
  await act('handover')
  expect((await read('?filter=ROAD')).orders[0].id).toBe(id)
  await act('arrive')
  expect(await act('deliver')).toMatchObject({status:'DELIVERED',collected:true,nextActions:[]})
  expect((await request(path,{action:'deliver'})).status).toBe(400)
  expect((await read()).couriers[0]).toMatchObject({active:0,cash:2*latte.price,daily:1})
  await read('/shift/close',member)
  await read('/shift/open',member)
  expect((await read()).couriers.find(c=>!c.closedAt)).toMatchObject({active:0,cash:0,daily:1})
  expect((await read('/customers',{query:'+90 555 000 00 02'}))[0].last.items).toEqual([item])
})

test('Gel-al ileri siparişi, mutfak zamanı ve kart tahsilatı',async()=>{
  await read('/demo-settings',{scheduledOrders:true,requireMinutes:true})
  vi.useFakeTimers()
  try {
    vi.setSystemTime(new Date('2027-05-03T10:00:00Z'))
    const {id}=await read('/orders',{...order,orderType:'TAKEAWAY',paymentChannel:'CARD',promisedLocal:'2027-05-03T14:00'})
    const path='/orders/'+id
    const accepted=await read(path,{action:'approve',minutes:20})
    expect(accepted).toMatchObject({scheduled:true,nextActions:['cancel'],courier:'PICKUP',kitchenDue:'2027-05-03T10:40:00.000Z'})
    vi.advanceTimersByTime(61*60000)
    expect((await read('?filter=LATE')).orders[0]).toMatchObject({id,late:true,scheduled:false,age:61})
    expect((await read(path,{action:'prepared'})).nextActions).toContain('deliver')
    expect((await read(path,{action:'deliver'})).collected).toBe(true)
    expect((await read('?filter=LATE')).orders.some(o=>o.id===id)).toBe(false)
  }finally{vi.useRealTimers()}
})

test('Adres zorunluluğu, arama ve masa zili, ret sebebi',async()=>{
  expect((await request('/orders',order)).status).toBe(400)
  await read('/incoming',{phone:'05550000005'})
  await read('/bell/'+sample['terminal/delivery/inbox'].tables[0].id,{})
  const {calls}=await read('/inbox')
  expect(calls.map(c=>c.kind)).toEqual(['PHONE','BELL'])
  for(const c of calls)await read('/answer/'+c.id,{})
  expect((await read('/inbox')).calls).toHaveLength(0)
  const {id}=await read('/orders',{...order,orderType:'TAKEAWAY'})
  expect((await request('/orders/'+id,{action:'reject'})).status).toBe(400)
  expect(await read('/orders/'+id,{action:'reject',reason:'Ürün kalmadı'})).toMatchObject({group:'CANCELLED',reason:'Ürün kalmadı'})
})
