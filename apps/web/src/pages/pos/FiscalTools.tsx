import { Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { createContext, ReactNode, useContext, useEffect, useState } from 'react';
import { errorText } from '../../components/common';
import { fmtMoney } from '../../lib/format';
import { validateTaxId } from '../../lib/taxId';
import type { PosApi } from './posApi';
import type { LiveHub } from './floorHooks';
import { PosShellContext, usePosShell } from './PosShell';
import { useLanguage } from './terminalLanguage';

export type Office = {id:string; name:string; city:string; version:number};
export type FiscalDoc = {id:string; ticketId:string; number?:string; kind:string; amount:number; status:string; ettn?:string; error?:string; attempts:number; reason?:string};
export type FiscalState = {ticketId:string; state:string; owner?:string; number?:string; single?:boolean; copy?:boolean; decision?:string};
type Detail = {lines?:{id:string;name:string;taxRateBp:number}[];groups?:{id:string;name:string;rateBp:number}[];state?:FiscalState; documents:FiscalDoc[]; offices:Office[]};
type Heartbeat = {bridgeMs?:number|null; bridgeOnline?:boolean|null; enabled:boolean; online:boolean; manage:boolean; mode:string; brand:string; protocol:string; error?:string; single:boolean; states:FiscalState[]};
type Lookup = {taxId:string; taxpayer:boolean; party?:{name:string; city?:string; taxOffice?:string}};
export type Post = <T>(path:string,body:unknown)=>Promise<T>;
const Context = createContext<{api:PosApi['fiscal']; beat:Heartbeat|null; refresh:()=>void}|null>(null);

export function FiscalBoundary({api,live,children}:{api:PosApi;live?:LiveHub;children:ReactNode}) {
  const shell = usePosShell();
  const [beat,setBeat] = useState<Heartbeat|null>(null);
  const [bridgeDown, setBridgeDown] = useState(false);
  const [tick,refresh] = useState(0);
  useEffect(() => {
    if (!api.fiscal) return;
    let active = true;
    let sequence = 0;
    let expiry: ReturnType<typeof setTimeout>;
    let bridgeExpiry: ReturnType<typeof setTimeout>;
    const read = () => {
      const seq = ++sequence;
      void api.fiscal.post<Heartbeat>('heartbeat',{}).then(b => {
        if (!active || seq !== sequence || !Array.isArray(b?.states)) return;
        setBeat(b);
        clearTimeout(bridgeExpiry);
        setBridgeDown(b.bridgeMs === 0);
        if (b.bridgeMs || (b.bridgeMs === undefined && b.bridgeOnline)) {
          bridgeExpiry = setTimeout(() => setBridgeDown(true), b.bridgeMs ?? 6000);
        }
        clearTimeout(expiry);
        expiry = setTimeout(() => setBeat({...b,online:false}),6000);
      }).catch(() => undefined);
    };
    read();
    const timer = setInterval(read,3000);
    const off = live?.subscribe(e => { if (['pos_device_command','settings','reconnected'].includes(e.type)) read(); });
    return () => {active=false;clearInterval(timer);clearTimeout(expiry);clearTimeout(bridgeExpiry);off?.();};
  },[api,live,tick]);
  const connected = beat?.bridgeMs == null ? beat?.bridgeOnline : beat.bridgeMs > 0;
  const bridge = connected == null ? shell?.status?.bridge ?? 'none' : connected && !bridgeDown ? 'ok' as const : 'down' as const;
  const device = beat?.enabled ? (beat.online ? 'ok' as const : 'down' as const) : shell?.status?.device ?? 'none';
  const value = shell?.status ? { ...shell, status: { ...shell.status, bridge, device } } : shell;
  return <Context.Provider value={{api:api.fiscal,beat,refresh:()=>refresh(n=>n+1)}}>
    <PosShellContext.Provider value={value}>{children}</PosShellContext.Provider>
  </Context.Provider>;
}

export function useFiscalEnabled() { return !!useContext(Context)?.beat?.enabled; }

export function FiscalBadge({id}:{id:string}) {
  const ctx = useContext(Context);
  const {t} = useLanguage();
  const row = ctx?.beat?.states.find(s => s.ticketId === id);
  if (!row) return null;
  const labels:Record<string,string> = { RETRY:t('ÖKC gönderimi bekliyor','Pending dispatch'), BUSY:t('Cihaz işlem yapıyor','Device busy'),SKIPPED:t('ÖKC’ye gönderilmedi','Not sent'),
    SENT:t('ÖKC kilidi','Fiscal lock'),PARTIAL:t('Kısmi fiş','Partial receipt'),ISSUED:t('Mali fiş','Fiscal receipt'),
    UNMATCHED:t('Eşlenmemiş','Unmatched'),INVOICED:t('Faturalı','Invoiced') };
  return <Typography component="span" variant="caption" fontWeight={700} color="warning.main" sx={{overflowWrap:'anywhere'}}>
    {[labels[row.state],row.owner,row.number].filter(Boolean).join(' · ')}
  </Typography>;
}

export function DocumentList({rows}:{rows:FiscalDoc[]}) {
  const {t} = useLanguage();
  const names:Record<string,string> = {ARCHIVE:'e-Arşiv',INVOICE:'e-Fatura',ADDITION:'e-Adisyon',TRANSFER:t('Aktarım','Transfer'),
    REFUND:t('İade','Refund'),RECEIPT:t('Mali fiş','Receipt'),BYPASS:t('Kesinti','Outage')};
  return <Stack spacing={1}>{rows.map(r => <Box key={r.id} sx={{overflowWrap:'anywhere'}}>
    <Typography variant="body2" fontWeight={600}>{names[r.kind] ?? r.kind} · {r.number} {fmtMoney(r.amount)} {r.status === 'VOID' && t('İptal','Void')}</Typography>
    {r.ettn && <Typography variant="caption">ETTN {r.ettn}</Typography>}
    {r.error && <Alert severity="error">{r.error}</Alert>}
  </Box>)}</Stack>;
}

export function BuyerForm({id,open,offices,post,done}:{id:string;open:boolean;offices:Office[];post:Post;done:()=>void}) {
  const {t} = useLanguage();
  const [input,setInput] = useState('');
  const [name,setName] = useState('');
  const [who,setWho] = useState<Lookup>();
  const [city,setCity] = useState('');
  const [office,setOffice] = useState('');
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const valid = validateTaxId(input);
  const taxId = valid.ok ? valid.value:'';
  useEffect(() => {
    let active = true;
    setWho(undefined);setCity('');setOffice('');setName('');setError('');
    if (taxId) void post<Lookup>('buyer',{taxId}).then(r => {
      if (!active) return;
      setWho(r); setName(r.party?.name ?? '');
      const o = offices.find(o => o.city === r.party?.city && o.name === r.party?.taxOffice);
      setCity(o?.city ?? '');setOffice(o?.id ?? '');
    },e => { if (active) setError(errorText(e)); });
    return () => {active=false;};
  },[taxId,post,offices]);
  const issue = async (kind:string) => {
    setBusy(true);setError('');
    try {
      const doc = await post<FiscalDoc>('document/'+id,{taxId,kind,name,officeId:office || undefined});
      setError(doc.error ?? ''); done();
    } catch (e) {setError(errorText(e));} finally {setBusy(false);}
  };
  const disabled = busy || !taxId || who?.taxId !== taxId || !name.trim();
  return <Stack spacing={1.5}>
    <Typography fontWeight={700}>{t('Fatura müşterisi','Invoice recipient')}</Typography>
    <TextField label="VKN / TCKN" value={input} onChange={e=>setInput(e.target.value)} error={!!input && !valid.ok}
      helperText={input && !valid.ok ? valid.message : valid.ok ? valid.kind === 'VKN' ? t('Kurumsal','Company'):t('Bireysel','Individual'):null}/>
    {who && <Typography variant="body2">{who.taxpayer ? t('Deneme · e-Fatura mükellefi','Test · Registered'):t('Deneme · e-Arşiv','Test · Archive')} {who.party?.taxOffice}</Typography>}
    <TextField label={t('Ad veya unvan','Name')} value={name} disabled={!!who?.party} onChange={e=>setName(e.target.value)}/>
    <TextField select label={t('Şehir','City')} value={city} onChange={e=>{setCity(e.target.value);setOffice('');}}>
      <MenuItem value="">—</MenuItem>{[...new Set(offices.map(o=>o.city))].map(x=><MenuItem key={x} value={x}>{x}</MenuItem>)}
    </TextField>
    <TextField select label={t('Vergi dairesi','Tax office')} value={office} onChange={e=>setOffice(e.target.value)}>
      <MenuItem value="">—</MenuItem>{offices.filter(o=>o.city===city).map(o=><MenuItem key={o.id} value={o.id}>{o.name} · v{o.version}</MenuItem>)}
    </TextField>
    {error && <Alert severity="error">{error}</Alert>}
    {open ? <Button variant="contained" disabled={disabled} onClick={()=>void issue('ADDITION')}>e-Adisyon</Button> :
      <Stack direction="row" spacing={1}><Button variant="contained" disabled={disabled} onClick={()=>void issue('ARCHIVE')}>e-Arşiv</Button>
        <Button variant="outlined" disabled={disabled || !who?.party || !who.taxpayer} onClick={()=>void issue('INVOICE')}>e-Fatura</Button></Stack>}
  </Stack>;
}

export function FiscalTools({id,open}:{id:string;open:boolean}) {
  const ctx = useContext(Context);
  const {t} = useLanguage();
  const [show,setShow] = useState(false);
  const [data,setData] = useState<Detail>();
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const [rates,setRates] = useState<Record<string,string>>({});
  const [reason,setReason] = useState('');
  const [busy,setBusy] = useState(false);
  const [retry,setRetry] = useState<Record<string,unknown>>();
  const [tick,setTick] = useState(0);
  const api = ctx?.api;
  useEffect(()=>{
    if (!api || !show) return;
    let active = true;
    void api.get<Detail>(id).then(r=>{if(active)setData(r);},e=>{if(active)setError(errorText(e));});
    return ()=>{active=false;};
  },[id,api,show,tick]);
  if (!ctx || !api) return null;
  const beat = ctx.beat;
  const state = data?.state;
  const tsm = beat?.protocol === 'TSM';
  const reload = () => {setTick(n=>n+1);ctx.refresh();};
  const act = async (body:Record<string,unknown>) => {
    setBusy(true);setError('');setNotice('');setRetry(undefined);
    try {
      const res = await api.post<FiscalState>('action/'+id,body);
      setNotice([t('İşlem tamamlandı','Done'),res.number].filter(Boolean).join(' · ')); reload();
    } catch(e) {setError(errorText(e));setRetry(body);} finally {setBusy(false);}
  };
  const button = (action:string,label:string,extra:Record<string,unknown>={}) =>
    <Button variant="outlined" disabled={busy} onClick={()=>void act({action,...extra})}>{label}</Button>;
  return <Box sx={{px:1,display:'flex',alignItems:'center',flexWrap:'wrap',gap:1}}>
    <Button onClick={()=>setShow(true)}>{t('ÖKC ve belge','Fiscal documents')}</Button>
    <FiscalBadge id={id}/>
    {open && beat?.mode==='ask' && !show && <Button onClick={()=>setShow(true)}>{t('Gönderim seç','Choose dispatch')}</Button>}
    <Dialog open={show} onClose={()=>setShow(false)} fullWidth maxWidth="xs" sx={{zIndex:theme=>theme.zIndex.modal+3}}>
      <DialogTitle>{t('ÖKC ve satış belgesi','Fiscal documents')}</DialogTitle>
      <DialogContent><Stack spacing={1.5}>
        {beat?.enabled && !beat.online
          ? <Alert severity="warning">{beat.error ?? t('Cihaz bağlı değil.','Device disconnected.')}</Alert>
          : <Alert severity="info">{t('Deneme · Resmi belge düzenlenmez.','Test · No official document.')}</Alert>}
        {error && <Alert severity="error" action={retry && <Button onClick={()=>void act(retry)}>{t('Yeniden dene','Retry')}</Button>}>{error}</Alert>}
        {notice && <Alert severity="success">{notice}</Alert>}
        {data && <>
          <FiscalBadge id={id}/>
          {beat?.enabled && <>
            {open && beat.manage && !!data.lines?.length && <Stack spacing={1.5}>
              <Typography variant="subtitle2">{t('Paket KDV önerileri','Delivery VAT')}</Typography>
              {data.lines.map(l=><TextField key={l.id} select label={l.name} value={rates[l.id] ?? ''} onChange={e=>setRates({...rates,[l.id]:e.target.value})}>
                <MenuItem value="">{t('Ürün kartı','Product')} · %{l.taxRateBp/100}</MenuItem>
                {data.groups?.map(g=><MenuItem key={g.id} value={g.id}>{g.name} · %{g.rateBp/100}</MenuItem>)}
              </TextField>)}
              {button('OPTIONS',t('KDV seçimini kaydet','Save VAT'),{lines:Object.entries(rates).flatMap(([id,groupId])=>groupId?[{id,groupId}]:[])})}
            </Stack>}
            {open && beat.mode==='ask' && <Stack spacing={1}>
              <Typography>{t('Kaydederken ÖKC’ye gönderilsin mi?','Send on save?')}</Typography>
              {button('OPTIONS',t('Evet','Yes'),{decision:'send'})}{button('OPTIONS',t('Hayır','No'),{decision:'skip'})}
            </Stack>}
            {open && <Stack>
              <FormControlLabel label={t('Tek mali fiş','Single receipt')} control={<Checkbox checked={state?.single ?? beat.single} onChange={(_,single)=>void act({action:'OPTIONS',single})}/>}/>
              <FormControlLabel label={t('Müşteri nüshası yazdır','Print customer copy')} control={<Checkbox checked={!!state?.copy} onChange={(_,copy)=>void act({action:'OPTIONS',copy})}/>}/>
            </Stack>}
            {open && (!state || ['SKIPPED','READY'].includes(state.state)) && button('SEND',tsm?t('TSM’ye gönder','Send to TSM'):t('ÖKC’ye gönder','Send to device'))}
            {open && state?.state === 'RETRY' && button('SEND',t('TSM’ye yeniden gönder','Retry TSM'))}
            {state?.state === 'SENT' && beat.manage && button('CANCEL',tsm?t('TSM’den geri çek','Withdraw from TSM'):t('İptal et ve düzenle','Cancel and edit'))}
            {button('CHECK',beat.brand === 'Beko' ? t('Beko fiş kontrolü','Check Beko receipt'):t('Fiş durumunu sorgula','Check receipt'))}
            {beat.manage && state && ['ISSUED','PARTIAL'].includes(state.state) && button('VOID',t('Mali fişi iptal et','Void receipt'))}
            {beat.manage && open && !beat.online && <>
              <TextField label={t('Kesinti nedeni','Reason for outage')} value={reason} onChange={e=>setReason(e.target.value)}/>
              {button('EXCEPTION',t('Gerekçeyi kaydet ve ödemeye dön','Save reason and return'),{reason})}
            </>}
          </>}
          <DocumentList rows={data.documents}/>
          {data.documents.length>0 && button('PRINT',t('Fişi yazdır','Print receipt'))}
          <BuyerForm id={id} open={open} post={api.post} offices={data.offices} done={reload}/>
        </>}
      </Stack></DialogContent>
      <DialogActions><Button onClick={()=>setShow(false)}>{t('Kapat','Close')}</Button></DialogActions>
    </Dialog>
  </Box>;
}
