import {useReducer} from 'react'
import {Alert, Box, Button, FormControlLabel, LinearProgress, Stack, Switch, Typography} from '@mui/material'

const roster = Array.from({length:20},(_,i)=>i===0?'Karaali · Merkez':i===1?'Örnek · Çarşı':'Örnek şube '+(i+1))
const stages = [
  {name:'Pilot',limit:1},
  {name:'%10',limit:2},
  {name:'Tümü',limit:roster.length},
]
type Phase = 'idle'|'staged'|'verifying'|'rollback'
type State = {
  passed:number
  phase:Phase
  paused:boolean
  payment:boolean
  queue:boolean
  failures:number
}
type Event = 'stage'|'apply'|'pause'|'pay'|'pass'|'fail'|'recover'|'toggle'|'reset'
const initial:State={passed:0,phase:'idle',paused:false,payment:true,queue:false,failures:0}
const blocked=(s:State)=>s.payment && s.passed===1

// A failed preview reverts only the current batch. Previous verified groups stay intact.
function advance(s:State,event:Event):State {
  if(event==='reset')return initial
  if(event==='toggle')return {...s,queue:!s.queue}
  if(!stages[s.passed])return s
  if(s.phase==='rollback')return event==='recover'?{...s,paused:false,phase:'staged'}:s
  if(event==='pause')return {...s,paused:!s.paused}
  if(event==='pay' && blocked(s) && s.phase==='staged')return {...s,payment:false}
  if(s.phase==='verifying'){
    if(event==='fail')return {...s,paused:true,phase:'rollback',failures:s.failures+1}
    if(event==='pass')return {...s,passed:s.passed+1,phase:'idle',paused:s.paused && s.passed+1<stages.length}
  }
  if(s.paused)return s
  if(event==='stage' && s.phase==='idle')return {...s,phase:'staged'}
  if(event==='apply' && s.phase==='staged' && !blocked(s))return {...s,phase:'verifying'}
  return s
}

export function UpdatePractice(){
  const [s,dispatch]=useReducer(advance,initial)
  const step=stages[s.passed]
  const verified=stages[s.passed-1]?.limit ?? 0
  const added=(step?.limit ?? verified)-verified
  const checking=s.phase==='verifying'
  const waiting=s.phase==='staged' && blocked(s)
  const failed=s.phase==='rollback'
  const message=!step ? 'Tüm örnek kasalar 1.1 sürümünde. Prova tamamlandı.'
    : failed ? 'Açılış kontrolü başarısız. Son gruptaki '+added+' kasa 1.0 sürümüne döndü. Dağıtım durdu.'
    : waiting ? 'Çarşı kasasında kart ödemesi sürüyor. Paket hazır, ödeme bitene kadar kurulum bekleyecek.'
    : checking ? 'Son gruptaki '+added+' kasada 1.1 açıldı. Satış ekranının çalıştığını kontrol edin.'
    : s.phase==='staged' ? 'Paket hazır. '+added+' kasa için kurulum bekliyor.'
    : s.passed===0 ? 'Önce Karaali’de deneyin. Açılışı doğruladıktan sonra diğer grupları sırayla açın.'
    : 'Önceki grup doğrulandı. Sıradaki gruba '+added+' kasa eklenecek.'
  const groupStatus=(index:number)=>{
    if(index<verified)return '1.1 · Doğrulandı'
    if(index >= (step?.limit ?? 0))return '1.0 · Sırada'
    if(checking)return '1.1 · Kontrolde'
    if(failed)return '1.0 · Geri alındı'
    if(waiting)return '1.0 · Ödemede'
    return s.phase==='staged'?'1.0 · Paket hazır':'1.0 · Sırada'
  }
  return <Box component="main" sx={{minHeight:'100%',bgcolor:'background.default',color:'text.primary',overflowWrap:'anywhere',
    '& button':{minHeight:46,textTransform:'none',touchAction:'manipulation'}}}>
    <Stack spacing={2} sx={{maxWidth:780,mx:'auto',p:{xs:2,sm:3},boxSizing:'border-box'}}>
      <Box>
        <Typography sx={{fontWeight:700,fontSize:13,color:'primary.main'}}>Karaali Pidecisi · Simülasyon</Typography>
        <Typography component="h1" variant="h5" sx={{my:.5}}>Güncelleme merkezi</Typography>
        <Typography color="text.secondary">Yalnızca örnek kasalar kullanılır. Cihazlar değişmez. Sayfayı yenileyince prova sıfırlanır.</Typography>
      </Box>
      <Stack spacing={2} sx={{p:{xs:1.5,sm:2.5},bgcolor:'background.paper',border:1,borderColor:'divider',borderRadius:3}}>
        <Stack direction="row" justifyContent="space-between" flexWrap="wrap" gap={1}>
          <Typography fontWeight={650}>Sürüm 1.0 → 1.1</Typography>
          <Typography fontWeight={650}>{verified} / {roster.length} doğrulandı</Typography>
        </Stack>
        <LinearProgress aria-label="Doğrulanan kasalar" variant="determinate" value={100*verified/roster.length} sx={{height:7,borderRadius:5}}/>
        <Box sx={{display:'grid',gridTemplateColumns:'repeat(3,minmax(0,1fr))',gap:1}}>
          {stages.map((stage,i)=><Button key={stage.name}
            aria-current={i===s.passed?'step':undefined}
            variant={i===s.passed?'contained':'outlined'}
            disabled={i!==s.passed||s.phase!=='idle'||s.paused}
            onClick={()=>dispatch('stage')}
            sx={{flexDirection:'column',minWidth:0,p:.75}}>
            <span>{stage.name}</span>
            <span style={{fontSize:12}}>{i<s.passed?'Geçti':stage.limit+' kasa'}</span>
          </Button>)}
        </Box>
        <Alert severity={failed?'error':waiting||s.paused?'warning':!step?'success':'info'} role="status">
          {s.paused&&!failed && 'Dağıtım duraklatıldı. '}{message}
        </Alert>
        <Stack direction="row" flexWrap="wrap" gap={1}>
          {step && s.phase==='idle' && <Button variant="contained" disabled={s.paused} onClick={()=>dispatch('stage')}>Paketi hazırla</Button>}
          {waiting && <Button variant="contained" onClick={()=>dispatch('pay')}>Örnek ödemeyi tamamla</Button>}
          {s.phase==='staged' && <Button variant={waiting?'outlined':'contained'} disabled={waiting||s.paused} onClick={()=>dispatch('apply')}>Güncellemeyi uygula</Button>}
          {checking && <>
            <Button variant="contained" onClick={()=>dispatch('pass')}>Açılışı doğrula</Button>
            <Button color="error" variant="outlined" onClick={()=>dispatch('fail')}>Açılış hatasını dene</Button>
          </>}
          {failed && <Button variant="contained" onClick={()=>dispatch('recover')}>Düzeltip yeniden hazırla</Button>}
          {step && !failed && <Button variant="outlined" onClick={()=>dispatch('pause')}>{s.paused?'Dağıtıma devam et':'Duraklat'}</Button>}
          {!step && <Button variant="outlined" onClick={()=>dispatch('reset')}>Provayı tekrarla</Button>}
        </Stack>
      </Stack>
      <Box>
        <Typography component="h2" variant="h6">Örnek kasalar</Typography>
        {[0,1,2].map(i=><Box key={i} sx={{display:'flex',flexWrap:'wrap',justifyContent:'space-between',gap:.5,py:1.25,borderBottom:1,borderColor:'divider'}}>
          <Typography>{i===2?'Diğer '+(roster.length-2)+' şube':roster[i]}</Typography>
          <Typography fontWeight={600} color={i<verified?'primary.main':'text.secondary'}>{groupStatus(i)}</Typography>
        </Box>)}
        {s.failures>0 && <Typography color="text.secondary" sx={{mt:1}}>Geri alma sayısı · {s.failures}</Typography>}
      </Box>
      <Box>
        <FormControlLabel sx={{minHeight:48,m:0}} control={<Switch checked={s.queue} onChange={()=>dispatch('toggle')}/>} label="Kasalarda kuyruk durumunu göster"/>
        <Typography color="text.secondary" variant="body2">Bu örnek özellik sürüm değişmeden açılıp kapanır.</Typography>
        {s.queue && <Typography role="status" sx={{mt:1,fontWeight:600}}>Karaali · Bekleyen işlem yok</Typography>}
      </Box>
    </Stack>
  </Box>
}
