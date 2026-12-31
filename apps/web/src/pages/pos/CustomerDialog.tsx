/** Adisyona müşteri: cep telefonu ya da sadakat kart kodu (SET_CUSTOMER). */
import { useLanguage } from './terminalLanguage';
import { touchKeyboardDevice } from './keyboardPolicy';
import { Alert, Box, Button, Checkbox, FormControlLabel, Dialog, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';
import { type FormEvent, useLayoutEffect, useRef, useState } from 'react';

import { errorText } from '../../components/common';
import { posPhrase } from '../../lib/posPhrases';
import { useCloseGuard } from './drawer/useCloseGuard';
import { useOskField } from './OnScreenKeyboard';

export function CustomerDialog({
  open,
  current,
  packageSale,
  addMember,
  pending,
  onClose,
  onSave,
}: {
  open: boolean;
  current: string | null;
  packageSale?: boolean;
  pending?: boolean;
  addMember?: import('./posApi').PosApi['addMember'];
  onClose(): void;
  onSave(customer: string | null): Promise<void>;
}) {
  const { t } = useLanguage();
  const [text, setText] = useState('');
  const [register, setRegister] = useState(false);
  const [name, setName] = useState('');
  const [consent, setConsent] = useState(false);
  const [registered, setRegistered] = useState<string | null>(null);
  const allowed = !!addMember;
  const guard = useCloseGuard(open && !!packageSale);
  const epoch = useRef(0);
  const saving = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useLayoutEffect(() => {
    saving.current = false;
    setError(null);
    setText('');
    setRegister(false);
    setName('');
    setConsent(false);
    setRegistered(null);
    setBusy(false);
    return () => { epoch.current++; };
  }, [open, allowed]);
  async function save(value: string | null) {
    if (saving.current || (register && !ready)) return;
    const request = epoch.current;
    saving.current = true;
    setBusy(true);
    setError(null);
    try {
      if (register && !registered) {
        if (!addMember || !consent || !value) return;
        const result = await addMember({ name: name.trim(), phone: value, consent: true });
        if (epoch.current !== request) return;
        setRegistered(result.label);
      }
      await onSave(value);
      if (epoch.current === request) onClose();
    } catch (err) {
      if (epoch.current !== request) return;
      setError(err);
      setBusy(false);
    } finally {
      if (epoch.current === request) saving.current = false;
    }
  }

  const ready = !!text.trim() && (!register || (allowed && !pending && consent && name.trim().length >= 2 && text.trim().length >= 10));
  const editPhone = (v: string) => {
    if (busy || registered) return;
    setText(v.slice(0, register ? 30 : 40));
    setConsent(false);
  };
  const editName = (v: string) => {
    if (busy || registered) return;
    setName(v.slice(0, 120));
    setConsent(false);
  };
  const toggle = () => {
    setRegister(!register);
    setError(null);
    setConsent(false);
    setName('');
    if (!/^[+0-9 ()-]{1,30}$/.test(text)) setText('');
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (ready) void save(text.trim());
  };
  // D1-12: ekran klavyesi (terminal ayarı açıksa).
  const osk = useOskField({ value: text, onChange: editPhone, layout: register ? 'numeric' : 'text',
    onEnter: () => ready && void save(text.trim()), label: register ? t('Cep telefonu', 'Mobile phone') : t('Müşteri', 'Customer'), maxLength: register ? 30 : 40 });
  const nameOsk = useOskField({ value: name, onChange: editName, label: t('Ad soyad', 'Full name'), maxLength: 120 });

  return (
    <Dialog open={open} {...(packageSale ? guard.dialog : {})} onClose={(_, reason) => {
      if (busy || (packageSale && reason === 'backdropClick' && !guard.ready)) return;
      onClose();
    }} fullWidth maxWidth="xs" aria-labelledby="pos-customer-title">
      <Box component="form" onSubmit={submit} noValidate>
        <DialogTitle id="pos-customer-title" fontWeight={700}>
          {register ? t('Yeni üye', 'New member') : t('Müşteri ekle', 'Add customer')}
        </DialogTitle>
        <DialogContent>
          {packageSale && <Alert severity="info" sx={{ mb: 2 }}>{t('Paket yalnız üyeye satılır. Ödeme otomatik tekrarlanmaz.', 'Packages are for members only. Payment will not retry automatically.')}</Alert>}
          {current && !packageSale && !register && (
            <Typography variant="body2" sx={{ mb: 2 }}>
              {t('Şu an:', 'Current customer:')} <b>{current}</b>
            </Typography>
          )}
          {register && <TextField label={t('Ad soyad', 'Full name')} value={name} autoComplete="off" disabled={busy || !!registered}
            fullWidth sx={{ my: 2 }} onChange={e => editName(e.target.value)} slotProps={{ htmlInput: { maxLength: 120, ...nameOsk } }} />}
          <TextField
            label={register ? t('Cep telefonu', 'Mobile phone') : t('Telefon ya da sadakat kart kodu', 'Phone number or loyalty card code')}
            type={register ? 'tel' : 'text'}
            disabled={busy || !!registered}
            value={text}
            onChange={(e) => editPhone(e.target.value)}
            autoFocus={!touchKeyboardDevice()}
            fullWidth
            autoComplete="off"
            placeholder="05xx xxx xx xx"
            helperText={register ? '05xx xxx xx xx' : packageSale ? t('Üyenin kayıtlı telefonunu veya kart kodunu girin.', 'Enter the registered phone number or card code.') : t('Sadakat üyesiyse puan bu satışa yazılır.', 'If this is a loyalty member, points are added to this sale.')}
            slotProps={{ htmlInput: { maxLength: register ? 30 : 40, style: { fontSize: 20, height: 36 }, ...osk } }}
          />
          {register && !registered && <FormControlLabel sx={{ mt: 1 }} disabled={busy}
            control={<Checkbox checked={consent} onChange={e => setConsent(e.target.checked)} />}
            label={t('Müşteri, bilgilerinin sadakat programı için işlenmesine açık rıza verdi.', 'The customer explicitly consented to processing their details for the loyalty program.')} />}
          {registered && <Alert severity="info">{t('Üyelik doğrulandı', 'Membership verified')} · {registered}</Alert>}
          {allowed && !registered && <Button disabled={busy || !!pending} type="button" sx={{ mt: 1, minHeight: 48 }} onClick={toggle}>
            {register ? t('Kayıtlı üye', 'Existing member') : t('Yeni üye', 'New member')}
          </Button>}
          {!!error && (
            <Alert severity="error" sx={{ mt: 2 }}>
              {posPhrase(errorText(error), t)}
            </Alert>
          )}
          <Stack direction="row" spacing={1} sx={{ mt: 3 }}>
            {current && !packageSale && !register && (
              <Button color="error" onClick={() => void save(null)} disabled={busy}>
                {t('Müşteriyi kaldır', 'Remove customer')}
              </Button>
            )}
            <Box sx={{ flex: 1 }} />
            <Button onClick={onClose} disabled={busy}>
              {t('Vazgeç', 'Cancel')}
            </Button>
            <Button type="submit" variant="contained" disabled={busy || !ready}>
              {register && !registered ? t('Kaydet ve ekle', 'Save and attach') : t('Ekle', 'Add')}
            </Button>
          </Stack>
        </DialogContent>
      </Box>
    </Dialog>
  );
}
