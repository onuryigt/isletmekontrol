import { useItemCurrency } from './itemCurrency';
/**
 * D1-8 (A·S-08, B·S3): seçeneksiz ürünü eklemeden önce ayrıntı penceresi —
 * not, hazır notlar ve adet. Ürün kutucuğuna uzun basınca ya da köşedeki
 * simgeye dokununca açılır; Enter ekler, Esc kapatır.
 */
import { Alert, Box, Button, Dialog, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';
import { type FormEvent, useState } from 'react';

import { useDs } from '../../design/ds';
import { FONT_DISPLAY } from '../../design/tokens';
import { fmtMoney } from '../../lib/format';
import type { SaleItem } from '../../lib/pos';
import { MAX_ENTRY } from './QuantityDialogs';
import { productFood } from './productFood';
import { useLanguage } from './terminalLanguage';
import { NoteField } from './NoteEditor';
import { displayNumberSx, Kbd, QtyStepper } from './ui';

export function DetailAddDialog({
  item,
  presets,
  initialQuantity = 1,
  busy,
  error,
  onClose,
  onSubmit,
}: {
  item: SaleItem;
  presets: { id: string; text: string }[];
  initialQuantity?: number;
  busy: boolean;
  error: string | null;
  onClose(): void;
  onSubmit(v: { quantity: number; note: string | null }): void;
}) {
  const currency = useItemCurrency();
  const ds = useDs();
  const { t } = useLanguage();
  const food = productFood(item, t);
  const [qty, setQty] = useState(Math.max(1, Math.round(initialQuantity)));
  const [note, setNote] = useState('');
  const overLimit = qty > MAX_ENTRY;
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (busy || overLimit) return;
    onSubmit({ quantity: qty, note: note.trim() || null });
  };
  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm" aria-labelledby="pos-detail-title">
      <Box component="form" onSubmit={submit} noValidate>
        <DialogTitle id="pos-detail-title" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, pb: 0.5 }}>
          {item.name}
        </DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Ayrıntıyla ekle · {fmtMoney(item.price, currency)}
          </Typography>
          {food && <Typography sx={{ mb: 1.5, fontWeight: 600, overflowWrap: 'anywhere' }}>{food}</Typography>}
          <NoteField value={note} onChange={setNote} presets={presets} autoFocus onSubmit={() => submit()} />
          <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mt: 2.5 }}>
            <Typography fontWeight={700}>Adet</Typography>
            <QtyStepper value={qty} onChange={setQty} min={1} max={MAX_ENTRY} label="Adet" size={52} />
          </Stack>
          {qty >= MAX_ENTRY && (
            <Typography variant="body2" color={overLimit ? 'error' : 'text.secondary'} role="status">
              {t(`Tek seferde en fazla ${MAX_ENTRY} ürün girilebilir.`, 'Maximum per entry: {n}').replace('{n}', String(MAX_ENTRY))}
            </Typography>
          )}
          {error && (
            <Alert severity="error" sx={{ mt: 2 }}>
              {error}
            </Alert>
          )}
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 3 }}>
            <Button onClick={onClose} disabled={busy} sx={{ flex: 1, minHeight: 52 }}>
              Vazgeç <Kbd sx={{ ml: 1 }}>Esc</Kbd>
            </Button>
            <Button type="submit" variant="contained" disabled={busy || overLimit} sx={{ flex: 2, minHeight: 52, fontWeight: 700, fontSize: 16, justifyContent: 'space-between' }} aria-keyshortcuts="Enter">
              <span>{busy ? 'Ekleniyor…' : 'Adisyona ekle'}</span>
              <Box component="span" sx={{ ...displayNumberSx, fontSize: 16, color: 'inherit', ml: 1 }}>
                {fmtMoney(item.price * qty, currency)}
              </Box>
            </Button>
          </Stack>
          <Typography variant="caption" sx={{ display: 'block', mt: 1, color: ds.ink3 }}>
            İpucu: ürün kutucuğuna uzun basmak da bu pencereyi açar.
          </Typography>
        </DialogContent>
      </Box>
    </Dialog>
  );
}
