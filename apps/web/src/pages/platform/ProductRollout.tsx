import AccountTreeOutlined from '@mui/icons-material/AccountTreeOutlined';
import {
  Alert, Box, Button, Card, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  Pagination, Stack, TextField, Typography,
} from '@mui/material';
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../../api/client';
import { ErrorAlert, Loading } from '../../components/common';
import { fmtDateTime } from '../../lib/format';
import type { MarketPricing } from './marketPricing';
import { usePlatform, type AccountRow, type Paged } from './platformApi';

type Props = { item: MarketPricing['items'][number]; publishedRevision: number | null; disabled: boolean };
type Target = Pick<AccountRow, 'id' | 'name' | 'branch_count'>;
type Action = 'activate' | 'rollback' | 'reset';
interface Branch {
  branchId: string; name: string; eligible: boolean; revision: number;
  activeRevision: number | null; previousRevision: number | null;
  description: string | null; previousDescription: string | null; updatedAt: string | null;
}
interface Status {
  key: string; publishedRevision: number | null; description: string | null; ready: boolean;
  items: Branch[];
  history: Array<{branchId: string; actor: string; action: Action; createdAt: string; reason: string;
    activeRevision: number | null; revision: number}>;
}
const titles = { activate: 'Onaylı metni uygula', rollback: 'Önceki metne dön', reset: 'Katalog metnine dön' };
const size = 10;
const row = {display:'flex', alignItems:'center', gap:1, flexWrap:'wrap'};
const label = (v: number | null) => v == null ? 'Katalog' : 'Sürüm ' + v;
const norm = (s:string) => s.toLocaleLowerCase('tr-TR').trim();
const validReason = (s:string) => s.trim().length >= 12 && s.trim().length <= 300;

export function ProductRollout({item, publishedRevision, disabled}: Props) {
  const [open, setOpen] = useState(false);
  return <>
    <Button startIcon={<AccountTreeOutlined />} variant="outlined" size="small" sx={{minHeight:44}} disabled={disabled || publishedRevision == null}
      onClick={()=>setOpen(true)}>Şube dağıtımı</Button>
    {open && <RolloutDialog key={item.key} item={item} publishedRevision={publishedRevision}
      disabled={disabled} close={()=>setOpen(false)} />}
  </>;
}

// Mounted only inside the ADMIN studio. No tenant names or history survive closing.
function RolloutDialog({item, publishedRevision, disabled, close}: Props & {close():void}) {
  const api = usePlatform();
  const path = '/platform/product-rollout/' + encodeURIComponent(item.key);
  const [account,setAccount] = useState<Target>();
  const [search,setSearch] = useState('');
  const [page,setPage] = useState(1);
  const [accounts,setAccounts] = useState<Paged<Target>>();
  const [status,setStatus] = useState<Status>();
  const [filter,setFilter] = useState('');
  const [branchPage,setBranchPage] = useState(1);
  const [refresh,setRefresh] = useState(0);
  const [pending,setPending] = useState<{branch:Branch; action:Action}>();
  const [reason,setReason] = useState('');
  const [error,setError] = useState<unknown>();
  const [notice,setNotice] = useState('');
  const [saving,setSaving] = useState(false);
  const [history,setHistory] = useState(false);
  const submitting = useRef(false);
  const panel = useRef<HTMLDivElement>(null);

  useEffect(()=>{
    let disposed=false;
    setStatus(undefined);
    setAccounts(undefined);
    setError(undefined);
    setNotice('');
    setPending(undefined);
    const timer = window.setTimeout(async ()=>{
      try {
        if (account) {
          const result = await api.get<Status>(path + '?accountId=' + encodeURIComponent(account.id));
          if (result.key !== item.key) throw new Error('Ürün eşleşmedi.');
          if (!disposed) setStatus(result);
        } else {
          const params=new URLSearchParams({limit:String(size),offset:String((page-1)*size)});
          if (search.trim()) params.set('q',search.trim());
          const result = await api.get<Paged<Target>>('/platform/accounts?' + params.toString());
          if (!disposed) setAccounts(result);
        }
      } catch(e) { if (!disposed) setError(e); }
    }, !account && search.trim() ? 300 : 0);
    return ()=>{disposed=true;window.clearTimeout(timer);};
  },[api,account,path,item.key,search,page,refresh]);

  const filtered = status?.items.filter(branch=>norm(branch.name+' '+branch.branchId).includes(norm(filter))) ?? [];
  const eligible = status?.items.filter(b=>b.eligible) ?? [];
  const current = eligible.filter(b=>b.activeRevision !== null && b.activeRevision===status?.publishedRevision);
  const stale = status && status.publishedRevision!==publishedRevision;
  const nextRevision = pending?.action==='activate' ? status?.publishedRevision : pending?.action==='rollback' ? pending.branch.previousRevision : null;
  const nextText = pending?.action==='activate' ? status?.description : pending?.action==='rollback' ? pending.branch.previousDescription : item.description;
  function top() { panel.current?.scrollTo?.(0,0); }
  function choose(target?: Target) {
    setAccount(target); setStatus(undefined); setFilter(''); setBranchPage(1); setHistory(false); top();
  }
  function review(branch:Branch,action:Action) {
    setPending({branch,action}); setReason(''); setNotice(''); top();
  }
  async function apply() {
    if (submitting.current || !pending || !status || !account || disabled || stale || !validReason(reason)) return;
    submitting.current=true;
    setSaving(true);
    const {branch,action}=pending;
    try {
      const result = await api.post<Status>(path,{
        accountId:account.id, branchId:branch.branchId, action, revision:branch.revision,
        publishedRevision:status.publishedRevision, reason:reason.trim(),
      });
      const updated=result.items.find(b=>b.branchId===branch.branchId);
      if (result.key!==item.key || !updated || updated.revision<=branch.revision || updated.activeRevision!==nextRevision)
        throw new Error('Şube durumu doğrulanamadı.');
      setStatus(result);
      setNotice(branch.name+' için market açıklaması güncellendi. '+label(updated.activeRevision)+' kullanılıyor.');
    } catch(e) {
      // Resolve an ambiguous write via a fresh GET before enabling any new operation.
      setStatus(undefined);
      setError(e);
    } finally {
      setPending(undefined); setReason(''); setSaving(false); submitting.current=false; top();
    }
  }
  const loading = !error && (account ? !status : !accounts);
  return <Dialog open fullWidth maxWidth="md" sx={{
    '& .MuiDialog-paper':{m:{xs:1,sm:4},width:{xs:'calc(100% - 16px)',sm:'calc(100% - 64px)'},maxHeight:{xs:'calc(100dvh - 16px)',sm:'calc(100dvh - 64px)'}},
    '& .MuiButton-root':{minHeight:44},
  }} aria-labelledby="branch-rollout-title" onClose={()=>{
    if (!submitting.current) { if (pending) setPending(undefined); else close(); }
  }}>
    <DialogTitle id="branch-rollout-title">{item.label} · Şube dağıtımı</DialogTitle>
    <DialogContent dividers ref={panel} sx={{overflowWrap:'anywhere',p:{xs:1.5,sm:3}}}>
      <Stack gap={2}>
        <Typography variant="body2" color="text.secondary">Yalnızca seçilen şubenin market açıklaması değişir. Fiyat, lisans ve entegrasyon ayarları korunur.</Typography>
        {!account ? <>
          <TextField label="Firma ara" type="search" value={search} size="small" autoFocus
            slotProps={{htmlInput:{maxLength:120}}} onChange={e=>{setPage(1);setSearch(e.target.value);}} />
          {accounts && <>
            {!accounts.items.length && <Typography>Firma bulunamadı.</Typography>}
            {accounts.items.map(a=><Box key={a.id} sx={{...row,borderBottom:1,borderColor:'divider',pb:1}}>
              <Box sx={{flex:'1 1 180px',minWidth:0}}>
                <Typography fontWeight={650}>{a.name}</Typography>
                <Typography variant="caption" color="text.secondary">{a.branch_count} şube · {a.id.slice(0,8)}</Typography>
              </Box>
              <Button variant="outlined" aria-label={a.name+' şubelerini aç'} onClick={()=>choose(a)}>Şubeleri aç</Button>
            </Box>)}
            {accounts.total>size && <Pagination count={Math.ceil(accounts.total/size)} page={page} siblingCount={0}
              onChange={(_,value)=>{setPage(value);top();}} />}
          </>}
        </> : <Box sx={row}>
          <Typography fontWeight={700} sx={{mr:'auto'}}>{account.name} · {account.id.slice(0,8)}</Typography>
          {!pending && <>
            <Button onClick={()=>choose()}>Firma değiştir</Button>
            {status && <Button onClick={()=>{setHistory(!history);top();}}>{history?'Şubelere dön':'Dağıtım geçmişi'}</Button>}
          </>}
        </Box>}
        {loading && <Loading label={account?'Şubeler yükleniyor':'Firmalar yükleniyor'} />}
        {error!=null && <Alert severity="warning" action={<Button color="inherit" onClick={()=>setRefresh(n=>n+1)}>Durumu yenile</Button>}>
          {error instanceof ApiError && error.status===409 ? 'Sürüm değişti. Güncel durumu inceleyin.' : 'Durum doğrulanamadı. Yeniden işlem yapmadan önce kayıtları kontrol edin.'}
        </Alert>}
        <ErrorAlert error={error}/>
        {notice && <Alert severity="success">{notice}</Alert>}
        {stale && <Alert severity="warning">Onaylı sürüm değişti. Dağıtımı kapatıp ürün dosyalarını yenileyin.</Alert>}
        {status && (history ? <>
          <Typography variant="subtitle2">Bu firmadaki son 50 işlem</Typography>
          {!status.history.length && <Typography>Henüz dağıtım yapılmadı.</Typography>}
          {status.history.map(event=><Card key={event.branchId+'-'+event.revision} variant="outlined" sx={{p:1.5}}>
            <Typography fontWeight={650}>{status.items.find(b=>b.branchId===event.branchId)?.name ?? event.branchId} · {label(event.activeRevision)}</Typography>
            <Typography variant="body2">{titles[event.action]} · {event.reason}</Typography>
            <Typography variant="caption" color="text.secondary">{fmtDateTime(event.createdAt)} · {event.actor}</Typography>
          </Card>)}
        </> : pending ? <>
          <Typography variant="h6">{pending.branch.name} · {titles[pending.action]}</Typography>
          <Typography variant="caption">Şube kimliği · {pending.branch.branchId}</Typography>
          <Box sx={{display:'grid',gridTemplateColumns:{xs:'1fr',sm:'repeat(2,minmax(0,1fr))'},gap:1}}>
            <Preview heading={'Şimdi · '+label(pending.branch.activeRevision)} text={pending.branch.description ?? item.description} />
            <Preview heading={'İşlem sonrası · '+label(nextRevision ?? null)} text={nextText ?? ''}/>
          </Box>
          <TextField label="Dağıtım gerekçesi" minRows={2} multiline value={reason} disabled={saving}
            onChange={e=>setReason(e.target.value)} slotProps={{htmlInput:{maxLength:300}}}
            helperText="12–300 karakter yazın. İşlem geçmişine kaydedilir. Gizli bilgi girmeyin." />
        </> : <>
          {status.description && <Preview heading={'Onaylı metin · '+label(status.publishedRevision)} text={status.description}/>}
          {!status.ready && <Alert severity="warning">Dağıtım için son taslağı test edin ve aynı sürümü onaylayın.</Alert>}
          <Box sx={row}>
            <Chip size="small" label={current.length+' şubede güncel'} color="success" variant="outlined" />
            <Chip size="small" label={eligible.length-current.length+' şube bekliyor'} variant="outlined" />
            <Chip size="small" label={status.items.length-eligible.length+' şube dağıtıma kapalı'} variant="outlined" />
          </Box>
          <Box sx={row}>
            <TextField label="Şube ara" size="small" type="search" sx={{flex:1,minWidth:140}} value={filter}
              onChange={e=>{setFilter(e.target.value);setBranchPage(1);}}/>
            <Typography variant="body2">{filtered.length} şube</Typography>
            <Button onClick={()=>{setBranchPage(1);setRefresh(n=>n+1);}}>Durumu yenile</Button>
          </Box>
          {!filtered.length && <Typography>Şube bulunamadı.</Typography>}
          {filtered.slice((branchPage-1)*size,branchPage*size).map(b=><Card key={b.branchId} component="section" aria-label={b.name} variant="outlined" sx={{p:1.5}}>
            <Box sx={row}>
              <Typography fontWeight={650} sx={{mr:'auto'}}>{b.name} · {b.branchId.slice(0,8)}</Typography>
              <Chip size="small" label={label(b.activeRevision)} color={b.activeRevision!=null && b.activeRevision===status.publishedRevision?'success':'default'}/>
              {!b.eligible && <Chip size="small" label="Dağıtıma kapalı" color="warning" />}
            </Box>
            {!b.eligible && <Typography variant="body2" color="text.secondary">Hesap durumunu, gerekli modülleri ve şube izinlerini kontrol edin.</Typography>}
            {b.updatedAt && <Typography variant="caption" color="text.secondary">Son değişiklik · {fmtDateTime(b.updatedAt)}</Typography>}
            <Box sx={{...row,mt:1}}>
              <Button variant="outlined" disabled={disabled || !!stale || !status.ready || !status.description || !b.eligible || b.activeRevision===status.publishedRevision}
                onClick={()=>review(b,'activate')}>{titles.activate}</Button>
              {b.previousRevision!=null && <Button disabled={disabled || !!stale || !b.eligible || !b.previousDescription}
                onClick={()=>review(b,'rollback')}>{titles.rollback}</Button>}
              {b.activeRevision!=null && <Button disabled={disabled || !!stale}
                onClick={()=>review(b,'reset')}>{titles.reset}</Button>}
            </Box>
          </Card>)}
          {filtered.length>size && <Pagination count={Math.ceil(filtered.length/size)} page={branchPage} siblingCount={0}
            onChange={(_,value)=>{setBranchPage(value);top();}}/>}
        </>)}
      </Stack>
    </DialogContent>
    <DialogActions sx={{flexWrap:'wrap',gap:1}}>
      {pending ? <>
        <Button disabled={saving} onClick={()=>setPending(undefined)}>Vazgeç</Button>
        <Button variant="contained" disabled={disabled || saving || !!stale || !validReason(reason) || !nextText}
          onClick={()=>void apply()}>{saving?'İşleniyor…':'Değişikliği onayla'}</Button>
      </> : <Button onClick={close}>Dağıtımı kapat</Button>}
    </DialogActions>
  </Dialog>;
}

function Preview({heading,text}:{heading:string;text:string}) {
  return <Box sx={{bgcolor:'action.hover',borderRadius:2,p:1.5,minWidth:0}}>
    <Typography variant="subtitle2">{heading}</Typography>
    <Typography variant="body2" sx={{whiteSpace:'pre-wrap',mt:0.5}}>{text}</Typography>
  </Box>;
}
