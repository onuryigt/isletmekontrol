/** A·S-06. Günlük sınır, şubenin elle girdiği kalan adedi değiştirmez. */
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { errorText } from '../../components/common';
import type { SaleItem } from '../../lib/pos';

const DAYS = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];
const values = (item?: SaleItem) => DAYS.map((_, i) => String(item?.dailyLimits?.[i] || ''));

export function DailyLimitDialog({ items, onSave, onClose }: {
  items: SaleItem[];
  onSave(itemId: string, limits: number[]): Promise<void>;
  onClose(): void;
}) {
  const [id, setId] = useState(items[0]?.id ?? '');
  const [draft, setDraft] = useState(() => values(items[0]));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const item = items.find(i => i.id === id);
  const save = async () => {
    if (!item || busy) return;
    setBusy(true);
    setError('');
    try {
      await onSave(id, draft.map(Number));
      onClose();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm" aria-labelledby="daily-title">
      <DialogTitle id="daily-title">Günlük satış sınırı</DialogTitle>
      <DialogContent dividers>
        {!items.length ? <Alert severity="info">Şubede satışa açık ürün yok.</Alert> : (
          <>
            <TextField select fullWidth label="Ürün" value={item?.id ?? ''} disabled={busy} onChange={e => {
              setId(e.target.value);
              setDraft(values(items.find(i => i.id === e.target.value)));
              setError('');
            }}>
              {items.map(i => <MenuItem key={i.id} value={i.id}>{i.name}{i.code ? ' · ' + i.code : ''}</MenuItem>)}
            </TextField>
            <Typography sx={{ my: 2 }} variant="body2">
              Sınır şubede yeni iş günü başlayınca yenilenir. Sınırsız günleri boş bırakın.
              {item?.dailyRemaining != null && ` Bugün kalan ${item.dailyRemaining.toLocaleString('tr-TR')} ${item.saleUnit === 'KG' ? 'kg' : 'adet'}.`}
            </Typography>
            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: 'repeat(2, minmax(0,1fr))' }}>
              {DAYS.map((day, i) => (
                <TextField key={day} label={day} value={draft[i]} disabled={busy} placeholder="Sınırsız"
                  slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 5 } }}
                  onChange={e => setDraft(draft.map((v, k) => k === i ? e.target.value.replace(/\D/g, '').slice(0, 5) : v))} />
              ))}
              <Button disabled={busy} onClick={() => setDraft(values())}>Sınırları temizle</Button>
            </Box>
          </>
        )}
        {error && <Alert severity="error">{error}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Vazgeç</Button>
        <Button variant="contained" onClick={() => void save()} disabled={!item || busy}>Kaydet</Button>
      </DialogActions>
    </Dialog>
  );
}
