/** A·S-06. Günlük sınır, şubenin elle girdiği kalan adedi değiştirmez. */
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { errorText } from '../../components/common';
import { posPhrase } from '../../lib/posPhrases';
import type { SaleItem } from '../../lib/pos';
import { useLanguage } from './terminalLanguage';

const WEEK = [0, 1, 2, 3, 4, 5, 6];
const values = (item?: SaleItem) => WEEK.map(i => String(item?.dailyLimits?.[i] || ''));

export function DailyLimitDialog({ items, onSave, onClose }: {
  items: SaleItem[];
  onSave(itemId: string, limits: number[]): Promise<void>;
  onClose(): void;
}) {
  const { t: tr } = useLanguage();
  const days = [tr('Pazartesi', 'Monday'), tr('Salı', 'Tuesday'), tr('Çarşamba', 'Wednesday'), tr('Perşembe', 'Thursday'), tr('Cuma', 'Friday'), tr('Cumartesi', 'Saturday'), tr('Pazar', 'Sunday')];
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
      setError(posPhrase(errorText(err), tr));
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm" aria-labelledby="daily-title">
      <DialogTitle id="daily-title">{tr('Günlük satış sınırı', 'Daily sales limit')}</DialogTitle>
      <DialogContent dividers>
        {!items.length ? <Alert severity="info">{tr('Şubede satışa açık ürün yok.', 'No items are on sale at this branch.')}</Alert> : (
          <>
            <TextField select fullWidth label={tr('Ürün', 'Item')} value={item?.id ?? ''} disabled={busy} onChange={e => {
              setId(e.target.value);
              setDraft(values(items.find(i => i.id === e.target.value)));
              setError('');
            }}>
              {items.map(i => <MenuItem key={i.id} value={i.id}>{i.name}{i.code ? ' · ' + i.code : ''}</MenuItem>)}
            </TextField>
            <Typography sx={{ my: 2 }} variant="body2">
              {tr('Sınır şubede yeni iş günü başlayınca yenilenir. Sınırsız günleri boş bırakın.', 'The limit resets when a new business day starts at the branch. Leave unlimited days empty.')}
              {item?.dailyRemaining != null && ` ${tr('Bugün kalan: {n}', 'Left today: {n}', { n: `${item.dailyRemaining.toLocaleString('tr-TR')} ${item.saleUnit === 'KG' ? 'kg' : tr('adet', 'pcs')}` })}`}
            </Typography>
            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: 'repeat(2, minmax(0,1fr))' }}>
              {days.map((day, i) => (
                <TextField key={day} label={day} value={draft[i]} disabled={busy} placeholder={tr('Sınırsız', 'Unlimited')}
                  slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 5 } }}
                  onChange={e => setDraft(draft.map((v, k) => k === i ? e.target.value.replace(/\D/g, '').slice(0, 5) : v))} />
              ))}
              <Button disabled={busy} onClick={() => setDraft(values())}>{tr('Sınırları temizle', 'Clear limits')}</Button>
            </Box>
          </>
        )}
        {error && <Alert severity="error">{error}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>{tr('Vazgeç', 'Cancel')}</Button>
        <Button variant="contained" onClick={() => void save()} disabled={!item || busy}>{tr('Kaydet', 'Save')}</Button>
      </DialogActions>
    </Dialog>
  );
}
