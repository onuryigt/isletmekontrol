import {
  Alert, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography,
} from '@mui/material';
import { useState } from 'react';

import type { BusinessModel } from '../../api/types';
import { ErrorAlert } from '../../components/common';
import { BUSINESS_MODEL_LABEL } from '../../lib/businessModel';
import { usePlatform } from './platformApi';

/**
 * Hesabın işletme türü ve "Franchise'a çevir" eylemi (yalnız yönetici).
 * Geri alma çok şubeli ya da yalnız tek etkin şubede tek işletme olur.
 */
export function AccountBusinessModel({ accountId, accountName, model, activeBranches, onChanged }: {
  accountId: string; accountName: string; model: BusinessModel; activeBranches: number; onChanged(): void;
}) {
  const p = usePlatform();
  const [target, setTarget] = useState<BusinessModel | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [done, setDone] = useState('');
  const trimmed = reason.trim();
  const ready = !!target && trimmed.length >= 12 && trimmed.length <= 300 && !busy;

  const options: BusinessModel[] = model === 'FRANCHISE'
    ? (activeBranches <= 1 ? ['MULTI_BRANCH', 'SINGLE'] : ['MULTI_BRANCH'])
    : ['FRANCHISE'];

  async function save() {
    if (!target || !ready) return;
    setBusy(true);
    setError(undefined);
    try {
      await p.put('/platform/accounts/' + accountId + '/franchise/business-model', { businessModel: target, expected: model, reason: trimmed });
      setDone(accountName + ' · ' + BUSINESS_MODEL_LABEL[target] + ' olarak kaydedildi.');
      setTarget(null);
      setReason('');
      onChanged();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return <Stack spacing={1.5}>
    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
      <Typography>İşletme türü</Typography>
      <Chip size="small" color={model === 'FRANCHISE' ? 'primary' : 'default'} label={BUSINESS_MODEL_LABEL[model]} />
      {options.map((o) => (
        <Button key={o} size="small" variant={o === 'FRANCHISE' ? 'contained' : 'outlined'}
          onClick={() => { setTarget(o); setDone(''); setError(undefined); }}>
          {o === 'FRANCHISE' ? 'Franchise\'a çevir' : BUSINESS_MODEL_LABEL[o] + ' yap'}
        </Button>
      ))}
    </Stack>
    {model === 'FRANCHISE' && activeBranches > 1 && (
      <Typography variant="body2" color="text.secondary">Birden fazla etkin şube varken tek işletmeye dönülemez.</Typography>
    )}
    {done && <Alert severity="success">{done}</Alert>}
    {target && <Dialog open maxWidth="sm" fullWidth onClose={() => { if (!busy) setTarget(null); }}>
      <DialogTitle>{target === 'FRANCHISE' ? 'Franchise\'a çevir' : 'Franchise yapısını kaldır'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <ErrorAlert error={error} />
          <Typography fontWeight={600}>{accountName} · {BUSINESS_MODEL_LABEL[model]} → {BUSINESS_MODEL_LABEL[target]}</Typography>
          <Alert severity="info">
            {target === 'FRANCHISE'
              ? 'Müşteri panelinde franchise kuralları, modül talepleri ve merkez/şube ödeme seçimleri açılır. Modül hakları ve ödemeler değişmez.'
              : 'Müşteri panelinde franchise ekranları gizlenir. Kayıtlı kurallar silinmez; modül hakları ve ödemeler değişmez.'}
          </Alert>
          <TextField label="Değişiklik gerekçesi" multiline minRows={2} value={reason} required disabled={busy}
            onChange={(e) => setReason(e.target.value)} slotProps={{ htmlInput: { maxLength: 300 } }}
            helperText="12–300 karakter. Gerekçe işlem kaydına yazılır. Kişisel veri veya parola girmeyin." />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button disabled={busy} onClick={() => setTarget(null)}>Vazgeç</Button>
        <Button disabled={!ready} variant="contained" onClick={() => void save()}>Onayla ve kaydet</Button>
      </DialogActions>
    </Dialog>}
  </Stack>;
}
