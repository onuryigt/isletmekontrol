import { Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { NoteKeyboard } from './NoteKeyboard';
import { createContext, ReactNode, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { errorText } from '../../components/common';
import { fmtRecordedMoney } from '../../lib/format';
import { validateTaxId } from '../../lib/taxId';
import type { PosApi } from './posApi';
import { errorCode } from '../../lib/posTicketOps';
import { answerLost } from '../../lib/safePost';
import type { LiveHub } from './floorHooks';
import { PosShellContext, usePosShell } from './PosShell';
import { useLanguage, useSharedText } from './terminalLanguage';

export type Office = {id:string; code?:string|null; name:string; city:string; version:number};
export type FiscalDoc = {currency?:string|null; id:string; ticketId:string; number?:string; kind:string; amount:number; status:string; ettn?:string; error?:string; attempts:number; reason?:string};
export type FiscalState = {ticketId:string; state:string; owner?:string; number?:string; single?:boolean; copy?:boolean; decision?:string};
type Recipient = Partial<Omit<BuyerFields, 'officeId'>> & { taxId: string; taxOffice?: string; label?: string | null };
type Detail = {buyer?:Recipient|null; buyers?:Recipient[];lines?:{id:string;name:string;taxRateBp:number}[];groups?:{id:string;name:string;rateBp:number}[];state?:FiscalState; documents:FiscalDoc[]; offices:Office[]};
type Heartbeat = {bridgeMs?:number|null; bridgeRemainingMs?:number|null; bridgeOnline?:boolean|null; enabled:boolean; online:boolean; manage:boolean; mode:string; brand:string; protocol:string; error?:string; single:boolean; states:FiscalState[]};
type BuyerFields = {
  firstName: string; middleName: string; lastName: string; title: string;
  phone: string; email: string; city: string; district: string; country: string; address: string; officeId: string;
};
type Lookup = {businessCity?:string; saved?:Partial<BuyerFields>; taxId:string; taxpayer:boolean; party?:{name:string; city?:string; taxOffice?:string}};
export type Post = <T>(path:string,body:unknown)=>Promise<T>;
const Context = createContext<{api:PosApi['fiscal']; beat:Heartbeat|null; refresh:()=>void}|null>(null);

export function FiscalBoundary({api,live,children}:{api:PosApi;live?:LiveHub;children:ReactNode}) {
  const shell = usePosShell();
  const [beat,setBeat] = useState<Heartbeat|null>(null);
  const refresh = useRef(() => {});
  useEffect(() => {
    if (!api.fiscal) return;
    let active = true;
    let sequence = 0;
    let expiry: ReturnType<typeof setTimeout>;
    let bridgeExpiry: ReturnType<typeof setTimeout>;
    let fiscalBridgeExpiry: ReturnType<typeof setTimeout>;
    const read = () => {
      const seq = ++sequence;
      void api.fiscal.post<Heartbeat>('heartbeat',{}).then(b => {
        if (!active || seq !== sequence || !Array.isArray(b?.states)) return;
        setBeat(b);
        clearTimeout(expiry);
        clearTimeout(bridgeExpiry);
        clearTimeout(fiscalBridgeExpiry);
        expiry = setTimeout(() => setBeat(old => old && {...old,online:false}),6000);
        // Baskı köprüsü daha erken düşebilir. ÖKC uyarısını kendi sinyali belirler.
        if (b.bridgeMs) bridgeExpiry = setTimeout(() => setBeat(old => old && {...old,bridgeMs:0}), b.bridgeMs);
        if (b.bridgeOnline) fiscalBridgeExpiry = setTimeout(() => setBeat(old => old && {...old,bridgeOnline:false}), b.bridgeRemainingMs ?? 6000);
      }).catch(() => undefined);
    };
    refresh.current = read;
    read();
    const timer = setInterval(read,3000);
    const off = live?.subscribe(e => { if (['pos_device_command','settings','reconnected'].includes(e.type)) read(); });
    return () => {active=false;clearInterval(timer);clearTimeout(expiry);clearTimeout(bridgeExpiry);clearTimeout(fiscalBridgeExpiry);off?.();};
  },[api,live]);
  const connected = beat?.bridgeMs == null ? beat?.bridgeOnline : beat.bridgeMs > 0 && beat.bridgeOnline !== false;
  const bridge = connected == null ? shell?.status?.bridge ?? 'none' : connected ? 'ok' as const : 'down' as const;
  const value = beat && shell?.status ? {...shell,status:{...shell.status,bridge,
    device: !beat.enabled ? shell.status.device : beat.online ? 'ok' as const:'down' as const}}:shell;
  return <Context.Provider value={{api:api.fiscal,beat,refresh:()=>refresh.current()}}>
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
  const t = useSharedText();
  const names:Record<string,string> = {ARCHIVE:t('e-Arşiv'),INVOICE:t('e-Fatura'),ADDITION:t('e-Adisyon'),TRANSFER:t('Aktarım','Transfer'),
    REFUND:t('İade','Refund'),RECEIPT:t('Mali fiş','Receipt'),BYPASS:t('Kesinti|bağlantı','Outage')};
  return <Stack spacing={1}>{rows.map(r => <Box key={r.id} sx={{overflowWrap:'anywhere'}}>
    <Typography variant="body2" fontWeight={600}>{names[r.kind] ?? r.kind} · {r.number} {fmtRecordedMoney(r.amount, r.currency)} {r.status === 'VOID' && t('İptal|durum','Void')}</Typography>
    {r.ettn && <Typography variant="caption">{t('ETTN')} {r.ettn}</Typography>}
    {r.error && <Alert severity="error">{r.error}</Alert>}
  </Box>)}</Stack>;
}

const emptyBuyer: BuyerFields = {
  firstName: '', middleName: '', lastName: '', title: '', phone: '', email: '',
  city: '', district: '', country: 'Türkiye', address: '', officeId: '', // i18n-ignore: belgeye yazılan değer
};

function phoneDigits(text: string) {
  const digits = text.replace(/\D/g, '').replace(/^90/, '');
  return digits && !digits.startsWith('0') ? '0' + digits : digits;
}
function maskedPhone(text: string) {
  return [text.slice(0, 4), text.slice(4, 7), text.slice(7, 9), text.slice(9)].filter(Boolean).join(' ');
}

type BuyerFormProps = {
  id: string;
  open: boolean;
  offices: Office[];
  post: Post;
  done: (document: FiscalDoc) => void;
  buyers?: Recipient[];
  blocked?: boolean;
  onIssuing?: (pending: boolean) => void;
  onUncertain?: (error: unknown) => void;
};

export function BuyerForm({ id, open, offices, post, done, onUncertain, onIssuing, blocked, buyers = [] }: BuyerFormProps) {
  const t = useSharedText();
  const [selected, select] = useState<Recipient>();
  const card = selected && buyers.includes(selected) ? selected : undefined;
  const [input, setInput] = useState('');
  const [lookupAttempt, retryLookup] = useState(0);
  const [who, setWho] = useState<Lookup>();
  const [fields, setFields] = useState(emptyBuyer);
  const cities = useId();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const valid = validateTaxId(selected && !card ? '' : input);
  const taxId = valid.ok ? valid.value : '';
  const person = valid.ok && valid.kind === 'TCKN';
  useEffect(() => {
    let active = true;
    setWho(undefined); setFields(emptyBuyer); setError(''); setNotice('');
    if (taxId) void post<Lookup>('buyer', { taxId }).then(r => {
      if (!active || r.taxId !== taxId) return;
      setWho(r);
      const city = card?.city || r.saved?.city || r.party?.city || r.businessCity || '';
      const office = offices.find(o => o.city === city && o.name === (card?.taxOffice || r.party?.taxOffice));
      const parts = person ? r.party?.name.trim().split(/\s+/) ?? [] : [];
      setFields({
        ...emptyBuyer, firstName: parts[0] ?? '', lastName: parts.length > 1 ? parts.at(-1)! : '',
        middleName: parts.slice(1, -1).join(' '), officeId: office?.id ?? '', ...r.saved,
        city, title: person ? '' : r.party?.name || card?.title || r.saved?.title || '',
        ...(card && {
          officeId: office?.id ?? (r.saved?.city === city && !card.taxOffice ? r.saved.officeId ?? '' : ''),
          district: card.district || '', address: card.address || '', phone: phoneDigits(card.phone || ''),
          email: card.email || '', country: card.country || emptyBuyer.country,
          firstName: person ? card.firstName || r.saved?.firstName || parts[0] || '' : '',
          middleName: person ? card.middleName || '' : '',
          lastName: person ? card.lastName || r.saved?.lastName || parts.at(-1) || '' : '',
        }),
      });
    }, e => { if (active) setError(errorText(e)); });
    return () => { active = false; };
  }, [taxId, person, post, offices, card, lookupAttempt]);
  const phoneError = !!fields.phone && !/^0[2-5]\d{9}$/.test(fields.phone);
  const emailError = !!fields.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email.trim());
  const disabled = blocked || busy || !taxId || who?.taxId !== taxId || emailError || phoneError ||
    (person ? !fields.firstName.trim() || !fields.lastName.trim() : !fields.title.trim());
  const submit = async (kind?: string) => {
    if (disabled) return;
    setBusy(true); setError(''); setNotice('');
    const body = Object.fromEntries(Object.keys(emptyBuyer).flatMap(key => {
      const value = fields[key as keyof BuyerFields].trim();
      return value ? [[key, value]] : [];
    }));
    try {
      if (kind) {
        onIssuing?.(true);
        const doc = await post<FiscalDoc>('document/' + id, { ...body, taxId, kind });
        setError(doc.error ?? '');
        done(doc);
      } else {
        setWho(await post<Lookup>('buyer/save', { ...body, taxId }));
        setNotice(t('Alıcı kaydedildi. Belge oluşturulmadı.', 'Recipient saved without issuing a document.'));
      }
    } catch (e) {
      if (kind && onUncertain && (answerLost(e) || errorCode(e) === 'POS_DOCUMENT_BUYER')) onUncertain(e);
      else setError(errorText(e));
    } finally { if (kind) onIssuing?.(false); setBusy(false); }
  };
  const change = (key: keyof BuyerFields, value: string) => {
    setNotice('');
    setFields(old => ({ ...old, [key]: value, ...(key === 'city' && { officeId: '' }) }));
  };
  function field(key: keyof BuyerFields, label: string, maxLength: number, required = false) {
    const phone = key === 'phone', email = key === 'email';
    const problem = phone && phoneError ? t('0 ile başlayan 11 hane girin.', 'Enter 11 digits starting with 0.') :
      email && emailError ? t('Geçerli bir e-posta adresi girin.', 'Enter a valid email address.') : '';
    return <TextField label={label} required={required} disabled={busy || (key === 'title' && !!who?.party)}
      type={phone ? 'tel' : email ? 'email' : 'text'} autoComplete="off"
      value={phone ? maskedPhone(fields.phone) : fields[key]} error={!!problem} helperText={problem}
      placeholder={phone ? '0xxx xxx xx xx' : undefined} // i18n-ignore: rakam kalıbı
      multiline={key === 'address'}
      slotProps={{ htmlInput: { maxLength, list: key === 'city' ? cities : undefined } }}
      onChange={e => change(key, phone ? phoneDigits(e.target.value) : e.target.value)} />;
  }
  const registered = !!(who?.saved || who?.party);
  return <Stack spacing={1.5}>
    <Typography fontWeight={700}>{t('Fatura müşterisi','Invoice recipient')}</Typography>
    {buyers.map((row, index) => {
      const parsed = validateTaxId(row.taxId);
      if (!parsed.ok) return null;
      const locations = [row.district, row.city];
      if (buyers.some(other => other !== row && other.taxId === row.taxId && other.district === row.district && other.city === row.city)) {
        locations.push(row.address);
      }
      const label = row.title || [row.firstName, row.middleName, row.lastName].filter(Boolean).join(' ');
      return <Button key={index} disabled={busy} aria-pressed={selected === row}
        variant={selected === row ? 'contained' : 'outlined'} sx={{ minHeight: 48, overflowWrap: 'anywhere' }}
        onClick={() => { select(row); setInput(row.taxId); }}>
        {[row.label?.trim(), label, '••••' + parsed.value.slice(-4), ...locations].filter(Boolean).join(' · ')}
      </Button>;
    })}
    <TextField label={t('VKN / TCKN')} value={selected && !card ? '' : input} disabled={busy} onChange={e=>{select(undefined); setInput(e.target.value);}} error={!!input && !valid.ok && !selected}
      helperText={input && !valid.ok && !selected ? t(valid.message) : valid.ok ? person ? t('Bireysel|müşteri','Individual') : t('Kurumsal','Company') : null}/>
    {who && <>
      <Typography variant="body2">{who.taxpayer ? t('Deneme · e-Fatura mükellefi','Test · Registered') : t('Deneme · e-Arşiv','Test · Archive')}</Typography>
      {(registered || selected) && <Button disabled={busy} onClick={() => { select(undefined); setInput(''); }}>{t('Kayıtlı alıcıyı kaldır','Clear recipient')}</Button>}
      {person ? <>
        {field('firstName', t('Ad','First name'), 60, true)}
        {field('middleName', t('İkinci ad','Middle name'), 60)}
        {field('lastName', t('Soyad','Last name'), 60, true)}
      </> : field('title', t('Unvan','Company name'), 140, true)}
      {field('phone', t('Alıcı telefonu','Recipient phone'), 22)}
      {field('email', t('E-posta','Email'), 254)}
      {field('country', t('Ülke','Country'), 80)}
      {field('city', t('Şehir','City'), 80)}
      <datalist id={cities}>{[...new Set(offices.map(o => o.city))].map(city => <option key={city} value={city} />)}</datalist>
      {field('district', t('İlçe','District'), 80)}
      {field('address', t('Açık adres','Address'), 400)}
      <TextField select label={t('Vergi dairesi','Tax office')} disabled={busy} value={fields.officeId} onChange={e => change('officeId', e.target.value)}>
        <MenuItem value="">—</MenuItem>
        {offices.filter(o => o.city.toLocaleLowerCase('tr') === fields.city.trim().toLocaleLowerCase('tr')).map(o =>
          <MenuItem key={o.id} value={o.id}>{o.code ? o.code + ' · ' : ''}{o.name} {`· v${o.version}`}</MenuItem>)}
      </TextField>
      <Button variant="outlined" disabled={disabled} onClick={() => void submit()}>
        {who.saved ? t('Alıcı kaydını güncelle','Update recipient') : t('Alıcıyı ayrıca kaydet','Save recipient separately')}
      </Button>
    </>}
    {error && <Alert severity="error" action={!who && taxId
      ? <Button onClick={() => retryLookup(n => n + 1)}>{t('Yeniden dene','Retry')}</Button>
      : undefined}>{error}</Alert>}
    {notice && <Alert severity="success">{notice}</Alert>}
    {open ? <Button variant="contained" disabled={disabled} onClick={()=>void submit('ADDITION')}>{t('e-Adisyon')}</Button> :
      <Stack direction="row" spacing={1}><Button variant="contained" disabled={disabled} onClick={()=>void submit('ARCHIVE')}>{t('e-Arşiv')}</Button>
        <Button variant="outlined" disabled={disabled || !registered || !who?.taxpayer} onClick={()=>void submit('INVOICE')}>{t('e-Fatura')}</Button></Stack>}
  </Stack>;
}

export function FiscalTools({id,open,offline=false,showBadge=true}:{id:string;open:boolean;offline?:boolean;showBadge?:boolean}) {
  const ctx = useContext(Context);
  const {t} = useLanguage();
  const [show,setShow] = useState(false);
  const [data,setData] = useState<Detail>();
  const [buyerConflict, setBuyerConflict] = useState<{ticketId:string; addition:boolean; message:string}>();
  const [uncertain,setUncertain] = useState('');
  const [readError,setReadError] = useState('');
  const [issuing, setIssuing] = useState(false);
  const [issued, setIssued] = useState<FiscalDoc>();
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const [rates,setRates] = useState<Record<string,string>>({});
  const [reason,setReason] = useState('');
  const [busy,setBusy] = useState(false);
  const [retry,setRetry] = useState<Record<string,unknown>>();
  const [tick,setTick] = useState(0);
  const [loadedTick, setLoadedTick] = useState(-1);
  const writing = useRef(false);
  const phase = useRef(0);
  // Başka kasada kapanan veya yeniden açılan adisyonun belge türü değişir.
  // Önceki alıcı, komut ve KDV seçimlerini yeni duruma taşımadan tekrar oku.
  useLayoutEffect(() => {
    phase.current++;
    setData(undefined); setLoadedTick(-1); setReadError('');
    setRetry(undefined); setNotice(''); setError(''); setUncertain('');
    setRates({}); setReason('');
  }, [id, open]);
  const api = ctx?.api;
  useEffect(()=>{
    // Bağlantı kaybı adisyonu kapatmaz. Yeni okuma gelene kadar eski komutu kullandırma.
    if (offline) {
      setData(undefined); setLoadedTick(-1); setRetry(undefined); setReadError('');
      return;
    }
    if (!api || !show) return;
    let active = true;
    setReadError('');
    void api.get<Detail>(id).then(r => {
      if (!active) return;
      setData(r);
      setLoadedTick(tick);
      setBuyerConflict(old => old && r.documents.some(row => row.ticketId === old.ticketId && row.status === 'VOID' &&
        (old.addition ? row.kind === 'ADDITION' : row.kind === 'ARCHIVE' || row.kind === 'INVOICE')) ? undefined : old);
      setIssued(old => old && r.documents.some(row => row.id === old.id && row.status === 'VOID') ? undefined : old);
    }, e => { if (active) setReadError(errorText(e)); });
    return ()=>{active=false;};
  },[id,api,show,tick,offline,open]);
  if (!ctx || !api) return null;
  const beat = ctx.beat;
  const close = () => {
    setShow(false); setData(undefined); setUncertain(''); setReadError('');
    setRetry(undefined); setNotice(''); setError('');
  };
  // Belge yanıtı listeye daha sonra yansıyabilir. İptal edilen belgeyi geri getirme.
  const rows = data?.documents ?? [];
  const listed = issued && rows.find(row => row.id === issued.id);
  const documents = issued?.ticketId === id && (!listed || listed.status === 'FAILED')
    ? [...rows.filter(row => row.id !== issued.id), issued] : rows;
  const hasDocument = documents.some(row => row.ticketId === id && row.status === 'OK' &&
    (open ? row.kind === 'ADDITION' : row.kind === 'INVOICE' || row.kind === 'ARCHIVE'));
  const conflict = buyerConflict?.ticketId === id && buyerConflict.addition === open ? buyerConflict.message : '';
  const state = data?.state;
  const tsm = beat?.protocol === 'TSM';
  const reload = () => {setTick(n=>n+1);ctx.refresh();};
  // Yazma yanıtı güncel fiş ayrıntılarının yerini tutmaz.
  const refreshing = loadedTick !== tick && !readError;
  const actionDisabled = offline || busy || issuing || !data || refreshing || !!readError;
  const act = async (body:Record<string,unknown>) => {
    if (writing.current || actionDisabled) return;
    const started = phase.current;
    writing.current = true;
    setBusy(true);setError('');setNotice('');setRetry(undefined);
    try {
      const res = await api.post<FiscalState>('action/'+id,body);
      if (started !== phase.current) return reload();
      setNotice([t('İşlem tamamlandı','Done'),res.number].filter(Boolean).join(' · ')); reload();
    } catch(e) {
      if (started !== phase.current) return reload();
      setError(errorText(e));
      // Cihaz işlemi tamamlamış olabilir. Eski komutu tekrarlamak yerine durumu oku.
      if (answerLost(e)) reload();
      else setRetry(body);
    } finally {
      writing.current = false;
      setBusy(false);
    }
  };
  const button = (action:string,label:string,extra:Record<string,unknown>={}) =>
    <Button variant="outlined" disabled={actionDisabled} onClick={()=>void act({action,...extra})}>{label}</Button>;
  return <Box sx={{px:1,display:'flex',alignItems:'center',flexWrap:'wrap',gap:1}}>
    <Button disabled={issuing || busy} onClick={()=>setShow(true)}>{t('ÖKC ve belge','Fiscal documents')}</Button>
    {showBadge && <FiscalBadge id={id}/>}
    {open && beat?.mode==='ask' && !show && <Button disabled={issuing || busy} onClick={()=>setShow(true)}>{t('Gönderim seç','Choose dispatch')}</Button>}
    <Dialog open={show} onClose={close} fullWidth maxWidth="xs" sx={{zIndex:theme=>theme.zIndex.modal+3}}>
      <DialogTitle>{t('ÖKC ve satış belgesi','Fiscal documents')}</DialogTitle>
      <DialogContent><Stack spacing={1.5}>
        {offline && <Alert severity="warning">{t('İnternet gerekli','Internet required')}</Alert>}
        {!offline && beat?.bridgeOnline === false && <Alert severity="warning">{t('Köprü servisi bağlı değil.','Bridge disconnected.')}</Alert>}
        {!offline && (beat?.enabled && !beat.online
          ? <Alert severity="warning">{beat.error ?? t('Cihaz bağlı değil.','Device disconnected.')}</Alert>
          : <Alert severity="info">{t('Deneme · Resmi belge düzenlenmez.','Test · No official document.')}</Alert>)}
        {error && <Alert severity="error" action={retry && <Button disabled={actionDisabled} onClick={()=>void act(retry)}>{t('Yeniden dene','Retry')}</Button>}>{error}</Alert>}
        {notice && <Alert severity="success">{notice}</Alert>}
        {conflict && !readError && <Alert severity="warning" action={data && !hasDocument
          ? <Button onClick={reload}>{t('Yenile','Refresh')}</Button> : undefined}>{conflict}</Alert>}
        {uncertain && !hasDocument && !readError && <Alert severity="warning">{uncertain}</Alert>}
        {readError && <Alert severity="error" action={<Button onClick={reload}>{t('Yenile','Refresh')}</Button>}>{readError}</Alert>}
        {!offline && !readError && (!data || refreshing) && <Typography role="status">{t('Yükleniyor…','Loading…')}</Typography>}
        {!offline && data && <>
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
              <FormControlLabel label={t('Tek mali fiş','Single receipt')} control={<Checkbox disabled={actionDisabled} checked={state?.single ?? beat.single} onChange={(_,single)=>void act({action:'OPTIONS',single})}/>}/>
              <FormControlLabel label={t('Müşteri nüshası yazdır','Print customer copy')} control={<Checkbox disabled={actionDisabled} checked={!!state?.copy} onChange={(_,copy)=>void act({action:'OPTIONS',copy})}/>}/>
            </Stack>}
            {open && (!state || ['SKIPPED','READY'].includes(state.state)) && button('SEND',tsm?t('TSM’ye gönder','Send to TSM'):t('ÖKC’ye gönder','Send to device'))}
            {open && state?.state === 'RETRY' && button('SEND',t('TSM’ye yeniden gönder','Retry TSM'))}
            {state?.state === 'SENT' && beat.manage && button('CANCEL',tsm?t('TSM’den geri çek','Withdraw from TSM'):t('İptal et ve düzenle','Cancel and edit'))}
            {button('CHECK',beat.brand === 'Beko' ? t('Beko fiş kontrolü','Check Beko receipt'):t('Fiş durumunu sorgula','Check receipt'))}
            {beat.manage && state && ['ISSUED','PARTIAL'].includes(state.state) && button('VOID',t('Mali fişi iptal et','Void receipt'))}
            {beat.manage && open && !beat.online && <>
              <NoteKeyboard value={reason} onChange={setReason} label={t('Kesinti nedeni','Reason for outage')} maxLength={200} disabled={busy}>
                <TextField label={t('Kesinti nedeni','Reason for outage')} value={reason} onChange={e=>setReason(e.target.value)}/>
              </NoteKeyboard>
              {button('EXCEPTION',t('Gerekçeyi kaydet ve ödemeye dön','Save reason and return'),{reason})}
            </>}
          </>}
          <DocumentList rows={documents}/>
          {documents.length>0 && button('PRINT',t('Fişi yazdır','Print receipt'))}
          {!hasDocument && !conflict && <BuyerForm key={id} id={id} open={open} blocked={actionDisabled} post={api.post} offices={data.offices}
            buyers={data.buyers ?? (data.buyer ? [data.buyer] : [])}
            onIssuing={setIssuing}
            onUncertain={e => {
              // Yanıt gelmese de belge düzenlenmiş olabilir. Yeni alıcıya geçmeden önce yalnızca oku.
              setData(undefined); setRetry(undefined); setNotice(''); setError('');
              if (errorCode(e) === 'POS_DOCUMENT_BUYER') {
                setUncertain('');
                setBuyerConflict({ ticketId: id, addition: open, message: errorText(e) });
              } else setUncertain(errorText(e));
              reload();
            }}
            done={doc => {
              setUncertain('');
              if (doc.status === 'OK') setIssued(doc);
              reload();
            }}/>}
        </>}
      </Stack></DialogContent>
      <DialogActions><Button onClick={close}>{t('Kapat','Close')}</Button></DialogActions>
    </Dialog>
  </Box>;
}
