import {Box,Button,Divider,LinearProgress,Stack,Typography} from '@mui/material'
import {useState} from 'react'

type Item={note?:string;ready?:boolean;served?:boolean}
type TrialData={
 tickets?:{lines:Item[];payments:{status:string}[];status:string}[]
 orders?:{demoCourier?:boolean;status:string}[]
}
const key='checklist-v1'
export function trialTasks(data:TrialData,practice?:string){
  const tickets=data.tickets??[]
  const lines=tickets.flatMap(t=>t.lines)
  return [
    {id:'notes',title:'Masaya notlu ürün ekle',page:'sale',done:lines.some(l=>l.note?.trim()),
     hint:'Boş bir masaya iki çay ekle. Sepette ürüne dokunup “Açık olsun” notunu yaz. Siparişi gönder.'},
    {id:'kitchen',title:'Mutfağa gelen siparişi hazırla',page:'kitchen',done:lines.some(l=>l.ready&&l.served),
     hint:'Mutfakta notu kontrol et. Hazır işaretle, ardından Hazır sekmesinde Servis edildi düğmesine dokun.'},
    {id:'split',title:'Hesabı iki ödemeyle kapat',page:'sale',done:tickets.some(t=>t.status==='PAID'&&t.payments.filter(p=>p.status==='SUCCESS').length===2),
     hint:'Aynı masayı aç. Hesabı ikiye böl, önce nakit sonra kartla öde. Ödeme sonunda masanın boşaldığını kontrol et.'},
    {id:'delivery',title:'Paket teslimatını tamamla',page:'links',done:data.orders?.some(o=>o.demoCourier&&o.status==='DELIVERED')??false,
     hint:'Bağlantılar ekranında örnek paket oluştur. Hazır işaretle, Yanıt geciksin ve Durumu sorgula adımlarını dene. QR kodu okut, paketi kuryeye ver ve teslim et.'},
    {id:'payment',title:'Kesilen ödemeyi kontrol et',page:'links',done:practice==='refunded',
     hint:'Yazıcı, kart ve ÖKC bölümünde 23 TL dene. Sonucu sorgula, kâğıt bitti uyarısını dene ve ruloyu değiştir. Örnek fişten sonra 2 TL iade et. Net 21 TL kalmalı.'},
    {id:'reports',title:'Raporu karşılaştır',page:'reports',done:false,
     hint:'Raporlar ekranında satış ve ödeme toplamlarını karşılaştır. Alıştırmadaki 23 TL satışlara girmemeli. Kontrol edince buraya dönüp işaretle.'},
  ] as const
}
type Target=ReturnType<typeof trialTasks>[number]['page']
export function TrialGuide({go}:{go:(p:Target)=>void}){
  const data=JSON.parse(sessionStorage.getItem('rc6-state')||'{}')
  const practice=JSON.parse(sessionStorage.getItem('practice-device-v1')||'{}')
  const tasks=trialTasks(data,practice.payment)
  const [checked,mark]=useState<Record<string,boolean>>(()=>JSON.parse(sessionStorage.getItem(key)||'{}'))
  const count=tasks.filter(t=>checked[t.id]).length
  return <Stack sx={{mx:'auto',maxWidth:730,p:{xs:2,sm:3}}} spacing={2}>
    <Typography variant="h5" component="h1">Kasa denemesi</Typography>
    <Typography color="text.secondary">Her adımda sonucu kontrol edip işaretle. Üstteki Test düğmesiyle listeye dönebilirsin. Sonuçlar yalnız bu sekmede kalır.</Typography>
    <Typography aria-live="polite">{count} / {tasks.length} kontrol tamamlandı</Typography>
    <LinearProgress variant="determinate" value={100*count/tasks.length} aria-label="Deneme ilerlemesi"/>
    {tasks.map((t,i)=><Box key={t.id}>
      <Typography fontWeight={700} component="h2">{i+1}. {t.title}</Typography>
      <Typography variant="body2" mt={.75}>{t.hint}</Typography>
      {t.done&&<Typography variant="body2" mt={.75} color="text.secondary">Örnek kayıtlarda işlem görüldü.</Typography>}
      <Stack direction="row" flexWrap="wrap" gap={1} my={1}>
        <Button variant="outlined" onClick={()=>go(t.page)}>{{sale:'Kasaya dön',links:'Bağlantılara git',kitchen:'Mutfağa git',reports:'Raporlara git'}[t.page]}</Button>
        <Button aria-pressed={!!checked[t.id]} onClick={()=>{
          const next={...checked,[t.id]:!checked[t.id]}
          sessionStorage.setItem(key,JSON.stringify(next));mark(next)
        }}>{checked[t.id]?'✓ Kontrol edildi':'Kontrol ettim'}</Button>
      </Stack>
      <Divider/>
    </Box>)}
  </Stack>
}
