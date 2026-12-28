import { useState } from 'react';
import { Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';
import { NoteKeyboard } from '../NoteKeyboard';
import { useLanguage } from '../terminalLanguage';
import type { Method } from './paymentModel';

export function PaymentNote({ method, value, onChange, disabled }: {
  method: Method; value: string; onChange(value: string): void; disabled: boolean;
}) {
  const { t } = useLanguage();
  const label = t('Ödeme notu', 'Payment note');
  return <Stack spacing={1} sx={{ my: 1.5 }}>
    <NoteKeyboard label={label} value={value} onChange={onChange} maxLength={140} disabled={disabled}>
      <TextField fullWidth label={label} value={value} disabled={disabled} required={method.noteMode === 'REQUIRED'}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); } }}
        slotProps={{ htmlInput: { maxLength: 140 } }} onChange={e => onChange(e.target.value)}/>
    </NoteKeyboard>
    {!!method.notePresets?.length && <Stack direction="row" gap={1} flexWrap="wrap">
      {method.notePresets.map(text => <Button key={text} type="button" variant="outlined" aria-pressed={text === value}
        disabled={disabled} sx={{ minHeight: 44, overflowWrap: 'anywhere' }} onClick={() => onChange(text)}>{text}</Button>)}
    </Stack>}
  </Stack>;
}

export function SpecialReview({ method, onClose, onContinue }: {
  method: Method; onClose(): void; onContinue(note: string): void;
}) {
  const { t } = useLanguage();
  const [note, setNote] = useState('');
  return <Dialog open fullWidth maxWidth="xs" onClose={onClose} aria-labelledby="method-review">
    <DialogTitle id="method-review">{method.name}</DialogTitle>
    <DialogContent>
      {method.askConfirm && <Typography>{t('Bu ödeme yöntemiyle devam edilsin mi?', 'Continue with this payment method?')}</Typography>}
      {(method.noteMode === 'REQUIRED' || method.noteMode === 'OPTIONAL') &&
        <PaymentNote method={method} value={note} onChange={setNote} disabled={false}/>}
    </DialogContent>
    <DialogActions>
      <Button sx={{ minHeight: 48 }} onClick={onClose}>{t('Vazgeç', 'Cancel')}</Button>
      <Button sx={{ minHeight: 48 }} disabled={method.noteMode === 'REQUIRED' && !note.trim()}
        variant="contained" onClick={() => onContinue(note.trim())}>{t('Devam et', 'Continue')}</Button>
    </DialogActions>
  </Dialog>;
}
