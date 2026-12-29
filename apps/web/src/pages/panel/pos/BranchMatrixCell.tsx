/** Şube fiyat tablosunun düzenlenen hücresi: fiyat ve o şubede satışta olup olmadığı. */
import { Box, InputBase, Switch, Typography } from '@mui/material';
import { memo } from 'react';

import { useDs } from '../../../design/ds';
import { t } from '../../../i18n';
import { fmtMoney } from '../../../lib/format';
import type { MatrixCell } from '../../../lib/posMenuUstun';
import { type CellDraft, draftPrice, ownPrice } from './branchMatrixDrafts';

const plain = (kurus: number | null) => (kurus === null ? '' : (kurus / 100).toFixed(2).replace('.', ','));

/** Bir liste fiyatı kutusu. Boş kutu ürünü listeden çıkarır; o yerde `base` geçer. */
export const ListPriceCell = memo(function ListPriceCell({ id, own, base, label, text: typed, disabled, onChange }: { id: string; own: number | null; base: number; label: string; text: string | undefined; disabled: boolean; onChange(id: string, patch: CellDraft): void }) {
  const text = typed ?? plain(own);
  const price = draftPrice(text);
  const invalid = price === undefined;
  const changed = !invalid && price !== own;
  return (
    <Box sx={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-end', gap: 0.25 }}>
      <PriceInput value={text} onChange={(v) => onChange(id, { price: v })} disabled={disabled} placeholder={plain(base)} label={label} invalid={invalid} changed={changed} />
      {(invalid || changed) && <Note invalid={invalid}>{invalid ? t('Fiyat okunamadı') : t('Şimdi: {tutar}', { tutar: own === null ? t('şube fiyatı') : fmtMoney(own) })}</Note>}
    </Box>
  );
});

function Note({ invalid, children }: { invalid: boolean; children: string }) {
  const ds = useDs();
  return <Typography component="span" sx={{ fontSize: 12, color: invalid ? ds.crit : 'text.secondary' }}>{children}</Typography>;
}

function PriceInput({ value, onChange, disabled, placeholder, label, invalid, changed }: { value: string; onChange(v: string): void; disabled: boolean; placeholder: string; label: string; invalid: boolean; changed: boolean }) {
  const ds = useDs();
  return (
    <InputBase
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      placeholder={placeholder}
      error={invalid}
      inputProps={{ 'aria-label': t('{ad} fiyatı', { ad: label }), 'aria-invalid': invalid, inputMode: 'decimal', maxLength: 14 }}
      sx={{ width: 104, minHeight: 44, px: 1, fontSize: 14, border: `1px solid ${invalid ? ds.crit : changed ? ds.ink : ds.line}`, borderRadius: 1, '& input': { textAlign: 'end', fontVariantNumeric: 'tabular-nums' }, '&:focus-within': { outline: `2px solid ${ds.ink}`, outlineOffset: 1 } }}
    />
  );
}

/** Şubenin fiyatı ve satış anahtarı. `listId` verilirse şubenin tamamında geçen listenin fiyatı yazılır. */
export const EditCell = memo(function EditCell({ c, id, center, label, draft, disabled, onChange, listId: list, listText }: { c: MatrixCell; id: string; center: number; label: string; draft: CellDraft | undefined; disabled: boolean; onChange(id: string, patch: CellDraft): void; listId?: string; listText?: string }) {
  const listed = c.listPrice != null;
  const own = list ? (c.listPrice ?? null) : ownPrice(c);
  const text = (list ? listText : draft?.price) ?? plain(own);
  const price = draftPrice(text);
  const invalid = price === undefined;
  const changed = !invalid && price !== own;
  const available = draft?.available ?? c.available;
  const none = list ? t('şube fiyatı') : t('merkez fiyatı');
  return (
    <Box sx={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-end', gap: 0.25 }}>
      <Box sx={{ display: 'inline-flex', alignItems: 'center' }}>
        <PriceInput value={text} onChange={(v) => onChange(list ?? id, { price: v })} disabled={disabled || (listed && !list)} placeholder={plain(list ? c.price : center)} label={label} invalid={invalid} changed={changed} />
        <Switch checked={available} disabled={disabled} onChange={(e) => onChange(id, { available: e.target.checked })} slotProps={{ input: { 'aria-label': t('{ad} satışta', { ad: label }) } }} />
      </Box>
      {(invalid || changed || listed || available !== c.available) && (
        <Note invalid={invalid}>
          {invalid
            ? t('Fiyat okunamadı')
            : changed
              ? t('Şimdi: {tutar}', { tutar: own === null ? none : fmtMoney(own) })
              : available !== c.available
                ? available
                  ? t('Satışa açılacak')
                  : t('Satışa kapanacak')
                : t('Listeden: {tutar}', { tutar: fmtMoney(c.listPrice!) })}
        </Note>
      )}
    </Box>
  );
});
