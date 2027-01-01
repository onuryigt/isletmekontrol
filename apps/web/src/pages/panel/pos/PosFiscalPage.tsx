import { Alert, Box, Button, Card, Chip, Divider, MenuItem, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';
import { FormEvent, ReactNode, useCallback, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { RowMenu } from './CatalogD1b';
import { ConfirmDialog, ErrorAlert, errorText, Loading, PageHeader } from '../../../components/common';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../lib/format';
import { taxLabel } from '../../../lib/pos';
import { useAccountQuery } from '../../../lib/queries';
import { useSession } from '../../../lib/session';
import { BuyerForm, DocumentList, FiscalDoc, FiscalState, Office, Post } from '../../pos/FiscalTools';
import { BranchPicker, NoUnits, usePosBranch } from './common';
import { ApiError } from '../../../api/client';
import { t as translate, tx } from '../../../i18n';

type Row = {id:string;name:string};
type Device = Row & {terminalId?:string; brand:string; deviceModel:string; serial:string; registration:string; connection:string;
  host?:string; port?:number; protocol:string; mode:string; version?:string; lastSeenAt?:string; lastActionAt?:string; lastReceipt?:string; lastZ?:string; online:boolean; error?:string};
type Group = Row & {rateBp:number;fiscalDepartment?:number;history:{rateBp:number; at:string}[];pendingRateBp?:number|null;pendingFrom?:string|null};
type TaxPreview = {products:number;sampleProducts:string[];openTickets:number;openLines:number;currentRateBp:number;rateBp:number;ownRateBranches?:{name:string;products:number}[]};
type Mapping = {id:string;type:string;account:string};
type Config = {integration:string;tsmCode?:string;lastSyncAt?:string;fiscalOnSend:string;profiles:Record<string,string>;threshold:number;accounting:string;mappings:Mapping[]};
type Data = {config?:Config;devices:Device[];terminals:Row[];profiles:Row[];groups:Group[];/** Ülkenin oranları, on binde (eski sunucu göndermez). */taxRates?:number[];items:(Row & {taxRateBp:number;fiscalTaxGroupId?:string})[];
  methods:(Row & {allowCloseWithoutIntegration:boolean})[];tickets:{id:string;number:number;status:string;total:number;channel?:string;lines:(Row & {taxRateBp:number})[]}[];
  offices:Office[];states:(FiscalState & {deviceId:string})[];documents:FiscalDoc[];failures:FiscalDoc[];commands:string[]};
type Save = (path:string,body?:unknown,method?:'put'|'post'|'delete')=>Promise<boolean>;
const brands = ['Ingenico','Pavo','inPos','Beko','Hugin','PayGo','Beko Cloud','Pay.nl'];
const modes = {skip:tx('Gönderme'),auto:tx('Otomatik gönder'),ask:tx('Kasiyere sor')};
const date = (v?:string) => v ? fmtDateTime(v):'—';
const options = (list:string[]) => Object.fromEntries(list.map(x=>[x,x]));
const byName = (list:Row[]) => Object.fromEntries(list.map(x=>[x.id,x.name]));
const grid = {display:'grid',gap:2,gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,215px),1fr))'};
const submit = (fn:(s:(key:string)=>string)=>void) => (e:FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  const f = new FormData(e.currentTarget);
  fn(k=>String(f.get(k) ?? '').trim());
};
function Select({name,label,values,value}:{name:string;label:string;values:Record<string,string>;value:string}) {
  return <TextField select name={name} label={label} defaultValue={value}>
    {Object.entries(values).map(([id,text])=><MenuItem key={id} value={id}>{translate(text)}</MenuItem>)}
  </TextField>;
}
function Section({title,children}:{title:string;children:ReactNode}) {
  return <Card variant="outlined" sx={{p:2}}><Stack spacing={2}><Typography variant="h6">{title}</Typography>{children}</Stack></Card>;
}

export default function PosFiscalPage() {
  const {branch,units,setBranchId} = usePosBranch();
  if (units.query.isPending) return <Loading/>;
  if (units.query.isError) return <ErrorAlert error={units.query.error}/>;
  if (!branch) return <NoUnits/>;
  return <Stack spacing={2}>
    <PageHeader title={translate('ÖKC ve satış belgeleri')} subtitle={translate('{sube} · Deneme ortamı. Resmi belge düzenlenmez.',{sube:branch.name})}
      action={<BranchPicker branches={units.branches} value={branch.id} onChange={setBranchId}/>}/>
    <Branch key={branch.id} id={branch.id}/>
  </Stack>;
}

function Branch({id}:{id:string}) {
  const {api} = useSession();
  const path = '/pos/fiscal/'+id;
  const q = useAccountQuery<Data>('pos-fiscal',path,true,[id]);
  const [tab,setTab] = useState(0);
  const [notice,setNotice] = useState<{text:string;error:boolean}>();
  const [busy,setBusy] = useState(false);
  const post:Post = useCallback((part,body)=>api.post(path+'/'+part,body),[api,path]);
  const {refetch} = q;
  const reload = useCallback(async()=>(await refetch()).isSuccess,[refetch]);
  const save:Save = async (part,body={},method='put') => {
    setBusy(true);
    try {
      const res = await api[method]<{ok?:boolean;message?:string;error?:string;count?:number;failed?:number}>(path+'/'+part,body);
      setNotice({text:res.error ?? res.message ?? (res.failed !== undefined ? translate('{adisyon} adisyon · {hata} başarısız',{adisyon:res.count ?? 0,hata:res.failed}):translate('İşlem tamamlandı.')),
        error:!!res.error || res.ok === false || !!res.failed});
      await q.refetch();return true;
    } catch(e) {setNotice({text:errorText(e),error:true});return false;}
    finally {setBusy(false);}
  };
  if (q.isPending) return <Loading/>;
  if (q.isError) return <ErrorAlert error={q.error}/>;
  const d = q.data;
  const count = d.states.filter(s=>s.state==='UNMATCHED').length;
  return <>
    <Stack data-tour="pos-mali-durum" direction="row" alignItems="center" gap={1} flexWrap="wrap">
      <Chip label={translate('{bagli} / {toplam} cihaz bağlı',{bagli:d.devices.filter(x=>x.online).length,toplam:d.devices.length})}/>
      <Chip color={count?'warning':'default'} label={translate('{adet} eşlenmemiş fiş',{adet:count})}/>
      <Button onClick={()=>void q.refetch()}>{translate('Yenile')}</Button>
    </Stack>
    <Tabs data-tour="pos-mali-sekmeler" variant="scrollable" scrollButtons="auto" value={tab} onChange={(_,v)=>{setTab(v);setNotice(undefined);}}>
      {[translate('Cihazlar'),'TSM',translate('KDV grupları'),translate('Belgeler'),translate('Muhasebe'),translate('Eşleme')].map(label=><Tab key={label} label={label}/>)}
    </Tabs>
    {notice && <Alert severity={notice.error?'error':'success'} onClose={()=>setNotice(undefined)}>{notice.text}</Alert>}
    <Stack component="fieldset" disabled={busy} spacing={2} sx={{border:0,minWidth:0,m:0,p:0}}>
      {tab===0 && <Devices d={d} save={save}/>}
      {tab===1 && <Tsm d={d} save={save}/>}
      {tab===2 && <Taxes d={d} save={save} post={post}/>}
      {tab===3 && <Documents d={d} save={save} post={post} done={reload}/>}
      {tab===4 && <Settings d={d} save={save} accounting/>}
      {tab===5 && <Section title={translate('Entegrasyonsuz kapananlar')}>
        {!d.failures.some(f=>f.kind==='BYPASS') && <Typography>{translate('Eşleme kaydı yok.')}</Typography>}
        {d.failures.filter(f=>f.kind==='BYPASS').map(f=><Stack key={f.id} direction="row" gap={1} alignItems="center" flexWrap="wrap">
          <Typography>#{d.tickets.find(t=>t.id===f.ticketId)?.number ?? f.ticketId} · {fmtMoney(f.amount)} · {f.reason}</Typography>
          {f.status==='UNMATCHED' ? <Button onClick={()=>void save('action/'+f.ticketId,{action:'MATCH'},'post')}>{translate('ÖKC’ye eşle')}</Button>:<Chip label={translate('Eşlendi')}/>}
        </Stack>)}
      </Section>}
    </Stack>
  </>;
}

type Props = {d:Data;save:Save};
function Devices({d,save}:Props) {
  const [edit,setEdit] = useState<Device>();
  const [connection,setConnection] = useState('ETHERNET');
  const choose = (x?:Device) => { setEdit(x);setConnection(x?.connection ?? 'ETHERNET'); };
  return <>
    <Box sx={grid}>{d.devices.map(x=><Section title={x.name} key={x.id}>
      <Typography>{x.brand} · {x.deviceModel} · {x.protocol} · {x.version || translate('Sürüm bekleniyor')}</Typography>
      <Typography>{d.terminals.find(t=>t.id===x.terminalId)?.name ?? translate('Şube varsayılanı')} · {x.connection}</Typography>
      <Alert severity={x.online?'success':'warning'}>{x.error || (x.online?translate('Bağlı'):translate('Cihaz bağlı değil'))}</Alert>
      <Typography variant="body2">{translate('Son sinyal {tarih}',{tarih:date(x.lastSeenAt)})}<br/>{translate('Son işlem {tarih}',{tarih:date(x.lastActionAt)})}<br/>{translate('Son fiş {fis} · Son Z {z}',{fis:x.lastReceipt || '—',z:x.lastZ || '—'})}</Typography>
      <Stack direction="row" flexWrap="wrap">
        <Button onClick={()=>choose(x)}>{translate('Düzenle')}</Button>
        {Object.entries({PAIR:translate('Bağlantıyı sına'),LAST:translate('Son fiş'),X:translate('X raporu')}).map(([command,text])=>
          <Button key={command} onClick={()=>void save('device/'+x.id,{command},'post')}>{text}</Button>)}
      </Stack>
    </Section>)}</Box>
    <Section title={edit?translate('Cihazı düzenle'):translate('Cihaz ekle')}>
      <form key={edit?.id ?? d.devices.length} onSubmit={submit(async v=>{
        const ok = await save('device',{id:edit?.id,name:v('name'),brand:v('brand'),deviceModel:v('deviceModel'),serial:v('serial'),registration:v('registration'),
          terminalId:v('terminalId') || null,connection,host:v('host') || null,port:Number(v('port')) || null,protocol:v('protocol'),mode:v('mode'),pin:v('pin') || undefined});
        if (ok) choose();
      })}>
        <Box sx={grid}>
          <TextField required name="name" label={translate('Cihaz adı')} defaultValue={edit?.name}/>
          <Select name="brand" label={translate('Marka')} values={options(brands)} value={edit?.brand ?? brands[0]}/>
          <TextField required name="deviceModel" label={translate('Model')} placeholder={translate('IDE280, IWE280, MOVE 5000F, PAX A910SF')} defaultValue={edit?.deviceModel}/>
          <TextField required name="serial" label={translate('Seri numarası')} defaultValue={edit?.serial}/>
          <TextField required name="registration" label={translate('Sicil numarası')} defaultValue={edit?.registration}/>
          <Select name="terminalId" label={translate('Terminal')} values={{'':translate('Şube varsayılanı'),...byName(d.terminals)}} value={edit?.terminalId ?? ''}/>
          <TextField select label={translate('Bağlantı|bağlanma')} value={connection} onChange={e=>setConnection(e.target.value)}>
            <MenuItem value="ETHERNET">{translate('Ethernet')}</MenuItem><MenuItem value="USB">{translate('USB · kasa köprüsü')}</MenuItem><MenuItem value="CLOUD">{translate('Üretici bulutu')}</MenuItem>
          </TextField>
          {connection==='ETHERNET' && <><TextField required name="host" label={translate('IP adresi')} defaultValue={edit?.host}/><TextField type="number" required name="port" label={translate('Port')} defaultValue={edit?.port}/></>}
          <Select name="protocol" label={translate('Protokol')} values={options(['GMP-3','TSM'])} value={edit?.protocol ?? 'GMP-3'}/>
          <TextField type="password" autoComplete="new-password" name="pin" label={translate('Yönetici PIN')} helperText={translate('4–16 rakam. Boşsa değişmez.')}/>
          <Select name="mode" label={translate('Deneme durumu')} values={{OK:translate('Hazır'),PAPER:translate('Kâğıt bitti'),OFFLINE:translate('Yanıt yok'),BUSY:translate('İşlemde')}} value={edit?.mode ?? 'OK'}/>
          <Button variant="contained" type="submit">{translate('Cihazı kaydet')}</Button>
          {edit && <Button onClick={()=>choose()}>{translate('Vazgeç')}</Button>}
        </Box>
      </form>
    </Section>
    <Settings d={d} save={save}/>
  </>;
}
function Settings({d,save,accounting=false}:Props & {accounting?:boolean}) {
  const cfg = d.config;
  const failures = d.failures.filter(f=>f.kind==='TRANSFER');
  return <Section title={accounting?translate('Muhasebe aktarımı'):translate('Şube ve profiller')}>
    <form key={JSON.stringify(cfg)} onSubmit={submit(v=>void save('config',{
      integration:v('integration') || cfg?.integration || 'NONE', fiscalOnSend:v('send') || cfg?.fiscalOnSend || 'skip',
      profiles:d.profiles.map(p=>({id:p.id,mode:accounting?cfg?.profiles[p.id]:v(p.id)})).filter(p=>p.mode),
      threshold:Number(v('threshold') || (cfg?.threshold ?? 3)), accounting:v('accounting') || cfg?.accounting || 'NONE',
      mappings:accounting ? d.methods.map(m=>({id:m.id,type:v('type'+m.id),account:v('account'+m.id)})).filter(m=>m.type || m.account):cfg?.mappings ?? [],
    }))}>
      <Stack spacing={2}>
        {accounting ? <>
          <Alert severity="info" action={<Button component={RouterLink} to="/panel/satis-ekrani/muhasebe-aktarimi" color="inherit">{translate('Aç')}</Button>}>
            {translate('Kasa/banka hesap eşlemesi, anahtar, bağlantı testi, saatlik aktarım ve aktarım günlüğü artık "Muhasebe aktarımı" sayfasında.')}
          </Alert>
          <Typography>{translate('Kapanan adisyonlar anında aktarılır. Son 48 saat her saat yeniden taranır. Aktarımda belge kesilmez.')}</Typography>
          <Select name="accounting" label={translate('Deneme sürücüsü')} values={{NONE:translate('Kapalı|anahtar'),WEGS:'WEGS',PARASUT:translate('Paraşüt'),WEFACT:'WeFact'}} value={cfg?.accounting ?? 'NONE'}/>
          {d.methods.map(m=>{
            const map = cfg?.mappings.find(x=>x.id===m.id);
            return <Box sx={grid} key={m.id}><Typography>{m.name}</Typography>
              <TextField label={translate('Entegratör ödeme tipi')} name={'type'+m.id} defaultValue={map?.type}/>
              <TextField label={translate('Kasa veya banka')} name={'account'+m.id} defaultValue={map?.account}/></Box>;
          })}
        </> : <Box sx={grid}>
          <Select name="integration" label={translate('POS entegrasyon tipi')} values={{NONE:translate('Yok'),AUTO:translate('Terminal eşlemesi'),...options(brands)}} value={cfg?.integration ?? 'NONE'}/>
          <Select name="send" label={translate('Kayda geçerken')} values={modes} value={cfg?.fiscalOnSend ?? 'skip'}/>
          <TextField label={translate('Eşlenmemiş fiş uyarı eşiği')} type="number" name="threshold" defaultValue={cfg?.threshold ?? 3}/>
          {d.profiles.map(p=><Select key={p.id} label={p.name} name={p.id} values={{'':translate('Şubeden al'),...modes}} value={cfg?.profiles[p.id] ?? ''}/>)}
        </Box>}
        <Button type="submit" variant="contained">{translate('Ayarları kaydet')}</Button>
      </Stack>
    </form>
    {accounting && <>
      <Button disabled={!cfg || cfg.accounting==='NONE'} onClick={()=>void save('batch',{},'post')}>{translate('Son 48 saati aktar')}</Button>
      <Typography fontWeight={700}>{translate('Aktarılamayanlar · {adet}',{adet:failures.length})}</Typography>
      {failures.map(f=><Alert key={f.id} severity="warning" action={<Button onClick={()=>void save('transfer/'+f.ticketId,{},'post')}>{translate('Yeniden dene')}</Button>}>
        #{d.tickets.find(t=>t.id===f.ticketId)?.number ?? f.ticketId} · {f.error} · {translate('{adet} deneme',{adet:f.attempts})}</Alert>)}
    </>}
  </Section>;
}

function Tsm({d,save}:Props) {
  const devices = d.devices.filter(x=>x.protocol==='TSM');
  const rows = d.states.filter(s=>devices.some(x=>x.id===s.deviceId));
  return <Section title={translate('TSM ayarları')}>
    <form onSubmit={submit(v=>void save('tsm',{code:v('code')}))}>
      <Box sx={grid}><TextField name="code" label={translate('TSM işyeri kodu')} defaultValue={d.config?.tsmCode}/><Button variant="contained" type="submit">{translate('TSM ayarını kaydet')}</Button></Box>
    </form>
    <Typography>{translate('Son eşitleme {tarih} · {gonderilen} gönderildi · {bekleyen} bekliyor',{tarih:date(d.config?.lastSyncAt),gonderilen:rows.filter(r=>r.state==='SENT').length,bekleyen:rows.filter(r=>['BUSY','RETRY'].includes(r.state)).length})}</Typography>
    {!devices.length && <Alert severity="info">{translate('Cihazlar bölümünde TSM protokolünü seçin.')}</Alert>}
    {devices.map(x=><Alert key={x.id} severity={x.online?'success':'warning'} action={<Button onClick={()=>void save('device/'+x.id,{command:'PAIR'},'post')}>{translate('Sına')}</Button>}>
      {x.name} · {x.online?translate('Bağlı'):x.error || translate('İşyeri kodunu ve bağlantıyı kontrol edin.')}</Alert>)}
    {rows.map(s=><Stack key={s.ticketId} direction="row" flexWrap="wrap"><Typography>{s.owner} · {s.number}</Typography>
      <Button onClick={()=>void save('action/'+s.ticketId,{action:'CHECK'},'post')}>{translate('Fiş sorgula')}</Button>
      {s.state==='RETRY' && <Button onClick={()=>void save('action/'+s.ticketId,{action:'SEND'},'post')}>{translate('TSM’ye yeniden gönder')}</Button>}
      {s.state==='SENT' && <Button onClick={()=>void save('action/'+s.ticketId,{action:'CANCEL'},'post')}>{translate('TSM’den geri çek')}</Button>}</Stack>)}
  </Section>;
}

export function Taxes({d,save,post}:Props & {post?:Post}) {
  const [remove,setRemove] = useState<Group>();
  // u-muhasebe A6: oran değişikliğinde etki önizlemesi ve geçerlilik tarihi.
  const [rateText,setRateText] = useState('');
  const [preview,setPreview] = useState<TaxPreview>();
  const [previewError,setPreviewError] = useState('');
  const showPreview = async (g:Group,rateBp:number) => {
    setPreview(undefined);setPreviewError('');
    if (!post || !Number.isFinite(rateBp) || rateBp === g.rateBp) return;
    try { setPreview(await post<TaxPreview>('group/'+g.id+'/preview',{rateBp})); } catch(e) { setPreviewError(errorText(e)); }
  };
  const [busy,setBusy] = useState(false);
  const [order,sort] = useState('dept');
  const groups = [...d.groups].sort((a,b) => order === 'name' ? a.name.localeCompare(b.name, 'tr')
    : order === 'rate' ? a.rateBp - b.rateBp : (a.fiscalDepartment ?? Infinity) - (b.fiscalDepartment ?? Infinity));
  const [edit,setEdit] = useState<Group>();
  // Kopya yeni grup olarak açılır; departman sırası tek olduğu için boş gelir.
  const [copied,setCopied] = useState<Group>();
  const [search,setSearch] = useState('');
  return <>
    <Section title={translate('KDV ve ÖKC departmanları')}>
      <Stack direction="row" flexWrap="wrap" alignItems="center">
        <Typography>{translate('Hazır gruplar')}</Typography>
        {(d.taxRates?.map(r=>r/100) ?? [10,20,1,0]).map(rate=><Button key={rate} disabled={d.groups.some(g=>g.rateBp===rate*100)}
          onClick={()=>void save('group',{name:'KDV '+taxLabel(rate*100),rateBp:rate*100})}>{translate('%{oran} ekle',{oran:taxLabel(rate*100).slice(1)})}</Button>)}
      </Stack>
      <form key={edit?.id ?? (copied ? 'kopya-'+copied.id : d.groups.length)} onSubmit={submit(async v=>{
        if(await save('group',{id:edit?.id,name:v('name'),rateBp:Math.round(Number(v('rate').replace(',','.'))*100),fiscalDepartment:Number(v('dept')) || null,
          ...(edit && v('from') ? {effectiveFrom:v('from')} : {})})) {setEdit(undefined);setCopied(undefined);setPreview(undefined);}
      })}><Box sx={grid}>
        <TextField required name="name" label={translate('Grup adı')} defaultValue={edit?.name ?? (copied && translate('{ad} (kopya)',{ad:copied.name}))}/>
        <TextField required name="rate" label={translate('KDV (%)')} placeholder={d.taxRates ? translate('{oranlar} veya özel',{oranlar:d.taxRates.map(r=>taxLabel(r).slice(1)).join(', ')}) : translate('0, 1, 10, 20 veya özel')} defaultValue={edit ? edit.rateBp/100 : copied && copied.rateBp/100}
          onChange={e=>setRateText(e.target.value)}
          onBlur={()=>{ if (edit && rateText) void showPreview(edit,Math.round(Number(rateText.replace(',','.'))*100)); }}/>
        <TextField name="dept" type="number" label={translate('ÖKC departman sırası')} defaultValue={edit?.fiscalDepartment}/>
        {edit && <TextField name="from" type="date" label={translate('Oran geçerlilik tarihi')} helperText={translate('Boş: hemen. İleri tarih: oran o gün değişir.')}
          slotProps={{inputLabel:{shrink:true}}}/>}
        <Button variant="contained" type="submit">{edit?translate('Güncelle'):translate('Grup ekle')}</Button>
        {(edit || copied) && <Button onClick={()=>{setEdit(undefined);setCopied(undefined);setPreview(undefined);}}>{translate('Vazgeç')}</Button>}
      </Box></form>
      {previewError && <Alert severity="error">{previewError}</Alert>}
      {edit && preview && <Alert severity={preview.openTickets || preview.ownRateBranches?.length ? 'warning' : 'info'} aria-label={translate('Oran değişikliği önizlemesi')}>
        %{preview.currentRateBp/100} → %{preview.rateBp/100}: {translate('{adet} ürünün oranı değişir',{adet:preview.products})}
        {preview.sampleProducts.length > 0 && ' ('+preview.sampleProducts.join(', ')+(preview.products > preview.sampleProducts.length ? '…' : '')+')'}.
        {' '}{preview.openTickets
          ? translate('{openTickets} açık adisyonda bu ürünlerden {openLines} kalem var; yazılmış kalemler eski oranla kalır, yeni kalemler yeni oranla yazılır.', { openTickets: preview.openTickets, openLines: preview.openLines })
          : translate('Açık adisyonda bu ürünlerden kalem yok.')}
        {!!preview.ownRateBranches?.length && ' '+translate('{sayi} şubede bu ürünlerin kendi KDV oranı var ve değişmeyecek: {subeler}.',{sayi:preview.ownRateBranches.length,
          subeler:preview.ownRateBranches.slice(0,8).map(b=>b.name).join(', ')+(preview.ownRateBranches.length > 8 ? '…' : '')})}
      </Alert>}
      <TextField select label={translate('Grup sırası')} value={order} onChange={e=>sort(e.target.value)}>
        <MenuItem value="name">{translate('Ad')}</MenuItem><MenuItem value="rate">{translate('KDV oranı')}</MenuItem><MenuItem value="dept">{translate('POS sırası')}</MenuItem>
      </TextField>
      <ConfirmDialog open={!!remove} title={translate('KDV grubu silinsin mi?')} text={translate('{ad} kalıcı olarak silinecek.',{ad:remove?.name ?? ''})}
        confirmLabel={translate('Sil')} danger busy={busy} onClose={()=>setRemove(undefined)}
        onConfirm={async ()=>{
          if (!remove || busy) return;
          setBusy(true);
          try {
            if (await save('group/'+remove.id,{},'delete')) {
              if (edit?.id === remove.id) setEdit(undefined);
              setRemove(undefined);
            }
          } finally { setBusy(false); }
        }} />
      {groups.map(g=><Stack key={g.id} spacing={1}>
        <Stack direction="row" alignItems="center" flexWrap="wrap" gap={1}>
          <Typography fontWeight={700}>{g.name} · %{g.rateBp/100}</Typography>
          <Chip color={g.fiscalDepartment?'default':'error'} label={g.fiscalDepartment?translate('Sıra {sira}',{sira:g.fiscalDepartment}):translate('Departman eksik')}/>
          <RowMenu label={translate('{grup} işlemleri',{grup:g.name})} actions={[
            { label: translate('Düzenle'), onClick: () => { setCopied(undefined); setEdit(g); } },
            { label: translate('Kopyala'), onClick: () => { setEdit(undefined); setPreview(undefined); setCopied(g); } },
            { label: translate('Sil'), disabled: d.items.some(x=>x.fiscalTaxGroupId===g.id), danger: true, onClick: () => setRemove(g) },
          ]} />
        </Stack>
        <Typography variant="caption">{g.history.map(h=>date(h.at)+' · %'+h.rateBp/100).join(' → ')}</Typography>
        {g.pendingFrom && g.pendingRateBp != null && <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap">
          <Chip color="info" label={translate('{tarih} tarihinden itibaren %{oran}', { tarih: fmtDate(g.pendingFrom.slice(0,10)), oran: g.pendingRateBp/100 })}/>
          <Button size="small" onClick={()=>void save('group/'+g.id+'/pending',{},'delete')}>{translate('Bekleyen değişikliği geri al')}</Button>
        </Stack>}
      </Stack>)}
    </Section>
    <Section title={translate('Ürün eşleme')}>
      <TextField label={translate('Ürün ara')} value={search} onChange={e=>setSearch(e.target.value)}/>
      {d.items.filter(x=>x.name.toLocaleLowerCase('tr').includes(search.toLocaleLowerCase('tr'))).map(x=>
        <TextField key={x.id} select label={x.name+' · %'+x.taxRateBp/100} value={x.fiscalTaxGroupId ?? ''} error={!x.fiscalTaxGroupId}
          onChange={e=>void save('item/'+x.id,{groupId:e.target.value || null})}>
          <MenuItem value="">{translate('Grup seçin')}</MenuItem>{d.groups.map(g=><MenuItem key={g.id} value={g.id}>{g.name} · %{g.rateBp/100}</MenuItem>)}
        </TextField>)}
    </Section>
  </>;
}

function Documents({d,save,post,done}:Props & {post:Post;done:()=>Promise<boolean>}) {
  const [id,setId] = useState('');
  const [issued,setIssued] = useState<FiscalDoc[]>([]);
  const row = d.tickets.find(r=>r.id===id);
  // Yazma yanıtındaki belge tutulur; form `post` değişince alıcıyı yeniden okuduğu için kimliği sabittir.
  // Yazma yanıtı kaybolan ya da belgesi başka alıcıya kesilmiş satış: liste belgeyi gösterene kadar form kapalıdır.
  const [locked,setLocked] = useState<Record<string,'LOST'|'BUYER'>>({});
  const [checking,setChecking] = useState(false);
  const send:Post = useCallback(async <T,>(part:string,body:unknown) => {
    let res:T;
    try { res = await post<T>(part,body); }
    catch(e) {
      const lost = !(e instanceof ApiError) || e.status===0 || e.status===408 || e.status>=500;
      const buyer = e instanceof ApiError && e.code==='POS_DOCUMENT_BUYER';
      if (part.startsWith('document/') && (lost || buyer)) {
        setLocked(list=>({...list,[part.slice(9)]:buyer?'BUYER':'LOST'}));
        void done();
      }
      throw e;
    }
    const doc = part.startsWith('document/') ? res as unknown as FiscalDoc : undefined;
    if (doc?.id && doc.status==='OK') setIssued(list=>[doc,...list.filter(x=>x.id!==doc.id)]);
    return res;
  },[post,done]);
  const check = async () => {
    setChecking(true);
    // Belge listede çıkarsa form zaten kapalı kalır; çıkmazsa yeniden denenebilir (sunucu ikinci belgeyi kesmez).
    if (await done()) setLocked(({[id]:_done,...rest})=>rest);
    setChecking(false);
  };
  // Yeni belge listeye geç yansıyabilir. İptal edilmiş belgeyi geri getirme.
  const late = issued.filter(x=>{const listed=d.documents.find(r=>r.id===x.id);return !listed || listed.status==='FAILED';});
  const documents = [...late,...d.documents.filter(r=>!late.some(x=>x.id===r.id))];
  // Aynı satışa ikinci alıcı yazılamaz; sunucu ilk belgeyi geri verir.
  const document = row && documents.find(r=>r.ticketId===row.id && r.status==='OK' &&
    (row.status==='OPEN' ? r.kind==='ADDITION' : r.kind==='INVOICE' || r.kind==='ARCHIVE'));
  return <>
    <Section title={translate('Satıştan belge düzenle')}>
      <TextField select label={translate('Adisyon')} value={id} onChange={e=>setId(e.target.value)}>
        <MenuItem value="">{translate('Seçin')}</MenuItem>{d.tickets.map(t=><MenuItem key={t.id} value={t.id}>#{t.number} · {fmtMoney(t.total)} · {t.status==='OPEN'?translate('Açık|durum'):translate('Ödendi')}</MenuItem>)}
      </TextField>
      {row && <>
        {row.channel && row.status==='OPEN' && <form key={id} onSubmit={submit(v=>void save('action/'+id,{action:'OPTIONS',lines:row.lines.filter(l=>v(l.id)).map(l=>({id:l.id,groupId:v(l.id)}))},'post'))}>
          <Stack spacing={2}>{row.lines.map(l=><Select key={l.id} label={l.name} name={l.id} value="" values={{'':translate('Ürün kartı · %')+l.taxRateBp/100,...byName(d.groups)}}/>)}
            <Button type="submit">{translate('Paket KDV seçimini kaydet')}</Button></Stack></form>}
        {document ? <Alert severity="info">{translate('Bu satışın belgesi düzenlendi. Başka alıcı için yeni belge düzenlenemez.')}</Alert>
          : locked[id] ? <Alert severity="warning" action={<Button color="inherit" disabled={checking} onClick={()=>void check()}>{translate('Yeniden kontrol et')}</Button>}>
              {locked[id]==='BUYER' ? translate('Bu satışın belgesi başka bir alıcıya düzenlenmiş. Belgeleri kontrol edin.') : translate('Yanıt gelmedi; belge düzenlenmiş olabilir. Yeniden denemeden önce belgeleri kontrol edin.')}</Alert>
          : <BuyerForm key={id} id={id} open={row.status==='OPEN'} offices={d.offices} post={send}
            done={()=>void done()}/>}
        {row.status==='PAID' && <Button onClick={()=>void save('transfer/'+id,{},'post')}>{translate('Muhasebeye aktar')}</Button>}
      </>}
      <Divider/>
      <DocumentList rows={documents.filter(r=>!id || r.ticketId===id)}/>
    </Section>
    <Section title={translate('Vergi daireleri')}>
      <form onSubmit={submit(v=>void save('office',{code:v('code') || undefined,city:v('city'),name:v('name'),version:Number(v('version'))},'post'))}>
        <Box sx={grid}><TextField required label={translate('Şehir')} name="city"/><TextField required label={translate('Vergi dairesi')} name="name"/>
          <TextField label={translate('Vergi dairesi kodu')} name="code" slotProps={{htmlInput:{pattern:"[0-9]{1,12}"}}}/>
          <TextField required type="number" label={translate('Sürüm')} name="version"/><Button type="submit">{translate('Daire ekle')}</Button></Box>
      </form>
    </Section>
  </>;
}
