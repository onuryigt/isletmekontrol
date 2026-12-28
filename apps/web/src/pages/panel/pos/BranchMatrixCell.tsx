/** Şube fiyat tablosunun düzenlenen hücresi: fiyat ve o şubede satışta olup olmadığı. */
import { Box, InputBase, Switch, Typography } from '@mui/material';
import { memo } from 'react';

import { useDs } from '../../../design/ds';
import { t } from '../../../i18n';
import { fmtMoney } from '../../../lib/format';
import type { MatrixCell } from '../../../lib/posMenuUstun';
import { type CellDraft, draftPrice, ownPrice } from './branchMatrixDrafts';

const plain = (kurus: number | null) => (kurus === null ? '' : (kurus / 100).toFixed(2).replace('.', ','));

export const EditCell = memo(function EditCell({ c, id, center, label, draft, disabled, onChange }: { c: MatrixCell; id: string; center: number; label: string; draft: CellDraft | undefined; disabled: boolean; onChange(id: string, patch: CellDraft): void }) {
  const ds = useDs();
  const own = ownPrice(c);
  const text = draft?.price ?? plain(own);
  const price = draftPrice(text);
  const invalid = price === undefined;
  const changed = !invalid && price !== own;
  const available = draft?.available ?? c.available;
  const listed = c.listPrice != null;
  return (
    <Box sx={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-end', gap: 0.25 }}>
      <Box sx={{ display: 'inline-flex', alignItems: 'center' }}>
        <InputBase
          value={text}
          onChange={(e) => onChange(id, { price: e.target.value })}
          disabled={disabled || listed}
          placeholder={plain(center)}
          error={invalid}
          inputProps={{ 'aria-label': t('{ad} fiyatı', { ad: label }), 'aria-invalid': invalid, inputMode: 'decimal', maxLength: 14 }}
          sx={{ width: 104, minHeight: 44, px: 1, fontSize: 14, border: `1px solid ${invalid ? ds.crit : changed ? ds.ink : ds.line}`, borderRadius: 1, '& input': { textAlign: 'end', fontVariantNumeric: 'tabular-nums' }, '&:focus-within': { outline: `2px solid ${ds.ink}`, outlineOffset: 1 } }}
        />
        <Switch checked={available} disabled={disabled} onChange={(e) => onChange(id, { available: e.target.checked })} slotProps={{ input: { 'aria-label': t('{ad} satışta', { ad: label }) } }} />
      </Box>
      {(invalid || changed || listed || available !== c.available) && (
        <Typography component="span" sx={{ fontSize: 12, color: invalid ? ds.crit : 'text.secondary' }}>
          {invalid
            ? t('Fiyat okunamadı')
            : listed
              ? t('Listeden: {tutar}', { tutar: fmtMoney(c.listPrice!) })
              : changed
                ? t('Şimdi: {tutar}', { tutar: own === null ? t('merkez fiyatı') : fmtMoney(own) })
                : available
                  ? t('Satışa açılacak')
                  : t('Satışa kapanacak')}
        </Typography>
      )}
    </Box>
  );
});
