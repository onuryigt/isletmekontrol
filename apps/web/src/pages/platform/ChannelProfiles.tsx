import { useState } from 'react';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Divider, Stack, TextField, Typography } from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { ErrorAlert, Loading } from '../../components/common';
import { fmtDateTime } from '../../lib/format';
import { usePlatform, usePlatformQuery } from './platformApi';

type Profile = {id:string; name:string; driver:string; from:string; createdAt:string};
type Action = { type:'snapshot' } | { type:'activate'|'remove'; profile: Profile };
type Props = {kind:'mail'|'sms'; revision:number; configured:boolean};

export function ChannelProfiles({kind,revision,configured}:Props) {
  const [open,setOpen] = useState(false);
  const [action,setAction] = useState<Action>();
  const [reason,setReason] = useState('');
  const [name,setName] = useState('');
  const [pending,setPending] = useState(false);
  const [error,setError] = useState<unknown>();
  const [notice,setNotice] = useState('');
  const [expected,setExpected] = useState(revision);
  const label = kind==='mail'?'E-posta':'SMS';
  const path = '/platform/channel-profiles/'+kind;
  const client = usePlatform();
  const cache = useQueryClient();
  const profiles = usePlatformQuery<{items:Profile[]}>(['channel-profiles',kind],path,open);
  function select(next?:Action) {
    setAction(next); setExpected(revision); setName(''); setReason(''); setNotice(''); setError(undefined);
  }
  const changed = expected !== revision;
  const valid = !changed && reason.trim().length>=12 && reason.trim().length<=200 &&
    (action?.type!=='snapshot' || (name.trim().length>=2 && name.trim().length<=60));
  async function apply() {
    if (!valid || pending || !action) return;
    setPending(true); setError(undefined);
    try {
      const body={revision:expected,reason:reason.trim()};
      if (action.type==='snapshot') await client.post(path,{...body,name:name.trim()});
      else await client.post(path+'/'+encodeURIComponent(action.profile.id)+'/'+action.type,body);
      select();
      setNotice(action.type==='activate'?'Profil etkinleştirildi. Deneme gönderimiyle kontrol edin.':
        action.type==='remove'?'Kayıtlı kopya silindi. Etkin ayarlar değişmedi.':'Profil şifreli olarak saklandı.');
      await Promise.all([profiles.refetch(),cache.invalidateQueries({queryKey:['platform','channels']})]);
    } catch (e) {
      setError(e);
      await cache.invalidateQueries({queryKey:['platform','channels']});
    } finally { setPending(false); }
  }
  const close=()=>{if(!pending){select();setOpen(false);}};
  return <>
    <Button onClick={()=>setOpen(true)} aria-label={label+' bağlantı profilleri'}>Bağlantı profilleri</Button>
    <Dialog open={open} fullWidth maxWidth="sm" onClose={close}>
      <DialogTitle>{label} bağlantı profilleri</DialogTitle>
      <DialogContent dividers>
        <Stack gap={2}>
          {notice && <Alert severity="success">{notice}</Alert>}
          <ErrorAlert error={error || profiles.error} />
          {!action ? <>
            <Typography variant="body2">Mevcut ayarları adlandırıp saklayın. Yeni sunucuya geçtikten sonra burada sakladığınız profile dönebilirsiniz. Aynı anda bir profil gönderim yapar.</Typography>
            <Button variant="outlined" disabled={!configured || profiles.isFetching} onClick={()=>select({type:'snapshot'})}>Etkin ayarları profil olarak sakla</Button>
            {!configured && <Typography variant="caption">Önce panelden bir bağlantı kaydedin.</Typography>}
            {profiles.isPending ? <Loading/> : profiles.data?.items.length===0 ? <Typography color="text.secondary">Kayıtlı profil yok.</Typography>
              : profiles.data?.items.map(profile=><Box key={profile.id}>
                <Divider sx={{mb:1.5}}/>
                <Typography fontWeight={700} sx={{overflowWrap:'anywhere'}}>{profile.name}</Typography>
                <Typography variant="body2" sx={{overflowWrap:'anywhere'}}>{profile.driver} · {profile.from}</Typography>
                <Typography variant="caption" color="text.secondary">{fmtDateTime(profile.createdAt)}</Typography>
                <Stack direction="row" gap={1} mt={1}>
                  <Button onClick={()=>select({type:'activate',profile})}>Etkinleştir</Button>
                  <Button color="error" onClick={()=>select({type:'remove',profile})}>Kopyayı sil</Button>
                </Stack>
              </Box>)}
          </> : <>
            {action.type==='snapshot' ? <TextField label="Profil adı" autoFocus value={name} onChange={e=>setName(e.target.value)} slotProps={{htmlInput:{maxLength:60}}} /> :
              <Alert severity="warning"><b>{action.profile.name}</b> · {action.type==='activate'?
                'Gönderim ayarları bu profille değişecek. Mevcut ayarlarınızı korumak istiyorsanız önce profil olarak saklayın.':
                'Bu kopya kalıcı olarak silinecek. Etkin bağlantı değişmeyecek.'}</Alert>}
            <TextField label="İşlem gerekçesi" multiline minRows={2} value={reason} onChange={e=>setReason(e.target.value)}
              helperText="12–200 karakter. Parola veya anahtar yazmayın." slotProps={{htmlInput:{maxLength:200}}}/>
            {changed && <Alert severity="warning">Etkin ayarlar değişti. Listeye dönün ve işlemi yeniden seçin.</Alert>}
          </>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button disabled={pending} onClick={action?()=>select():close}>{action?'Listeye dön':'Kapat'}</Button>
        {action && <Button color={action.type==='remove'?'error':'primary'} variant="contained" disabled={!valid || pending}
          onClick={()=>void apply()}>{action.type==='activate'?'Geçişi onayla':action.type==='remove'?'Silmeyi onayla':'Profili kaydet'}</Button>}
      </DialogActions>
    </Dialog>
  </>;
}
