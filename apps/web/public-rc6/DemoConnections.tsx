import {DevicePractice} from './DevicePractice'
import {useState,useEffect} from 'react'
import {Alert,Box,Button,Divider,Stack,Typography} from '@mui/material'
import QRCode from 'qrcode'
import {fetchDemo,refreshDemo} from './simulation'
import {fmtMoney} from '../src/lib/format'
import {statuses} from '../src/pages/pos/delivery/types'
import sample from './sample.json'
import {labels,stage,trackingLink,type Stage} from './demoTracking'

export function CustomerSample({value}:{value:Stage}){
  const steps:Stage[]=value==='CANCELLED'?['RECEIVED','CANCELLED']:['RECEIVED','PREPARING','READY','ON_WAY','COMPLETED']
  return <Stack spacing={3} sx={{p:3,pt:'10vh',mx:'auto',maxWidth:480}}>
    <Typography color="text.secondary">Örnek kasa · Sipariş takibi</Typography>
    <Typography variant="h4" fontWeight={700}>{labels[value]}</Typography>
    {steps.map((s,i)=><Typography key={s} color={s===value?'primary':'text.secondary'} fontWeight={s===value?750:450}>
      {i<=steps.indexOf(value)?'✓':'○'}　{labels[s]}</Typography>)}
    <Divider/><Typography variant="body2">Bu örnek, QR kod oluşturulduğu andaki durumu gösterir. Canlı güncelleme için sunucu bağlantısı gerekir.</Typography>
  </Stack>
}
type Order={id:string;number:number;status:string;total:number;dispatch?:string;demoCourier?:boolean;collected:boolean}
type Records={orders:Order[];tickets:{number:number;status:string;total:number;businessDate:string;lines:{name:string;quantity:number;unitPrice:number;total:number}[];payments:{status:string;amount:number;name:string}[]}[]}
const records=():Records=>JSON.parse(sessionStorage.getItem('rc6-state')||'{"orders":[],"tickets":[]}')
function ReceiptCode({status}:{status:string}){
  const [code,show]=useState('')
  const local=location.hostname==='kasa.invalid'
  const url=local?'Örnek sipariş · '+labels[stage(status)]:trackingLink(status)
  useEffect(()=>{let active=true;show('')
    QRCode.toDataURL(url,{width:200,margin:4}).then(src=>{if(active)show(src)}).catch(()=>{})
    return ()=>{active=false}
  },[url])
  return <Stack direction={{xs:'column',sm:'row'}} alignItems="center" spacing={2}>
    {code&&<img alt="Örnek takip kodu" src={code} width={150} height={150}/>}
    <Box><Typography fontWeight={700}>Müşterinin gördüğü durum · {labels[stage(status)]}</Typography>
      <Typography variant="body2" color="text.secondary">Örnek QR yalnız şu anki durumu taşır. Aşama değişince yeniden okutun.</Typography>
      {!local&&<Button component="a" target="_blank" rel="noopener noreferrer" href={url}>Takibi aç ↗</Button>}
    </Box>
  </Stack>
}
function DataPreview({data}:{data:Records}){
  const [tab,pick]=useState('catalog')
  const paid=data.tickets.filter(t=>t.status==='PAID')
  const items=tab==='catalog'?sample['menu/terminal'].items.map(i=>({name:i.name,listPrice:i.price/100,currency:'TRY'})):
    tab==='products'?paid.flatMap(t=>t.lines.map(l=>({saleId:t.number,name:l.name,quantity:l.quantity,unitPrice:l.unitPrice/100,total:l.total/100}))):
    tab==='sales'?paid.map(t=>({id:t.number,businessDate:t.businessDate,total:t.total/100})):
    paid.flatMap(t=>t.payments.filter(p=>p.status==='SUCCESS').map(p=>({saleId:t.number,method:p.name,amount:p.amount/100})))
  return <Stack spacing={1}>
    <Typography variant="h6">Veri API’si</Typography>
    <Typography variant="body2">Örnek şubenin ürünleri ve kapanan kasa adisyonları. Tutarlar TL. İlk 100 kaydın seçili alanları gösterilir. Sunucuya istek gönderilmez.</Typography>
    <Box>{Object.entries({catalog:'Katalog',products:'Satılan ürünler',sales:'Satışlar',payments:'Ödemeler'}).map(([k,v])=>
      <Button key={k} variant={tab===k?'contained':'text'} aria-pressed={tab===k} onClick={()=>pick(k)}>{v}</Button>)}</Box>
    <Typography component="code" sx={{fontFamily:'monospace'}}>GET /api/v1/pos/{tab}</Typography>
    {!items.length&&<Typography>Örnek veri için kasada bir adisyonu ödeyin.</Typography>}
    <Box component="pre" sx={{bgcolor:'action.hover',p:2,borderRadius:2,fontSize:13,overflow:'auto',maxHeight:240}}>{JSON.stringify({items:items.slice(0,100)},null,2)}</Box>
  </Stack>
}
export function DemoConnections({close}:{close:()=>void}){
  const [data,set]=useState(records)
  const [busy,lock]=useState(false)
  const [error,warn]=useState('')
  const o=data.orders.find(x=>x.demoCourier)
  const finished=!o||['CANCELLED','FAILED','DELIVERED'].includes(o.status)
  async function send(k:string,b:object={}){
    if(busy)return
    lock(true);warn('')
    try{
      const r=await fetchDemo('/api/pos/terminal/delivery/'+k,{method:'POST',body:JSON.stringify(b)})
      if(!r.ok)throw Error((await r.json()).message)
      set(records());refreshDemo()
      if(k==='demo-call')close()
    }catch(e){warn(e instanceof Error?e.message:'Tekrar deneyin.')}finally{lock(false)}
  }
  const act=(action:string)=>send('orders/'+o?.id,{action,reason:action==='cancel'?'Müşteri talebi':undefined})
  const reply=(result:string)=>send('demo-request',{id:o?.id,result})
  return <Stack spacing={2.5} divider={<Divider/>} sx={{maxWidth:760,mx:'auto',p:{xs:2,sm:3},'& button':{minHeight:44}}}>
    <Box><Typography variant="h5" fontWeight={700}>Bağlantılar</Typography>
      <Typography color="text.secondary">Yalnız bu sekmedeki örnek veriler kullanılır. Telefon, kurye ve ödeme hizmetlerine bağlanılmaz.</Typography></Box>
    {error&&<Alert severity="error">{error}</Alert>}
    <Stack direction={{xs:'column',sm:'row'}} alignItems={{sm:'center'}} spacing={1}>
      <Box sx={{flex:1}}><Typography variant="h6">Arayanı tanı</Typography>
        <Typography variant="body2">Kasada örnek telefon bildirimi görünür. Sipariş açılmaz.</Typography></Box>
      <Button disabled={busy} variant="outlined" onClick={()=>send('demo-call')}>Aramayı canlandır</Button>
    </Stack>
    <Stack spacing={1.5}>
      <Typography variant="h6">Dış kurye ve sipariş takibi</Typography>
      {o&&<>
        <Typography fontWeight={700}>Paket #{o.number} · {statuses[o.status]} · {fmtMoney(o.total)}</Typography>
        {o.status==='READY'&&o.dispatch==='PENDING'&&<Alert severity="warning">Yanıt bekleniyor. Tekrar kurye çağırmadan aynı isteği sorgulayın.</Alert>}
        {o.status==='READY'&&o.dispatch==='REJECTED'&&<Alert severity="warning">Firma reddetti. Bölgede uygun kurye yok.</Alert>}
        {o.status==='CALLED'&&<Alert severity="success">Kurye firması kabul etti.</Alert>}
        <Stack direction="row" sx={{gap:1,flexWrap:'wrap'}}>
          {o.status==='ACCEPTED'&&<Button disabled={busy} variant="contained" onClick={()=>act('prepared')}>Hazır işaretle</Button>}
          {o.status==='READY'&&<>
            <Button disabled={busy} variant="contained" onClick={()=>reply('ACCEPTED')}>{o.dispatch==='PENDING'?'Durumu sorgula':'Kurye çağır'}</Button>
            {o.dispatch!=='PENDING'&&<Button disabled={busy} onClick={()=>reply('PENDING')}>Yanıt geciksin</Button>}
            <Button disabled={busy} onClick={()=>reply('REJECTED')}>Ret yanıtı dene</Button></>}
          {o.status==='CALLED'&&<Button disabled={busy} variant="contained" onClick={()=>act('handover')}>Kuryeye teslim et</Button>}
          {o.status==='HANDOVER'&&<Button disabled={busy} variant="contained" onClick={()=>act('deliver')}>Nakit al ve teslim et</Button>}
          {['ACCEPTED','READY','CALLED'].includes(o.status)&&<Button disabled={busy} color="error" onClick={()=>act('cancel')}>Paketi iptal et</Button>}
        </Stack>
        <ReceiptCode key={o.status} status={o.status}/>
      </>}
      {finished&&<>
        <Typography variant="body2">İki Latte içeren paket mutfağa düşer. Teslim edilince rapora eklenir.</Typography>
        <Button disabled={busy} variant="contained" onClick={()=>send('demo-courier')}>Örnek paket oluştur</Button></>}
    </Stack>
    <DevicePractice/>
    <DataPreview data={data}/>
  </Stack>
}
