/**
 * POS-4: yerinde yönetici onayı. Sunucu işlemi 403 POS_APPROVAL_REQUIRED ile
 * reddedince açılır: neyin onaylandığı (işlem, tutar, sebepler), onaylayabilecek
 * kişiler ve PIN tuş takımı. PIN yalnız bu pencerenin durumunda yaşar; pencere
 * kapanınca (bileşen kalkınca) hiçbir yerde tutulmaz.
 */
import BackspaceOutlinedIcon from '@mui/icons-material/BackspaceOutlined';
import GppMaybeOutlinedIcon from '@mui/icons-material/GppMaybeOutlined';
import LockIcon from '@mui/icons-material/Lock';
import { Alert, Box, Button, ButtonBase, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';
import { useCallback, useEffect, useId, useRef, useState } from 'react';

import { useLanguage, useSharedText } from './terminalLanguage';
import { useDs } from '../../design/ds';
import { useInPanel } from '../../i18n';
import { FONT_DISPLAY } from '../../design/tokens';
import { fmtMoney, fmtRecordedMoney } from '../../lib/format';
import { APPROVAL_REASON_LABEL, type ApprovalRequest, type Approver, errorCode, opsErrorText } from '../../lib/posTicketOps';

/** Kısa ekran (tablet yatay): tuşlar ve boşluklar küçülür, pencere kaydırma istemez. */
const SHORT = '@media (max-height: 820px)';
import { PIN_MAX, PIN_MIN } from './pinRules';
import { Initials, Kbd, useFocusRing } from './ui';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'back', '0', 'ok'] as const;

// Beklenmedik kapanıştan sonra yazılmaya devam eden PIN barkod veya adet
// olmasın. Rakamları tutma. Yeni bir kullanıcı eylemiyle satışa dön.
function discardInterruptedInput() {
  const guard = new AbortController();
  const options = { capture: true, signal: guard.signal };
  const finish = () => guard.abort();
  window.addEventListener('pointerdown', finish, options);
  window.addEventListener('pagehide', finish, options);
  window.addEventListener('keydown', event => {
    if (event.key === 'Tab' || event.key === 'Escape') return finish();
    if (!/^[0-9]$/.test(event.key) && event.key !== 'Backspace' && event.key !== 'Enter') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.key === 'Enter') finish();
  }, options);
}

const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toLocaleUpperCase('tr-TR'))
    .join('');

export function ApprovalDialog({
  currency,
  request,
  summary,
  onSubmit,
  onClose,
  loadApprovers,
  remote,
  offline,
}: {
  currency?: string | null;
  remote?(): Promise<void>;
  offline?: boolean;
  request: Omit<ApprovalRequest, 'action'> & { action: ApprovalRequest['action'] | 'PAYMENT_ABANDONED' | 'CHARGE_RECORD' };
  /** Onaylanacak işlemin kısa özeti ("2 × Çay iptali"). */
  summary?: string | null;
  /** Komutu onayla yeniden gönderir; hata fırlatırsa pencere gösterir. */
  onSubmit(approval: { membershipId: string; pin: string }): Promise<void>;
  onClose(): void;
  /** Liste gelmediyse onaylayabilecekleri yeniden okur. */
  loadApprovers?(): Promise<Approver[]>;
}) {
  const ds = useDs();
  const t = useSharedText();
  const { t: terminalText } = useLanguage();
  const words = useInPanel() ? undefined : terminalText;
  const ring = useFocusRing();
  const titleId = useId();
  const [approvers, setApprovers] = useState<Approver[] | null>(request.approvers);
  const [loadingList, setLoadingList] = useState(false);
  const [who, setWho] = useState<string | null>(request.approvers?.length === 1 ? request.approvers[0].membershipId : null);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [locked, setLocked] = useState<Set<string>>(() => new Set());
  const pinRef = useRef(pin);
  pinRef.current = pin;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  // Sunucuda doğrulanacak PIN kesinti boyunca bekletilmez. Gönderilmiş bir
  // isteğin sonucunu beklerken ikinci onay açılmaz, bağlantı dönse de eski PIN kullanılmaz.
  const [interrupted, setInterrupted] = useState(false);
  const interruptedRef = useRef(false);
  const unavailable = interrupted || offline || navigator.onLine === false;
  useEffect(() => {
    const interrupt = () => {
      if (pinRef.current && !interruptedRef.current && !busyRef.current) discardInterruptedInput();
      interruptedRef.current = true;
      pinRef.current = '';
      setPin('');
      setInterrupted(true);
    };
    if (offline || navigator.onLine === false) interrupt();
    window.addEventListener('offline', interrupt);
    return () => window.removeEventListener('offline', interrupt);
  }, [offline]);
  useEffect(() => {
    if (unavailable && !busy) onClose();
  }, [unavailable, busy, onClose]);

  const reload = useCallback(async () => {
    if (!loadApprovers || interruptedRef.current || navigator.onLine === false) return;
    setLoadingList(true);
    try {
      const list = await loadApprovers();
      setApprovers(list);
      if (list.length === 1) setWho(list[0].membershipId);
    } catch (err) {
      setError(opsErrorText(err, words));
    } finally {
      setLoadingList(false);
    }
  }, [loadApprovers]);

  // Liste yanıtta yoksa (eski gövde) bir kez okunur.
  useEffect(() => {
    if (request.approvers === null) void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = useCallback(
    async (value: string) => {
      if (interruptedRef.current || navigator.onLine === false || busyRef.current || !who || value.length < PIN_MIN) return;
      busyRef.current = true;
      setBusy(true);
      setError(null);
      try {
        await onSubmit({ membershipId: who, pin: value });
      } catch (err) {
        setPin('');
        const code = errorCode(err);
        if (code === 'POS_PIN_LOCKED') setLocked((s) => new Set(s).add(who));
        if (code === 'POS_APPROVER_INVALID' || code === 'POS_APPROVER_SELF' || code === 'POS_PIN_LOCKED') setWho(null);
        setError(opsErrorText(err, words));
      } finally {
        setBusy(false);
      }
    },
    [who, onSubmit],
  );

  const press = useCallback(
    (k: string) => {
      if (interruptedRef.current || busyRef.current) return;
      if (k === 'back') return setPin((p) => p.slice(0, -1));
      if (k === 'ok') return void submit(pinRef.current);
      if (!who) return setError(t('Önce onaylayacak kişiyi seçin.'));
      const next = (pinRef.current + k).slice(0, PIN_MAX);
      setPin(next);
      setError(null);
      if (next.length === PIN_MAX) void submit(next);
    },
    [submit, t, who],
  );

  if (unavailable) return null;
  const list = approvers ?? [];
  const canSubmit = !!who && pin.length >= PIN_MIN && !busy;

  return (
    <Dialog
      open
      onClose={busy ? undefined : onClose}
      aria-labelledby={titleId}
      fullWidth
      maxWidth="sm"
      onKeyDown={(e) => {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (/^[0-9]$/.test(e.key)) {
          e.preventDefault();
          press(e.key);
        } else if (e.key === 'Backspace') {
          e.preventDefault();
          press('back');
        } else if (e.key === 'Enter') {
          e.preventDefault();
          press('ok');
        }
      }}
    >
      <DialogTitle id={titleId} sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 1, [SHORT]: { py: 1.25 } }}>
        <GppMaybeOutlinedIcon sx={{ color: ds.warn }} aria-hidden />
        {t('Yönetici onayı', 'Manager approval')}
      </DialogTitle>
      <DialogContent>
        <Box sx={{ p: 1.5, mb: 2, borderRadius: '12px', bgcolor: ds.surface2, border: `1px solid ${ds.line}`, [SHORT]: { p: 1, mb: 1 } }} aria-label={t('Onaylanacak işlem')}>
          <Stack direction="row" justifyContent="space-between" alignItems="baseline" spacing={1}>
            <Typography fontWeight={700}>{request.actionLabel}</Typography>
            {request.amount > 0 && (
              <Typography fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums' }}>
                {currency === null ? fmtRecordedMoney(request.amount) : fmtMoney(request.amount, currency)}
              </Typography>
            )}
          </Stack>
          {summary && (
            <Typography variant="body2" color="text.secondary">
              {summary}
            </Typography>
          )}
          {/* Sebep maddeleri ayrıntıyı söyler; çip yalnız ayrıntı yoksa (eski gövde). */}
          {request.details.length > 0 ? (
            <Box component="ul" sx={{ m: 0, mt: 0.75, pl: 2.5, color: ds.ink2, fontSize: 14 }}>
              {request.details.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </Box>
          ) : request.reasons.length > 0 ? (
            <Typography variant="body2" sx={{ mt: 0.5, color: ds.ink2 }}>
              {request.reasons.map((r) => (APPROVAL_REASON_LABEL[r] ? t(APPROVAL_REASON_LABEL[r]) : r)).join(' · ')}
            </Typography>
          ) : null}
        </Box>

        {remote && <Button fullWidth variant="contained" sx={{ minHeight: 48, mb: 2 }} disabled={busy}
            onClick={() => {
              if (interruptedRef.current || navigator.onLine === false || busyRef.current) return;
              busyRef.current = true;
              setBusy(true);
              remote().catch(e => setError(opsErrorText(e, words))).finally(() => setBusy(false));
            }}>{t('Uzaktan onay iste', 'Request remote approval')}</Button>}
        {(!remote || offline || !!list.length) && <Typography fontWeight={600} id={`${titleId}-who`} sx={{ mb: 1 }}>
          {t('Onaylayacak kişi', 'Approver')}
        </Typography>}
        {loadingList ? (
          <Box sx={{ display: 'grid', placeItems: 'center', py: 2 }}>
            <CircularProgress size={24} aria-label={t('Yükleniyor')} />
          </Box>
        ) : list.length ? (
          <Box role="radiogroup" aria-labelledby={`${titleId}-who`} sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 1, mb: 2, [SHORT]: { mb: 1 } }}>
            {list.map((a) => {
              const on = a.membershipId === who;
              const isLocked = locked.has(a.membershipId);
              return (
                <ButtonBase
                  key={a.membershipId}
                  role="radio"
                  aria-checked={on}
                  aria-label={isLocked ? t('{ad} (PIN kilitli)', { ad: a.name }) : a.name}
                  disabled={busy || isLocked}
                  onClick={() => {
                    setWho(a.membershipId);
                    setPin('');
                    setError(null);
                  }}
                  sx={{ justifyContent: 'flex-start', gap: 1, p: 1, minHeight: 52, borderRadius: '10px', border: `2px solid ${on ? ds.accent : ds.line2}`, bgcolor: on ? ds.accentSoft : ds.surface, opacity: isLocked ? 0.55 : 1, ...ring }}
                >
                  <Initials text={initialsOf(a.name)} size={32} muted={isLocked} />
                  <Typography fontWeight={600} sx={{ textAlign: 'left', lineHeight: 1.2 }}>
                    {a.name}
                  </Typography>
                  {isLocked && <LockIcon sx={{ fontSize: 16, ml: 'auto', color: ds.warn }} aria-hidden />}
                </ButtonBase>
              );
            })}
          </Box>
        ) : remote && !offline ? null : (
          <Alert
            severity="warning"
            sx={{ mb: 2 }}
            action={
              loadApprovers ? (
                <Button color="inherit" size="small" onClick={() => void reload()}>
                  {t('Yenile')}
                </Button>
              ) : undefined
            }
          >
            {t("Bu işlemi onaylayabilecek, PIN'i tanımlı bir yönetici yok. Panel › Satış ekranı › Personel PIN'leri'nden tanımlanır.")}
          </Alert>
        )}

        {!!list.length && <Box
          role="status"
          aria-live="polite"
          aria-label={who ? t("Onay PIN'i: {adet} hane girildi", { adet: pin.length }) : t("Onay PIN'i: önce kişiyi seçin")}
          sx={{ display: 'flex', justifyContent: 'center', gap: 1.25, my: 1.5, minHeight: 20, [SHORT]: { my: 1 } }}
        >
          {Array.from({ length: Math.max(PIN_MIN, pin.length + (pin.length < PIN_MAX ? 1 : 0)) }, (_, i) => (
            <Box key={i} sx={{ width: 16, height: 16, borderRadius: '50%', border: `2px solid ${i < pin.length ? ds.accent : ds.line2}`, bgcolor: i < pin.length ? ds.accent : 'transparent', transition: 'background-color .1s' }} />
          ))}
        </Box>}

        {error && (
          <Alert severity="error" role="alert" sx={{ mb: 1.5 }}>
            {error}
          </Alert>
        )}

        {!!list.length && <Box role="group" aria-label={t('Onay PIN tuş takımı')} sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 1, maxWidth: 360, mx: 'auto' }}>
          {KEYS.map((k) =>
            k === 'ok' ? (
              <Button key={k} variant="contained" disabled={!canSubmit} onClick={() => press('ok')} aria-keyshortcuts="Enter" sx={{ minHeight: 56, fontSize: 16, fontWeight: 700, [SHORT]: { minHeight: 48 } }}>
                {busy ? <CircularProgress size={22} color="inherit" aria-label={t('Onaylanıyor')} /> : t('Onayla', 'Approve')}
              </Button>
            ) : (
              <Button
                key={k}
                variant="outlined"
                color="inherit"
                disabled={busy}
                onClick={() => press(k)}
                aria-label={k === 'back' ? t('Son haneyi sil') : k}
                sx={{ minHeight: 56, fontSize: 22, fontWeight: 700, borderColor: ds.line2, fontVariantNumeric: 'tabular-nums', [SHORT]: { minHeight: 48 }, ...ring }}
              >
                {k === 'back' ? <BackspaceOutlinedIcon /> : k}
              </Button>
            ),
          )}
        </Box>}
      </DialogContent>
      {/* Eylem satırı içerik kaydırmasının dışında: kısa ekranda da hep görünür. */}
      <DialogActions sx={{ justifyContent: 'center', borderTop: `1px solid ${ds.line}`, py: 1 }}>
        <Button onClick={onClose} disabled={busy} sx={{ minHeight: 48, minWidth: 160 }} aria-keyshortcuts="Escape">
          {t('Vazgeç', 'Cancel')}{' '}
          {/* i18n-ignore-next-line: tuşun üstündeki yazı */}
          <Kbd sx={{ ml: 1 }}>Esc</Kbd>
        </Button>
      </DialogActions>
    </Dialog>
  );
}
