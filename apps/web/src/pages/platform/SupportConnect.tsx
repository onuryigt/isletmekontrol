import OpenInNewOutlined from '@mui/icons-material/OpenInNewOutlined';
import SupportAgentOutlined from '@mui/icons-material/SupportAgentOutlined';
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';

import { errorText } from '../../components/common';
import { timeOf } from '../../lib/format';
import { VIEW_KEY } from '../../lib/session';
import { type StartedView, usePlatform, usePlatformMe } from './platformApi';

type ConnectProps = { account?: { id: string; name: string }; ticketNumber?: number };

export function SupportConnect({ account, ticketNumber }: ConnectProps) {
  const me = usePlatformMe();
  const { session } = usePlatform();
  const [open, setOpen] = useState(false);
  if (!session || me.isError || !me.data?.isPlatformAdmin || !['SUPPORT', 'ADMIN'].includes(me.data.role)) return null;
  return <>
    <Button variant="contained" startIcon={<SupportAgentOutlined />} onClick={() => setOpen(true)}>
      Destek koduyla bağlan
    </Button>
    {open && <ConnectDialog key={account?.id} account={account} ticketNumber={ticketNumber} close={() => setOpen(false)} />}
  </>;
}

function ConnectDialog({ account, ticketNumber, close }: ConnectProps & { close(): void }) {
  const p = usePlatform();
  const qc = useQueryClient();
  const [code, setCode] = useState('');
  const [reason, setReason] = useState(ticketNumber ? 'Destek talebi #' + ticketNumber : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const lock = useRef(false);
  const compact = code.replace(/[\s-]/g, '').toUpperCase();
  const valid = /^[A-Z2-9]{12}$/.test(compact) && reason.trim().length >= 5 && reason.trim().length <= 300 &&
    !reason.replace(/[\s-]/g, '').toUpperCase().includes(compact);

  async function connect() {
    if (!valid || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    let tab: Window | null = null;
    let redeemed = false;
    try {
      // Açılır pencere engellendiyse tek kullanımlık kodu tüketme.
      tab = window.open('about:blank', '_blank');
      if (!tab) {
        setError('Yeni sekme engellendi. Bu site için açılır pencerelere izin verip tekrar deneyin. Kod kullanılmadı.');
        return;
      }
      tab.opener = null;
      tab.sessionStorage.clear();
      tab.document.title = 'Destek bağlantısı';
      tab.document.body.textContent = 'İşletmenin destek kodu doğrulanıyor…';
      const v = await p.post<StartedView>('/platform/support/access', {
        code: compact, reason: reason.trim(), ...(account && { expectedAccountId: account.id }),
      });
      redeemed = true;
      setCode('');
      if (!v.viewToken || !v.viewSessionId || !v.accountId || (account && v.accountId !== account.id) ||
          !(Date.parse(v.expiresAt) > Date.now()) || tab.closed || tab.location.href !== 'about:blank') throw new Error();
      // Kimlik bilgisi URL'ye, kalıcı depoya veya sorgu önbelleğine girmez.
      tab.sessionStorage.setItem(VIEW_KEY, JSON.stringify({
        token: v.viewToken, accountId: v.accountId, accountName: v.accountName, businessName: v.businessName, expiresAt: v.expiresAt, sessionId: v.viewSessionId,
      }));
      tab.location.replace('/panel');
      setDone(v.accountName + (v.businessName ? ' hesabının ' + v.businessName + ' işletmesi' : '') + ' için görüntüleme başladı. Oturum ' + timeOf(v.expiresAt) + ' saatinde kapanacak.');
      void qc.invalidateQueries({ queryKey: ['platform'] });
    } catch (err) {
      tab?.close();
      setError(redeemed ? 'Kod kullanıldı ancak panel açılamadı. Hesap sahibi bağlantıyı sonlandırıp yeni bir kod oluşturabilir.' : errorText(err));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return <Dialog open onClose={busy ? undefined : close} fullWidth maxWidth="sm" aria-labelledby="support-connect">
    <DialogTitle id="support-connect">Müşteri paneline bağlan</DialogTitle>
    <DialogContent dividers>
      {done ? <Alert severity="success">{done}</Alert> :
        <Stack spacing={2}>
          {account && <Typography fontWeight={700} sx={{ overflowWrap: 'anywhere' }}>{account.name}</Typography>}
          <Typography variant="body2">
            Hesap sahibi, panelindeki <strong>Destek talepleri</strong> sayfasında tek kullanımlık kod oluşturur.
            Kodla açılan panel salt okunur. Erişimi müşteri istediği an durdurabilir.
          </Typography>
          <TextField label="Destek kodu" placeholder="XXXX XXXX XXXX" value={code}
            autoComplete="off" disabled={busy}
            inputProps={{ maxLength: 24, autoCapitalize: 'characters', spellCheck: false, style: { letterSpacing: '0.1em', textTransform: 'uppercase' } }}
            onChange={e => { setCode(e.target.value); setError(''); }}
            helperText="12 karakter. Müşteriden parola, PIN veya giriş kodu istemeyin." />
          <TextField label="Bağlantı nedeni" multiline minRows={2} value={reason} disabled={busy}
            inputProps={{ maxLength: 300 }} onChange={e => setReason(e.target.value)}
            helperText="Müşteri ve işlem kayıtlarında görünür. Kod ve kişisel bilgi yazmayın." />
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>}
    </DialogContent>
    <DialogActions>
      <Button disabled={busy} onClick={close}>{done ? 'Kapat' : 'Vazgeç'}</Button>
      {!done && <Button variant="contained" endIcon={<OpenInNewOutlined />} disabled={!valid || busy} onClick={() => void connect()}>
        {busy ? 'Doğrulanıyor…' : 'Paneli görüntüle'}
      </Button>}
    </DialogActions>
  </Dialog>;
}
