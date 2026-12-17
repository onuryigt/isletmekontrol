import {tableState} from '../src/lib/posFloor'
import {splitShare} from '../src/pages/pos/payment/paymentModel'
import {localDay} from '../src/lib/posD1a'
// Sadece yerel örnek kayıtlar. Hiçbir istek sunucuya iletilmez.
import sample from './sample.json'
import {dayNet,expectedNet,pilotCustomer,pilotItems,receipts,validMenu,type PilotPrice} from './pilotMenu'
const data:Record<string,any> = {...sample}
const now=()=>new Date().toISOString()
const id=()=>crypto.randomUUID()
export const session={...data.session,expiresAt:new Date(Date.now()+86400000).toISOString()}
const baseMenu=data['menu/terminal']
const menu=data['menu/terminal']={...baseMenu}
const board=data['terminal/delivery']
const tables=data.floor.areas.flatMap(a=>a.tables)
const state=JSON.parse(sessionStorage.getItem('rc6-state')||'null') || {tickets:[],orders:[],customers:[]}
const {tickets,orders,customers}=state
// Taslak sadece onaydan sonra etkin olur. Tarihsel fişler açık satışlara eklenmez.
function hydrateMenu() {
  const rows=state.pilot?.rows
  if (!validMenu(rows)) { Object.assign(menu,baseMenu); return }
  const beverage=baseMenu.categories.find(c=>c.name==='İçecekler')
  const pide={...beverage,id:'9ba5a589-3c56-4779-a93a-d20000000007',name:'Pideler',sortOrder:-1}
  const additions=pilotItems.map((p,i)=>({...baseMenu.items[0],...p,...rows[i],
    categoryId:i===2 ? beverage.id : pide.id,sortOrder:i-3}))
  menu.categories=[pide,...baseMenu.categories]
  menu.items=[...additions,...baseMenu.items]
  menu.version=baseMenu.version+':pilot:'+rows.map(r=>r.price+'-'+r.taxRateBp).join('.')
}
hydrateMenu()
export function pilotRows():PilotPrice[]|undefined {
  return validMenu(state.pilot?.rows) ? state.pilot.rows : undefined
}
export function pilotPhoneConflict() {
  return customers.some(c=>c.id!==pilotCustomer.id && c.phone?.replace(/\D/g,'').slice(-10)===pilotCustomer.phone)
}
export function installPilot(rows:PilotPrice[]) {
  if (!validMenu(rows)||dayNet!==expectedNet||pilotPhoneConflict())return false
  const next=customers.some(c=>c.id===pilotCustomer.id) ? customers : [structuredClone(pilotCustomer),...customers]
  const pilot={rows,receipts,dayNet}
  try { sessionStorage.setItem('rc6-state', JSON.stringify({...state,customers:next,pilot})) }
  catch { return false }
  if(next!==customers)customers.unshift(next[0])
  state.pilot=pilot
  hydrateMenu()
  refreshDemo()
  return true
}
export function resetPilot() {
  delete state.pilot
  const index=customers.findIndex(c=>c.id===pilotCustomer.id)
  if(index>=0)customers.splice(index,1)
  hydrateMenu()
  if(sessionStorage.getItem('rc6-state'))sessionStorage.setItem('rc6-state', JSON.stringify(state))
}
const findItem=k=>menu.items.find(i=>i.id===k)
const line=x=>{
  const i=findItem(x.menuItemId),quantity=x.quantity||1,total=Math.round(i.price*quantity)
  return {id:id(),kind:'ITEM',menuItemId:i.id,name:i.name,unitPrice:i.price,displayUnitPrice:i.price,quantity,total,displayTotal:total,taxRateBp:i.taxRateBp,addedByName:session.staff.name,note:x.note||null,children:[],configKey:null}
}
const sum=rows=>rows.reduce((s,l)=>s+l.total,0)
function ticket(b){
  const existing=tickets.find(t=>(b.id && t.id===b.id)||(b.clientOpId && t.openOp===b.clientOpId))
  if(existing)return {ticket:existing,duplicate:true}
  if(b.tableId&&tickets.some(t=>t.tableId===b.tableId&&t.status==='OPEN'))return reject('Masada açık adisyon var.')

  const table=tables.find(t=>t.id===b.tableId)
  const t={openOp:b.clientOpId,id:b.id||id(),number:tickets.length+1,status:'OPEN',version:1,orderType:b.orderType||(table?'DINE_IN':'TAKEAWAY'),tableId:b.tableId,tableName:table?.name,guestCount:b.guestCount||1,openedAt:now(),openedByName:session.staff.name,terminalName:'Deneme Kasa',businessDate:localDay(new Date(),data.terminal.terminal.timezone),total:0,remaining:0,taxTotal:0,paidTotal:0,changeGiven:0,itemCount:0,hasSale:false,lines:[],payments:[]}
  tickets.push(t)
  return {ticket:t,duplicate:false}
}
function reject(message,code='DEMO_INVALID',status=422,ticket?){
  return Response.json({message,code,ticket},{status})
}
// Demo işlemi önce kopyada doğrulanır. İki adisyon birlikte değişir;
// geri alma yalnız her iki sürüm de hâlâ aynıysa yapılır.
function move(t,b){
  const moves=state.moves??=[]
  const undoing=b.type==='UNDO_MOVE'||b.type==='UNDO_MERGE'
  const occupied=tableId=>tickets.filter(x=>x.tableId===tableId&&x.status==='OPEN')
  if(undoing){
    const m=moves.find(m=>m.ticketId===t.id && (b.type==='UNDO_MOVE'
      ? m.type!=='MERGE' && m.eventId===b.eventId
      : m.type==='MERGE' && m.source.id===b.targetTicketId))
    if(!m)return reject('Geri alınacak işlem bulunamadı.','POS_UNDO_INVALID',409)
    if(Date.now()>Date.parse(m.expiresAt))return reject('Geri alma süresi doldu.','POS_UNDO_EXPIRED',409)
    const src=tickets.find(x=>x.id===m.source.id)
    const dst=m.target && tickets.find(x=>x.id===m.target.id)
    if(src?.version!==m.source.version+1 || (m.target&&dst?.version!==m.target.version+1)
      || (m.source.tableId&&occupied(m.source.tableId).some(x=>x.id!==src.id)))
      return reject('Adisyon veya masa değişti. İşlem geri alınamıyor.','POS_UNDO_STALE',409)
    for(const [current,before] of [[src,m.source],[dst,m.target]]){
      if(!current)continue
      const restored={...before,version:current.version+1,operations:current.operations}
      if(m.created&&current===dst)Object.assign(restored,{status:'CANCELLED',closedAt:now(),closedByName:session.staff.name})
      tickets[tickets.indexOf(current)]=restored
    }
    moves.splice(moves.indexOf(m),1)
    const restored=tickets.find(x=>x.id===t.id)
    if(b.clientOpId)(restored.operations??=[]).push(b.clientOpId)
    return {ticket:restored,duplicate:false}
  }
  const source=structuredClone(t)
  const table=tables.find(x=>x.id===b.tableId)
  if(!b.targetTicketId){
    if(!table || table.id===t.tableId || b.type==='MERGE')return reject('Başka bir masa seçin.')
    const others=occupied(table.id)
    if(others.length)return Response.json({code:'TABLE_OCCUPIED',message:table.name+' masasında açık adisyon var.',tickets:others},{status:409})
  }
  let target,created=false
  if(b.type==='MOVE_TABLE'){
    Object.assign(t,{tableId:table.id,tableName:table.name,orderType:'DINE_IN'})
  }else{
    target=tickets.find(x=>x.id===b.targetTicketId)
    if(b.targetTicketId&&(!target||target.id===t.id||target.status!=='OPEN'))return reject('Hedef adisyon geçersiz.')
    if(t.paidTotal||target?.paidTotal||t.split||target?.split)return reject('Ödemeli veya bölünmüş adisyonlarda ürün taşıma ve birleştirme yapılamaz.')
    const picks=b.type==='MERGE'?t.lines.map(l=>({lineId:l.id})):b.lines
    if(!picks?.length)return reject('Taşınacak ürün seçin.')
    const moved=[]
    const seen=new Set()
    for(const pick of picks){
      const row=t.lines.find(x=>x.id===pick.lineId)
      if(!row||seen.has(row.id))return reject('Ürün seçimini kontrol edin.')
      seen.add(row.id)
      const qty=pick.quantity??row.quantity
      if(!(qty>0&&qty<=row.quantity))return reject('Taşınacak adedi kontrol edin.')
      if(qty===row.quantity){
        moved.push(row)
        t.lines=t.lines.filter(x=>x!==row)
      }else{
        if(!Number.isInteger(qty)||!Number.isInteger(row.quantity))return reject('Bu ürünün tamamını taşıyın.')
        const amount=Math.round(row.total*qty/row.quantity)
        moved.push({...row,id:id(),quantity:qty,total:amount,displayTotal:amount,...(row.sent?{sentQuantity:qty}:{})})
        row.quantity-=qty
        if(row.sent)row.sentQuantity=row.quantity
        row.total-=amount
        row.displayTotal=row.total
      }
    }
    if(!target){
      target=ticket({tableId:table.id}).ticket
      created=true
    }
    if(!t.lines.length)Object.assign(t,{status:'MERGED',mergedIntoId:target.id})
    const dst=structuredClone(target)
    dst.lines.push(...moved)
    if(b.type==='MERGE')dst.guestCount+=t.guestCount
    dst.lastOrderAt=now()
    recalculate(dst)
    tickets[tickets.indexOf(target)]=dst
  }
  recalculate(t)
  if(b.clientOpId)(t.operations??=[]).push(b.clientOpId)
  tickets[tickets.findIndex(x=>x.id===t.id)]=t
  const eventId=id(),ticketId=t.mergedIntoId??t.id
  const minutes=b.type==='MERGE'?data['terminal/ops'].mergeUndoMinutes??30:30
  const expiresAt=new Date(Date.now()+minutes*60000).toISOString()
  state.moves=moves.filter(m=>Date.parse(m.expiresAt)>Date.now()&&m.ticketId!==ticketId)
  state.moves.push({type:b.type,eventId,ticketId,expiresAt,source,target,created})
  return {ticket:t,duplicate:false,eventId,result:target?{to:{ticketId:target.id,created}}:{},
    undo:b.type==='MERGE'?undefined:{type:'UNDO_MOVE',eventId,ticketId,expiresAt}}
}

function itemGroups(t,groups){
  if(!Array.isArray(groups)||!groups.length)return null
  const used=new Map(),labels=new Set(),result=[]
  for(const g of groups){
    if(!g.label||labels.has(g.label)||!g.lines?.length)return null
    labels.add(g.label)
    let amount=0
    const seen=new Set()
    for(const part of g.lines){
      const row=t.lines.find(l=>l.id===part.lineId)
      if(!row||seen.has(row.id))return null
      seen.add(row.id)
      const left=row.quantity-(row.paidQuantity??0)
      const qty=(used.get(row.id)??0)+part.quantity
      if(!Number.isFinite(part.quantity)||part.quantity<=0||qty>left)return null
      used.set(row.id,qty)
      amount+=Math.round(row.unpaidNet*part.quantity/left)
    }
    result.push({label:g.label,lines:g.lines,amount,paid:false})
  }
  return {mode:'ITEMS',groups:result}
}

function pay(t,b){
  const pm=menu.paymentMethods.find(p=>p.id===b.paymentMethodId)
  const mode=b.mode??'FULL',tip=b.tip??0
  let amount=b.amount??t.remaining
  const parts=[]
  let splitLabel
  if(mode==='SPLIT'&&t.split?.mode==='ITEMS'){
    const group=t.split.groups.find(g=>!g.paid&&g.lines.length===b.lines?.length&&
      g.lines.every(l=>b.lines.some(x=>x.lineId===l.lineId&&x.quantity===l.quantity)))
    if(!group)return false
    splitLabel=group.label
    group.paid=true
  }else if(mode==='SPLIT'){
    if(!t.split?.nextShare || t.split.nextShare!==amount)return false
    t.split.paidParts++
    splitLabel=`Kişi ${t.split.paidParts}/${t.split.parts}`
  }
  if(mode==='ITEMS'||(mode==='SPLIT'&&t.split.mode==='ITEMS')){
    let selected=0
    for(const part of b.lines??[]){
      const row=t.lines.find(l=>l.id===part.lineId)
      if(!row || parts.some(x=>x.lineId===row.id))return false
      const left=row.quantity-(row.paidQuantity??0)
      const qty=part.quantity??left
      if(!(qty>0 && qty<=left))return false
      const share=Math.round((row.total-(row.paidAmount??0))*qty/left)
      selected+=share
      row.paidAmount=(row.paidAmount??0)+share
      row.paidQuantity=(row.paidQuantity??0)+qty
      parts.push({lineId:row.id,quantity:qty,amount:share})
    }
    if(b.amount!=null && selected!==b.amount)return false
    amount=selected
  }
  if(!pm || !Number.isSafeInteger(amount) || amount<=0 || amount>t.remaining ||
    !Number.isSafeInteger(tip) || tip<0)return false
  const tendered=pm.kind==='CASH'?(b.tendered??amount+tip):null
  if(tendered!==null && (!Number.isSafeInteger(tendered)||tendered<amount+tip))return false
  t.payments.push({id:id(),kind:pm.kind,name:pm.name,amount,tip,tendered,parts,mode,splitLabel,
    change:tendered===null?0:tendered-amount-tip,status:'SUCCESS',
    createdAt:now(),takenByName:session.staff.name})
  return true
}

function command(original,b){
  if(b.clientOpId && original.operations?.includes(b.clientOpId))return {ticket:original,duplicate:true}
  if(original.status!=='OPEN')return reject('Adisyon kapalı.','TICKET_CLOSED',409,original)
  if(b.version!==original.version)return reject('Adisyon değişti. Güncel tutarı kontrol edin.','TICKET_VERSION',409,original)
  // Geçersiz bir kısmi ödeme geride ödenmiş ürün bırakmamalı.
  const t=structuredClone(original)
  const l=t.lines.find(l=>l.id===b.lineId)
  if(b.lineId && !l)return reject('Kalem bulunamadı.')
  if(l?.paidQuantity && !['SET_NOTE','SET_LINE_NOTE'].includes(b.type))return reject('Ödenmiş kalem değiştirilemez.')
  switch(b.type){
    case 'ADD_ITEM':
      if(!findItem(b.menuItemId)||!((b.quantity??1)>0))return reject('Ürün veya adet geçersiz.')
      t.lines.push(line(b));t.lastOrderAt=now();break
    case 'UPDATE_LINE':
    case 'SET_QUANTITY':
      if('note' in b)l.note=b.note
      if(b.quantity!==undefined){
        if(!(b.quantity>0))return reject('Adet sıfırdan büyük olmalı.')
        l.quantity=b.quantity;l.total=l.displayTotal=Math.round(b.quantity*l.unitPrice)
      }
      break
    case 'REMOVE_LINE':t.lines=t.lines.filter(x=>x!==l);break
    case 'SET_CUSTOMER':t.customerLabel=b.customer;break
    case 'SET_TICKET_NOTE':t.ticketNote=b.ticketNote;break
    case 'SET_INFO':
      if('guestCount' in b)t.guestCount=b.guestCount
      if('customerName' in b)t.customerName=b.customerName
      break
    case 'SET_STAGE':
      t.stage=b.stage
      t.billRequestedAt=b.stage==='BILL'?now():null
      t.payingAt=b.stage==='PAYING'?now():null
      break
    case 'SET_WAITER':
    case 'SET_WAITER_HANDOVER':
      t.waiterMembershipId=b.membershipId
      t.waiterName=data.terminal.staff.find(s=>s.membershipId===b.membershipId)?.name
      break
    case 'SET_NOTE':case 'SET_LINE_NOTE':(l||t).note=b.note;break
    case 'KITCHEN_READY':
      for(const row of t.lines.filter(x=>x.sent&&!x.served&&b.lineIds?.includes(x.id)))row.ready=true
      break
    case 'SEND':case 'RESEND':case 'MARK_SERVED':
      for(const row of t.lines.filter(x=>!b.lineIds||b.lineIds.includes(x.id))){
        row.sentAt??=now()
        row.sent=true
        row.sentQuantity=row.quantity
        if(b.type==='MARK_SERVED')row.served=true
      }
      break
    case 'MOVE_TABLE':case 'MOVE_LINES':case 'UNDO_MOVE':case 'MERGE':case 'UNDO_MERGE':
      return move(t,b)
    case 'DISCARD':case 'CANCEL_TICKET':case 'CANCEL':case 'VOID':
      if(t.paidTotal)return reject('Ödemesi olan adisyon iptal edilemez.')
      t.status='CANCELLED';break
    case 'SET_SPLIT':
      if(b.split?.mode==='ITEMS'){
        t.split=itemGroups(t,b.split.groups)
        if(!t.split)return reject('Kişilerin ürünlerini ve adetleri kontrol edin.')
        break
      }
      if(b.split && (b.split.mode!=='EQUAL'||!Number.isInteger(b.split.parts)||b.split.parts<2||b.split.parts>999))return reject('Kişi sayısını kontrol edin.')
      t.split=b.split?{...b.split,paidParts:0}:null;break
    case 'PAY':
      if(!pay(t,b))return reject('Ödeme tutarını ve kalan hesabı kontrol edin.')
      break
    case 'PAYMENT_VOID': {
      const p=t.payments.find(p=>p.id===b.paymentId&&p.status==='SUCCESS')
      if(!p)return reject('Ödeme bulunamadı.')
      p.status='VOIDED';p.voidReason=b.reason;p.voidedByName=session.staff.name
      if(p.mode==='SPLIT')t.split=null
      for(const part of p.parts??[]){
        const row=t.lines.find(x=>x.id===part.lineId)
        row.paidQuantity-=part.quantity;row.paidAmount-=part.amount
      }
      break
    }
    default:return null
  }
  if(t.split?.mode==='ITEMS'&&(['ADD_ITEM','UPDATE_LINE','SET_QUANTITY','REMOVE_LINE'].includes(b.type)||(b.type==='PAY'&&b.mode!=='SPLIT')))t.split=null
  const invalid=recalculate(t)
  if(invalid)return invalid
  if(b.clientOpId)(t.operations??=[]).push(b.clientOpId)
  Object.assign(original,t)
  return {ticket:t,duplicate:false,addedLineIds:b.type==='ADD_ITEM'?[t.lines.at(-1).id]:[]}
}
function recalculate(t){
  for(const row of t.lines){
    row.netTotal=row.total
    row.unpaidNet=row.total-(row.paidAmount??0)
  }
  const paid=t.payments.filter(p=>p.status!=='VOIDED')
  t.total=sum(t.lines)
  t.paidTotal=paid.reduce((s,p)=>s+p.amount,0)
  t.pendingTotal=0
  t.changeGiven=paid.reduce((s,p)=>s+p.change,0)
  t.tipTotal=paid.reduce((s,p)=>s+(p.tip??0),0)
  t.remaining=t.total-t.paidTotal
  if(t.remaining<0)return reject('Toplam alınan ödemeden düşük olamaz.')
  t.taxTotal=t.lines.reduce((s,l)=>s+Math.round(l.total*l.taxRateBp/(10000+l.taxRateBp)),0)
  t.itemCount=t.lines.reduce((s,l)=>s+l.quantity,0)
  if(t.split?.mode==='EQUAL')t.split.nextShare=splitShare(t.remaining,t.split.parts-t.split.paidParts)
  if(t.paidTotal>0 && !t.remaining)t.status='PAID'
  if(t.status!=='OPEN'){t.closedAt=now();t.closedByName=session.staff.name}
  t.version++
}
function delivery(k,b,q){
  const invalid = (message:string) => Response.json({code:'DELIVERY',message},{status:400})
  const inbox = data['terminal/delivery/inbox']
  const calls = state.calls ??= []
  const staff = [session.staff]
  const shifts = state.shifts ??= [{...session.staff,id:'demo-shift',closedAt:null}]
  const openShift = shifts.find(s=>!s.closedAt)
  const options = state.deliveryOptions ??= {
    assign:orders.some(o=>o.shiftId && o.shiftId===openShift?.id),
    scheduledOrders:false, requireMinutes:false, simulateCalls:false
  }
  if(k==='demo-call'){
    const phone='5550000009'
    if(!calls.some(c=>c.phone===phone))calls.push({id:id(),kind:'PHONE',table:'Örnek arama',phone})
    return {ok:true}
  }
  if(k==='demo-courier'){
    const current=orders.find(o=>o.demoCourier && !['CANCELLED','DELIVERED','FAILED','REJECTED'].includes(o.status))
    if(current)return {id:current.id,duplicate:true}
    const item=menu.items.find(i=>i.name==='Latte')||menu.items[0]
    const items=[{menuItemId:item.id,quantity:2}]
    const lines=items.map(line)
    const o={id:id(),number:orders.length+1,items,lines,total:sum(lines),status:'ACCEPTED',
      customerId:null,name:'Deneme müşterisi',address:'Örnek sokak 9',orderType:'DELIVERY',channel:'DELIVERY',
      demoCourier:true,courier:'PLATFORM',collected:false,paymentChannel:'CASH',kitchenAt:now(),
      reasons:['Müşteri talebi','Adres bulunamadı'],timeline:['create','approve'].map(action=>({action,at:now(),by:session.staff.name}))}
    orders.unshift(o)
    return {id:o.id,duplicate:false}
  }
  if(k==='demo-settings'){
    if(b.assign===false && openShift && orders.some(o=>o.shiftId===openShift.id && ['CALLED','HANDOVER','ARRIVED'].includes(o.status)))return invalid('Önce kuryeye atanmış teslimatları tamamlayın.')
    for(const key of ['assign','scheduledOrders','requireMinutes','simulateCalls']){
      if(typeof b[key]==='boolean')options[key]=b[key]
    }
    return {ok:true}
  }
  const minute = 60000
  const time = Date.now()
  const event = (action:string)=>({action,at:now(),by:session.staff.name})
  const statuses = {approve:'ACCEPTED',prepared:'READY',call:'CALLED',handover:'HANDOVER',arrive:'ARRIVED',deliver:'DELIVERED',cancel:'CANCELLED',reject:'REJECTED',fail:'FAILED'}
  const groups = {PENDING:'PENDING',ACCEPTED:'PREPARING',READY:'PREPARING',CALLED:'PREPARING',HANDOVER:'ROAD',ARRIVED:'ROAD',DELIVERED:'DONE',REJECTED:'CANCELLED',FAILED:'CANCELLED',CANCELLED:'CANCELLED'}
  // Siparişin görünümü şube saatine ve güncel aşamaya bağlı, sekme yenilense de aynı.
  function view(o){
    const group = groups[o.status]
    const complete = ['DONE','CANCELLED'].includes(group)
    const age = Math.max(0,Math.floor((time-Date.parse(o.timeline[0].at))/minute))
    const scheduled = !complete && Date.parse(o.kitchenDue || o.promisedAt)>time
    const kitchenAt = o.kitchenAt || (o.kitchenDue && !scheduled && !complete ? o.kitchenDue : undefined)
    const actions = {
      PENDING:['approve','reject'],
      ACCEPTED:scheduled?['cancel']:['prepared','cancel'],
      READY:o.demoCourier?['cancel']:[o.courier==='PICKUP'?'deliver':options.assign?'call':'handover','cancel'],
      CALLED:['handover','cancel'],
      HANDOVER:['arrive','deliver','fail'],
      ARRIVED:['deliver','fail']
    }
    return {...o,age,group,scheduled,kitchenAt,nextActions:actions[o.status]||[],
      late:!complete && Date.parse(o.promisedAt)<time,
      urgent:group==='PENDING'&&!scheduled&&age>=board.branch.alertMinutes}
  }
  const digits = v => (v||'').replace(/\D/g,'').slice(-10)
  if(k==='incoming'||k.startsWith('bell/')){
    const table=inbox.tables.find(t=>t.id===k.split('/')[1])
    if(k==='incoming' && digits(b.phone).length!==10)return invalid('Arayanın telefon numarasını alan koduyla girin.')
    if(!table && k!=='incoming')return invalid('Masa bulunamadı.')
    calls.push({id:id(),kind:table?'BELL':'PHONE',tableId:table?.id,table:table?.name||'Telefon',phone:table?undefined:digits(b.phone)})
    return {ok:true}
  }
  if(k.startsWith('answer/')){
    state.calls=calls.filter(c=>c.id!==k.split('/')[1])
    return {ok:true}
  }
  if(k==='inbox')return {...inbox,calls,orderBellIds:orders.filter(o=>o.status==='PENDING').map(o=>o.id)}
  if(k==='push')return {ok:true}
  if(k==='customers'){
    const query=(b.query||'').trim().toLocaleLowerCase('tr')
    return customers.filter(c=>[c.phone,c.name,c.kind].some(v=>v?.toLocaleLowerCase('tr').includes(query))||
      (digits(query)&&digits(c.phone).includes(digits(query)))).map(c=>{
      const o=orders.find(o=>o.customerId===c.id && groups[o.status]!=='CANCELLED' &&
        (!o.addressId||c.addresses.some(a=>a.id===o.addressId)))
      return {...c,last:o&&{ticket:{orderType:o.orderType,total:o.total},addressId:o.addressId,items:o.items,paymentChannel:o.paymentChannel,note:o.note}}
    })
  }
  if(k==='customer'){
    if(!b.name?.trim() || digits(b.phone).length!==10)return invalid('Adı ve alan koduyla birlikte telefon numarasını girin.')
    let c=customers.find(c=>digits(c.phone)===digits(b.phone))
    if(!c){c={id:id(),addresses:[]};customers.unshift(c)}
    Object.assign(c,{name:b.name.trim(),phone:b.phone,kind:b.kind})
    if(b.address?.trim()){
      const address=c.addresses.find(a=>a.id===b.addressId)
      if(address)Object.assign(address,b)
      else c.addresses.unshift({...b,id:id()})
    }
    return c
  }
  if(k.startsWith('address/')&&k.endsWith('/remove')){
    for(const c of customers)c.addresses=c.addresses.filter(a=>a.id!==k.split('/')[1])
    return {ok:true}
  }
  if(k==='orders'){
    const previous=b.clientOpId && orders.find(o=>o.clientOpId===b.clientOpId)
    if(previous)return {id:previous.id,duplicate:true}
    const c=customers.find(c=>c.id===b.customerId),a=c?.addresses.find(a=>a.id===b.addressId)
    if(b.orderType==='DELIVERY'&&!a)return invalid('Paket siparişi için müşteri ve teslimat adresi seçin.')
    if(!b.items?.length||b.items.some(i=>!findItem(i.menuItemId)||!Number.isFinite(i.quantity)||i.quantity<=0))return invalid('Ürün ve miktarı kontrol edin.')
    // Sabit demo şubesi İstanbul (UTC+3). Cihazın saat dilimini kullanmayın.
    if(b.promisedLocal && !options.scheduledOrders)return invalid('İleri tarihli sipariş kapalı.')
    const promised = b.promisedLocal && Date.parse(b.promisedLocal+'+03:00')
    if(b.promisedLocal && !(promised>time))return invalid('İstanbul saatine göre ileri bir tarih seçin.')
    const lines=b.items.map(line)
    const order={...b,id:id(),name:c?.name,phone:c?.phone,address:a?.address,addressLabel:a?.label,
      location:a?.location,contact:a?.contact,addressNote:a?.note,channel:['YEMEKSEPETI','GETIR','TRENDYOL','MIGROS'].includes(b.demoPlatform)?b.demoPlatform:b.orderType,status:'PENDING',
      number:orders.length+1,lines,total:sum(lines),collected:b.paymentChannel==='ONLINE',
      promisedAt:promised?new Date(promised).toISOString():undefined,courier:b.orderType==='DELIVERY'?'OWN':'PICKUP',
      reasons:['Müşteri talebi','Adres bulunamadı','Ürün kalmadı','Diğer'],timeline:[event('create')]}
    orders.unshift(order)
    return {id:order.id,duplicate:false}
  }
  if(k==='demo-request'){
    const o=orders.find(o=>o.demoCourier && o.id===b.id)
    if(!o||o.status!=='READY'||!['PENDING','REJECTED','ACCEPTED'].includes(b.result))return invalid('Bu paket çağrıya uygun değil.')
    if(o.dispatch!=='PENDING')o.requestId=id()
    o.dispatch=b.result
    if(b.result==='ACCEPTED'){
      o.status='CALLED'
      o.timeline.push(event('call'))
    }
    return {requestId:o.requestId,dispatch:o.dispatch}
  }
  if(k.startsWith('orders/')){
    const o=orders.find(o=>o.id===k.split('/')[1])
    const action=b.action
    if(!o||!view(o).nextActions.includes(action))return invalid('Bu adım artık uygulanamaz. Siparişleri yenileyin.')
    if(['cancel','reject','fail'].includes(action)){
      if(!b.reason?.trim())return invalid('İşlem nedeni gerekli.')
      o.reason=b.reason.trim()
    }
    if(action==='approve'){
      const minutes=options.requireMinutes?b.minutes:15
      if(![10,15,20,30].includes(minutes))return invalid('Hazırlama süresini seçin.')
      o.promisedAt??=new Date(time+minutes*minute).toISOString()
      o.kitchenDue=new Date(Math.max(time,Date.parse(o.promisedAt)-minutes*minute)).toISOString()
    }
    if(action==='call'){
      if(!openShift||openShift.id!==b.shiftId)return invalid('Vardiyası açık bir kurye seçin.')
      o.shiftId=openShift.id
    }
    if(action==='deliver')o.collected=true
    o.kitchenAt=view(o).kitchenAt
    o.status=statuses[action]
    o.timeline.push(event(action))
    return view(o)
  }
  const couriers=shifts.map(s=>{
    const assigned=orders.filter(o=>o.shiftId===s.id)
    const delivered=assigned.filter(o=>o.status==='DELIVERED')
    return {...s,cash:sum(delivered.filter(o=>o.paymentChannel==='CASH')),
      active:assigned.filter(o=>!['DONE','CANCELLED'].includes(groups[o.status])).length,
      daily:orders.filter(o=>o.shiftId).length,averageMinutes:null}
  })
  if(k==='shift/open'||k==='shift/close'){
    if(!options.assign)return invalid('Kurye ataması kapalı.')
    if(b.membershipId!==session.staff.membershipId)return invalid('Deneme kuryesini seçin.')
    if(k==='shift/open'&&!openShift)shifts.push({...session.staff,id:id(),closedAt:null})
    if(k==='shift/close'&&openShift){
      if(couriers.find(c=>c.id===openShift.id)?.active)return invalid('Önce aktif teslimatları tamamlayın.')
      openShift.closedAt=now()
    }
    return {ok:true}
  }
  if(!k){
    const filter=q.get('filter')||'ALL'
    const page=Math.max(0,Number(q.get('page'))||0)
    const rows=orders.filter(o=>!q.has('mine')||(openShift&&o.shiftId===openShift.id)).map(view)
    const matches=(o,key)=>key==='ALL'||o.group===key||(key==='SCHEDULED'&&o.scheduled)||(key==='LATE'&&o.late)
    return {...board,branch:{...board.branch,assign:options.assign,scheduledOrders:options.scheduledOrders,requireMinutes:options.requireMinutes},
      demoSettings:{simulateCalls:options.simulateCalls},staff,couriers,urgent:rows.filter(o=>o.urgent).map(o=>o.id),
      orders:rows.filter(o=>matches(o,filter)).slice(page*25,page*25+25),
      counts:Object.fromEntries(Object.keys(board.counts).map(key=>[key,rows.filter(o=>matches(o,key)).length]))}
  }
}
function receipt(t){
  const paymentNames=[...new Set(t.payments.filter(p=>p.status!=='VOIDED').map(p=>p.name))]
  return {...t,items:t.lines.map(({name,quantity})=>({name,quantity})),productTotal:t.total,
    paymentTotal:t.paidTotal,paymentNames,paymentDiff:t.paidTotal-t.total}
}
function receipts(q){
  const today=localDay(new Date(),data.terminal.terminal.timezone)
  const from=q.get('from')||today,to=q.get('to')||today
  const page=Math.max(1,Number(q.get('page'))||1)
  const pageSize=Math.max(1,Number(q.get('pageSize'))||25)
  const matches=(value,key)=>String(value??'').toLocaleLowerCase('tr').includes((q.get(key)||'').toLocaleLowerCase('tr'))
  const rows=tickets.filter(t=>t.status!=='OPEN' && t.businessDate>=from && t.businessDate<=to &&
    (!q.get('status') || t.status===q.get('status')) && q.get('offline')!=='only' &&
    (!q.get('number') || String(t.number)===q.get('number')) &&
    matches(t.tableName,'table') && matches([t.waiterName,t.openedByName,t.closedByName].join(' '),'staff') &&
    (!q.get('method') || t.payments.some(p=>p.status!=='VOIDED' && matches(p.name,'method'))))
    .map(receipt).reverse()
  const paid=rows.filter(t=>t.status==='PAID')
  return {from,to,page,pageSize,total:rows.length,pages:Math.ceil(rows.length/pageSize),
    summary:{paidCount:paid.length,total:sum(paid),paidTotal:paid.reduce((s,t)=>s+t.paidTotal,0)},
    rows:rows.slice((page-1)*pageSize,page*pageSize)}
}
const streams = new EventTarget()
export function refreshDemo(){ streams.dispatchEvent(new Event('reconnected')) }
export function currentOptions(){
  return { deliveryShortcut:true, ...data['terminal/settings'].settings, ...JSON.parse(sessionStorage.getItem('rc8-options') || '{}') }
}
export function saveOptions(options){
  if(!options.tableSales && !options.quickSales) throw Error('Bir satış yöntemi açık kalmalı.')
  if(tickets.some(t=>t.status==='OPEN' && !(t.tableId?options.tableSales:options.quickSales))){
    throw Error('Bu satış türünde açık adisyon var. Önce adisyonu tamamlayın.')
  }
  const startPage=!options.tableSales?'QUICK':!options.quickSales?'TABLES':options.startPage
  sessionStorage.setItem('rc8-options',JSON.stringify({...options,startPage}))
  streams.dispatchEvent(new Event('settings'))
}
function route(k,b,q,method){
  if(k==='terminal'||k==='terminal/settings'){
    const config=k==='terminal'?data.terminal.settings:data[k]
    const next={...config,settings:currentOptions(),version:config.version+(sessionStorage.getItem('rc8-options')||'')}
    return k==='terminal'?{...data.terminal,terminal:sessionStorage.getItem('kw-progress-v1')?{...data.terminal.terminal,businessName:'Karaali Pidecisi · Örnek',branchName:'Merkez'}:data.terminal.terminal,settings:next}:next
  }
  if(k==='receipts')return receipts(q)
  if(k.startsWith('receipts/')){
    const ticket=tickets.find(t=>t.id===k.split('/')[1])
    if(!ticket)return null
    return {...receipt(ticket),ticket,events:[],removedLines:[],priceChanges:[],can:{refund:false,reprint:false,reopen:false}}
  }
  if(k==='session'||k==='session/pin')return method==='DELETE'?{ok:true}:session
  if(k.startsWith('terminal/delivery'))return delivery(k.slice(18),b,q)
  if(k==='floor'){
    for(const table of tables){
      table.tickets=tickets.filter(t=>t.tableId===table.id&&t.status==='OPEN')
      table.state=tableState(table.tickets,null)
      table.minutesOpen=table.tickets.length?0:null
    }
    return {...data.floor,serverNow:now(),quickTickets:tickets.filter(t=>!t.tableId&&t.status==='OPEN')}
  }
  if(k==='tickets')return method==='POST'?ticket(b):tickets.filter(t=>q.get('view')!=='OPEN'||t.status==='OPEN')
  if(k.startsWith('tickets/')){
    const [,key,op]=k.split('/'),t=tickets.find(o=>o.id===key)
    if(!t)return null
    if(!op)return t
    if(op==='commands')return command(t,b)
    if(op==='lock'||op==='unlock')return {ticket:t,released:op==='unlock'}
  }
  if(['stock-outs','terminal/approvers','payments/pending'].includes(k))return []
  if(['health','terminal/logout','terminal/queue-status','terminal/sync-reports'].includes(k))return {ok:true}
  if(method==='GET' && Object.hasOwn(data,k))return data[k]
}
export async function fetchDemo(input,init={}){
  const url=new URL(input,location.origin),k=url.pathname.replace(/^\/api\/(pos\/)?/,'')
  const method=init.method||'GET'
  // Örnek kasada harici yoklama yapmadan cihazın ağ durumunu yansıt.
  if(method==='HEAD' && k==='/icons/icon.svg')return new Response(null,{status:navigator.onLine===false?503:200,headers:{'content-type':'image/svg+xml'}})
  const b=init.body?JSON.parse(init.body):{}
  if(k==='stream')return new Response(new ReadableStream({start(c){
    const send=()=>c.enqueue(new TextEncoder().encode('event: hello\ndata: {}\n\n'))
    send()
    const timer=setInterval(()=>c.enqueue(new TextEncoder().encode(': demo\n\n')),12000)
    const emit=e=>c.enqueue(new TextEncoder().encode('event: '+e.type+'\ndata: {}\n\n'))
    for(const type of ['settings','reconnected'])streams.addEventListener(type,emit)
    init.signal?.addEventListener('abort',()=>{
      clearInterval(timer)
      for(const type of ['settings','reconnected'])streams.removeEventListener(type,emit)
      c.close()
    },{once:true})
  }}),{headers:{'content-type':'text/event-stream'}})
  const result=route(k,b,url.searchParams,method)
  if(result instanceof Response)return result
  if(method!=='GET'&&result)sessionStorage.setItem('rc6-state',JSON.stringify(state))
  return Response.json(result??{code:'DEMO',message:'Bu işlem tam test sunucusunda kullanılabilir.'},{status:result==null?400:200})
}
