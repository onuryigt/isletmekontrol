import {useState} from 'react'
import {Alert,Box,Button,Stack,Typography} from '@mui/material'
import {fmtMoney} from '../src/lib/format'

type Receipt = {width:58|80;status:'idle'|'paper'|'ready'|'printed';payment:'idle'|'pending'|'approved'|'refunded'}
export const initial:Receipt={width:80,status:'idle',payment:'idle'}
export type Step = 'charge'|'check'|'paper'|'replace'|'print'|'refund'|'restart'
export function transition(s:Receipt,a:Step):Receipt {
  if(a==='charge'&&s.payment==='idle')return {...s,payment:'pending'}
  if(a==='check'&&s.payment==='pending')return {...s,payment:'approved',status:'ready'}
  if(a==='paper'&&s.status==='ready')return {...s,status:'paper'}
  if(a==='replace'&&s.status==='paper')return {...s,status:'ready'}
  if(a==='print'&&s.status==='ready')return {...s,status:'printed'}
  if(a==='refund'&&s.status==='printed'&&s.payment==='approved')return {...s,payment:'refunded'}
  if(a==='restart'&&s.payment==='refunded')return initial
  return s
}
const key='practice-device-v1'
function read():Receipt{
  try {return JSON.parse(sessionStorage.getItem(key)||'null')||initial} catch{return initial}
}
export function DevicePractice(){
  const [s,set]=useState(read)
  const commit=(next:Receipt)=>{sessionStorage.setItem(key,JSON.stringify(next));set(next)}
  const step=(a:Step,label:string)=><Button variant="contained" onClick={()=>commit(transition(s,a))}>{label}</Button>
  const paid=s.payment==='approved'||s.payment==='refunded'
  return <Stack spacing={1.5}>
    <Typography variant="h6">Yazıcı, kart ve ÖKC</Typography>
    <Typography variant="body2">Ayrı bir alıştırma. Gerçek cihazlara bağlanmaz, satış raporunu değiştirmez.</Typography>
    <Stack direction={{xs:'column',sm:'row'}} spacing={2}>
      <Box sx={{flex:1}}>
        <Box sx={{mb:1}}>{([58,80] as const).map(width=><Button disabled={s.status==='printed'} key={width} aria-pressed={width===s.width}
          variant={s.width===width?'outlined':'text'} onClick={()=>commit({...s,width})}>{width} mm</Button>)}</Box>
        <Box aria-label="Örnek fiş" sx={{p:1.5,width:s.width===58?208:272,maxWidth:'100%',bgcolor:'#fbfaf5',color:'#13201e',font:'13px/1.7 monospace'}}>
          <Box component="strong">DENEME · MALİ DEĞERİ YOK</Box>
          {['Çay|11,00','Soğuk içecek|12,00','TOPLAM|23,00 TL','Dahil KDV|3,00 TL'].map(line=>
            <Box key={line} display="flex" justifyContent="space-between">{line.split('|').map(part=><span key={part}>{part}</span>)}</Box>)}
          <Box sx={{borderTop:'1px dashed',mt:1,pt:1}}>{s.status==='printed'?'1 nüsha · Örnek çıktı':'Baskı önizlemesi'}</Box>
        </Box>
      </Box>
      <Stack sx={{flex:1,minWidth:0,justifyContent:'center'}} spacing={1.5} aria-live="polite">
        {s.payment==='idle'&&step('charge','Kartla 23 TL dene')}
        {s.payment==='pending'&&<><Alert severity="warning">Cihaz yanıt vermedi. Yeniden çekim yapmadan sonucu kontrol edin.</Alert>{step('check','Ödeme durumunu sorgula')}</>}
        {paid&&<Typography>1 çekim · {fmtMoney(2300)} · {s.status==='printed'?1:0} fiş</Typography>}
        {s.status==='ready'&&<>{step('print','Fişi simüle et')}<Button onClick={()=>commit(transition(s,'paper'))}>Kâğıt bitmesini dene</Button></>}
        {s.status==='paper'&&<><Alert severity="warning">Kâğıt bitti. Ödeme onaylı, fiş bekliyor.</Alert>{step('replace','Rulo takıldı')}</>}
        {s.status==='printed'&&s.payment==='approved'&&step('refund','2 TL iade dene')}
        {s.payment==='refunded'&&<><Alert severity="success">23 TL satış − 2 TL iade = 21 TL net. Örnek Z toplamı eşleşti.</Alert>{step('restart','Baştan dene')}</>}
      </Stack>
    </Stack>
  </Stack>
}
