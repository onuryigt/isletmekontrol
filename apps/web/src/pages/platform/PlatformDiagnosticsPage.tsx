import {
  Alert, Box, Button, Card, Chip, Divider, FormControlLabel, MenuItem, Stack, Switch, TextField, Typography,
} from '@mui/material';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ConfirmDialog, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { type AccountRow, type Paged, usePlatform, usePlatformMe, usePlatformQuery } from './platformApi';
import { adminPath } from '../../lib/staffSite';

const path = '/platform/diagnostics';
interface Event {
  id: string; at: number; status: number; code: string; ms: number; route: string;
  accountId: string | null; debug: boolean; method: string;
}
interface Report {
  now: number; counts: {requests:number; rejects:number; errors:number; slow:number};
  release: string | null; instance:string; databaseMs:number; uptime:number; slow:number;
  windows: {accountId:string; id:string; start:number; until:number}[];
  events: Event[]; maxWindows:number; maxEvents:number;
}
const reasons = {pos:'Kasa işlemi', performance:'Performans', access:'Yetki ve erişim', integration:'Entegrasyon'};
const filters = {all:'Tümü', error:'Sunucu hatası', reject:'Reddedilen', slow:'Yavaş', debug:'İzleme'};
const stamp = (time:number) => new Date(time).toLocaleTimeString('tr-TR');
const label = (id:string) => id.slice(0,8).toUpperCase();
const tips:Record<string,string> = {
  POS_SESSION_REQUIRED:'Kasada personel oturumunu kontrol ettirin. PIN istemeyin.',
  POS_TERMINAL_NOT_PAIRED:'Cihaz eşlemesini ve bekleyen işlemleri kontrol edin. Yerel verileri silmeyin.',
  POS_BRANCH_CLOSED:'Şubenin aktif olduğunu kontrol edin.',
  ACCOUNT_READ_ONLY:'Hesabın deneme süresini, aboneliğini ve erişim durumunu inceleyin.',
  ACCOUNT_SUSPENDED:'Hesap ayrıntılarında askıya alma gerekçesini kontrol edin.',
  MODULE_DISABLED:'Hesap ve şube düzeyinde modül izinlerini kontrol edin.',
  HTTP_400:'Gönderilen alanları ve uygulama sürümünü kontrol edin.',
  HTTP_401:'Oturumun geçerli olduğunu doğrulayın. Parola veya doğrulama kodu istemeyin.',
  HTTP_403:'Kullanıcı rolünü ve şube izinlerini inceleyin.',
  HTTP_409:'Önce son kaydı kontrol edin. İşlemi otomatik tekrarlamayın.',
  HTTP_429:'İstek sınırı aşıldı. Otomatik denemeleri durdurun ve bekleyin.',
};
function advice(e:Event, slow:number) {
  return tips[e.code] ?? (e.status >= 500 ? 'Destek numarası ve zamanı teknik ekibe iletin. Tahsilatı tekrarlamadan önce işlem sonucunu doğrulayın.'
    : e.ms >= slow ? 'Aynı işlemin farklı saatlerdeki sürelerini karşılaştırın.'
    : e.status >= 400 ? 'İşlem yetkisini ve gönderilen bilgileri doğrulayın.'
    : 'API yanıt verdi. Harici cihaz sonucunu ayrıca doğrulayın.');
}

function Tracking({report, admin, refresh, focus}:{
  report:Report; admin:boolean; refresh:()=>Promise<unknown>; focus:(id:string)=>void;
}) {
  const api=usePlatform();
  const [input,setInput]=useState('');
  const [term,setTerm]=useState('');
  const [minutes,setMinutes]=useState(5);
  const [reason,setReason]=useState<keyof typeof reasons>('pos');
  const [pending,setPending]=useState<AccountRow|null>(null);
  const [now,setNow]=useState(report.now);
  useEffect(()=>{
    setNow(report.now);
    const start=Date.now();
    const timer=setInterval(()=>setNow(report.now+Math.max(0,Date.now()-start)),1000);
    return ()=>clearInterval(timer);
  },[report.now]);
  const list=usePlatformQuery<Paged<AccountRow>>(['diag-accounts',term],
    '/platform/accounts?limit=10&q='+encodeURIComponent(term),admin && !!term);
  const update=useMutation({
    mutationFn:(dto:{accountId:string;minutes:number;reason:string;windowId?:string})=>api.put(path+'/debug',dto),
    onSuccess:async(_,dto)=>{
      if(dto.minutes) {focus(dto.accountId); setInput('');setTerm('');}
      setPending(null);
      await refresh();
    },
  });
  return <Card variant="outlined" sx={{p:2}}>
    <Stack spacing={1.5}>
      <Stack direction="row" alignItems="center" flexWrap="wrap" gap={1}>
        <Typography variant="h6" component="h2">Süreli hata ayıklama</Typography>
        <Chip size="small" label={report.windows.filter(w=>w.until>now).length+' / '+report.maxWindows+' etkin'} />
      </Stack>
      <Typography variant="body2" color="text.secondary">
        Seçilen hesabın doğrulanmış panel ve kasa isteklerini başarılar dahil izleyin. Yalnızca işlem yolu şablonu, süre, hesap, durum ve destek numarası tutulur.
        {' '}{admin ? 'Başlatma ve durdurma işlem kaydına yazılır.' : 'Yalnızca firma yöneticisi izlemeyi başlatıp durdurabilir.'}
      </Typography>
      {report.windows.map(w=><Stack key={w.id} direction="row" gap={1} flexWrap="wrap" alignItems="center">
        <Button variant="outlined" onClick={()=>focus(w.accountId)}>Hesap {label(w.accountId)}</Button>
        <Typography variant="body2">{w.until<=now ? 'Süre doldu' : Math.ceil((w.until-now)/60000)+' dk kaldı'} · Bitiş {stamp(w.until)}</Typography>
        {admin && w.until>now && <Button color="error" disabled={update.isPending}
          onClick={()=>update.mutate({windowId:w.id,accountId:w.accountId,minutes:0,reason:'stop'})}>Durdur</Button>}
      </Stack>)}
      {admin && <>
        <Box component="form" onSubmit={e=>{e.preventDefault();setTerm(input.trim());}}
          sx={{display:'flex',flexWrap:'wrap',gap:1.5,pt:1}}>
          <TextField size="small" label="Hesap veya işletme adı" value={input}
            inputProps={{maxLength:120}} sx={{flex:'2 1 220px'}} onChange={e=>{setInput(e.target.value);setTerm('');}} />
          <TextField size="small" select label="İzleme amacı" value={reason} sx={{flex:'1 1 165px'}}
            onChange={e=>setReason(e.target.value as keyof typeof reasons)}>
            {Object.entries(reasons).map(([key,title])=><MenuItem key={key} value={key}>{title}</MenuItem>)}
          </TextField>
          <TextField size="small" select label="Süre" value={minutes} sx={{minWidth:105}}
            onChange={e=>setMinutes(Number(e.target.value))}>
            {[5,15,30].map(n=><MenuItem key={n} value={n}>{n} dk</MenuItem>)}
          </TextField>
          <Button type="submit" variant="outlined" disabled={!input.trim() || list.isFetching}>Hesap ara</Button>
        </Box>
        {term && <ErrorAlert error={list.error}/>}
        {term && list.data && <>
          {!list.data.items.length && <Typography>Hesap bulunamadı.</Typography>}
          {list.data.total>10 && <Typography variant="caption">İlk 10 sonuç gösteriliyor. Aramayı daraltın.</Typography>}
          {list.data.items.map(a=><Stack key={a.id} direction="row" alignItems="center" gap={1} flexWrap="wrap">
            <Box flex={1}>
              <Typography>{a.name}</Typography><Typography variant="caption">{a.id}</Typography>
            </Box>
            <Button variant="contained" onClick={()=>{update.reset();setPending(a);}}
              disabled={update.isPending || report.windows.some(w=>w.accountId===a.id && w.until>now)}>İzlemeyi başlat</Button>
          </Stack>)}
        </>}
        {!pending && <ErrorAlert error={update.error}/>}
        {pending && <ConfirmDialog open title="Süreli izleme başlatılsın mı?" confirmLabel="Başlat"
          text={pending.name+' ('+label(pending.id)+') · '+reasons[reason]+' · '+minutes+' dakika. Teknik destek bu süre içinde kaydedilen olayları bir saate kadar görebilir.'}
          busy={update.isPending} error={update.error} onClose={()=>{if(!update.isPending)setPending(null);}}
          onConfirm={()=>update.mutate({accountId:pending.id,minutes,reason})} />}
      </>}
    </Stack>
  </Card>;
}

function Events({report,accountId,focus}:{report:Report;accountId:string;focus:(id:string)=>void}) {
  const [input,setInput]=useState('');
  const [filter,setFilter]=useState('all');
  const [limit,setLimit]=useState(15);
  const search=input.trim().toUpperCase();
  const visible=report.events.filter(e=>(!accountId || e.accountId===accountId)
    && (filter==='all' || (filter==='error' && e.status>=500) || (filter==='reject' && e.status>=400 && e.status<500)
    || (filter==='slow' && e.ms>=report.slow) || (filter==='debug' && e.debug))
    && [e.id,e.code,e.method,e.route,String(e.status),e.accountId??''].some(value=>value.toUpperCase().includes(search)));
  return <Stack spacing={1.5}>
    <Stack direction="row" alignItems="center" flexWrap="wrap" gap={1}>
      <Typography variant="h6" component="h2">Olay akışı · {visible.length}</Typography>
      {accountId && <Chip onDelete={()=>focus('')} label={'Hesap '+label(accountId)}/>}
      {accountId && <Button component={Link} to={adminPath('/hesaplar/')+accountId}>Hesabı aç</Button>}
    </Stack>
    <Typography variant="body2" color="text.secondary">
      Bu API sürecinin belleğindeki son saat. En fazla {report.maxEvents} yavaş veya hatalı (5xx) yanıt ve {report.maxEvents} ek izleme kaydı.
      Yeniden başlatmada olaylar ve etkin izlemeler sıfırlanır. 4xx ayrıntıları yalnızca yavaşsa veya izleme açıksa görünür.
    </Typography>
    <TextField type="search" size="small" label="Destek no, durum, hata kodu veya yol" value={input}
      onChange={e=>{setInput(e.target.value);setLimit(15);}}/>
    <Stack direction="row" flexWrap="wrap" gap={1}>
      {Object.entries(filters).map(([key,title])=><Button key={key} size="small"
        variant={filter===key?'contained':'outlined'} aria-pressed={filter===key}
        onClick={()=>{setFilter(key);setLimit(15);}}>{title}</Button>)}
    </Stack>
    {!visible.length && <Alert severity="info">Bu seçim için kaydedilmiş olay yok.</Alert>}
    {!!visible.length && <Card variant="outlined">
      {visible.slice(0,limit).map((e,index)=><Box key={e.id}>
        {index>0 && <Divider/>}
        <Box component="details" sx={{p:1.75}}>
          <Box component="summary" sx={{cursor:'pointer',display:'flex',gap:1.25,alignItems:'center',flexWrap:'wrap'}}>
            <Typography variant="body2" sx={{fontVariantNumeric:'tabular-nums'}}>{stamp(e.at)}</Typography>
            <Chip size="small" label={e.status} color={e.status>=500?'error':e.status>=400?'warning':'default'}/>
            <Typography variant="body2" sx={{fontFamily:'monospace',flex:'1 1 185px'}}>{e.method} {e.route}</Typography>
            {e.debug && <Chip size="small" label="İzleme" variant="outlined"/>}
            <Typography variant="body2" color={e.ms>=report.slow?'warning.main':'text.secondary'}>{e.ms} ms</Typography>
            <Typography variant="body2" color="primary.main">#{label(e.id)} ▾</Typography>
          </Box>
          <Stack gap={1} sx={{pt:1.5}}>
            <Typography variant="body2"><strong>{e.code}</strong> · {advice(e,report.slow)}</Typography>
            <Typography variant="caption" sx={{userSelect:'all'}}>Destek no. {e.id}</Typography>
            {e.accountId && <Stack direction="row" flexWrap="wrap" gap={1}>
              <Button component={Link} to={adminPath('/hesaplar/')+e.accountId}>Hesap {label(e.accountId)}</Button>
              <Button onClick={()=>focus(e.accountId!)}>Sadece bu hesap</Button>
            </Stack>}
          </Stack>
        </Box>
      </Box>)}
    </Card>}
    {visible.length>limit && <Button variant="outlined" onClick={()=>setLimit(n=>n+15)}>Daha fazla göster</Button>}
  </Stack>;
}

export function PlatformDiagnosticsPage() {
  const me=usePlatformMe().data;
  const [params]=useSearchParams();
  const [accountId,focus]=useState(()=>{
    const id=params.get('hesap')??'';
    return /^[a-f0-9-]{36}$/i.test(id)?id.toLowerCase():'';
  });
  const [auto,setAuto]=useState(false);
  const query=usePlatformQuery<Report>(['diagnostics'],path,me?.isPlatformAdmin && me.role!=='OPERATIONS');
  const {refetch}=query;
  useEffect(()=>{
    if(!auto || !query.isSuccess)return;
    const handle=setInterval(()=>{if(document.visibilityState==='visible')void refetch({cancelRefetch:false});},30_000);
    return ()=>clearInterval(handle);
  },[auto,refetch,query.isSuccess]);
  if (!me?.isPlatformAdmin || me.role==='OPERATIONS') return <Alert severity="warning">Teknik destek veya yönetici yetkisi gerekiyor.</Alert>;
  const r=query.data;
  return <Box sx={{overflowWrap:'anywhere'}}>
    <PageHeader title="Sistem tanılama" subtitle="API performansını inceleyin ve destek numarasıyla sorunları takip edin."
      action={<>
        <FormControlLabel label="30 sn’de yenile" control={<Switch checked={auto} onChange={e=>setAuto(e.target.checked)}/>}/>
        <Button variant="outlined" disabled={query.isFetching} onClick={()=>void refetch()}>Yenile</Button>
      </>} />
    <ErrorAlert error={query.error}/>
    {query.isPending && <Loading/>}
    {r && query.isSuccess && <Stack spacing={2}>
      <Box>
        <Typography variant="subtitle2">Son 15 dakika · Tüm hesaplar · {stamp(r.now)}</Typography>
        <Typography variant="caption" color="text.secondary">
          API {r.release??'—'} · Süreç {r.instance} · Çalışma süresi {Math.floor(r.uptime/60)} dk · Veritabanı kayıt süresi {r.databaseMs} ms
        </Typography>
      </Box>
      <Box sx={{display:'grid',gridTemplateColumns:{xs:'repeat(2,minmax(0,1fr))',md:'repeat(4,minmax(0,1fr))'},gap:1.5}}>
        {([['İstek',r.counts.requests],['Reddedilen · 4xx',r.counts.rejects],['Sunucu hatası · 5xx',r.counts.errors],['Yavaş · ≥ '+r.slow/1000+' sn',r.counts.slow]] as const).map(([title,n],i)=>
          <Card variant="outlined" key={title} sx={{p:2}}>
            <Typography variant="body2" color="text.secondary">{title}</Typography>
            <Typography variant="h5" component="p" fontWeight={700} color={n && i>1?i===2?'error.main':'warning.main':'text.primary'}>{n.toLocaleString('tr-TR')}</Typography>
          </Card>)}
      </Box>
      <Tracking report={r} admin={me.role==='ADMIN'} refresh={refetch} focus={focus}/>
      <Events report={r} accountId={accountId} focus={focus}/>
    </Stack>}
  </Box>;
}
