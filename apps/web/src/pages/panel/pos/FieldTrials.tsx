import {Alert,Button,Card,Chip,MenuItem,Stack,TextField,Typography} from '@mui/material';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {useState} from 'react';
import {ApiError} from '../../../api/client';
import {Loading} from '../../../components/common';
import {saveBlob} from '../../../lib/download';
import {fmtDateTime} from '../../../lib/format';
import type {PosUnitBranch} from '../../../lib/posPanel';
import {useSession} from '../../../lib/session';

const labels={pending:'Bekliyor',passed:'Başarılı',failed:'Sorun var',unused:'Kullanılmıyor'};
type Status=keyof typeof labels;
type Item={key:string;title:string;status:Status;stagePassed?:boolean;required:boolean;revision:number;checkedAt:string|null};
type Report={branchId:string;items:Item[]};

const marketplaceKeys = new Set(['YEMEKSEPETI','GETIR','TRENDYOL','MIGROS']);
function validReport(report:Report|undefined,branchId:string):report is Report {
  if (!report || report.branchId!==branchId || !Array.isArray(report.items) || !report.items.length) return false;
  const seen=new Set<string>();
  return report.items.every(item=>{
    if (!item || typeof item.key!=='string' || !item.key.trim() || seen.has(item.key) ||
      typeof item.title!=='string' || !item.title.trim() || typeof item.required!=='boolean' ||
      typeof item.status!=='string' || !Object.hasOwn(labels,item.status) || (item.required && item.status==='unused') ||
      !Number.isSafeInteger(item.revision) || item.revision<0 ||
      (item.status!=='pending' && (!item.revision || !item.checkedAt)) ||
      ((marketplaceKeys.has(item.key) || item.stagePassed!==undefined) &&
        (typeof item.stagePassed!=='boolean' || (item.status==='passed' && !item.stagePassed))) ||
      (item.checkedAt!==null && (typeof item.checkedAt!=='string' || !Number.isFinite(Date.parse(item.checkedAt))))) return false;
    seen.add(item.key);
    return true;
  });
}

export function FieldTrials({branch}:{branch:PosUnitBranch}){
  const {api,accountId,user,view}=useSession();
  const cache=useQueryClient();
  const [busy,setBusy]=useState('');
  const [message,setMessage]=useState('');
  const [openOnly,setOpenOnly]=useState(false);
  const path='/pos/onboarding/'+encodeURIComponent(branch.id)+'/field';
  const queryKey=['field-trials',accountId,branch.id,user?.id,!!view];
  const query=useQuery({queryKey,queryFn:()=>api.get<Report>(path),staleTime:0,retry:false,refetchOnWindowFocus:'always'});
  if(query.isPending) return <Loading/>;
  const data=query.data;
  const refresh=<Button disabled={!!busy||query.isFetching} onClick={()=>void query.refetch()}>Sonuçları yenile</Button>;
  if(query.isError||!validReport(data,branch.id))
    return <Alert severity="warning">Şube saha sonuçları okunamadı. {refresh}</Alert>;
  const items=data.items;
  const required=items.filter(item=>item.required);
  const requiredOpen=required.filter(item=>item.status!=='passed');
  const summary='Zorunlu testler · '+(required.length-requiredOpen.length)+'/'+required.length+' başarılı';
  const count=(s:Status)=>items.filter(r=>r.status===s).length;
  async function change(row:Item,status:Status){
    if(busy||view||query.isFetching||row.status===status)return;
    setBusy(row.key);
    setMessage('');
    try{
      await cache.cancelQueries({queryKey});
      const next=await api.put<Report>(path,{key:row.key,revision:row.revision,status});
      // Never let a delayed acknowledgement replace a more recent report or
      // silently drop other open issues. Re-read without retrying the write.
      const current=cache.getQueryData<Report>(queryKey);
      if (current!==data || cache.isFetching({queryKey}) || !validReport(next,branch.id) ||
        next.items.length!==items.length) throw Error();
      const byKey=new Map(next.items.map(item=>[item.key,item]));
      const changed=byKey.get(row.key);
      if (changed?.revision!==row.revision+1 || changed.status!==status || items.some(item=>{
        const saved=byKey.get(item.key);
        return !saved || !Number.isSafeInteger(saved.revision) || saved.revision<item.revision ||
          (saved.revision===item.revision && saved.status!==item.status);
      })) throw Error();
      cache.setQueryData(queryKey,next);
      if(row.stagePassed!==undefined) await cache.invalidateQueries({queryKey:['channel-lab',accountId,branch.id]});
    }catch(e){
      setMessage(e instanceof ApiError&&e.status===409?'Başka kayıt var. Son durumu kontrol edin.':'Kayıt doğrulanamadı. Son durumu kontrol edin.');
      await cache.invalidateQueries({queryKey});
    }finally{setBusy('')}
  }
  function download(){
    const rows=[branch.businessName+' · '+branch.name, 'Saha gözlemleri · '+fmtDateTime(new Date(query.dataUpdatedAt)),
      'Bu belge canlıya geçiş onayı vermez.',summary,...items.map(r=>[r.required?'Zorunlu':'Kullanılıyorsa',labels[r.status],r.title,r.checkedAt?fmtDateTime(r.checkedAt):''].join(' — '))];
    saveBlob(new Blob(['\ufeff',rows.join('\n')],{type:'text/plain;charset=utf-8'}),'sube-saha-sonuclari.txt');
  }
  return <Card sx={{p:2}}>
    <Typography variant="h6" component="h3">Şube saha testleri</Typography>
    <Typography variant="body2" color="text.secondary">Yalnızca deneme ortamında gözlemlediğiniz sonucu seçin. Seçimler şubeye kaydedilir ve destek ekibine görünür. Açık paket kanalları ve kurye ataması için test zorunludur. Ayar değişince ilgili testi tekrarlayın.</Typography>
    <Stack direction="row" flexWrap="wrap" useFlexGap gap={1} sx={{my:1.5}} aria-live="polite">
      <Chip label={summary} color={requiredOpen.length?'warning':'default'} />
      <Chip label={count('pending')+' bekliyor'}/>
      <Chip label={count('failed')+' sorun'} color={count('failed')?'error':'default'}/>
      <Chip label={count('passed')+' başarılı'}/>
      <Chip label={count('unused')+' kullanılmıyor'}/>
    </Stack>
    {message&&<Alert severity="warning" onClose={()=>setMessage('')}>{message}</Alert>}
    <Stack direction="row" flexWrap="wrap">
      <Button aria-pressed={openOnly} onClick={()=>setOpenOnly(!openOnly)}>{openOnly?'Tümünü göster':'Bekleyenler ve sorunlar'}</Button>
      {refresh}
      {!view&&<Button disabled={!!busy||query.isFetching} onClick={download}>Saha raporunu indir</Button>}
    </Stack>
    {openOnly&&!count('pending')&&!count('failed')&&<Typography>Bu filtrede sonuç yok.</Typography>}
    {items.filter(r=>!openOnly||r.status==='pending'||r.status==='failed').map(row=>
      <Stack key={row.key} direction={{xs:'column',sm:'row'}} gap={1.5} sx={{py:2,borderTop:1,borderColor:'divider',alignItems:{sm:'center'}}}>
        <Stack sx={{flex:1}}>
          <Typography>{row.title}</Typography>
          {row.stagePassed!==undefined&&(!row.required||!row.stagePassed)&&<Typography variant="caption" color="warning.main">
            {!row.required?'Saha onayı için kanal açılmalı.':'Önce entegrasyon test merkezinde resmî test sonucunu doğrulayın.'}
          </Typography>}
          <Typography variant="caption" color="text.secondary">{row.required?'Zorunlu test':'Kullanılıyorsa'}{row.checkedAt?' · '+fmtDateTime(row.checkedAt):''}</Typography>
        </Stack>
        <TextField select label={busy===row.key?'Kaydediliyor':'Sonuç'} value={row.status} disabled={!!busy||!!view||query.isFetching}
          error={row.status==='failed'} sx={{minWidth:174}} slotProps={{select:{SelectDisplayProps:{'aria-label':row.title,'aria-labelledby':undefined}}}}
          onChange={e=>void change(row,e.target.value as Status)}>
          {(Object.keys(labels) as Status[]).filter(s=>s!=='unused'||!row.required).map(s=><MenuItem disabled={s==='passed' && row.stagePassed!==undefined && (!row.stagePassed||!row.required)} value={s} key={s}>{labels[s]}</MenuItem>)}
        </TextField>
      </Stack>)}
  </Card>
}
