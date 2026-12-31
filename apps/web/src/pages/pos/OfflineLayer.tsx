/**
 * POS-10a: satış ekranının üstündeki çevrimdışı katmanı: bildirimler
 * (koptu / geldi / Ç-2 → #57 / kuyruk doluyor / çakışma), deneme kipi şeridi,
 * kuyruk için PIN isteme penceresi, Bağlantı paneli ve çakışma ekranı.
 */
import { touchKeyboardDevice } from './keyboardPolicy';
import ScienceOutlinedIcon from '@mui/icons-material/ScienceOutlined';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Snackbar, TextField, Typography } from '@mui/material';
import { type FormEvent, useEffect, useId, useLayoutEffect, useState } from 'react';

import { FONT_DISPLAY } from '../../design/tokens';
import type { StaffSession } from '../../lib/pos';
import { ConflictDialog } from './ConflictDialog';
import { ConnectionPanel } from './ConnectionPanel';
import { useOffline } from './offline/OfflineContext';
import { usePosBarHeight } from './usePosBarHeight';
import { pinErrorText } from './PinScreen';
import { useLanguage } from './terminalLanguage';
import { posPhrase } from '../../lib/posPhrases';
import { fillWords } from './terminalDictionary';

type Toast = { key: number; severity: 'info' | 'success' | 'warning' | 'error'; text: string; action?: 'conflicts' | 'panel'; sticky?: true; words?: { tr: string; en: string; vars: Record<string, string> } };

/** Bağlantı durumu bildirimleri birbirinin yerine geçer (eski "koptu" beklemesin). */
const isConn = (t: Toast) => /^(Çevrimdışı:|Bağlantı geldi)/.test(t.text);
let toastSeq = 0;

export function OfflineLayer({ login, staff, locked = false }: { locked?: boolean; staff?: { membershipId: string; qrOnly?: boolean }[]; login(membershipId: string, pin: string): Promise<StaffSession> }) {
  const off = useOffline();
  const { t: tr } = useLanguage();
  const { rt, conn } = off;
  const testBar = usePosBarHeight('--pos-test-bar', conn.testMode);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const askAuth = off.askAuth;
  // Kuyruk PIN’i yalnız bekleyen işlemleri gönderir, kasada oturum açmaz.
  // Kilitte normal giriş tek muhatap olsun. Kayıtlar personel girişine kadar kuyrukta kalır.
  const authFor = locked ? null : off.authFor;
  useEffect(() => {
    if (locked && off.authFor) askAuth(null);
  }, [locked, off.authFor, askAuth]);

  useEffect(
    () =>
      rt.onUi((e) => {
        if (e.type === 'toast') {
          const next: Toast = { key: ++toastSeq, severity: e.severity, text: e.text, sticky: e.sticky, words: e.words };
          // Bağlantı bildirimi kalıcı göstergede de yazılı: daha önemli bildirim gelince bekletmez.
          setToasts((t) => [...t.filter((x) => !isConn(x)), next]);
        } else if (e.type === 'conflict')
          // Çakışma öne alınır ve kişi kapatana kadar durur.
          setToasts((t) => [{ key: ++toastSeq, severity: 'error', text: `Çakışma: ${rt.ticketName(e.entry.ticketId)} için kuyruktaki işlem uygulanamadı.`, words: { tr: 'Çakışma: {ticket} için kuyruktaki işlem uygulanamadı.', en: 'Conflict: a queued operation for {ticket} could not be applied.', vars: { ticket: rt.ticketName(e.entry.ticketId) } }, action: 'conflicts' }, ...t.filter((x) => x.action !== 'conflicts')]);
        else if (e.type === 'auth' && e.membershipId) askAuth(e.membershipId);
      }),
    [rt, askAuth],
  );

  // Liste giriş ekranından önce yüklenebilir. Kilitte eski masa adını
  // göstermemek için bildirimi yalnız o an onay bekleyenlerden üret.
  const ids = off.kitchen;
  useLayoutEffect(() => {
    const notice: Toast | null = ids.length ? {
      key: ++toastSeq, severity: 'warning', action: 'panel',
      text: `Kesikte eklenen ürünler mutfağa gönderilmedi (${ids.map(id => rt.ticketName(id)).join(', ')}).`,
      words: { tr: 'Kesikte eklenen ürünler mutfağa gönderilmedi ({tickets}).', en: 'Items added offline were not sent to the kitchen ({tickets}).', vars: { tickets: ids.map(id => rt.ticketName(id)).join(', ') } },
    } : null;
    setToasts(queue => {
      const other = queue.filter(item => item.action !== 'panel');
      if (!notice) return other.length === queue.length ? queue : other;
      return [...other.filter(item => !isConn(item)), notice];
    });
  }, [rt, ids]);

  const toast = toasts[0];
  const closeToast = () => setToasts((t) => t.slice(1));
  // PIN bekleyen işlem kalmadıysa (ör. kişi PIN ekranından girdi) pencere kendiliğinden kapanır.
  const authStaff = off.auth.find((a) => a.membershipId === authFor) ?? null;

  return (
    <>
      {conn.testMode && (
        // Sol altta (katalog / masa planı üstünde) şerit: üstteki araç çubuklarını ve sağdaki adisyon panelinin düğmelerini örtmez;
        // Bağlantı paneli ve diyaloglar şeridin üstünde açılır (zIndex: appBar).
        <Box ref={testBar} sx={{ position: 'fixed', left: 16, bottom: 'calc(var(--pos-sale-bar, 0px) + 16px)', zIndex: (t) => t.zIndex.appBar, width: 'min(560px, calc(100vw - 32px))', maxWidth: { md: '60vw' } }}>
          <Alert
            severity="warning"
            variant="filled"
            icon={<ScienceOutlinedIcon />}
            role="status"
            action={
              <Button color="inherit" variant="outlined" size="small" onClick={() => rt.setTestMode(false)} sx={{ minHeight: 40, fontWeight: 700 }}>
                {tr('Denemeyi bitir', 'End test')}
              </Button>
            }
            sx={{ alignItems: 'center', fontSize: 15, py: 0.25, boxShadow: 3 }}
          >
            {tr('Çevrimdışı deneme kipi: istekler yapay olarak kesiliyor.', 'Offline test mode: requests are blocked on purpose.')}
          </Alert>
        </Box>
      )}
      <Snackbar
        key={toast?.key}
        open={!!toast}
        autoHideDuration={toast?.action || toast?.sticky ? null : toast?.severity === 'error' ? 8000 : 5000}
        onClose={(_, r) => r !== 'clickaway' && closeToast()}
        // Sol altta (katalog üstünde): adisyon panelinin ödeme / Beklet düğmelerini örtmez.
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        // El terminalinde alt çubuk, deneme kipinde ayrıca uyarı şeridi için yer bırak.
        sx={{ '&&': { bottom: conn.testMode
          ? 'calc(var(--pos-sale-bar, 0px) + var(--pos-test-bar, 80px) + 24px)'
          : 'calc(var(--pos-sale-bar, 0px) + 12px)' } }}
      >
        {toast ? (
          <Alert
            severity={toast.severity}
            variant="filled"
            onClose={closeToast}
            // Tablette dar: ortadaki PIN tuş takımını ve sağdaki adisyon panelini örtmesin.
            sx={{ minWidth: { xs: 0, md: 280 }, maxWidth: { xs: 'calc(100vw - 32px)', md: 300, lg: 560 }, fontSize: 15, alignItems: 'center' }}
            action={
              toast.action === 'panel' ? (
                <Button
                  color="inherit"
                  variant="outlined"
                  size="small"
                  onClick={() => {
                    closeToast();
                    off.openPanel();
                  }}
                  sx={{ minHeight: 40, fontWeight: 700 }}
                >
                  {tr('Mutfağa gönder…', 'Send to kitchen…')}
                </Button>
              ) : toast.action === 'conflicts' ? (
                <Button
                  color="inherit"
                  variant="outlined"
                  size="small"
                  onClick={() => {
                    closeToast();
                    off.openConflicts();
                  }}
                  sx={{ minHeight: 40, fontWeight: 700 }}
                >
                  {tr('Çakışmayı aç', 'Open conflict')}
                </Button>
              ) : undefined
            }
          >
            {toast.words ? fillWords(tr(toast.words.tr, toast.words.en), Object.fromEntries(Object.entries(toast.words.vars).map(([k, v]) => [k, posPhrase(v, tr)]))) : posPhrase(toast.text, tr)}
          </Alert>
        ) : undefined}
      </Snackbar>
      <ConnectionPanel />
      <ConflictDialog />
      {authStaff && (staff?.some(p => p.membershipId === authStaff.membershipId && p.qrOnly)
        ? <Dialog open onClose={() => askAuth(null)} aria-labelledby="queue-qr-title">
            <DialogTitle id="queue-qr-title">{authStaff.staffName} · {tr('Telefonla giriş', 'Sign in by phone')}</DialogTitle>
            <DialogContent>{tr('Bekleyen işlemleri göndermek için internete bağlanın ve bu görevlinin telefonuyla giriş ekranındaki QR kodu okutun. İşlemler silinmez.', 'Connect to the internet and scan the sign-in QR code with this staff member’s phone. Pending operations are kept.')}</DialogContent>
            <DialogActions><Button onClick={() => askAuth(null)}>{tr('Kapat', 'Close')}</Button></DialogActions>
          </Dialog>
        : <QueueAuthDialog staff={authStaff} login={login} onClose={() => askAuth(null)} />)}
    </>
  );
}

/** Kuyruktaki işlemleri göndermek için o personelin PIN'i (çevrimiçi giriş). */
function QueueAuthDialog({ staff, login, onClose }: { staff: { membershipId: string; staffName: string; count: number }; login(membershipId: string, pin: string): Promise<StaffSession>; onClose(): void }) {
  const off = useOffline();
  const { t: tr } = useLanguage();
  const titleId = useId();
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (busy || pin.length < 4) return;
    if (off.offline) {
      setError(tr('İnternet gerekli: kuyruk bağlantı gelince bu PIN ile gönderilir.', 'Internet required: the queue is sent with this PIN when the connection is back.'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const s = await login(staff.membershipId, pin);
      off.rt.registerToken(s);
      onClose();
    } catch (err) {
      setPin('');
      setError(posPhrase(pinErrorText(err, tr), tr));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={onClose} aria-labelledby={titleId} fullWidth maxWidth="xs">
      <Box component="form" onSubmit={submit} noValidate>
        <DialogTitle id={titleId} sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700 }}>
          {staff.staffName}: {tr('PIN gerekli', 'PIN required')}
        </DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ mb: 2 }}>
            {staff.count ? `${tr('{n} işlem', '{n} operations', { n: staff.count })} · ` : ''}{tr('{name} adına bekleyen işlemler, oturumu düştüğü için gönderilemiyor. {name} PIN girince sırayla gönderilir. İşlemler bu arada silinmez.', 'Operations of {name} cannot be sent because the session ended. When {name} enters the PIN, they are sent in order. Nothing is deleted in the meantime.', { name: staff.staffName })}
          </Typography>
          <TextField
            autoFocus={!touchKeyboardDevice()}
            fullWidth
            label={`${staff.staffName} ${tr('PIN', 'PIN')}`}
            type="password"
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
            slotProps={{ htmlInput: { inputMode: 'numeric', autoComplete: 'off', maxLength: 6 } }}
          />
          {error && (
            <Alert severity="error" role="alert" sx={{ mt: 1.5 }}>
              {error}
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} sx={{ minHeight: 48 }}>
            {tr('Sonra', 'Later')}
          </Button>
          <Button type="submit" variant="contained" disabled={busy || pin.length < 4} sx={{ minHeight: 48 }}>
            {tr('Gönder', 'Send')}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
