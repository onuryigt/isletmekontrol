// Sadece yerel örnek kayıtlar. Hiçbir istek sunucuya iletilmez.
import sample from './sample.json'
const data:Record<string,any> = sample
const now=()=>new Date().toISOString()
const id=()=>crypto.randomUUID()
export const session={...data.session,expiresAt:new Date(Date.now()+86400000).toISOString()}
const menu=data['menu/terminal']
const board=data['terminal/delivery']
const tables=data.floor.areas.flatMap(a=>a.tables)
const state=JSON.parse(sessionStorage.getItem('rc6-state')||'null') || {tickets:[],orders:[],customers:[]}
const {tickets,orders,customers}=state
const findItem=k=>menu.items.find(i=>i.id===k)
const line=x=>{
  const i=findItem(x.menuItemId),quantity=x.quantity||1,total=Math.round(i.price*quantity)
  return {id:id(),kind:'ITEM',menuItemId:i.id,name:i.name,unitPrice:i.price,displayUnitPrice:i.price,quantity,total,displayTotal:total,taxRateBp:i.taxRateBp,addedByName:session.staff.name,note:x.note||null,children:[],configKey:null}
}
const sum=rows=>rows.reduce((s,l)=>s+l.total,0)
function ticket(b){
  const table=tables.find(t=>t.id===b.tableId)
  const t={id:b.id||id(),number:tickets.length+1,status:'OPEN',version:1,orderType:b.orderType||(table?'DINE_IN':'TAKEAWAY'),tableId:b.tableId,tableName:table?.name,guestCount:b.guestCount||1,openedAt:now(),openedByName:session.staff.name,terminalName:'Deneme Kasa',businessDate:now().slice(0,10),total:0,remaining:0,taxTotal:0,paidTotal:0,changeGiven:0,itemCount:0,hasSale:false,lines:[],payments:[]}
  tickets.push(t)
  return {ticket:t,duplicate:false}
}
function command(t,b){
  const l=t.lines.find(l=>l.id===b.lineId)
  switch(b.type){
    case 'ADD_ITEM': t.lines.push(line(b));break
    case 'UPDATE_LINE': if ('note' in b)l.note=b.note; if(!b.quantity)break;
    case 'SET_QUANTITY': l.quantity=b.quantity;l.total=l.displayTotal=Math.round(b.quantity*l.unitPrice);break
    case 'REMOVE_LINE': t.lines=t.lines.filter(x=>x!==l);break
    case 'SET_TICKET_NOTE':t.ticketNote=b.ticketNote;break
    case 'SET_INFO':t.guestCount=b.guestCount??t.guestCount;t.customerName=b.customerName;break
    case 'SET_STAGE':t.stage=b.stage;break
    case 'SET_WAITER':t.waiterName=data.terminal.staff.find(s=>s.membershipId===b.membershipId)?.name;break
    case 'SET_NOTE':case 'SET_LINE_NOTE': (l||t).note=b.note;break
    case 'SEND':case 'SEND_TO_KITCHEN': t.lines.forEach(l=>l.sentQuantity=l.quantity);break
    case 'DISCARD':case 'CANCEL_TICKET':case 'CANCEL':case 'VOID':t.status='CANCELLED';break
    case 'PAY': {
      const pm=menu.paymentMethods.find(p=>p.id===b.paymentMethodId)
      b.amount??=t.remaining; if(!pm || b.amount>t.remaining || b.amount<=0) return null
      const tendered=b.tendered??b.amount
      t.payments.push({id:id(),kind:pm.kind,name:pm.name,amount:b.amount,tendered,change:tendered-b.amount,createdAt:now(),takenByName:session.staff.name})
      t.paidTotal+=b.amount;t.changeGiven+=tendered-b.amount
      if(t.paidTotal===t.total){t.status='PAID';t.closedAt=now();t.closedByName=session.staff.name}
      break
    }
    default:return null
  }
  t.total=sum(t.lines);t.taxTotal=t.lines.reduce((s,l)=>s+Math.round(l.total*l.taxRateBp/(10000+l.taxRateBp)),0);t.remaining=t.total-t.paidTotal;t.itemCount=t.lines.reduce((s,l)=>s+l.quantity,0);t.version++
  return {ticket:t,duplicate:false,addedLineIds:b.type==='ADD_ITEM'?[t.lines.at(-1).id]:[]}
}
function delivery(k,b,q){
  if(k==='customers') return customers.filter(c=>[c.phone,c.name].some(v=>v?.toLowerCase().includes((b.query||'').toLowerCase())))
  if(k==='customer'){
    let c=customers.find(c=>c.phone===b.phone)
    if(!c){c={id:id(),addresses:[]};customers.push(c)}
    Object.assign(c,{name:b.name,phone:b.phone,kind:b.kind})
    if(b.address) c.addresses.unshift({...b,id:id()})
    return c
  }
  if(k.startsWith('address/')&&k.endsWith('/remove')){for(const c of customers)c.addresses=c.addresses.filter(a=>a.id!==k.split('/')[1]);return {ok:true}}
  if(k==='orders'){
    const c=customers.find(c=>c.id===b.customerId),a=c?.addresses.find(a=>a.id===b.addressId)
    const lines=b.items.map(line)
    const o={...b,id:id(),name:c?.name,phone:c?.phone,address:a?.address,channel:b.orderType,status:'PENDING',number:orders.length+1,lines,total:sum(lines),age:0,scheduled:!!b.promisedLocal,late:false,urgent:false,courier:b.courier||'PICKUP',nextActions:['approve','reject'],reasons:['Diğer'],timeline:[{action:'create',at:now(),by:session.staff.name}]}
    orders.unshift(o);return {id:o.id,duplicate:false}
  }
  if(k.startsWith('orders/')){
    const o=orders.find(o=>o.id===k.split('/')[1])
    const next={approve:['ACCEPTED','prepared'],prepared:['READY',o.orderType==='DELIVERY'?'handover':'deliver'],handover:['HANDOVER','arrive'],arrive:['ARRIVED','deliver'],deliver:['DELIVERED'],cancel:['CANCELLED'],reject:['REJECTED']}[b.action]
    if(!o||!next)return null
    o.status=next[0];o.nextActions=next.slice(1);o.timeline.push({action:b.action,at:now(),by:session.staff.name});return o
  }
  if(k==='inbox')return {...data['terminal/delivery/inbox'],orderBellIds:orders.filter(o=>o.status==='PENDING').map(o=>o.id)}
  if(!k){
    const filter=q.get('filter')||'ALL'
    const matches=(o,k)=>k==='ALL'||o.status===k||({PREPARING:['ACCEPTED','READY'],ROAD:['HANDOVER','ARRIVED'],DONE:['DELIVERED'],CANCELLED:['REJECTED']}[k]||[]).includes(o.status)||(k==='SCHEDULED'&&o.scheduled)
    return {...board,orders:orders.filter(o=>matches(o,filter)),counts:Object.fromEntries(Object.keys(board.counts).map(k=>[k,orders.filter(o=>matches(o,k)).length]))}
  }
  if(k==='push')return {ok:true}
}
function route(k,b,q,method){
  if(k==='session'||k==='session/pin')return method==='DELETE'?{ok:true}:session
  if(k.startsWith('terminal/delivery'))return delivery(k.slice(18),b,q)
  if(k==='floor'){
    for(const table of tables){
      table.tickets=tickets.filter(t=>t.tableId===table.id&&t.status==='OPEN')
      table.state=table.tickets.length?'OCCUPIED':'EMPTY'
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
  const b=init.body?JSON.parse(init.body):{}
  if(k==='stream')return new Response(new ReadableStream({start(c){
    const send=()=>c.enqueue(new TextEncoder().encode('event: hello\ndata: {}\n\n'))
    send()
    const timer=setInterval(()=>c.enqueue(new TextEncoder().encode(': demo\n\n')),12000)
    init.signal?.addEventListener('abort',()=>{clearInterval(timer);c.close()},{once:true})
  }}),{headers:{'content-type':'text/event-stream'}})
  const result=route(k,b,url.searchParams,method)
  if(method!=='GET'&&result)sessionStorage.setItem('rc6-state',JSON.stringify(state))
  return Response.json(result??{code:'DEMO',message:'Bu işlem tam test sunucusunda kullanılabilir.'},{status:result==null?400:200})
}
