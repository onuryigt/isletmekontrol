import {TrialGuide} from './TrialGuide'
import {DemoConnections} from './DemoConnections'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Alert, Box, Button, Dialog, Divider, FormControlLabel, Stack, Switch, Typography } from '@mui/material'
import { applyProfile, profiles } from '../src/lib/registerProfiles'
import { readStaffSession } from '../src/lib/posTerminal'
import { DemoKitchen } from './DemoKitchen'
import { DemoReports } from './DemoReports'
import { currentOptions, saveOptions, refreshDemo } from './simulation'

const sections = { settings: 'Modüller', kitchen: 'Mutfak', reports: 'Raporlar', links: 'Bağlantılar' }
type Section = keyof typeof sections
const toggles = [
  ['tableSales','Masalı satış'], ['quickSales','Hızlı satış'], ['deliveryShortcut','Paket servis kısayolu'],
  ['askGuestCount','Kişi sayısını sor'], ['multiTicket','Masada ayrı adisyonlar'],
  ['showImages','Ürün fotoğrafları'], ['fastPayment','Hızlı ödeme'], ['tipsEnabled','Bahşiş'],
] as const

function Modules({ close }: { close():void }) {
  const [draft, setDraft] = useState(currentOptions)
  const [error, setError] = useState('')
  const [preset, select] = useState('')
  const invalid = !draft.tableSales && !draft.quickSales
  return <Stack spacing={2} sx={{maxWidth:780, width:'100%', mx:'auto', p:{xs:2, sm:3}}}>
    <Typography variant="h5" component="h1">Kasa düzeni</Typography>
    <Typography color="text.secondary">İşletme tipini seçip özellikleri değiştirebilirsin. Ayarlar bu deneme sekmesinde saklanır.</Typography>
    <Box sx={{display:'grid', gridTemplateColumns:'repeat(2,minmax(0,1fr))', gap:1}}>
      {profiles.map(p=><Button key={p.id} variant={preset===p.id?'contained':'outlined'} aria-pressed={preset===p.id}
        onClick={()=>{select(p.id); setDraft({...draft,...applyProfile(p,{})}); setError('')}}
        sx={{alignItems:'flex-start', flexDirection:'column', textAlign:'left', p:1.5}}>
        {p.name}<Typography variant="body2" sx={{mt:.5,fontSize:13}}>{p.description}</Typography>
      </Button>)}
    </Box>
    <Box sx={{display:'grid',gridTemplateColumns:{xs:'1fr',sm:'1fr 1fr'},columnGap:3}}>
      {toggles.map(([key,label])=><FormControlLabel key={key} label={label} labelPlacement="start"
        sx={{m:0,minHeight:48,borderBottom:1,borderColor:'divider',justifyContent:'space-between'}}
        control={<Switch checked={draft[key]} disabled={!draft.tableSales && (key==='askGuestCount'||key==='multiTicket')}
          onChange={(_,value)=>{select('');setDraft({...draft,[key]:value});setError('')}}/>}/>)}
    </Box>
    {invalid && <Alert severity="warning">Masalı veya hızlı satıştan birini açık bırakın.</Alert>}
    {error && <Alert severity="warning">{error}</Alert>}
    <Stack direction="row" justifyContent="flex-end" spacing={1} sx={{position:'sticky',bottom:0,bgcolor:'background.paper',py:1}}>
      <Button onClick={close}>Vazgeç</Button>
      <Button variant="contained" disabled={invalid} onClick={()=>{
        try { saveOptions(draft); close() } catch(e){ setError(e instanceof Error ? e.message : 'Ayarlar kaydedilemedi.') }
      }}>Ayarları uygula</Button>
    </Stack>
  </Stack>
}

export function DemoModules(){
  const [page,setPage]=useState<Section|'guide'>()
  const [locked,lock]=useState(!readStaffSession())
  useEffect(()=>{
    const timer=setInterval(()=>{const value=!readStaffSession();lock(value);if(value)setPage(undefined)},750)
    return ()=>clearInterval(timer)
  },[])
  const close=()=>{if(page==='kitchen'||page==='links')refreshDemo();setPage(undefined)}
  if(locked)return null
  return <>
    {createPortal(<><button onClick={()=>setPage('settings')}>Menü</button><button onClick={()=>setPage('guide')}>Test</button></>,document.getElementById('modules')!)}
    <Dialog fullScreen open={!!page} onClose={close} slotProps={{paper:{'aria-label':'Deneme kasası menüsü',sx:{'& .MuiButton-root':{minHeight:44}}}}}>
      <Stack direction="row" alignItems="center" sx={{p:1,flexWrap:'wrap','@media(max-width:480px)':{display:'grid',gridTemplateColumns:'repeat(4,1fr)','& button:first-of-type':{gridColumn:'1/-1'}},'& button':{minHeight:44,minWidth:0,px:{xs:1,sm:2},fontSize:{xs:13,sm:15}}}}>
        <Button color="inherit" sx={{mr:'auto'}} onClick={close}>← Kasa</Button>
        {(Object.keys(sections) as Section[]).map(k=><Button key={k} aria-pressed={k===page} sx={k===page?{backgroundColor:'info.light',color:'info.main'}:undefined} color={k===page?'primary':'inherit'}
          onClick={()=>{if(page==='kitchen'||page==='links')refreshDemo();setPage(k)}}>{sections[k]}</Button>)}
      </Stack>
      <Divider/>
      <Box sx={{flex:1,overflowY:'auto'}} key={page}>
        {page==='guide'?<TrialGuide go={key=>key==='sale'?close():setPage(key)}/>:page==='settings'?<Modules close={close}/>:page==='kitchen'?<DemoKitchen/>:page==='reports'?<DemoReports/>:page==='links'?<DemoConnections close={close}/>:null}
      </Box>
    </Dialog>
  </>
}
