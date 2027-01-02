/**
 * Stok durumu tablosunun düzenleme modu parçaları: alttaki "N satır değişti"
 * çubuğu ve tek gerekçe penceresi. Değişen satırlar tek toplu düzeltme olarak
 * (`POST /stock/levels/bulk-adjust`) yazılır.
 */
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Paper, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { useAccountMutation } from '../../../lib/queries';
import { useSafePost } from '../../../lib/safePost';
import { fmtQty, STOCK_INVALIDATE, useStockMeta } from '../../../lib/stock';
import { t, signMark } from '../../../i18n';
import { BOLD_MARK, withBold } from './common';

export const BULK_MAX_LINES = 500;

export interface BulkLine {
  productId: string;
  name: string;
  before: number;
  /** Yeni miktar, stok birimiyle. */
  quantity: number;
  unit: string;
  /** Başka birimle (ör. alış birimi) girildiyse girilen miktar ve birim. */
  entered?: number;
  enteredUnitId?: string;
  enteredUnit?: string;
}

export interface BulkResult {
  batchId: string | null;
  lineCount: number;
  changedCount: number;
  totalDifference: number;
}

export function BulkSaveBar({ count, invalid, onSave, onCancel }: { count: number; invalid: number; onSave(): void; onCancel(): void }) {
  return (
    <Paper
      elevation={6}
      role="region"
      aria-label={t('Toplu düzeltme')}
      sx={{ position: 'sticky', bottom: 8, zIndex: 5, mt: 2, px: 2, py: 1.25, display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center', justifyContent: 'space-between' }}
    >
      <Typography variant="body2" aria-live="polite" sx={{ fontWeight: 500 }}>
        {count === 0 ? t('Değişen satır yok') : t('{count} satır değişti', { count })}
        {invalid > 0 && (
          <Typography component="span" variant="body2" color="error.main">
            {t(' · {invalid} geçersiz miktar', { invalid })}
          </Typography>
        )}
        {count > BULK_MAX_LINES && (
          <Typography component="span" variant="body2" color="error.main">
            {t(' · tek seferde en çok {BULK_MAX_LINES} satır', { BULK_MAX_LINES })}
          </Typography>
        )}
      </Typography>
      <Stack direction="row" spacing={1}>
        <Button onClick={onCancel}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={count === 0 || invalid > 0 || count > BULK_MAX_LINES} onClick={onSave}>
          {t('Kaydet')}
        </Button>
      </Stack>
    </Paper>
  );
}

export function BulkReasonDialog({ warehouseId, warehouseLabel, lines, onClose, onDone }: { warehouseId: string; warehouseLabel: string; lines: BulkLine[]; onClose(): void; onDone(r: BulkResult): void }) {
  const meta = useStockMeta();
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const safe = useSafePost();
  const save = useAccountMutation((api, body: Record<string, unknown>) => safe.post<BulkResult>(api, '/stock/levels/bulk-adjust', body), STOCK_INVALIDATE);
  const diff = Math.round(lines.reduce((s, l) => s + (l.quantity - l.before), 0) * 10_000) / 10_000;
  const units = new Set(lines.map((l) => l.unit));

  const submit = () => {
    if (!reason) return setError(t('Düzeltme nedenini seçin.'));
    if (reason === 'OTHER' && note.trim().length < 3) return setError(t('Neden "Diğer" ise açıklama yazın.'));
    setError(null);
    save.mutate({ warehouseId, reason, note: note.trim() || undefined, lines: lines.map((l) => (l.enteredUnitId ? { productId: l.productId, quantity: l.entered, unitId: l.enteredUnitId } : { productId: l.productId, quantity: l.quantity })) }, { onSuccess: onDone });
  };

  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{t('Toplu düzeltmeyi kaydet')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography variant="body2">
            {withBold(t('{depo} deposunda {n} ürünün miktarı yeni sayılan değerle değişecek.', { depo: BOLD_MARK, n: lines.length }), warehouseLabel)}
            {units.size === 1 && t(' Toplam fark: {fark}.', { fark: `${diff > 0 ? signMark('+') : ''}${fmtQty(diff)} ${[...units][0]}` })}
          </Typography>
          {lines.some((l) => l.enteredUnitId) && (
            <Typography variant="caption" color="text.secondary">
              {t('Başka birimle girilen: {join}. Stok birimine çevrilerek yazılır.', { join: lines
                .filter((l) => l.enteredUnitId)
                .map((l) => `${l.name} ${fmtQty(l.entered!)} ${l.enteredUnit} = ${fmtQty(l.quantity)} ${l.unit}`)
                .join('; ') })}
            </Typography>
          )}
          <TextField select size="small" label={t('Düzeltme nedeni')} value={reason} onChange={(e) => setReason(e.target.value)} required fullWidth>
            {(meta.data?.adjustReasons ?? []).map((r) => (
              <MenuItem key={r.key} value={r.key}>
                {r.label}
              </MenuItem>
            ))}
          </TextField>
          <TextField size="small" label={t('Açıklama')} value={note} onChange={(e) => setNote(e.target.value)} fullWidth multiline minRows={2} required={reason === 'OTHER'} slotProps={{ htmlInput: { maxLength: 300 } }} />
          <Typography variant="caption" color="text.secondary">
            {t('Bütün satırlar tek gerekçeyle, tek toplu düzeltme olarak hareket defterine yazılır ve denetim kaydına geçer.')}
          </Typography>
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          {t('{n} satırı kaydet', { n: lines.length })}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
