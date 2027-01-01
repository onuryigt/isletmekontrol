import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Typography } from '@mui/material';
import { useId, useState } from 'react';

import { type BoardingPass, flightText, readBoardingPass } from '../../lib/boardingPass';
import { RegisterTextField } from './RegisterTextField';
import { useLanguage } from './terminalLanguage';
import { useBarcode } from './useBarcode';

interface Props {
  value: BoardingPass | null;
  /** Satış ekranında okutulan aktarmalı kartın uçuşları. */
  scanned?: BoardingPass[];
  busy: boolean;
  onSave(pass: BoardingPass | null): void;
  onClose(): void;
}

/** Biniş kartı okutulur ya da uçuş numarası yazılır. Aktarmalı kartta uçuşu kasiyer seçer. */
export function BoardingPassDialog({ value, scanned, busy, onSave, onClose }: Props) {
  const { t } = useLanguage();
  const id = useId();
  const [text, setText] = useState('');
  const [legs, setLegs] = useState(scanned ?? []);
  const [error, setError] = useState(false);
  const read = (raw: string) => {
    if (busy) return;
    const found = readBoardingPass(raw);
    setError(!found.length);
    setText('');
    if (found.length === 1) onSave(found[0]);
    else setLegs(found);
  };
  // Dokunmatik kasada alan odaksız açılır; okuyucu yine çalışır.
  useBarcode(read, true, false, { inDialog: true });
  return (
    <Dialog open onClose={busy ? undefined : onClose} aria-labelledby={id} fullWidth maxWidth="xs">
      <DialogTitle id={id}>{t('Biniş kartı', 'Boarding pass')}</DialogTitle>
      <DialogContent sx={{ display: 'grid', gap: 2 }}>
        {value && <Typography sx={{ fontWeight: 700 }}>{flightText(value)}</Typography>}
        {legs.length > 1 ? <>
          <Typography>{t('Aktarmalı kart: uçuşu seçin.', 'Connecting flights: choose one.')}</Typography>
          {legs.map(p => <Button key={p.flight + p.from} variant="outlined" disabled={busy} sx={{ minHeight: 48 }} onClick={() => onSave(p)}>{flightText(p)}</Button>)}
        </> : (
          <Box component="form" id={id + '-form'} noValidate onSubmit={e => { e.preventDefault(); read(text); }} sx={{ pt: 1 }}>
            <RegisterTextField autoFocus fullWidth label={t('Kartı okutun ya da uçuş numarasını yazın', 'Scan the card or enter the flight number')} value={text} error={error}
              onValue={v => { setText(v); setError(false); }} autoComplete="off" />
          </Box>
        )}
        {error && <Alert severity="warning">{t('Uçuş okunamadı. Uçuş numarasını TK2134 gibi yazın.', 'Flight not recognised. Enter it like TK2134.')}</Alert>}
        <Typography variant="body2" color="text.secondary">{t('Yolcunun adı kaydedilmez.', 'The passenger’s name is not saved.')}</Typography>
      </DialogContent>
      <DialogActions sx={{ p: 2 }}>
        {value && <Button color="error" disabled={busy} sx={{ minHeight: 48, mr: 'auto' }} onClick={() => onSave(null)}>{t('Kaldır', 'Remove')}</Button>}
        <Button disabled={busy} sx={{ minHeight: 48 }} onClick={onClose}>{t('Vazgeç', 'Cancel')}</Button>
        {legs.length < 2 && <Button type="submit" form={id + '-form'} variant="contained" disabled={busy || !text.trim()} sx={{ minHeight: 48 }}>{t('Kaydet', 'Save')}</Button>}
      </DialogActions>
    </Dialog>
  );
}
